// Tiny synthesized sound kit (no audio files needed).

let ctx = null;
let master = null;
let noiseBuffer = null;
let muted = localStorage.getItem('roulette:muted') === '1';

function audio() {
  if (!ctx) {
    const AC = window.AudioContext || window.webkitAudioContext;
    if (!AC) return null;
    ctx = new AC();
    master = ctx.createGain();
    master.gain.value = muted ? 0 : 0.55;
    master.connect(ctx.destination);
    noiseBuffer = ctx.createBuffer(1, ctx.sampleRate * 2, ctx.sampleRate);
    const data = noiseBuffer.getChannelData(0);
    for (let i = 0; i < data.length; i++) data[i] = Math.random() * 2 - 1;
  }
  if (ctx.state === 'suspended') ctx.resume();
  return ctx;
}

// Browsers only allow audio after a user gesture.
const unlock = () => audio();
window.addEventListener('pointerdown', unlock, { once: true });
window.addEventListener('keydown', unlock, { once: true });

function noise(t, dur, { freq = 3000, q = 1, gain = 0.5, type = 'bandpass' } = {}) {
  const c = audio();
  if (!c || muted) return;
  const src = c.createBufferSource();
  src.buffer = noiseBuffer;
  const f = c.createBiquadFilter();
  f.type = type;
  f.frequency.value = freq;
  f.Q.value = q;
  const g = c.createGain();
  g.gain.setValueAtTime(gain, t);
  g.gain.exponentialRampToValueAtTime(0.0001, t + dur);
  src.connect(f).connect(g).connect(master);
  src.start(t, Math.random() * 1.5, dur + 0.05);
}

function tone(t, freq, dur, { type = 'sine', gain = 0.2, attack = 0.005 } = {}) {
  const c = audio();
  if (!c || muted) return;
  const o = c.createOscillator();
  o.type = type;
  o.frequency.value = freq;
  const g = c.createGain();
  g.gain.setValueAtTime(0.0001, t);
  g.gain.exponentialRampToValueAtTime(gain, t + attack);
  g.gain.exponentialRampToValueAtTime(0.0001, t + dur);
  o.connect(g).connect(master);
  o.start(t);
  o.stop(t + dur + 0.05);
}

export const sound = {
  get muted() {
    return muted;
  },
  setMuted(v) {
    muted = v;
    localStorage.setItem('roulette:muted', v ? '1' : '0');
    if (master) master.gain.value = v ? 0 : 0.55;
  },

  chip(soft = false) {
    const c = audio();
    if (!c) return;
    const t = c.currentTime;
    const p = 0.9 + Math.random() * 0.25;
    noise(t, 0.035, { freq: 3200 * p, q: 3, gain: soft ? 0.18 : 0.5 });
    noise(t + 0.045, 0.03, { freq: 4200 * p, q: 4, gain: soft ? 0.1 : 0.3 });
    tone(t, 1900 * p, 0.04, { type: 'triangle', gain: soft ? 0.02 : 0.05 });
  },

  remove() {
    const c = audio();
    if (!c) return;
    const t = c.currentTime;
    noise(t, 0.06, { freq: 1800, q: 2, gain: 0.25 });
  },

  tick(intensity = 1) {
    const c = audio();
    if (!c) return;
    noise(c.currentTime, 0.018, { freq: 5200, q: 6, gain: 0.12 + intensity * 0.18 });
  },

  roll(duration) {
    const c = audio();
    if (!c || muted) return;
    const t = c.currentTime;
    const src = c.createBufferSource();
    src.buffer = noiseBuffer;
    src.loop = true;
    const f = c.createBiquadFilter();
    f.type = 'bandpass';
    f.frequency.setValueAtTime(900, t);
    f.frequency.exponentialRampToValueAtTime(380, t + duration);
    f.Q.value = 0.8;
    const g = c.createGain();
    g.gain.setValueAtTime(0.0001, t);
    g.gain.exponentialRampToValueAtTime(0.22, t + 0.25);
    g.gain.setValueAtTime(0.22, t + duration * 0.55);
    g.gain.exponentialRampToValueAtTime(0.0001, t + duration);
    src.connect(f).connect(g).connect(master);
    src.start(t);
    src.stop(t + duration + 0.1);
  },

  win(big = false) {
    const c = audio();
    if (!c) return;
    const t = c.currentTime;
    const notes = big ? [523.25, 659.25, 783.99, 1046.5, 1318.5, 1568] : [659.25, 783.99, 1046.5];
    notes.forEach((f, i) => {
      tone(t + i * 0.09, f, 0.5, { type: 'triangle', gain: 0.16 });
      tone(t + i * 0.09, f * 2, 0.3, { type: 'sine', gain: 0.04 });
    });
    if (big) for (let i = 0; i < 10; i++) noise(t + 0.5 + i * 0.06, 0.04, { freq: 3500 + Math.random() * 1500, q: 3, gain: 0.25 });
  },

  lose() {
    const c = audio();
    if (!c) return;
    const t = c.currentTime;
    tone(t, 220, 0.35, { type: 'sine', gain: 0.08 });
    tone(t + 0.12, 185, 0.45, { type: 'sine', gain: 0.07 });
  },

  ping() {
    const c = audio();
    if (!c) return;
    tone(c.currentTime, 880, 0.25, { gain: 0.08 });
  },

  bell() {
    const c = audio();
    if (!c) return;
    const t = c.currentTime;
    tone(t, 1244.5, 0.9, { type: 'sine', gain: 0.1 });
    tone(t, 2489, 0.6, { type: 'sine', gain: 0.03 });
  },
};
