/** Gespeicherte Auswahl (bleibt nach dem Schließen der App erhalten). */

import { DEFAULT_ROOT_NAME, findRoot } from './notes';
import { DEFAULT_PLAY_MODE, isPlayMode, type PlayMode } from './playback';
import { DEFAULT_CHORD_QUIZ, type ChordQuizConfig } from './chord-quiz';
import { DEFAULT_CHORD_TYPE, findChordType, positionsFor } from './chords';
import { isAnswerMode, type AnswerMode } from './quiz';

export type Tab = 'learn' | 'quiz';
export type Topic = 'intervals' | 'chords';

export interface Settings {
  /** Thema: Intervalle oder Akkorde */
  topic: Topic;
  /** Bereich: Lernen oder Quiz */
  tab: Tab;
  /** Name des Grundtons, z. B. "Des" (im Quiz: der feste Grundton) */
  root: string;
  mode: PlayMode;
  showSymbols: boolean;
  showTitles: boolean;
  /** Quiz: Grundton zufällig statt fest */
  quizRandomRoot: boolean;
  /** Quiz: Antwort per Taste oder aus der Liste */
  quizAnswer: AnswerMode;
  /** Akkorde lernen: gewählte Akkordart und Lage */
  chordType: string;
  chordPosition: number;
  /** Wiedergabe von Akkorden (eigene Einstellung, Standard: gleichzeitig) */
  chordMode: PlayMode;
  /** Akkord-Quiz: welche Gruppen, Umkehrungen, Grundton zufällig */
  chordQuiz: ChordQuizConfig;
  chordQuizRandomRoot: boolean;
}

const STORAGE_KEY = 'intervall-trainer:einstellungen';

export const DEFAULT_SETTINGS: Settings = {
  topic: 'intervals',
  tab: 'learn',
  root: DEFAULT_ROOT_NAME,
  mode: DEFAULT_PLAY_MODE,
  showSymbols: true,
  showTitles: true,
  quizRandomRoot: false,
  quizAnswer: 'key',
  chordType: DEFAULT_CHORD_TYPE,
  chordPosition: 0,
  chordMode: 'together',
  chordQuiz: { ...DEFAULT_CHORD_QUIZ },
  chordQuizRandomRoot: true,
};

export function loadSettings(): Settings {
  try {
    const raw = localStorage.getItem(STORAGE_KEY);
    if (!raw) return { ...DEFAULT_SETTINGS, chordQuiz: { ...DEFAULT_CHORD_QUIZ } };
    const data = JSON.parse(raw) as Partial<Settings>;
    const bool = (v: unknown, fallback: boolean) => (typeof v === 'boolean' ? v : fallback);
    const chordType = typeof data.chordType === 'string' && findChordType(data.chordType) ? data.chordType : DEFAULT_CHORD_TYPE;
    const maxPosition = positionsFor(findChordType(chordType)!).length - 1;
    const cq = (typeof data.chordQuiz === 'object' && data.chordQuiz) || ({} as Partial<ChordQuizConfig>);
    const chordQuiz: ChordQuizConfig = {
      basic: bool(cq.basic, DEFAULT_CHORD_QUIZ.basic),
      altered: bool(cq.altered, DEFAULT_CHORD_QUIZ.altered),
      seventh: bool(cq.seventh, DEFAULT_CHORD_QUIZ.seventh),
      inversions: bool(cq.inversions, DEFAULT_CHORD_QUIZ.inversions),
    };
    if (!chordQuiz.basic && !chordQuiz.altered && !chordQuiz.seventh) chordQuiz.basic = true;
    return {
      topic: data.topic === 'chords' ? 'chords' : 'intervals',
      tab: data.tab === 'quiz' ? 'quiz' : 'learn',
      root: typeof data.root === 'string' && findRoot(data.root) ? data.root : DEFAULT_SETTINGS.root,
      mode: isPlayMode(data.mode) ? data.mode : DEFAULT_SETTINGS.mode,
      showSymbols: bool(data.showSymbols, true),
      showTitles: bool(data.showTitles, true),
      quizRandomRoot: bool(data.quizRandomRoot, false),
      quizAnswer: isAnswerMode(data.quizAnswer) ? data.quizAnswer : DEFAULT_SETTINGS.quizAnswer,
      chordType,
      chordPosition:
        typeof data.chordPosition === 'number' && data.chordPosition >= 0 && data.chordPosition <= maxPosition
          ? Math.floor(data.chordPosition)
          : 0,
      chordMode: isPlayMode(data.chordMode) ? data.chordMode : DEFAULT_SETTINGS.chordMode,
      chordQuiz,
      chordQuizRandomRoot: bool(data.chordQuizRandomRoot, true),
    };
  } catch {
    return { ...DEFAULT_SETTINGS, chordQuiz: { ...DEFAULT_CHORD_QUIZ } };
  }
}

export function saveSettings(settings: Settings): void {
  try {
    localStorage.setItem(STORAGE_KEY, JSON.stringify(settings));
  } catch {
    /* privater Modus o. Ä. – dann eben ohne Speichern */
  }
}
