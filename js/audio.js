// Tiny synthesized sound effects (no audio files needed).
let ctx = null;

export function unlockAudio() {
  if (!ctx) ctx = new (window.AudioContext || window.webkitAudioContext)();
  if (ctx.state === 'suspended') ctx.resume();
}

function noise(duration, { freq = 1200, q = 0.7, gain = 0.6, decay = duration } = {}) {
  if (!ctx) return;
  const len = Math.floor(ctx.sampleRate * duration);
  const buf = ctx.createBuffer(1, len, ctx.sampleRate);
  const d = buf.getChannelData(0);
  for (let i = 0; i < len; i++) d[i] = (Math.random() * 2 - 1) * (1 - i / len) ** 2;
  const src = ctx.createBufferSource(); src.buffer = buf;
  const f = ctx.createBiquadFilter(); f.type = 'lowpass'; f.frequency.value = freq; f.Q.value = q;
  const g = ctx.createGain(); g.gain.setValueAtTime(gain, ctx.currentTime);
  g.gain.exponentialRampToValueAtTime(0.001, ctx.currentTime + decay);
  src.connect(f).connect(g).connect(ctx.destination); src.start();
}

function tone(freq, duration, { type = 'square', gain = 0.15, slide = 0 } = {}) {
  if (!ctx) return;
  const o = ctx.createOscillator(); o.type = type; o.frequency.setValueAtTime(freq, ctx.currentTime);
  if (slide) o.frequency.exponentialRampToValueAtTime(Math.max(20, freq + slide), ctx.currentTime + duration);
  const g = ctx.createGain(); g.gain.setValueAtTime(gain, ctx.currentTime);
  g.gain.exponentialRampToValueAtTime(0.001, ctx.currentTime + duration);
  o.connect(g).connect(ctx.destination); o.start(); o.stop(ctx.currentTime + duration);
}

export const sfx = {
  shot: () => { noise(0.18, { freq: 2500, gain: 0.8 }); tone(140, 0.08, { type: 'sine', gain: 0.4, slide: -80 }); },
  dry: () => tone(900, 0.03, { gain: 0.08 }),
  reload: () => { tone(500, 0.05, { gain: 0.1 }); setTimeout(() => tone(700, 0.05, { gain: 0.1 }), 350); },
  hit: () => tone(1800, 0.05, { type: 'triangle', gain: 0.25 }),
  head: () => { tone(2200, 0.05, { type: 'triangle', gain: 0.3 }); setTimeout(() => tone(2600, 0.06, { type: 'triangle', gain: 0.3 }), 50); },
  kill: () => { tone(1200, 0.08, { gain: 0.2 }); setTimeout(() => tone(1600, 0.12, { gain: 0.2 }), 80); },
  hurt: () => { noise(0.25, { freq: 300, gain: 0.9 }); },
  death: () => tone(300, 0.9, { type: 'sawtooth', gain: 0.2, slide: -250 }),
  spawn: () => { tone(600, 0.08, { gain: 0.12 }); setTimeout(() => tone(900, 0.12, { gain: 0.12 }), 90); },
};
