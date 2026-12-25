/**
 * Akkorde: Daten und Logik an einer Stelle.
 *
 * - 9 Akkordarten: 4 Dreiklänge, 5 Septakkorde
 * - Lagen (Umkehrungen): Dreiklänge Grundstellung / Sextakkord / Quartsextakkord,
 *   Septakkorde Grundstellung / Quintsextakkord / Terzquartakkord / Sekundakkord
 * - Töne werden richtig buchstabiert (Stammton aus der Stufe, Vorzeichen aus den
 *   Halbtönen) – z. B. D-Dur = D – Fis – A, verminderter Septakkord auf C = C – Es – Ges – Heses
 * - enge Lage: der Basston liegt zwischen c' und h', die übrigen Töne darüber
 */

import {
  LETTER_PITCH_CLASSES,
  displayName,
  noteName,
  pitchClassOf,
  spellTarget,
  type IntervalSpec,
  type RootNote,
  type SpelledNote,
} from './notes';
import { KEYBOARD_LOW_MIDI } from './pitch';

export type ChordFamily = 'triad' | 'seventh';
/** Gruppen zum Ein-/Ausschalten im Quiz */
export type ChordCategory = 'basic' | 'altered' | 'seventh';

export interface ChordType {
  id: string;
  /** voller Name, z. B. „verminderter Dreiklang" */
  name: string;
  /** Beschriftung der Auswahlknöpfe (weiche Trennstellen erlaubt) */
  label: string;
  category: ChordCategory;
  family: ChordFamily;
  /** Töne ab dem Grundton: Stufe + Halbtöne */
  tones: IntervalSpec[];
  /** alle Umkehrungen klingen gleich (übermäßiger Dreiklang, verminderter Septakkord) */
  symmetric?: boolean;
}

const t = (degree: number, semitones: number): IntervalSpec => ({ degree, semitones });

export const CHORD_TYPES: readonly ChordType[] = [
  { id: 'dur', name: 'Dur-Dreiklang', label: 'Dur', category: 'basic', family: 'triad', tones: [t(1, 0), t(3, 4), t(5, 7)] },
  { id: 'moll', name: 'Moll-Dreiklang', label: 'Moll', category: 'basic', family: 'triad', tones: [t(1, 0), t(3, 3), t(5, 7)] },
  {
    id: 'vermindert',
    name: 'verminderter Dreiklang',
    label: 'vermindert',
    category: 'altered',
    family: 'triad',
    tones: [t(1, 0), t(3, 3), t(5, 6)],
  },
  {
    id: 'uebermaessig',
    name: 'übermäßiger Dreiklang',
    label: 'übermäßig',
    category: 'altered',
    family: 'triad',
    tones: [t(1, 0), t(3, 4), t(5, 8)],
    symmetric: true,
  },
  {
    id: 'dom7',
    name: 'Dominantseptakkord',
    label: 'Dominant\u00adsept\u00adakkord',
    category: 'seventh',
    family: 'seventh',
    tones: [t(1, 0), t(3, 4), t(5, 7), t(7, 10)],
  },
  {
    id: 'maj7',
    name: 'großer Dur-Septakkord',
    label: 'großer Dur-Sept\u00adakkord',
    category: 'seventh',
    family: 'seventh',
    tones: [t(1, 0), t(3, 4), t(5, 7), t(7, 11)],
  },
  {
    id: 'moll7',
    name: 'Moll-Septakkord',
    label: 'Moll-Sept\u00adakkord',
    category: 'seventh',
    family: 'seventh',
    tones: [t(1, 0), t(3, 3), t(5, 7), t(7, 10)],
  },
  {
    id: 'halbvermindert',
    name: 'halbverminderter Septakkord',
    label: 'halb\u00advermin\u00adderter Sept\u00adakkord',
    category: 'seventh',
    family: 'seventh',
    tones: [t(1, 0), t(3, 3), t(5, 6), t(7, 10)],
  },
  {
    id: 'vermindert7',
    name: 'verminderter Septakkord',
    label: 'vermin\u00adderter Sept\u00adakkord',
    category: 'seventh',
    family: 'seventh',
    tones: [t(1, 0), t(3, 3), t(5, 6), t(7, 9)],
    symmetric: true,
  },
];

export const DEFAULT_CHORD_TYPE = 'dur';

export function findChordType(id: string): ChordType | undefined {
  return CHORD_TYPES.find((c) => c.id === id);
}

export interface ChordPosition {
  /** 0 = Grundstellung, 1 = 1. Umkehrung … */
  index: number;
  name: string;
  /** Generalbass-Bezifferung */
  figure: string;
}

export const TRIAD_POSITIONS: readonly ChordPosition[] = [
  { index: 0, name: 'Grundstellung', figure: '5/3' },
  { index: 1, name: 'Sextakkord', figure: '6' },
  { index: 2, name: 'Quartsextakkord', figure: '6/4' },
];

export const SEVENTH_POSITIONS: readonly ChordPosition[] = [
  { index: 0, name: 'Grundstellung', figure: '7' },
  { index: 1, name: 'Quintsextakkord', figure: '6/5' },
  { index: 2, name: 'Terzquartakkord', figure: '4/3' },
  { index: 3, name: 'Sekundakkord', figure: '2' },
];

