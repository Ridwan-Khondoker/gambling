import http from 'node:http';
import crypto from 'node:crypto';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import express from 'express';
import compression from 'compression';
import { Server } from 'socket.io';
import { Room, GameError } from './room.js';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const PORT = Number(process.env.PORT) || 3000;
const ROOM_IDLE_MS = 45 * 60 * 1000; // drop rooms nobody has been in for 45 minutes
const CODE_ALPHABET = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';

const app = express();
app.disable('x-powered-by');
app.use((req, res, next) => {
  res.setHeader('X-Content-Type-Options', 'nosniff');
  res.setHeader('Referrer-Policy', 'same-origin');
  next();
});
app.get('/healthz', (req, res) => res.json({ ok: true, rooms: rooms.size }));
app.use(compression());
// The 3D engine, served straight from the installed package.
const threeDir = path.join(__dirname, '..', 'node_modules', 'three');
app.use('/vendor/three/build', express.static(path.join(threeDir, 'build'), { maxAge: '7d' }));
app.use('/vendor/three/addons', express.static(path.join(threeDir, 'examples', 'jsm'), { maxAge: '7d' }));
app.use(
  express.static(path.join(__dirname, '..', 'public'), {
    extensions: ['html'],
    setHeaders(res, file) {
      if (file.endsWith('.html')) res.setHeader('Cache-Control', 'no-cache');
    },
  }),
);

const server = http.createServer(app);
const io = new Server(server, {
  cors: { origin: false },
  maxHttpBufferSize: 16 * 1024,
  pingInterval: 20000,
  pingTimeout: 25000,
});

/** @type {Map<string, Room>} */
const rooms = new Map();
const pendingBroadcast = new Set();

function broadcast(room) {
  if (pendingBroadcast.has(room.code)) return;
  pendingBroadcast.add(room.code);
  setImmediate(() => {
    pendingBroadcast.delete(room.code);
    if (rooms.get(room.code) === room) io.to(room.code).emit('state', room.snapshot());
  });
}

function newCode() {
  for (;;) {
    let code = '';
    for (let i = 0; i < 5; i++) code += CODE_ALPHABET[crypto.randomInt(0, CODE_ALPHABET.length)];
    if (!rooms.has(code)) return code;
  }
}

function createRoom() {
  const code = newCode();
  const room = new Room(code, {
    onChange: broadcast,
    onEvent: (type, payload) => io.to(code).emit(type, payload),
  });
  rooms.set(code, room);
  return room;
}

function closeRoom(room) {
  room.destroy();
  rooms.delete(room.code);
}

setInterval(() => {
  const now = Date.now();
  for (const room of rooms.values()) {
    if (!room.anyoneOnline && now - room.lastActivity > ROOM_IDLE_MS) closeRoom(room);
  }
}, 60_000).unref();

// Very small per-socket rate limiter: N actions per rolling second.
function limiter(max = 15) {
  let windowStart = Date.now();
  let count = 0;
  return () => {
    const now = Date.now();
    if (now - windowStart > 1000) {
      windowStart = now;
      count = 0;
    }
    count += 1;
    return count <= max;
  };
}

