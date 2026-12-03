// Synthesized sound for the table — no audio files. Everything runs through a
// small mixing desk: per-sound stereo placement (taken from where the thing is
// on screen), a shared room reverb, and a compressor on the master bus.
// Chips are modal "clacks", the ball is a continuous filtered roll driven by
// its real speed, plus fret ticks, deflector hits, the wheel's own bearing hum
// and the dealer's bell. No background noise bed: just the odd distant chip.

const STORE = 'roulette:muted';
const MASTER = 0.85;

let ctx = null;
let master = null;
let verbIn = null;
let white = null;
let pink = null;
let brown = null;
let muted = localStorage.getItem(STORE) === '1';
let roll = null;
let rotorHum = null;
let room = null;

const clamp = (v, a, b) => Math.max(a, Math.min(b, v));
const rand = (a, b) => a + Math.random() * (b - a);

function makeNoise(seconds, kind) {
  const len = Math.floor(ctx.sampleRate * seconds);
  const buf = ctx.createBuffer(1, len, ctx.sampleRate);
  const d = buf.getChannelData(0);
  let b0 = 0;
  let b1 = 0;
  let b2 = 0;
  let last = 0;
  for (let i = 0; i < len; i++) {
    const w = Math.random() * 2 - 1;
    if (kind === 'pink') {
      b0 = 0.99765 * b0 + w * 0.099046;
      b1 = 0.963 * b1 + w * 0.2965164;
      b2 = 0.57 * b2 + w * 1.0526913;
      d[i] = (b0 + b1 + b2 + w * 0.1848) * 0.2;
    } else if (kind === 'brown') {
      last = (last + 0.02 * w) / 1.02;
      d[i] = last * 3.5;
    } else {
      d[i] = w;
    }
  }
  return buf;
}

/** A small, warm room: early reflections then a darkening tail. */
function makeImpulse(seconds = 2.2) {
  const rate = ctx.sampleRate;
  const len = Math.floor(rate * seconds);
  const buf = ctx.createBuffer(2, len, rate);
  for (let ch = 0; ch < 2; ch++) {
    const d = buf.getChannelData(ch);
    let lp = 0;
    for (let i = 0; i < len; i++) {
      const t = i / len;
      const n = Math.random() * 2 - 1;
      // the tail loses its highs as it decays
      const k = 0.65 - t * 0.5;
      lp = lp + (n - lp) * k;
      d[i] = lp * (1 - t) ** 2.6 * 0.55;
    }
    for (let r = 0; r < 14; r++) {
      const at = Math.floor(rate * rand(0.006, 0.075));
      d[at] += (Math.random() > 0.5 ? 1 : -1) * rand(0.25, 0.7) * (1 - at / (rate * 0.09));
    }
  }
  return buf;
}

function audio() {
  if (!ctx) {
    const AC = window.AudioContext || window.webkitAudioContext;
    if (!AC) return null;
    ctx = new AC({ latencyHint: 'interactive' });
    const comp = ctx.createDynamicsCompressor();
    comp.threshold.value = -16;
    comp.knee.value = 10;
    comp.ratio.value = 3.5;
    comp.attack.value = 0.003;
    comp.release.value = 0.22;
    master = ctx.createGain();
    master.gain.value = muted ? 0 : MASTER;
    master.connect(comp).connect(ctx.destination);
    const verb = ctx.createConvolver();
    verb.buffer = makeImpulse(2.3);
    const verbTone = ctx.createBiquadFilter();
    verbTone.type = 'lowpass';
    verbTone.frequency.value = 5200;
    verbIn = ctx.createGain();
    verbIn.gain.value = 0.85;
    verbIn.connect(verb).connect(verbTone).connect(master);
    white = makeNoise(2, 'white');
    pink = makeNoise(4, 'pink');
    brown = makeNoise(4, 'brown');
  }
  if (ctx.state === 'suspended' && !muted) ctx.resume();
  return ctx;
}

