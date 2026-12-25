/**
 * Klaviersynthese – rechnet einen Klavierton als Abtastwerte aus (keine Audiodateien).
 *
 * Was einen Klavierton ausmacht und hier nachgebildet wird:
 * - Teiltöne mit Inharmonizität: Klaviersaiten sind steif, die Obertöne liegen
 *   etwas höher als ganzzahlige Vielfache (f_k = k·f0·√(1+B·k²), normiert so,
 *   dass der Grundton exakt f0 bleibt).
 * - Hammeranschlag: Obertöne werden nach oben leiser (Filzhammer) und der
 *   Anschlagpunkt bei ~1/8 der Saitenlänge dämpft einzelne Teiltöne.
 * - Drei leicht verstimmte Saiten pro Ton (Chor) → feine Schwebungen.
 * - Zweistufiges Abklingen: zuerst rasch (Sofortklang), dann langsam (Nachklang);
 *   hohe Teiltöne verklingen schneller, der Ton wird dadurch weicher.
 * - Kurzes Hammergeräusch beim Anschlag.
 *
 * Der Ton beginnt und endet exakt bei 0 (kein Knacksen). Das Dämpfen beim
 * Loslassen der Taste übernimmt die Wiedergabe (audio.ts).
 */

import { frequencyFromMidi } from './pitch';

/** Länge eines vorberechneten Tons in Sekunden (längste Haltedauer + Ausklang) */
export const PIANO_NOTE_SECONDS = 2.6;

const MAX_PARTIALS = 28;
const STRIKE_POSITION = 1 / 8.3;
const ATTACK_SECONDS = 0.0025;
const END_FADE_SECONDS = 0.08;

