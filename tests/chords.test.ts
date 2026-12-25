import { describe, expect, it } from 'vitest';
import {
  CHORD_TYPES,
  buildChord,
  chordNotesText,
  chordPattern,
  chordStructureText,
  chordTitle,
  findChordType,
  intervalLabel,
  noteMatchesSpelling,
  positionsFor,
} from '../src/chords';
import {
  DEFAULT_CHORD_QUIZ,
  chordKey,
  isValidChordKey,
  judgeChordAnswer,
  nextChordQuestion,
  quizItems,
  troubleChords,
  type ChordQuestion,
} from '../src/chord-quiz';
import { ROOTS, findRoot } from '../src/notes';
import { recordAnswer, type QuizStats } from '../src/quiz';

const R = (name: string) => findRoot(name)!;
const T = (id: string) => findChordType(id)!;
const chord = (root: string, type: string, pos = 0) => buildChord(R(root), T(type), pos);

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

describe('Akkordarten', () => {
  it('9 Akkordarten: 4 Dreiklänge, 5 Septakkorde', () => {
    expect(CHORD_TYPES).toHaveLength(9);
    expect(CHORD_TYPES.filter((c) => c.family === 'triad')).toHaveLength(4);
    expect(CHORD_TYPES.filter((c) => c.family === 'seventh')).toHaveLength(5);
    expect(positionsFor(T('dur')).map((p) => p.name)).toEqual(['Grundstellung', 'Sextakkord', 'Quartsextakkord']);
    expect(positionsFor(T('dom7')).map((p) => p.name)).toEqual([
      'Grundstellung',
      'Quintsextakkord',
      'Terzquartakkord',
      'Sekundakkord',
    ]);
  });
});

