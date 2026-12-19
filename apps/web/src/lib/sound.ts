import { app } from './stores/app.svelte';

// Synthesized, Lichess-style short sounds (no audio assets needed).
let ctx: AudioContext | null = null;
const ac = () => (ctx ??= new AudioContext());

function click(t: number, freq: number, gain: number, dur = 0.05) {
  const c = ac();
  const len = Math.floor(c.sampleRate * dur);
  const buf = c.createBuffer(1, len, c.sampleRate);
  const d = buf.getChannelData(0);
  for (let i = 0; i < len; i++) d[i] = (Math.random() * 2 - 1) * (1 - i / len) ** 4;
  const src = c.createBufferSource();
  src.buffer = buf;
  const f = c.createBiquadFilter();
  f.type = 'bandpass';
  f.frequency.value = freq;
  f.Q.value = 1.2;
  const g = c.createGain();
  g.gain.value = gain;
  src.connect(f).connect(g).connect(c.destination);
  src.start(c.currentTime + t);
}

function tone(
  t: number,
  freq: number,
  dur: number,
  gain = 0.12,
  type: OscillatorType = 'sine',
  slideTo?: number,
) {
  const c = ac();
  const o = c.createOscillator();
  const g = c.createGain();
  o.type = type;
  o.frequency.setValueAtTime(freq, c.currentTime + t);
  if (slideTo) o.frequency.exponentialRampToValueAtTime(slideTo, c.currentTime + t + dur);
  g.gain.setValueAtTime(gain, c.currentTime + t);
  g.gain.exponentialRampToValueAtTime(0.0001, c.currentTime + t + dur);
  o.connect(g).connect(c.destination);
  o.start(c.currentTime + t);
  o.stop(c.currentTime + t + dur);
}

export type Sound = 'move' | 'capture' | 'check' | 'castle' | 'blunder' | 'success' | 'error';

export function play(s: Sound) {
  if (app.settings && !app.settings.sound) return;
  try {
    if (s === 'move') click(0, 1500, 1.4);
    else if (s === 'capture') {
      click(0, 700, 2.2, 0.07);
      click(0.015, 1800, 0.8);
    } else if (s === 'castle') {
      click(0, 1400, 1.2);
      click(0.09, 1300, 1.2);
    } else if (s === 'check') {
      click(0, 1500, 1.2);
      tone(0.02, 880, 0.18, 0.08, 'triangle');
    } else if (s === 'blunder') {
      click(0, 900, 1.2);
      tone(0.03, 330, 0.35, 0.1, 'sawtooth', 160);
    } else if (s === 'success') {
      for (const [i, f] of [523, 659, 784].entries()) tone(i * 0.09, f, 0.22, 0.1, 'triangle');
    } else if (s === 'error') tone(0, 180, 0.25, 0.12, 'square', 140);
  } catch {
    /* audio unavailable (e.g. headless): ignore */
  }
}

/** Picks the right sound for a SAN move. */
export const sanSound = (san: string): Sound =>
  san.includes('+') || san.includes('#')
    ? 'check'
    : san.startsWith('O-O')
      ? 'castle'
      : san.includes('x')
        ? 'capture'
        : 'move';