// Browsers only allow audio after a gesture; the room sounds start then too.
function unlock() {
  if (!audio()) return;
  startRoom();
  window.removeEventListener('pointerdown', unlock);
  window.removeEventListener('keydown', unlock);
  window.removeEventListener('touchend', unlock);
}
window.addEventListener('pointerdown', unlock);
window.addEventListener('keydown', unlock);
window.addEventListener('touchend', unlock);

const live = () => ctx && !muted && ctx.state === 'running';

/** Input node for one sound: placed at `pan`, with `wet` sent to the room. */
function bus(pan = 0, wet = 0.15, gain = 1) {
  const input = ctx.createGain();
  input.gain.value = gain;
  let node = input;
  if (ctx.createStereoPanner) {
    const p = ctx.createStereoPanner();
    p.pan.value = clamp(pan, -1, 1);
    input.connect(p);
    node = p;
  }
  node.connect(master);
  if (wet > 0) {
    const s = ctx.createGain();
    s.gain.value = wet;
    node.connect(s).connect(verbIn);
  }
  return input;
}

function env(param, t, peak, attack, decay, floor = 0.0001) {
  param.setValueAtTime(floor, t);
  param.exponentialRampToValueAtTime(peak, t + attack);
  param.exponentialRampToValueAtTime(floor, t + attack + decay);
}

function osc(dest, t, freq, dur, { type = 'sine', gain = 0.2, attack = 0.002, glide = null } = {}) {
  const o = ctx.createOscillator();
  o.type = type;
  o.frequency.setValueAtTime(freq, t);
  if (glide) o.frequency.exponentialRampToValueAtTime(glide, t + dur);
  const g = ctx.createGain();
  env(g.gain, t, gain, attack, dur);
  o.connect(g).connect(dest);
  o.start(t);
  o.stop(t + attack + dur + 0.05);
}

function burst(dest, t, dur, { buffer = white, type = 'bandpass', freq = 3000, q = 1, gain = 0.3, attack = 0.001, sweep = null } = {}) {
  const src = ctx.createBufferSource();
  src.buffer = buffer;
  const f = ctx.createBiquadFilter();
  f.type = type;
  f.frequency.setValueAtTime(freq, t);
  if (sweep) f.frequency.exponentialRampToValueAtTime(sweep, t + dur);
  f.Q.value = q;
  const g = ctx.createGain();
  env(g.gain, t, gain, attack, dur);
  src.connect(f).connect(g).connect(dest);
  src.start(t, Math.random() * (buffer.duration - dur - 0.1));
  src.stop(t + attack + dur + 0.05);
}

/** Struck clay/ceramic: a handful of inharmonic modes plus a click. */
function clack(dest, t, gain, pitch = 1) {
  const modes = [
    [2860, 0.05, 1],
    [4210, 0.034, 0.6],
    [6180, 0.024, 0.4],
    [7920, 0.016, 0.22],
  ];
  for (const [f, d, a] of modes) osc(dest, t, f * pitch * rand(0.97, 1.03), d, { gain: gain * a * 0.5, attack: 0.0008 });
  burst(dest, t, 0.012, { type: 'highpass', freq: 2600, q: 0.7, gain: gain * 0.9 });
}

// ------------------------------------------------------------------ room

/** No noise bed: just, now and then, chips at another table. */
function startRoom() {
  if (room || !ctx) return;
  room = {};
  const far = () => {
    if (live()) {
      const t = ctx.currentTime;
      const b = bus(rand(-0.8, 0.8), 0.9, 0.12);
      const n = Math.random() > 0.6 ? 3 : 1;
      for (let i = 0; i < n; i++) clack(b, t + i * rand(0.05, 0.12), 0.5, rand(0.85, 1.05));
    }
    room.timer = setTimeout(far, rand(2200, 6500));
  };
  room.timer = setTimeout(far, 3000);
}

// ------------------------------------------------------------------ wheel bearing