describe('Akkorde bauen und benennen', () => {
  it.each([
    ['D', 'dur', 0, 'D – Fis – A', [62, 66, 69]],
    ['D', 'dur', 1, 'Fis – A – D', [66, 69, 74]],
    ['D', 'dur', 2, 'A – D – Fis', [69, 74, 78]],
    ['C', 'moll', 0, 'C – Es – G', [60, 63, 67]],
    ['H', 'vermindert', 0, 'H – D – F', [71, 74, 77]],
    ['C', 'uebermaessig', 0, 'C – E – Gis', [60, 64, 68]],
    ['Fis', 'uebermaessig', 0, 'Fis – Ais – Cisis (D)', [66, 70, 74]],
    ['G', 'dom7', 0, 'G – H – D – F', [67, 71, 74, 77]],
    ['G', 'dom7', 3, 'F – G – H – D', [65, 67, 71, 74]],
    ['C', 'maj7', 0, 'C – E – G – H', [60, 64, 67, 71]],
    ['A', 'moll7', 0, 'A – C – E – G', [69, 72, 76, 79]],
    ['H', 'halbvermindert', 0, 'H – D – F – A', [71, 74, 77, 81]],
    ['C', 'vermindert7', 0, 'C – Es – Ges – Heses (A)', [60, 63, 66, 69]],
    ['Es', 'dur', 0, 'Es – G – B', [63, 67, 70]],
    ['As', 'moll', 0, 'As – Ces – Es', [68, 71, 75]],
  ] as const)('%s %s Lage %i = %s', (root, type, pos, text, midis) => {
    const c = chord(root, type, pos);
    expect(chordNotesText(c)).toBe(text);
    expect(c.notes.map((n) => n.midi)).toEqual(midis);
  });

  it('Kurznamen: Dur groß, Moll klein, sonst ausgeschrieben', () => {
    expect(chordTitle(R('D'), T('dur'))).toBe('D-Dur');
    expect(chordTitle(R('Es'), T('dur'))).toBe('Es-Dur');
    expect(chordTitle(R('Fis'), T('moll'))).toBe('fis-Moll');
    expect(chordTitle(R('B'), T('moll'))).toBe('b-Moll');
    expect(chordTitle(R('H'), T('vermindert'))).toBe('verminderter Dreiklang auf H');
    expect(chordTitle(R('G'), T('dom7'))).toBe('Dominantseptakkord auf G');
  });

  it('Aufbau von unten nach oben', () => {
    expect(chordStructureText(chord('C', 'dur'))).toBe('große Terz + kleine Terz');
    expect(chordStructureText(chord('C', 'dur', 1))).toBe('kleine Terz + reine Quart');
    expect(chordStructureText(chord('C', 'dur', 2))).toBe('reine Quart + große Terz');
    expect(chordStructureText(chord('C', 'vermindert'))).toBe('kleine Terz + kleine Terz');
    expect(chordStructureText(chord('C', 'uebermaessig'))).toBe('große Terz + große Terz');
    expect(chordStructureText(chord('G', 'dom7'))).toBe('große Terz + kleine Terz + kleine Terz');
    expect(chordStructureText(chord('G', 'dom7', 3))).toBe('große Sekunde + große Terz + kleine Terz');
    expect(chordStructureText(chord('C', 'vermindert7', 3))).toBe('übermäßige Sekunde + kleine Terz + kleine Terz');
  });

  it('Intervallnamen allgemein', () => {
    expect(intervalLabel(3, 4)).toEqual({ short: 'gr3', name: 'große Terz' });
    expect(intervalLabel(2, 3)).toEqual({ short: 'ü2', name: 'übermäßige Sekunde' });
    expect(intervalLabel(5, 6)).toEqual({ short: 'v5', name: 'verminderte Quint' });
    expect(intervalLabel(4, 5)).toEqual({ short: 'r4', name: 'reine Quart' });
    expect(intervalLabel(7, 9)).toEqual({ short: 'v7', name: 'verminderte Septime' });
    expect(() => intervalLabel(3, 7)).toThrow();
  });

  it('alle 13 Grundtöne × 9 Akkordarten × alle Lagen: richtig buchstabiert und auf der Tastatur', () => {
    let count = 0;
    for (const root of ROOTS) {
      for (const type of CHORD_TYPES) {
        for (const pos of positionsFor(type)) {
          const c = buildChord(root, type, pos.index);
          count++;
          // Basston zwischen c' und h', alle Töne auf der Tastatur, aufsteigend, enge Lage
          expect(c.notes[0].midi).toBeGreaterThanOrEqual(60);
          expect(c.notes[0].midi).toBeLessThanOrEqual(71);
          expect(c.notes.at(-1)!.midi).toBeLessThanOrEqual(84);
          for (let i = 1; i < c.notes.length; i++) expect(c.notes[i].midi).toBeGreaterThan(c.notes[i - 1].midi);
          expect(c.notes.at(-1)!.midi - c.notes[0].midi).toBeLessThan(12);
          for (const n of c.notes) {
            expect(noteMatchesSpelling(n)).toBe(true);
            expect(Math.abs(n.spelled.accidental)).toBeLessThanOrEqual(2);
          }
          // in Grundstellung Terzenschichtung: Stammtöne im Terzabstand
          if (pos.index === 0) {
            c.notes.forEach((n, i) => expect(n.spelled.letter).toBe((root.letter + 2 * i) % 7));
          }
          // Aufbau lässt sich immer benennen
          expect(chordStructureText(c).length).toBeGreaterThan(0);
        }
      }
    }
    expect(count).toBe(13 * (4 * 3 + 5 * 4));
  });

  it('jede abgefragte Akkordart+Lage klingt eindeutig (unabhängig vom Grundton)', () => {
    const all = quizItems({ basic: true, altered: true, seventh: true, inversions: true });
    const patterns = new Map<string, string>();
    for (const item of all) {
      const p = chordPattern(buildChord(R('C'), T(item.typeId), item.position)).join(',');
      expect(patterns.has(p), `${chordKey(item)} klingt wie ${patterns.get(p)}`).toBe(false);
      patterns.set(p, chordKey(item));
    }
    // symmetrische Akkorde: alle Umkehrungen haben dasselbe Muster → werden nicht abgefragt
    for (const id of ['uebermaessig', 'vermindert7']) {
      const ps = positionsFor(T(id)).map((pos) => chordPattern(chord('C', id, pos.index)).join(','));
      expect(new Set(ps).size).toBe(1);
      expect(all.filter((i) => i.typeId === id).map((i) => i.position)).toEqual([0]);
    }
  });
});