io.on('connection', (socket) => {
  const allow = limiter();
  const current = () => {
    const r = rooms.get(socket.data.roomCode);
    return r && r.players.has(socket.data.playerId) ? r : null;
  };

  const attach = (r, player) => {
    socket.data.roomCode = r.code;
    socket.data.playerId = player.id;
    socket.join(r.code);
    r.connect(player.id);
    return { code: r.code, playerId: player.id, token: player.token, state: r.snapshot(), chat: r.chat };
  };

  const leave = (explicit) => {
    const r = rooms.get(socket.data.roomCode);
    const pid = socket.data.playerId;
    socket.data.roomCode = null;
    socket.data.playerId = null;
    if (!r) return;
    socket.leave(r.code);
    if (r.players.has(pid)) {
      if (explicit) r.removePlayer(pid);
      else r.disconnect(pid);
    }
    if (r.isEmpty) closeRoom(r);
  };

  // Wrap handlers: rate limit, GameError -> friendly ack, anything else logged.
  const on = (event, handler, { needsRoom = true } = {}) => {
    socket.on(event, (payload, ack) => {
      const reply = typeof ack === 'function' ? ack : () => {};
      if (!allow()) return reply({ ok: false, error: 'Slow down a little.' });
      const room = current();
      if (needsRoom && !room) return reply({ ok: false, error: 'You are not in a room.', gone: true });
      try {
        const out = handler(payload && typeof payload === 'object' ? payload : {}, room, socket.data.playerId);
        reply({ ok: true, ...(out ?? {}) });
      } catch (err) {
        if (!(err instanceof GameError)) console.error(`[${event}]`, err);
        reply({ ok: false, error: err instanceof GameError ? err.message : 'Something went wrong.' });
      }
    });
  };

  on(
    'room:create',
    ({ name }) => {
      leave(false);
      const r = createRoom();
      try {
        return attach(r, r.addPlayer(name));
      } catch (err) {
        closeRoom(r);
        throw err;
      }
    },
    { needsRoom: false },
  );

  on(
    'room:join',
    ({ code, name, token }) => {
      const r = rooms.get(String(code ?? '').toUpperCase().trim());
      if (!r) throw new GameError('That room does not exist (it may have closed).');
      const existing = r.findByToken(token);
      if (existing && socket.data.roomCode === r.code && socket.data.playerId === existing.id) {
        return { code: r.code, playerId: existing.id, token: existing.token, state: r.snapshot(), chat: r.chat };
      }
      leave(false);
      if (existing) return attach(r, existing);
      return attach(r, r.addPlayer(name));
    },
    { needsRoom: false },
  );

  on('room:leave', () => leave(true));

  on('bet:place', ({ key, amount }, room, me) => room.placeBet(me, key, amount));
  on('bet:undo', (_, room, me) => room.undoBet(me));
  on('bet:remove', ({ key }, room, me) => room.removeSpot(me, key));
  on('bet:clear', (_, room, me) => room.clearBets(me));
  on('bet:rebet', (_, room, me) => room.rebet(me));
  on('bet:double', (_, room, me) => room.doubleBets(me));
  on('table:sit', ({ table }, room, me) => room.sit(me, table ?? null));
  on('bac:place', ({ key, amount }, room, me) => room.baccarat.placeBet(me, key, amount));
  on('bac:undo', (_, room, me) => room.baccarat.undoBet(me));
  on('bac:remove', ({ key }, room, me) => room.baccarat.removeSpot(me, key));
  on('bac:clear', (_, room, me) => room.baccarat.clearBets(me));
  on('bac:rebet', (_, room, me) => room.baccarat.rebet(me));
  on('bac:double', (_, room, me) => room.baccarat.doubleBets(me));
  on('bac:skip', ({ on }, room, me) => room.baccarat.skip(me, on !== false));
  on('bj:place', ({ amount }, room, me) => room.blackjack.placeBet(me, amount));
  on('bj:undo', (_, room, me) => room.blackjack.undoBet(me));
  on('bj:clear', (_, room, me) => room.blackjack.clearBets(me));
  on('bj:rebet', (_, room, me) => room.blackjack.rebet(me));
  on('bj:x2', (_, room, me) => room.blackjack.doubleBet(me));
  on('bj:skip', ({ on }, room, me) => room.blackjack.skip(me, on !== false));
  on('bj:action', ({ action }, room, me) => room.blackjack.act(me, String(action ?? '')));
  on('bj:insurance', ({ take }, room, me) => room.blackjack.takeInsurance(me, take === true));
  on('slots:spin', ({ bet }, room, me) => room.slots.spin(me, bet));
  on('chips:request', ({ amount }, room, me) => room.requestChips(me, amount));
  on('chat:send', ({ text }, room, me) => room.sendChat(me, text));

  on('host:grant', ({ playerId, amount }, room, me) => room.grant(me, playerId, amount));
  on('host:set', ({ playerId, amount }, room, me) => room.setChips(me, playerId, amount));
  on('host:transfer', ({ playerId }, room, me) => room.transferHost(me, playerId));
  on('host:settings', ({ settings }, room, me) => room.updateSettings(me, settings));
  on('host:reset', (_, room, me) => room.resetBalances(me));
  on('host:request', ({ requestId, approve }, room, me) => room.resolveRequest(me, requestId, approve));
  on('host:kick', ({ playerId }, room, me) => {
    room.kick(me, playerId);
    for (const id of io.sockets.adapter.rooms.get(room.code) ?? []) {
      const other = io.sockets.sockets.get(id);
      if (other && other.data.playerId === playerId) {
        other.data.roomCode = null;
        other.data.playerId = null;
        other.leave(room.code);
        other.emit('kicked');
      }
    }
  });

  socket.on('disconnect', () => leave(false));
});

server.listen(PORT, () => {
  console.log(`The Back Room is open on http://localhost:${PORT}`);
});