/** A low, slightly lumpy mechanical hum: the rotor turning on its spindle. */
function ensureRotor() {
  if (rotorHum) return rotorHum;
  const t = ctx.currentTime;
  const o = ctx.createOscillator();
  o.type = 'sawtooth';
  o.frequency.value = 40;
  const o2 = ctx.createOscillator();
  o2.type = 'triangle';
  o2.frequency.value = 81;
  const o2g = ctx.createGain();
  o2g.gain.value = 0.5;
  const lp = ctx.createBiquadFilter();
  lp.type = 'lowpass';
  lp.frequency.value = 240;
  lp.Q.value = 0.8;
  // a soft pulse once per pocket-group as the rotor goes round
  const am = ctx.createGain();
  am.gain.value = 1;
  const lfo = ctx.createOscillator();
  lfo.frequency.value = 2;
  const lfoAmt = ctx.createGain();
  lfoAmt.gain.value = 0.35;
  lfo.connect(lfoAmt).connect(am.gain);
  const g = ctx.createGain();
  g.gain.value = 0;
  const pan = ctx.createStereoPanner ? ctx.createStereoPanner() : ctx.createGain();
  o.connect(lp);
  o2.connect(o2g).connect(lp);
  lp.connect(am).connect(g).connect(pan);
  pan.connect(master);
  const send = ctx.createGain();
  send.gain.value = 0.08;
  pan.connect(send).connect(verbIn);
  o.start(t);
  o2.start(t);
  lfo.start(t);
  rotorHum = { o, o2, lfo, g, pan };
  return rotorHum;
}

// ------------------------------------------------------------------ ball roll

function ensureRoll() {
  if (roll) return roll;
  const t = ctx.currentTime;
  const src = ctx.createBufferSource();
  src.buffer = brown;
  src.loop = true;
  const bp = ctx.createBiquadFilter();
  bp.type = 'bandpass';
  bp.frequency.value = 300;
  bp.Q.value = 1.4;
  const g = ctx.createGain();
  g.gain.value = 0;
  const hissSrc = ctx.createBufferSource();
  hissSrc.buffer = white;
  hissSrc.loop = true;
  const hp = ctx.createBiquadFilter();
  hp.type = 'bandpass';
  hp.frequency.value = 3200;
  hp.Q.value = 0.8;
  const hg = ctx.createGain();
  hg.gain.value = 0;
  const pan = ctx.createStereoPanner ? ctx.createStereoPanner() : ctx.createGain();
  // the ball's own rhythm as it circles the bowl
  const lfo = ctx.createOscillator();
  lfo.frequency.value = 2;
  const depth = ctx.createGain();
  depth.gain.value = 0;
  lfo.connect(depth).connect(g.gain);
  src.connect(bp).connect(g).connect(pan);
  hissSrc.connect(hp).connect(hg).connect(pan);
  pan.connect(master);
  const send = ctx.createGain();
  send.gain.value = 0.12;
  pan.connect(send).connect(verbIn);
  src.start(t);
  hissSrc.start(t);
  lfo.start(t);
  roll = { bp, g, hp, hg, pan, lfo, depth };
  return roll;
}

// ------------------------------------------------------------------ API

