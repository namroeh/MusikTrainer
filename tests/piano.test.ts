import { describe, expect, it } from 'vitest';
import {
  PIANO_NOTE_SECONDS,
  generateRoomImpulse,
  inharmonicity,
  partialFrequency,
  synthesizePianoNote,
} from '../src/piano';
import { frequencyFromMidi } from '../src/pitch';

const SR = 48000;

/** Betrag des Spektrums bei einer Frequenz (Goertzel), über einen Ausschnitt */
function magnitude(x: Float32Array, freq: number, from: number, to: number): number {
  const w = (2 * Math.PI * freq) / SR;
  const coeff = 2 * Math.cos(w);
  let s1 = 0;
  let s2 = 0;
  for (let i = from; i < to; i++) {
    // Hann-Fenster gegen Leckeffekt
    const win = 0.5 - 0.5 * Math.cos((2 * Math.PI * (i - from)) / (to - from));
    const s0 = x[i] * win + coeff * s1 - s2;
    s2 = s1;
    s1 = s0;
  }
  return Math.sqrt(s1 * s1 + s2 * s2 - coeff * s1 * s2);
}

function rms(x: Float32Array, fromSec: number, toSec: number): number {
  let sum = 0;
  const a = Math.round(fromSec * SR);
  const b = Math.round(toSec * SR);
  for (let i = a; i < b; i++) sum += x[i] * x[i];
  return Math.sqrt(sum / (b - a));
}

const notes = new Map<number, Float32Array>();
function note(midi: number): Float32Array {
  if (!notes.has(midi)) notes.set(midi, synthesizePianoNote(midi, SR));
  return notes.get(midi)!;
}

describe('Klaviersynthese', () => {
  it('Länge, Spitzenpegel, Anfang und Ende bei 0', () => {
    for (const midi of [60, 67, 72, 79, 84]) {
      const x = note(midi);
      expect(x.length).toBe(Math.round(PIANO_NOTE_SECONDS * SR));
      let peak = 0;
      for (const v of x) peak = Math.max(peak, Math.abs(v));
      expect(peak).toBeLessThanOrEqual(0.9);
      expect(peak).toBeGreaterThan(0.6);
      expect(x[0]).toBe(0);
      expect(x[x.length - 1]).toBe(0);
    }
  });

  it('kein Knacksen: weicher Einsatz und Ausklang', () => {
    for (const midi of [60, 72, 84]) {
      const x = note(midi);
      // erste 0,5 ms: winzige Schritte
      let jump = 0;
      for (let i = 1; i < 24; i++) jump = Math.max(jump, Math.abs(x[i] - x[i - 1]));
      expect(jump).toBeLessThan(0.05);
      // letzte 10 ms praktisch still
      let tail = 0;
      for (let i = x.length - 480; i < x.length; i++) tail = Math.max(tail, Math.abs(x[i]));
      expect(tail).toBeLessThan(0.02);
    }
  });

  it('Grundton liegt exakt auf der Frequenz der Taste', () => {
    for (const midi of [60, 64, 69, 76, 84]) {
      const x = note(midi);
      const f0 = frequencyFromMidi(midi);
      const from = Math.round(0.1 * SR);
      const to = Math.round(0.6 * SR);
      const on = magnitude(x, f0, from, to);
      const offLow = magnitude(x, f0 * Math.pow(2, -0.5 / 12), from, to);
      const offHigh = magnitude(x, f0 * Math.pow(2, 0.5 / 12), from, to);
      expect(on).toBeGreaterThan(5 * offLow);
      expect(on).toBeGreaterThan(5 * offHigh);
      expect(partialFrequency(midi, 1)).toBeCloseTo(f0, 9);
    }
  });

  it('Obertöne liegen – wie beim echten Klavier – etwas zu hoch (Inharmonizität)', () => {
    expect(inharmonicity(84)).toBeGreaterThan(inharmonicity(60));
    const midi = 60;
    const f0 = frequencyFromMidi(midi);
    const k = 6;
    const expected = partialFrequency(midi, k);
    expect(expected).toBeGreaterThan(k * f0);
    const x = note(midi);
    const from = Math.round(0.05 * SR);
    const to = Math.round(0.85 * SR);
    // Spitze im Spektrum suchen: sie liegt beim inharmonischen Wert, nicht bei 6·f0
    let best = 0;
    let bestF = 0;
    for (let f = k * f0 - 10; f <= k * f0 + 25; f += 0.25) {
      const m = magnitude(x, f, from, to);
      if (m > best) {
        best = m;
        bestF = f;
      }
    }
    expect(Math.abs(bestF - expected)).toBeLessThan(1.5);
    expect(bestF - k * f0).toBeGreaterThan(1);
  });

  it('klingt ab: erst rasch, dann langsam, hohe Teiltöne schneller', () => {
    const x = note(60);
    const early = rms(x, 0.05, 0.15);
    const mid = rms(x, 0.6, 0.7);
    const late = rms(x, 1.6, 1.7);
    expect(mid).toBeLessThan(early * 0.7);
    expect(late).toBeLessThan(mid);
    // zweistufig: Abklingrate (pro Sekunde) ist anfangs größer als später
    const rateEarly = Math.log(early / mid) / 0.55;
    const rateLate = Math.log(mid / late) / 1.0;
    expect(rateLate).toBeLessThan(rateEarly);
    // Klang wird weicher: Anteil des 4. Teiltons sinkt
    const f4 = partialFrequency(60, 4);
    const f1 = partialFrequency(60, 1);
    const n = Math.round(0.2 * SR);
    const a = Math.round(0.05 * SR);
    const b = Math.round(1.2 * SR);
    const ratioEarly = magnitude(x, f4, a, a + n) / magnitude(x, f1, a, a + n);
    const ratioLate = magnitude(x, f4, b, b + n) / magnitude(x, f1, b, b + n);
    expect(ratioLate).toBeLessThan(ratioEarly);
  });

  it('jede Taste klingt bei jedem Start gleich', () => {
    const a = synthesizePianoNote(65, SR, 0.3);
    const b = synthesizePianoNote(65, SR, 0.3);
    expect(Array.from(a)).toEqual(Array.from(b));
  });

  it('alle 25 Tasten sind schnell genug berechnet', () => {
    const start = performance.now();
    for (let midi = 60; midi <= 84; midi++) synthesizePianoNote(midi, SR);
    const ms = performance.now() - start;
    // großzügige Grenze; am Handy läuft das verteilt im Hintergrund
    expect(ms).toBeLessThan(6000);
  });
});

describe('Raumhall', () => {
  it('Stereo, Vorverzögerung, endet bei 0', () => {
    const [l, r] = generateRoomImpulse(SR);
    expect(l.length).toBe(r.length);
    expect(l[0]).toBe(0);
    expect(Math.abs(l[l.length - 1])).toBeLessThan(1e-6);
    // links und rechts verschieden → räumlich
    let diff = 0;
    for (let i = 0; i < l.length; i++) diff += Math.abs(l[i] - r[i]);
    expect(diff).toBeGreaterThan(1);
  });
});