export function positionsFor(type: ChordType): readonly ChordPosition[] {
  return type.family === 'triad' ? TRIAD_POSITIONS : SEVENTH_POSITIONS;
}

// ---------- Intervallnamen allgemein (auch übermäßig/vermindert) ----------

const DEGREE_NAMES = ['', 'Prim', 'Sekunde', 'Terz', 'Quart', 'Quint', 'Sext', 'Septime', 'Oktave'];
/** Halbtöne der reinen (1, 4, 5, 8) bzw. kleinen (2, 3, 6, 7) Intervalle */
const BASE_SEMITONES = [0, 0, 1, 3, 5, 7, 8, 10, 12];
const PERFECT = new Set([1, 4, 5, 8]);

export interface IntervalLabel {
  short: string;
  name: string;
}

/** Name eines Intervalls aus Stufe (1–8) und Halbtönen, z. B. (2, 3) → „übermäßige Sekunde" */
export function intervalLabel(degree: number, semitones: number): IntervalLabel {
  const diff = semitones - BASE_SEMITONES[degree];
  let q: string;
  let quality: string;
  if (PERFECT.has(degree)) {
    [q, quality] = diff === 0 ? ['r', 'reine'] : diff === 1 ? ['ü', 'übermäßige'] : diff === -1 ? ['v', 'verminderte'] : ['?', '?'];
  } else {
    [q, quality] =
      diff === 0
        ? ['kl', 'kleine']
        : diff === 1
          ? ['gr', 'große']
          : diff === 2
            ? ['ü', 'übermäßige']
            : diff === -1
              ? ['v', 'verminderte']
              : ['?', '?'];
  }
  if (q === '?') throw new Error(`Unbekanntes Intervall: Stufe ${degree}, ${semitones} Halbtöne`);
  return { short: `${q}${degree}`, name: `${quality} ${DEGREE_NAMES[degree]}` };
}

// ---------- Akkord bauen ----------

export interface ChordNote {
  midi: number;
  spelled: SpelledNote;
  /** z. B. „Fis" */
  name: string;
  /** mit einfacherem Tastennamen bei Doppelvorzeichen, z. B. „Heses (A)" */
  display: string;
}

export interface Chord {
  root: RootNote;
  type: ChordType;
  position: ChordPosition;
  /** von unten (Bass) nach oben */
  notes: ChordNote[];
}

/** Baut einen Akkord in enger Lage; der Basston liegt zwischen c' und h'. */
export function buildChord(root: RootNote, type: ChordType, positionIndex: number): Chord {
  const positions = positionsFor(type);
  const position = positions[Math.max(0, Math.min(positions.length - 1, positionIndex))];
  const tones = type.tones.map((tone) => ({ spelled: spellTarget(root, tone), semitones: tone.semitones }));
  const i = position.index;
  const rotated = [...tones.slice(i), ...tones.slice(0, i).map((x) => ({ ...x, semitones: x.semitones + 12 }))];
  const bassPitchClass = (root.pitchClass + rotated[0].semitones) % 12;
  const offset = KEYBOARD_LOW_MIDI + bassPitchClass - rotated[0].semitones;
  const notes = rotated.map((x) => ({
    midi: offset + x.semitones,
    spelled: x.spelled,
    name: noteName(x.spelled),
    display: displayName(x.spelled),
  }));
  return { root, type, position, notes };
}

/** Aufbau von unten nach oben, z. B. [große Terz, kleine Terz] */
export function chordStructure(chord: Chord): IntervalLabel[] {
  const result: IntervalLabel[] = [];
  for (let i = 1; i < chord.notes.length; i++) {
    const lower = chord.notes[i - 1];
    const upper = chord.notes[i];
    const degree = ((upper.spelled.letter - lower.spelled.letter + 7) % 7) + 1;
    result.push(intervalLabel(degree, upper.midi - lower.midi));
  }
  return result;
}

/** Halbtonmuster ab dem Bass, z. B. Dur-Sextakkord → [0, 3, 8] */
export function chordPattern(chord: Chord): number[] {
  return chord.notes.map((n) => n.midi - chord.notes[0].midi);
}

/** Kurzname: „D-Dur", „fis-Moll", sonst „verminderter Dreiklang auf H" */
export function chordTitle(root: RootNote, type: ChordType): string {
  if (type.id === 'dur') return `${root.name}-Dur`;
  if (type.id === 'moll') return `${root.name.toLowerCase()}-Moll`;
  return `${type.name} auf ${root.name}`;
}

/** Beschreibung samt Lage, z. B. „Dur-Dreiklang auf D · Sextakkord" */
export function chordDescription(chord: Chord): string {
  return `${chord.type.name} auf ${chord.root.name} · ${chord.position.name}`;
}

/** Töne von unten nach oben, z. B. „Fis – A – D" */
export function chordNotesText(chord: Chord): string {
  return chord.notes.map((n) => n.display).join(' – ');
}

export function chordStructureText(chord: Chord): string {
  return chordStructure(chord)
    .map((x) => x.name)
    .join(' + ');
}

/** Prüfhilfe: Tonhöhe stimmt mit der Buchstabierung überein */
export function noteMatchesSpelling(note: ChordNote): boolean {
  return pitchClassOf(note.spelled) === note.midi % 12 && note.spelled.letter >= 0 && note.spelled.letter < LETTER_PITCH_CLASSES.length;
}