export const sound = {
  get muted() {
    return muted;
  },

  setMuted(m) {
    muted = m;
    localStorage.setItem(STORE, m ? '1' : '0');
    const c = audio();
    if (!c) return;
    master.gain.setTargetAtTime(m ? 0 : MASTER, c.currentTime, 0.05);
    if (m) setTimeout(() => muted && c.suspend(), 200);
    else {
      c.resume();
      startRoom();
    }
  },

  /** A chip landing (soft: someone else's, or far away). */
  chip(soft = false, pan = 0) {
    if (!live()) return;
    const t = ctx.currentTime + (soft ? rand(0, 0.015) : 0);
    const b = bus(pan, 0.12);
    const g = soft ? 0.22 : 0.42;
    clack(b, t, g, rand(0.94, 1.06));
    clack(b, t + rand(0.03, 0.06), g * 0.4, rand(0.95, 1.05));
  },

  /** Chips slid back off the felt. */
  remove(pan = 0) {
    if (!live()) return;
    const t = ctx.currentTime;
    const b = bus(pan, 0.1);
    burst(b, t, 0.16, { freq: 2200, q: 1.2, gain: 0.12, attack: 0.03, sweep: 3400 });
    clack(b, t + 0.12, 0.2, 1.08);
  },

  /** The chip tray rising back into place. */
  trayUp() {
    if (!live()) return;
    const t = ctx.currentTime + 0.3;
    const b = bus(0, 0.1);
    for (let i = 0; i < 8; i++) clack(b, t + i * 0.06, 0.1 + i * 0.008, 0.9 + i * 0.03);
  },

  /** Countdown pip for the last seconds of betting: woodblock, brighter at the end. */
  countdown(secs) {
    if (!live()) return;
    const t = ctx.currentTime;
    const final = secs <= 3;
    const f = final ? 1250 : 940;
    const b = bus(0, 0.25);
    osc(b, t, f, 0.08, { gain: final ? 0.3 : 0.2 });
    osc(b, t, f * 2.76, 0.035, { gain: 0.06 });
    burst(b, t, 0.02, { freq: f * 1.6, q: 3, gain: 0.12 });
    if (final) osc(b, t, 62, 0.18, { gain: 0.35, glide: 45 });
  },

  /** The ball skittering over the frets. */
  tick(intensity = 0.5, pan = 0) {
    if (!live()) return;
    const t = ctx.currentTime;
    const b = bus(pan, 0.08);
    const g = 0.05 + 0.16 * clamp(intensity, 0, 1);
    osc(b, t, rand(3000, 3300), 0.014, { gain: g });
    osc(b, t, rand(5000, 5500), 0.01, { gain: g * 0.5 });
    burst(b, t, 0.006, { type: 'highpass', freq: 4200, q: 0.7, gain: g * 0.8 });
  },

  /** The ball striking a deflector, fret or the number ring. */
  hop(strength = 0.5, pan = 0) {
    if (!live()) return;
    const t = ctx.currentTime;
    const b = bus(pan, 0.15);
    const g = 0.08 + 0.32 * clamp(strength, 0, 1);
    for (const [f, d, a] of [
      [2050, 0.04, 1],
      [3650, 0.03, 0.6],
      [5400, 0.02, 0.35],
      [8100, 0.012, 0.2],
    ]) {
      osc(b, t, f * rand(0.96, 1.04), d, { gain: g * a * 0.45, attack: 0.0006 });
    }
    osc(b, t, 330, 0.06, { gain: g * 0.5, glide: 240 });
    burst(b, t, 0.01, { type: 'highpass', freq: 3000, q: 0.7, gain: g * 0.7 });
  },

  /** Ball settles into its pocket. */
  drop(pan = 0) {
    if (!live()) return;
    const t = ctx.currentTime;
    const b = bus(pan, 0.2);
    [0, 0.07, 0.12, 0.155].forEach((dt, i) => {
      const g = 0.28 * 0.55 ** i;
      osc(b, t + dt, 2400 * rand(0.97, 1.03), 0.03, { gain: g });
      osc(b, t + dt, 280, 0.07, { gain: g * 0.9, glide: 200 });
    });
  },

  /**
   * Continuous ball roll, updated every few frames.
   * `speed` in m/s, `zone`: track | apron | frets | pocket.
   */
  ball(speed, pan = 0, zone = 'pocket') {
    if (!live()) {
      if (roll && ctx) roll.g.gain.setTargetAtTime(0, ctx.currentTime, 0.05);
      return;
    }
    const level = zone === 'pocket' ? 0 : clamp(speed / 3.6, 0, 1);
    if (!roll && level < 0.02) return;
    const r = ensureRoll();
    const t = ctx.currentTime;
    const amp = zone === 'track' ? 0.5 : zone === 'apron' ? 0.4 : 0.22;
    r.g.gain.setTargetAtTime(level ** 1.2 * amp, t, 0.06);
    r.depth.gain.setTargetAtTime(level * amp * 0.25, t, 0.1);
    r.bp.frequency.setTargetAtTime(160 + level * 620, t, 0.08);
    r.hg.gain.setTargetAtTime(level ** 2 * (zone === 'track' ? 0.05 : 0.03), t, 0.08);
    r.hp.frequency.setTargetAtTime(2200 + level * 2600, t, 0.08);
    r.lfo.frequency.setTargetAtTime(clamp(speed / 2.3, 0.3, 12), t, 0.1);
    if (r.pan.pan) r.pan.pan.setTargetAtTime(clamp(pan, -1, 1), t, 0.08);
  },

  /** The dealer sets the wheel going: a hand on the turret and the spindle taking up. */
  wheelStart(pan = 0) {
    if (!live()) return;
    const t = ctx.currentTime;
    const b = bus(pan, 0.12, 0.8);
    // dull knock of the hand on the turret, with a little brass ring in it
    osc(b, t, 150, 0.16, { type: 'triangle', gain: 0.18, glide: 80 });
    burst(b, t, 0.035, { type: 'bandpass', freq: 1800, q: 3, gain: 0.045 });
    osc(b, t + 0.004, 1240, 0.25, { gain: 0.01 });
    // the spindle taking the weight: a few faint metallic ticks, closing up
    let at = 0.07;
    for (let i = 0; i < 6; i++) {
      const k = 1 - i / 8;
      osc(b, t + at, rand(3600, 4400), 0.012, { gain: 0.016 * k, attack: 0.0006 });
      burst(b, t + at, 0.008, { type: 'highpass', freq: 3000, q: 0.7, gain: 0.02 * k });
      at += 0.075 * (1 - i * 0.1);
    }
  },

  /** The rotor's hum, updated every few frames from its speed in rad/s (silent when idling). */
  rotor(speed, pan = 0) {
    const level = clamp((speed - 0.35) / 1.55, 0, 1);
    if (!live()) {
      if (rotorHum && ctx) rotorHum.g.gain.setTargetAtTime(0, ctx.currentTime, 0.05);
      return;
    }
    if (!rotorHum && level < 0.02) return;
    const r = ensureRotor();
    const t = ctx.currentTime;
    const f = 30 + level * 26;
    r.g.gain.setTargetAtTime(level ** 1.5 * 0.032, t, 0.15);
    r.o.frequency.setTargetAtTime(f, t, 0.2);
    r.o2.frequency.setTargetAtTime(f * 2.015, t, 0.2);
    r.lfo.frequency.setTargetAtTime(Math.max(0.2, (speed / (Math.PI * 2)) * 8), t, 0.2);
    if (r.pan.pan) r.pan.pan.setTargetAtTime(clamp(pan, -1, 1), t, 0.1);
    // now and then the bearing gives a tiny tick
    if (Math.random() < level * 0.16) {
      const b = bus(pan, 0.1, 1);
      osc(b, t, rand(2800, 4200), 0.01, { gain: 0.006 + level * 0.006, attack: 0.0006 });
    }
  },

  /** "No more bets": a brass bell, struck twice. */
  bell() {
    if (!live()) return;
    const t = ctx.currentTime;
    const b = bus(0, 0.45);
    for (const [at, g] of [
      [0, 0.32],
      [0.17, 0.22],
    ]) {
      const f = 1318;
      for (const [r, d, a] of [
        [1, 1.6, 1],
        [2.32, 0.9, 0.45],
        [4.25, 0.5, 0.25],
        [6.63, 0.3, 0.12],
      ]) {
        osc(b, t + at, f * r, d, { gain: g * a * 0.5, attack: 0.002 });
      }
      osc(b, t + at, 659, 1.1, { gain: g * 0.18 });
    }
  },

  /** The number is in: a low hit with a bright shimmer over it. */
  reveal() {
    if (!live()) return;
    const t = ctx.currentTime;
    const b = bus(0, 0.5);
    osc(b, t, 98, 0.7, { gain: 0.38, glide: 62 });
    burst(b, t, 0.45, { buffer: pink, type: 'lowpass', freq: 700, q: 0.7, gain: 0.22, attack: 0.004 });
    [1568, 2093, 3136].forEach((f, i) => osc(b, t + 0.05 + i * 0.05, f, 0.9, { gain: 0.045 }));
  },

  /** The glass marker set down on the winning number. */
  marker(pan = 0) {
    if (!live()) return;
    const t = ctx.currentTime;
    const b = bus(pan, 0.3);
    osc(b, t, 170, 0.14, { gain: 0.45, glide: 90 });
    burst(b, t, 0.03, { type: 'lowpass', freq: 1400, q: 0.7, gain: 0.3 });
    for (const [f, a] of [
      [2637, 1],
      [3951, 0.6],
      [5274, 0.35],
    ]) {
      osc(b, t + 0.004, f, 0.4, { gain: 0.05 * a });
    }
  },

  /** Losing chips raked off the felt. */
  sweep(pan = 0) {
    if (!live()) return;
    const t = ctx.currentTime;
    const b = bus(pan, 0.15);
    burst(b, t, 0.55, { buffer: pink, freq: 900, q: 0.9, gain: 0.2, attack: 0.08, sweep: 2600 });
    for (let i = 0; i < 6; i++) clack(b, t + 0.08 + i * rand(0.05, 0.09), 0.12, rand(0.9, 1.1));
  },

  /** Winner: a bright chime, plus a shower of chips and a cheer for a big one. */
  win(big = false) {
    if (!live()) return;
    const t = ctx.currentTime;
    const b = bus(0, 0.4);
    const notes = big ? [1047, 1319, 1568, 2093, 2637, 3136] : [1047, 1319, 1568, 2093];
    notes.forEach((f, i) => {
      const at = t + i * 0.085;
      // simple FM bell
      const car = ctx.createOscillator();
      const mod = ctx.createOscillator();
      const mg = ctx.createGain();
      car.frequency.value = f;
      mod.frequency.value = f * 3.5;
      mg.gain.setValueAtTime(f * 1.2, at);
      mg.gain.exponentialRampToValueAtTime(1, at + 0.6);
      mod.connect(mg).connect(car.frequency);
      const g = ctx.createGain();
      env(g.gain, at, 0.12, 0.004, 1.1);
      car.connect(g).connect(b);
      car.start(at);
      mod.start(at);
      car.stop(at + 1.2);
      mod.stop(at + 1.2);
    });
    if (big) {
      const c = bus(0, 0.35);
      for (let i = 0; i < 26; i++) clack(c, t + 0.2 + Math.random() * 1.4, rand(0.06, 0.16), rand(0.85, 1.15));
      // crowd: a swell of voices and claps
      burst(c, t + 0.1, 2.2, { buffer: pink, freq: 1100, q: 0.6, gain: 0.16, attack: 0.35 });
      for (let i = 0; i < 55; i++) burst(c, t + 0.25 + Math.random() * 1.8, 0.012, { type: 'bandpass', freq: rand(1200, 2400), q: 1.2, gain: rand(0.05, 0.14) });
    }
  },

  /** A quiet down-step when your chips go. */
  lose() {
    if (!live()) return;
    const t = ctx.currentTime;
    const b = bus(0, 0.3);
    osc(b, t, 150, 0.25, { gain: 0.22, glide: 75 });
    osc(b, t + 0.02, 330, 0.3, { type: 'triangle', gain: 0.05 });
    osc(b, t + 0.2, 262, 0.45, { type: 'triangle', gain: 0.05 });
  },

  /** Chat / request notification. */
  ping() {
    if (!live()) return;
    const t = ctx.currentTime;
    const b = bus(0.3, 0.25);
    osc(b, t, 1760, 0.22, { gain: 0.07 });
    osc(b, t + 0.09, 2637, 0.3, { gain: 0.06 });
  },
};
