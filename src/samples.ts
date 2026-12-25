/**
 * Klavieraufnahmen: Salamander Grand Piano V3 von Alexander Holm, CC BY 3.0
 * (Details und Bearbeitungen: public/samples/klavier/LIZENZ.txt).
 *
 * Aufgenommen ist jede kleine Terz (C, Dis, Fis, A). Jede Taste spielt die
 * nächstgelegene Aufnahme, höchstens einen Halbton höher oder tiefer.
 * `cents` gleicht die Stimmung des Flügels (leicht gespreizt) auf exakt
 * gleichstufig mit c' = 261,63 Hz aus; `gain` gleicht die Lautheit an.
 */

export interface PianoSample {
  /** Dateiname ohne Endung */
  file: string;
  /** Taste, auf der die Aufnahme liegt */
  midi: number;
  /** gemessene Abweichung der Aufnahme von gleichstufig (Cent) */
  cents: number;
  /** Lautstärke-Ausgleich */
  gain: number;
}

export const PIANO_SAMPLES: readonly PianoSample[] = [
  { file: 'C4', midi: 60, cents: 0.9, gain: 0.97 },
  { file: 'Ds4', midi: 63, cents: 1.4, gain: 1.27 },
  { file: 'Fs4', midi: 66, cents: -3.7, gain: 0.95 },
  { file: 'A4', midi: 69, cents: 0.2, gain: 1.01 },
  { file: 'C5', midi: 72, cents: 4.4, gain: 1.13 },
  { file: 'Ds5', midi: 75, cents: 2.2, gain: 0.96 },
  { file: 'Fs5', midi: 78, cents: 5.0, gain: 1.01 },
  { file: 'A5', midi: 81, cents: 7.7, gain: 1.18 },
  { file: 'C6', midi: 84, cents: 6.0, gain: 1.5 },
];

export const SAMPLE_FOLDER = 'samples/klavier/';

export interface SampleChoice {
  sample: PianoSample;
  /** Abspielgeschwindigkeit (Tonhöhenverschiebung samt Stimmungsausgleich) */
  rate: number;
}

/** Aufnahme und Abspielgeschwindigkeit für eine Taste */
export function sampleFor(midi: number): SampleChoice {
  let sample = PIANO_SAMPLES[0];
  for (const s of PIANO_SAMPLES) {
    if (Math.abs(s.midi - midi) < Math.abs(sample.midi - midi)) sample = s;
  }
  const rate = Math.pow(2, (midi - sample.midi) / 12 - sample.cents / 1200);
  return { sample, rate };
}