/** reproduzierbarer Zufall (jede Taste klingt bei jedem Start gleich) */
function seeded(seed: number): () => number {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

export interface PartialInfo {
  frequency: number;
  amplitude: number;
}

/** Inharmonizitätskoeffizient: steigt zum Diskant hin an */
export function inharmonicity(midi: number): number {
  return 0.00032 * Math.pow(2, ((midi - 60) / 12) * 0.85);
}

/** Frequenz des k-ten Teiltons (k = 1 ist der Grundton, exakt f0) */
export function partialFrequency(midi: number, k: number): number {
  const f0 = frequencyFromMidi(midi);
  const b = inharmonicity(midi);
  return k * f0 * Math.sqrt((1 + b * k * k) / (1 + b));
}

/** Teiltöne eines Tons mit Anfangslautstärke (vor der Normierung) */
export function pianoPartials(midi: number, sampleRate: number): PartialInfo[] {
  const f0 = frequencyFromMidi(midi);
  const limit = Math.min(10000, sampleRate * 0.45);
  const result: PartialInfo[] = [];
  for (let k = 1; k <= MAX_PARTIALS; k++) {
    const frequency = partialFrequency(midi, k);
    if (frequency > limit) break;
    // Filzhammer: Obertöne werden leiser, bei hohen Tönen stärker
    const hammer = Math.pow(k, -0.95) * Math.exp(-(frequency - f0) / 3800);
    // Anschlagpunkt: Teiltöne nahe Vielfachen von 8,3 werden gedämpft
    const comb = 0.3 + 0.7 * Math.abs(Math.sin(Math.PI * k * STRIKE_POSITION));
    result.push({ frequency, amplitude: hammer * comb });
  }
  return result;
}

/**
 * Addiert einen gedämpften Sinus (zweistufiges Abklingen) in `out`.
 * Phasendrehung statt Math.sin pro Abtastwert – schnell genug fürs Handy.
 */
function addDecayingSine(
  out: Float32Array,
  sampleRate: number,
  frequency: number,
  amplitude: number,
  tauFast: number,
  tauSlow: number,
  fastWeight: number,
): void {
  const w = (2 * Math.PI * frequency) / sampleRate;
  const cw = Math.cos(w);
  const sw = Math.sin(w);
  let c = 1;
  let s = 0; // Phase beginnt bei 0 → Ton startet bei 0
  const df = Math.exp(-1 / (tauFast * sampleRate));
  const ds = Math.exp(-1 / (tauSlow * sampleRate));
  let ef = amplitude * fastWeight;
  let es = amplitude * (1 - fastWeight);
  const floor = amplitude * 1e-5;
  for (let i = 0; i < out.length; i++) {
    out[i] += (ef + es) * s;
    const nc = c * cw - s * sw;
    s = s * cw + c * sw;
    c = nc;
    ef *= df;
    es *= ds;
    if ((i & 1023) === 1023) {
      // Rundungsfehler der Drehung ausgleichen
      const norm = 1 / Math.sqrt(c * c + s * s);
      c *= norm;
      s *= norm;
      if (ef + es < floor) break;
    }
  }
}

/** Kurzes, gefiltertes Rauschen: das „Klopfen" des Hammers */
function addHammerNoise(out: Float32Array, sampleRate: number, f0: number, level: number, rng: () => number): void {
  const length = Math.min(out.length, Math.round(0.04 * sampleRate));
  // einfache Filter: Hochpass ~250 Hz, Tiefpass abhängig von der Tonhöhe
  const hpCoef = Math.exp((-2 * Math.PI * 250) / sampleRate);
  const lpFreq = Math.min(6000, Math.max(1200, f0 * 4));
  const lpCoef = Math.exp((-2 * Math.PI * lpFreq) / sampleRate);
  let hpPrevIn = 0;
  let hpPrevOut = 0;
  let lp = 0;
  for (let i = 0; i < length; i++) {
    const t = i / sampleRate;
    const env = (1 - Math.exp(-t / 0.0007)) * Math.exp(-t / 0.007);
    const x = rng() * 2 - 1;
    const hp = hpCoef * (hpPrevOut + x - hpPrevIn);
    hpPrevIn = x;
    hpPrevOut = hp;
    lp = lpCoef * lp + (1 - lpCoef) * hp;
    out[i] += lp * env * level;
  }
}

/** Rechnet einen Klavierton (mono) aus. Ergebnis: Spitzenwert 0,9, Anfang und Ende bei 0. */
export function synthesizePianoNote(
  midi: number,
  sampleRate: number,
  seconds: number = PIANO_NOTE_SECONDS,
): Float32Array {
  const out = new Float32Array(Math.round(seconds * sampleRate));
  const f0 = frequencyFromMidi(midi);
  const rng = seeded(midi * 7919 + 101);
  const ref = 261.63 / f0;

  // Abklingzeiten des Grundtons (tiefere Töne klingen länger)
  const tauFast1 = 0.42 * Math.pow(ref, 0.45);
  const tauSlow1 = 3.0 * Math.pow(ref, 0.55);
  const fastWeight = 0.68;

  // drei Saiten, leicht gegeneinander verstimmt (in Cent)
  const spread = 0.55 + rng() * 0.5;
  const strings = [
    { cents: -spread - rng() * 0.25, weight: 0.32 },
    { cents: (rng() - 0.5) * 0.2, weight: 0.36 },
    { cents: spread + rng() * 0.25, weight: 0.32 },
  ];

  const partials = pianoPartials(midi, sampleRate);
  partials.forEach((p, index) => {
    const k = index + 1;
    const tauFast = tauFast1 / (1 + 0.22 * (k - 1));
    const tauSlow = tauSlow1 / (1 + 0.45 * (k - 1));
    if (k <= 5) {
      // tiefe Teiltöne: alle drei Saiten → Schwebung und lebendiger Nachklang
      for (const s of strings) {
        const freq = p.frequency * Math.pow(2, s.cents / 1200);
        addDecayingSine(out, sampleRate, freq, p.amplitude * s.weight, tauFast, tauSlow, fastWeight);
      }
    } else {
      addDecayingSine(out, sampleRate, p.frequency, p.amplitude, tauFast, tauSlow, fastWeight);
    }
  });

  // Normieren, dann Hammergeräusch dazu
  let peak = 0;
  for (let i = 0; i < out.length; i++) peak = Math.max(peak, Math.abs(out[i]));
  const scale = peak > 0 ? 0.82 / peak : 1;
  for (let i = 0; i < out.length; i++) out[i] *= scale;
  addHammerNoise(out, sampleRate, f0, 0.045, rng);

  // weicher Einsatz (2,5 ms) und Ausblenden am Pufferende
  const attack = Math.max(1, Math.round(ATTACK_SECONDS * sampleRate));
  for (let i = 0; i < attack && i < out.length; i++) out[i] *= 0.5 - 0.5 * Math.cos((Math.PI * i) / attack);
  const fade = Math.round(END_FADE_SECONDS * sampleRate);
  for (let i = 0; i < fade && i < out.length; i++) {
    const j = out.length - 1 - i;
    out[j] *= 0.5 - 0.5 * Math.cos((Math.PI * i) / fade);
  }
  out[0] = 0;
  out[out.length - 1] = 0;

  // Sicherheit: Spitzenwert höchstens 0,9
  peak = 0;
  for (let i = 0; i < out.length; i++) peak = Math.max(peak, Math.abs(out[i]));
  if (peak > 0.9) {
    const s = 0.9 / peak;
    for (let i = 0; i < out.length; i++) out[i] *= s;
  }
  return out;
}

/**
 * Impulsantwort für einen kleinen, warmen Raumhall (Stereo): kurze frühe
 * Reflexionen, dann ein abklingender, nach hinten dunkler werdender Nachhall.
 */
export function generateRoomImpulse(sampleRate: number, seconds = 1.5, rt60 = 1.1): [Float32Array, Float32Array] {
  const length = Math.round(seconds * sampleRate);
  const channels: [Float32Array, Float32Array] = [new Float32Array(length), new Float32Array(length)];
  const decay = 6.91 / rt60; // −60 dB nach rt60
  const predelay = Math.round(0.012 * sampleRate);
  channels.forEach((ch, c) => {
    const rng = seeded(4242 + c * 977);
    let lp = 0;
    for (let i = predelay; i < length; i++) {
      const t = (i - predelay) / sampleRate;
      // Tiefpass wird mit der Zeit dunkler
      const cutoff = 7000 * Math.exp(-t * 2.2) + 900;
      const coef = Math.exp((-2 * Math.PI * cutoff) / sampleRate);
      lp = coef * lp + (1 - coef) * (rng() * 2 - 1);
      const fadeIn = Math.min(1, t / 0.006);
      ch[i] = lp * Math.exp(-decay * t) * fadeIn;
    }
    // ein paar frühe Reflexionen
    const taps = c === 0 ? [0.017, 0.029, 0.041, 0.057] : [0.021, 0.033, 0.047, 0.061];
    taps.forEach((tap, n) => {
      const i = Math.round(tap * sampleRate);
      if (i < length) ch[i] += (0.5 - n * 0.09) * (n % 2 === 0 ? 1 : -1);
    });
    // Ende sanft auf 0
    const fade = Math.round(0.1 * sampleRate);
    for (let i = 0; i < fade; i++) ch[length - 1 - i] *= i / fade;
  });
  return channels;
}
