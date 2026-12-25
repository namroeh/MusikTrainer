import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { frequencyFromMidi } from '../src/pitch';
import { PIANO_SAMPLES, SAMPLE_FOLDER, sampleFor } from '../src/samples';

const folder = `public/${SAMPLE_FOLDER}`;

describe('Flügel-Aufnahmen', () => {
  it('jede Taste c\' bis c\'\'\' hat eine Aufnahme höchstens einen Halbton entfernt', () => {
    for (let midi = 60; midi <= 84; midi++) {
      const { sample, rate } = sampleFor(midi);
      expect(Math.abs(sample.midi - midi)).toBeLessThanOrEqual(1);
      expect(rate).toBeGreaterThan(Math.pow(2, -1.1 / 12));
      expect(rate).toBeLessThan(Math.pow(2, 1.1 / 12));
    }
  });

  it('nach dem Stimmungsausgleich klingt jede Taste exakt gleichstufig (c\' = 261,63 Hz)', () => {
    for (let midi = 60; midi <= 84; midi++) {
      const { sample, rate } = sampleFor(midi);
      // tatsächliche Tonhöhe der Aufnahme (gemessen) × Abspielgeschwindigkeit
      const recorded = frequencyFromMidi(sample.midi) * Math.pow(2, sample.cents / 1200);
      expect(recorded * rate).toBeCloseTo(frequencyFromMidi(midi), 6);
    }
  });

  it('Dateien vorhanden: WAV, mono, 32 kHz, 3 s, beginnt und endet still', () => {
    for (const s of PIANO_SAMPLES) {
      const b = readFileSync(`${folder}${s.file}.wav`);
      expect(b.toString('ascii', 0, 4)).toBe('RIFF');
      expect(b.toString('ascii', 8, 12)).toBe('WAVE');
      expect(b.readUInt16LE(22)).toBe(1); // mono
      expect(b.readUInt32LE(24)).toBe(32000);
      expect(b.readUInt16LE(34)).toBe(16);
      const samples = (b.length - 44) / 2;
      expect(samples / 32000).toBeCloseTo(3, 2);
      expect(Math.abs(b.readInt16LE(44))).toBeLessThan(200);
      expect(b.readInt16LE(b.length - 2)).toBe(0);
    }
  });

  it('Lizenz und Namensnennung liegen bei den Aufnahmen', () => {
    const text = readFileSync(`${folder}LIZENZ.txt`, 'utf8');
    expect(text).toContain('Alexander Holm');
    expect(text).toContain('CC BY 3.0');
    expect(readFileSync(`${folder}CC-BY-3.0.txt`, 'utf8')).toContain('Attribution 3.0 Unported');
  });
});
