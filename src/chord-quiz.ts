/**
 * Akkord-Quiz (ohne Oberfläche): welche Akkorde drankommen, Gewichtung, Auswertung.
 * Gewichtung wie beim Intervall-Quiz (siehe quiz.ts): falsch beantwortete kommen öfter.
 */

import { CHORD_TYPES, findChordType, positionsFor, type ChordCategory } from './chords';
import { ROOTS, type RootNote } from './notes';
import { pickWeighted, statFor, weightOf, type QuizStats } from './quiz';

export interface ChordQuizConfig {
  basic: boolean;
  altered: boolean;
  seventh: boolean;
  inversions: boolean;
}

export const DEFAULT_CHORD_QUIZ: ChordQuizConfig = { basic: true, altered: true, seventh: false, inversions: false };

export const CHORD_CATEGORIES: readonly { id: ChordCategory; label: string }[] = [
  { id: 'basic', label: 'Dur & Moll' },
  { id: 'altered', label: 'vermindert & übermäßig' },
  { id: 'seventh', label: 'Septakkorde' },
];

export const CHORD_STATS_KEY = 'intervall-trainer:akkord-statistik';

export interface ChordItem {
  typeId: string;
  /** Lage: 0 = Grundstellung */
  position: number;
}

export interface ChordQuestion extends ChordItem {
  root: RootNote;
}

export function chordKey(item: ChordItem): string {
  return `${item.typeId}:${item.position}`;
}

export function isValidChordKey(key: string): boolean {
  const [typeId, pos] = key.split(':');
  const type = findChordType(typeId);
  return !!type && positionsFor(type).some((p) => String(p.index) === pos);
}

/** Bei symmetrischen Akkorden (übermäßig, verminderter Septakkord) ist die Lage nicht hörbar. */
export function inversionAudible(typeId: string): boolean {
  return !findChordType(typeId)?.symmetric;
}

/** Alle Fragen, die mit dieser Einstellung drankommen können */
export function quizItems(config: ChordQuizConfig): ChordItem[] {
  const items: ChordItem[] = [];
  for (const type of CHORD_TYPES) {
    if (!config[type.category]) continue;
    const positions = config.inversions && !type.symmetric ? positionsFor(type).map((p) => p.index) : [0];
    for (const position of positions) items.push({ typeId: type.id, position });
  }
  return items;
}

/** Akkordarten, die als Antwort angeboten werden */
export function answerTypes(config: ChordQuizConfig) {
  return CHORD_TYPES.filter((t) => config[t.category]);
}

export interface NextChordOptions {
  stats: QuizStats;
  config: ChordQuizConfig;
  /** fester Grundton – oder null für „zufällig" */
  fixedRoot: RootNote | null;
  previous: ChordQuestion | null;
  rng?: () => number;
}

export function nextChordQuestion({ stats, config, fixedRoot, previous, rng = Math.random }: NextChordOptions): ChordQuestion {
  let items = quizItems(config);
  if (items.length === 0) items = quizItems(DEFAULT_CHORD_QUIZ);
  const root = fixedRoot ?? ROOTS[Math.floor(rng() * ROOTS.length)];
  let candidates = items;
  if (previous && previous.root.name === root.name && items.length > 1) {
    candidates = items.filter((i) => chordKey(i) !== chordKey(previous));
  }
  const item = pickWeighted(candidates, (i) => weightOf(statFor(stats, chordKey(i))), rng);
  return { root, ...item };
}

export interface ChordVerdict {
  correct: boolean;
  typeCorrect: boolean;
  /** null, wenn die Lage nicht gefragt ist */
  positionCorrect: boolean | null;
}

export function judgeChordAnswer(
  question: ChordQuestion,
  typeId: string,
  position: number | null,
  inversions: boolean,
): ChordVerdict {
  const typeCorrect = typeId === question.typeId;
  const asked = inversions && inversionAudible(question.typeId);
  if (!asked) return { correct: typeCorrect, typeCorrect, positionCorrect: null };
  const positionCorrect = position === question.position;
  return { correct: typeCorrect && positionCorrect, typeCorrect, positionCorrect };
}

/** Akkorde mit dem größten Übungsbedarf, z. B. ["Moll (Sextakkord)"] */
export function troubleChords(stats: QuizStats, count = 3): string[] {
  return Object.entries(stats)
    .filter(([key, s]) => isValidChordKey(key) && s && s.score > 0)
    .sort((a, b) => b[1]!.score - a[1]!.score)
    .slice(0, count)
    .map(([key]) => {
      const [typeId, pos] = key.split(':');
      const type = findChordType(typeId)!;
      const position = positionsFor(type)[Number(pos)];
      return position.index === 0 ? type.label.replace(/\u00ad/g, '') : `${type.label.replace(/\u00ad/g, '')} (${position.name})`;
    });
}
