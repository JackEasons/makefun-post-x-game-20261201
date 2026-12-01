// Star Catcher soundtrack synth.
// Builds the video's audio track from work/events.json (written by
// render-frames.mjs): a chiptune loop whose intensity follows the scenes,
// typing ticks while the agent "writes code", a blip for every catch (pitch
// rising with the combo), a sparkle for golden stars, a buzz for the miss,
// and a resolving chord under the end card. Output: 44.1 kHz mono WAV.

import { readFileSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const here = dirname(fileURLToPath(import.meta.url));
const events = JSON.parse(readFileSync(join(here, '..', 'work', 'events.json'), 'utf8'));

const SR = 44100;
const DUR = events.dur;
const N = Math.floor(SR * DUR);
const mix = new Float32Array(N);

function addSample(t, v) {
  const i = Math.floor(t * SR);
  if (i >= 0 && i < N) mix[i] += v;
}

// One oscillator note with a short attack and exponential decay.
function note(freq, start, dur, { type = 'square', vol = 0.2, glideTo = null } = {}) {
  const n = Math.floor(dur * SR);
  let phase = 0;
  for (let i = 0; i < n; i++) {
    const t = i / SR;
    const f = glideTo ? freq + (glideTo - freq) * (i / n) : freq;
    phase += f / SR;
    let v;
    if (type === 'square') v = phase % 1 < 0.5 ? 1 : -1;
    else if (type === 'triangle') v = 2 * Math.abs(2 * (phase % 1) - 1) - 1;
    else v = Math.sin(2 * Math.PI * phase);
    const env = Math.min(1, t / 0.008) * Math.exp(-t * (type === 'sine' ? 4 : 7));
    addSample(start + t, v * vol * env);
  }
}

// Filtered noise burst (hats, whoosh).
let noiseSeed = 12345;
function noise() {
  noiseSeed = (noiseSeed * 1103515245 + 12345) & 0x7fffffff;
  return noiseSeed / 0x40000000 - 1;
}
function noiseBurst(start, dur, vol, sweepDown = false) {
  const n = Math.floor(dur * SR);
  let lp = 0;
  for (let i = 0; i < n; i++) {
    const t = i / SR;
    const k = sweepDown ? 0.02 + 0.3 * (1 - i / n) : 0.25;
    lp += k * (noise() - lp);
    const env = Math.min(1, t / 0.01) * Math.exp(-t * 9);
    addSample(start + t, lp * vol * env * 2.2);
  }
}

// ---- music ----
// 132 BPM, 16th-note arpeggio over Am - F - C - G. Intensity by scene:
// hook = sparse arp, terminal = arp + bass, gameplay = full loop.
const BPM = 132;
const STEP = 60 / BPM / 4; // 16th note
const CHORDS = [
  [220.0, 261.63, 329.63, 440.0], // Am
  [174.61, 220.0, 261.63, 349.23], // F
  [261.63, 329.63, 392.0, 523.25], // C
  [196.0, 246.94, 293.66, 392.0], // G
];
const ARP = [0, 1, 2, 3, 2, 1, 2, 3, 0, 1, 2, 3, 2, 3, 2, 1];

function intensityAt(t) {
  if (t < 3.6) return 0.45;
  if (t < 14.6) return 0.7;
  if (t < events.card) return 1.0;
  return 0.0; // end card: chord only
}

for (let stepIdx = 0; stepIdx * STEP < DUR; stepIdx++) {
  const t = stepIdx * STEP;
  const inten = intensityAt(t);
  if (inten === 0) continue;
  const bar = Math.floor(stepIdx / 16);
  const chord = CHORDS[bar % 4];
  const s16 = stepIdx % 16;
  // Arpeggio (skip some notes when intensity is low).
  if (inten > 0.5 || s16 % 2 === 0) {
    note(chord[ARP[s16]] * 2, t, STEP * 1.8, { type: 'square', vol: 0.11 * inten });
  }
  // Bass on beats.
  if (s16 % 4 === 0 && inten > 0.55) {
    note(chord[0] / 2, t, STEP * 3.4, { type: 'triangle', vol: 0.22 * inten });
  }
  // Hats on offbeats.
  if (s16 % 4 === 2 && inten > 0.8) noiseBurst(t, 0.05, 0.05);
}

// ---- scene sounds ----
// Typing ticks while code lines appear.
for (const lt of events.lineTimes) {
  for (let k = 0; k < 3; k++) noiseBurst(lt + k * 0.045, 0.02, 0.035);
}
// Whoosh into gameplay.
noiseBurst(events.running - 0.25, 0.5, 0.16, true);
// Catches: pitch climbs with combo.
for (const c of events.catches) {
  const base = 660 * Math.pow(2, Math.min(c.combo, 16) / 12);
  note(base, c.t, 0.14, { type: 'square', vol: 0.16, glideTo: base * 1.5 });
  if (c.gold) {
    note(1318.5, c.t + 0.05, 0.2, { type: 'sine', vol: 0.2 });
    note(1760, c.t + 0.11, 0.26, { type: 'sine', vol: 0.18 });
    note(2637, c.t + 0.17, 0.3, { type: 'sine', vol: 0.12 });
  }
}
// Miss: descending buzz.
for (const mt of events.misses) {
  note(220, mt, 0.32, { type: 'square', vol: 0.16, glideTo: 82 });
}
// End card: warm resolving chord (C major add9), fading out.
for (const f of [261.63, 329.63, 392.0, 587.33]) {
  note(f, events.card + 0.15, DUR - events.card - 0.3, { type: 'sine', vol: 0.1 });
}

// ---- master: soft clip + fade tail, write WAV ----
const out = Buffer.alloc(44 + N * 2);
out.write('RIFF', 0);
out.writeUInt32LE(36 + N * 2, 4);
out.write('WAVE', 8);
out.write('fmt ', 12);
out.writeUInt32LE(16, 16);
out.writeUInt16LE(1, 20); // PCM
out.writeUInt16LE(1, 22); // mono
out.writeUInt32LE(SR, 24);
out.writeUInt32LE(SR * 2, 28);
out.writeUInt16LE(2, 32);
out.writeUInt16LE(16, 34);
out.write('data', 36);
out.writeUInt32LE(N * 2, 40);
for (let i = 0; i < N; i++) {
  const fade = i > N - SR * 0.4 ? (N - i) / (SR * 0.4) : 1;
  const v = Math.tanh(mix[i] * 1.4) * 0.85 * fade;
  out.writeInt16LE(Math.round(v * 32767), 44 + i * 2);
}
writeFileSync(join(here, '..', 'work', 'audio.wav'), out);
console.log(`audio.wav written: ${DUR}s, ${events.catches.length} catches, ${events.misses.length} misses`);