describe('Akkord-Quiz', () => {
  it('Einstellungen bestimmen, was drankommt', () => {
    expect(quizItems(DEFAULT_CHORD_QUIZ).map(chordKey)).toEqual(['dur:0', 'moll:0', 'vermindert:0', 'uebermaessig:0']);
    expect(quizItems({ basic: true, altered: false, seventh: false, inversions: true }).map(chordKey)).toEqual([
      'dur:0',
      'dur:1',
      'dur:2',
      'moll:0',
      'moll:1',
      'moll:2',
    ]);
    expect(quizItems({ basic: false, altered: false, seventh: true, inversions: false })).toHaveLength(5);
    expect(quizItems({ basic: true, altered: true, seventh: true, inversions: true })).toHaveLength(2 * 3 + 1 * 3 + 1 + 4 * 4 + 1);
  });

  it('nie dieselbe Frage zweimal hintereinander, fester Grundton bleibt', () => {
    const rng = seeded(5);
    let prev: ChordQuestion | null = null;
    for (let i = 0; i < 500; i++) {
      const q: ChordQuestion = nextChordQuestion({ stats: {}, config: DEFAULT_CHORD_QUIZ, fixedRoot: R('F'), previous: prev, rng });
      expect(q.root.name).toBe('F');
      if (prev) expect(chordKey(q) === chordKey(prev)).toBe(false);
      prev = q;
    }
  });

  it('falsch beantwortete Akkorde kommen öfter dran', () => {
    let stats: QuizStats = {};
    stats = recordAnswer(stats, 'moll:0', false);
    const rng = seeded(9);
    const count = new Map<string, number>();
    let prev: ChordQuestion | null = null;
    for (let i = 0; i < 8000; i++) {
      prev = nextChordQuestion({ stats, config: DEFAULT_CHORD_QUIZ, fixedRoot: null, previous: prev, rng });
      count.set(chordKey(prev), (count.get(chordKey(prev)) ?? 0) + 1);
    }
    expect(count.get('moll:0')!).toBeGreaterThan(2 * count.get('dur:0')!);
  });

  it('Auswertung: Akkordart und (falls gefragt und hörbar) Lage', () => {
    const q: ChordQuestion = { root: R('C'), typeId: 'dur', position: 1 };
    expect(judgeChordAnswer(q, 'dur', null, false).correct).toBe(true);
    expect(judgeChordAnswer(q, 'moll', null, false).correct).toBe(false);
    expect(judgeChordAnswer(q, 'dur', 1, true)).toEqual({ correct: true, typeCorrect: true, positionCorrect: true });
    expect(judgeChordAnswer(q, 'dur', 0, true)).toEqual({ correct: false, typeCorrect: true, positionCorrect: false });
    // symmetrisch: Lage zählt nicht
    const sym: ChordQuestion = { root: R('C'), typeId: 'uebermaessig', position: 0 };
    expect(judgeChordAnswer(sym, 'uebermaessig', 2, true).correct).toBe(true);
  });

  it('Lernstand-Schlüssel und Übersicht', () => {
    expect(isValidChordKey('dur:2')).toBe(true);
    expect(isValidChordKey('dur:3')).toBe(false);
    expect(isValidChordKey('dom7:3')).toBe(true);
    expect(isValidChordKey('quatsch:0')).toBe(false);
    let s: QuizStats = {};
    s = recordAnswer(s, 'moll:1', false);
    s = recordAnswer(s, 'moll:1', false);
    s = recordAnswer(s, 'dom7:0', false);
    expect(troubleChords(s)).toEqual(['Moll (Sextakkord)', 'Dominantseptakkord']);
  });
});
