/**
 * Akkorde: Lernen (Akkord wählen, ansehen, anhören) und Quiz (Akkord nach Gehör erkennen).
 */

import type { AudioEngine } from './audio';
import {
  CHORD_TYPES,
  buildChord,
  chordDescription,
  chordNotesText,
  chordStructureText,
  chordTitle,
  findChordType,
  positionsFor,
  TRIAD_POSITIONS,
  type Chord,
  type ChordType,
} from './chords';
import {
  CHORD_CATEGORIES,
  CHORD_STATS_KEY,
  answerTypes,
  chordKey,
  inversionAudible,
  isValidChordKey,
  judgeChordAnswer,
  nextChordQuestion,
  troubleChords,
  type ChordQuestion,
  type ChordVerdict,
} from './chord-quiz';
import type { Keyboard, KeyState } from './keyboard';
import { ROOTS, findRoot, keyLabel, type RootNote } from './notes';
import { planChord, planSingle } from './playback';
import { QUIZ_RESET_EVENT, clearStats, loadStats, recordAnswer, saveStats, type QuizStats } from './quiz';
import type { Settings } from './settings';

export interface ChordContext {
  engine: AudioEngine;
  keyboard: Keyboard;
  settings: Settings;
  persist(): void;
  refreshKeyboard(): void;
  relayout(smooth: boolean): void;
  /** Grundton wurde hier geändert (andere Bereiche nachziehen) */
  onRootChosen(name: string): void;
}

const RANDOM = 'zufällig';
const $ = <T extends HTMLElement>(id: string) => document.getElementById(id) as T;
const plain = (label: string) => label.replace(/\u00ad/g, '');

/** Tastenzustand: alle Tasten normal, Akkordtöne mit Tonnamen */
function chordKeyState(midi: number, chord: Chord | null): KeyState {
  const note = chord?.notes.find((n) => n.midi === midi);
  return {
    inRange: true,
    isRoot: false,
    isOctave: false,
    symbol: null,
    badge: note ? note.name : null,
    ariaLabel: note ? `${note.display} (Akkordton)` : keyLabel(midi % 12),
  };
}

function fillChordCard(
  chord: Chord,
  el: { title: HTMLElement; sub: HTMLElement; notes: HTMLElement; structure: HTMLElement },
): void {
  el.title.textContent = chordTitle(chord.root, chord.type);
  // bei Dur/Moll steht die Art nicht im Kurznamen → dazuschreiben; sonst nur die Lage
  const named = chord.type.id === 'dur' || chord.type.id === 'moll';
  const figure = chord.position.index === 0 ? '' : ` (${chord.position.figure})`;
  el.sub.textContent = named ? `${chordDescription(chord)}${figure}` : `${chord.position.name}${figure}`;
  el.notes.textContent = chordNotesText(chord);
  el.structure.textContent = `Aufbau: ${chordStructureText(chord)}`;
}

function radioChip(className: string, label: string, onClick: () => void): HTMLButtonElement {
  const b = document.createElement('button');
  b.type = 'button';
  b.className = className;
  b.textContent = label;
  b.addEventListener('click', onClick);
  return b;
}

// =====================================================================
// Lernen
// =====================================================================

export class ChordLearnView {
  private readonly el = {
    root: $<HTMLSelectElement>('chord-root'),
    position: $<HTMLSelectElement>('chord-position'),
    types: $('chord-types'),
    title: $('chord-title'),
    sub: $('chord-sub'),
    notes: $('chord-notes'),
    structure: $('chord-structure'),
    again: $<HTMLButtonElement>('chord-again'),
  };

  constructor(private readonly ctx: ChordContext) {
    this.el.root.replaceChildren(...ROOTS.map((r) => new Option(r.name, r.name)));
    this.el.root.addEventListener('change', () => {
      this.ctx.settings.root = this.el.root.value;
      this.ctx.persist();
      this.ctx.onRootChosen(this.el.root.value);
      this.changed();
    });
    this.el.position.addEventListener('change', () => {
      this.ctx.settings.chordPosition = Number(this.el.position.value);
      this.ctx.persist();
      this.changed();
    });
    this.el.types.replaceChildren(
      ...CHORD_TYPES.map((type) => {
        const b = radioChip('cchip', type.label, () => this.setType(type));
        b.setAttribute('role', 'radio');
        b.dataset.type = type.id;
        b.title = type.name;
        return b;
      }),
    );
    this.el.again.addEventListener('click', () => this.play());
  }

  chord(): Chord {
    const s = this.ctx.settings;
    return buildChord(findRoot(s.root) ?? ROOTS[0], findChordType(s.chordType)!, s.chordPosition);
  }

  keyState(midi: number): KeyState {
    return chordKeyState(midi, this.chord());
  }

  /** Tasten, die sichtbar sein sollen (zum Scrollen) */
  range(): [number, number] {
    const n = this.chord().notes;
    return [n[0].midi, n[n.length - 1].midi];
  }

  private setType(type: ChordType): void {
    const s = this.ctx.settings;
    s.chordType = type.id;
    s.chordPosition = Math.min(s.chordPosition, positionsFor(type).length - 1);
    this.ctx.persist();
    this.changed();
  }

  /** Nach jeder Auswahl: anzeigen und anhören */
  private changed(): void {
    this.render();
    this.ctx.refreshKeyboard();
    this.ctx.relayout(true);
    this.play();
  }

  play(): void {
    const chord = this.chord();
    this.ctx.engine.play(planChord(chord.notes.map((n) => n.midi), this.ctx.settings.chordMode));
    this.ctx.keyboard.highlight(chord.notes.map((n) => n.midi));
  }

  onKey(midi: number): void {
    this.ctx.engine.play(planSingle(midi));
    this.ctx.keyboard.flash(midi);
  }

  show(): void {
    this.render();
    this.ctx.keyboard.markWrong(null);
    this.ctx.keyboard.highlight(this.chord().notes.map((n) => n.midi));
  }

  render(): void {
    const s = this.ctx.settings;
    const type = findChordType(s.chordType)!;
    this.el.root.value = s.root;
    this.el.position.replaceChildren(
      ...positionsFor(type).map((p) => new Option(p.name, String(p.index), false, p.index === s.chordPosition)),
    );
    this.el.position.value = String(s.chordPosition);
    for (const b of this.el.types.querySelectorAll<HTMLButtonElement>('button')) {
      const active = b.dataset.type === s.chordType;
      b.setAttribute('aria-checked', String(active));
    }
    fillChordCard(this.chord(), this.el);
  }
}

// =====================================================================
// Quiz
// =====================================================================

type Phase = 'idle' | 'asking' | 'answered';

export class ChordQuizView {
  private phase: Phase = 'idle';
  private question: ChordQuestion | null = null;
  private chosenType: string | null = null;
  private chosenPosition: number | null = null;
  private verdict: ChordVerdict | null = null;
  private right = 0;
  private total = 0;
  private stats: QuizStats = loadStats(CHORD_STATS_KEY, isValidChordKey);

  private readonly el = {
    root: $<HTMLSelectElement>('cq-root'),
    inversions: $<HTMLButtonElement>('cq-inversions'),
    cats: $('cq-cats'),
    types: $('cq-types'),
    positions: $('cq-positions'),
    status: $('cq-status'),
    score: $('cq-score'),
    reset: $<HTMLButtonElement>('cq-reset'),
    result: $('cq-result'),
    title: $('cq-title'),
    sub: $('cq-sub'),
    notes: $('cq-notes'),
    structure: $('cq-structure'),
    hint: $('cq-hint'),
    replay: $<HTMLButtonElement>('cq-replay'),
    next: $<HTMLButtonElement>('cq-next'),
    forget: $<HTMLButtonElement>('cq-forget'),
    settingsBtn: $<HTMLButtonElement>('cq-settings'),
    app: $('app'),
  };

  constructor(private readonly ctx: ChordContext) {
    const s = ctx.settings;
    this.el.root.replaceChildren(new Option('zufällig', RANDOM), ...ROOTS.map((r) => new Option(r.name, r.name)));
    this.el.root.addEventListener('change', () => {
      if (this.el.root.value === RANDOM) {
        s.chordQuizRandomRoot = true;
      } else {
        s.chordQuizRandomRoot = false;
        s.root = this.el.root.value;
        this.ctx.onRootChosen(s.root);
      }
      this.ctx.persist();
      this.settingsChanged();
    });
    this.el.inversions.addEventListener('click', () => {
      s.chordQuiz.inversions = !s.chordQuiz.inversions;
      this.ctx.persist();
      this.settingsChanged();
    });
    this.el.cats.replaceChildren(
      ...CHORD_CATEGORIES.map((c) => {
        const b = radioChip('cat-toggle', c.label, () => {
          const cfg = s.chordQuiz;
          const on = [cfg.basic, cfg.altered, cfg.seventh].filter(Boolean).length;
          if (cfg[c.id] && on === 1) return; // mindestens eine Gruppe bleibt an
          cfg[c.id] = !cfg[c.id];
          this.ctx.persist();
          this.settingsChanged();
        });
        b.dataset.cat = c.id;
        return b;
      }),
    );
    this.el.next.addEventListener('click', () => (this.phase === 'asking' ? this.resolve() : this.next()));
    this.el.replay.addEventListener('click', () => this.playQuestion());
    this.el.reset.addEventListener('click', () => {
      this.right = 0;
      this.total = 0;
      this.render();
    });
    this.el.forget.addEventListener('click', () => {
      clearStats(CHORD_STATS_KEY);
      this.stats = {};
      this.render();
    });
    window.addEventListener(QUIZ_RESET_EVENT, () => {
      this.stats = {};
      this.render();
    });
    // „Auswahl ändern": zurück zu den Einstellungen (Zähler bleibt)
    this.el.settingsBtn.addEventListener('click', () => this.settingsChanged());
    $('cq-settings-inline').addEventListener('click', () => this.settingsChanged());
    this.renderControls();
    this.render();
  }

  private questionChord(): Chord | null {
    if (!this.question) return null;
    return buildChord(this.question.root, findChordType(this.question.typeId)!, this.question.position);
  }

  keyState(midi: number): KeyState {
    // während der Frage keine Tonnamen – das würde die Lösung verraten
    return chordKeyState(midi, this.phase === 'answered' ? this.questionChord() : null);
  }

  range(): [number, number] {
    const chord = this.questionChord();
    if (!chord) {
      const root = findRoot(this.ctx.settings.root) ?? ROOTS[0];
      return [60 + root.pitchClass, 60 + root.pitchClass + 12];
    }
    return [chord.notes[0].midi, chord.notes[chord.notes.length - 1].midi];
  }

  show(): void {
    this.renderControls();
    this.applyMarks();
    this.render();
  }

  /** fester Grundton wurde woanders geändert */
  rootChangedElsewhere(): void {
    this.renderControls();
    if (!this.ctx.settings.chordQuizRandomRoot) this.reset();
  }

  private reset(): void {
    this.phase = 'idle';
    this.question = null;
    this.chosenType = null;
    this.chosenPosition = null;
    this.verdict = null;
  }

  private settingsChanged(): void {
    this.reset();
    this.renderControls();
    this.ctx.refreshKeyboard();
    this.applyMarks();
    this.render();
    this.ctx.relayout(true);
  }

  // ---------- Ablauf ----------

  next(): void {
    const s = this.ctx.settings;
    this.question = nextChordQuestion({
      stats: this.stats,
      config: s.chordQuiz,
      fixedRoot: s.chordQuizRandomRoot ? null : (findRoot(s.root) ?? ROOTS[0]),
      previous: this.question,
    });
    this.phase = 'asking';
    this.chosenType = null;
    this.chosenPosition = null;
    this.verdict = null;
    this.ctx.refreshKeyboard();
    this.applyMarks();
    this.renderControls();
    this.render();
    this.ctx.relayout(true);
    this.playQuestion();
  }

  private playQuestion(): void {
    const chord = this.questionChord();
    if (!chord) return;
    this.ctx.engine.play(planChord(chord.notes.map((n) => n.midi), this.ctx.settings.chordMode));
  }

  private positionAsked(typeId: string | null): boolean {
    return this.ctx.settings.chordQuiz.inversions && !!typeId && inversionAudible(typeId);
  }

  private chooseType(typeId: string): void {
    if (this.phase === 'asking') {
      this.chosenType = typeId;
      this.chosenPosition = null;
      if (!this.positionAsked(typeId)) {
        this.evaluate();
      } else {
        this.renderControls();
        this.render();
      }
      return;
    }
    // sonst: Akkordart zum Vergleichen anhören (Grundstellung, Grundton der Frage)
    const root = this.question?.root ?? findRoot(this.ctx.settings.root) ?? ROOTS[0];
    this.playChord(root, typeId, 0);
  }

  private choosePosition(index: number): void {
    if (this.phase === 'asking' && this.chosenType) {
      this.chosenPosition = index;
      this.evaluate();
      return;
    }
    if (this.phase === 'answered' && this.question) {
      this.playChord(this.question.root, this.question.typeId, index);
    }
  }

  private playChord(root: RootNote, typeId: string, position: number): void {
    const type = findChordType(typeId)!;
    const chord = buildChord(root, type, Math.min(position, positionsFor(type).length - 1));
    this.ctx.engine.play(planChord(chord.notes.map((n) => n.midi), this.ctx.settings.chordMode));
  }

  private evaluate(): void {
    if (!this.question || !this.chosenType) return;
    this.verdict = judgeChordAnswer(this.question, this.chosenType, this.chosenPosition, this.ctx.settings.chordQuiz.inversions);
    this.finish(this.verdict.correct);
  }

  /** Auflösen ohne Antwort – zählt als falsch */
  private resolve(): void {
    this.verdict = null;
    this.chosenType = null;
    this.finish(false);
  }

  private finish(correct: boolean): void {
    if (!this.question) return;
    this.stats = recordAnswer(this.stats, chordKey(this.question), correct);
    saveStats(this.stats, CHORD_STATS_KEY);
    this.total++;
    if (correct) this.right++;
    this.phase = 'answered';
    this.ctx.refreshKeyboard();
    this.applyMarks();
    this.renderControls();
    this.render();
  }

  onKey(midi: number): void {
    this.ctx.engine.play(planSingle(midi));
    this.ctx.keyboard.flash(midi);
  }

  // ---------- Anzeige ----------

  private applyMarks(): void {
    const { keyboard } = this.ctx;
    keyboard.markWrong(null);
    const chord = this.phase === 'answered' ? this.questionChord() : null;
    keyboard.highlight(chord ? chord.notes.map((n) => n.midi) : []);
  }

  private renderControls(): void {
    const s = this.ctx.settings;
    const cfg = s.chordQuiz;
    this.el.root.value = s.chordQuizRandomRoot ? RANDOM : s.root;
    this.el.inversions.setAttribute('aria-checked', String(cfg.inversions));
    for (const b of this.el.cats.querySelectorAll<HTMLButtonElement>('button')) {
      b.setAttribute('aria-pressed', String(cfg[b.dataset.cat as keyof typeof cfg]));
    }

    // Antwort: Akkordarten
    const answered = this.phase === 'answered' && this.question;
    this.el.types.replaceChildren(
      ...answerTypes(cfg).map((type) => {
        const b = radioChip('cchip', type.label, () => this.chooseType(type.id));
        b.dataset.type = type.id;
        b.title = type.name;
        b.setAttribute('aria-label', type.name);
        b.setAttribute('aria-pressed', String(this.phase === 'asking' && this.chosenType === type.id));
        if (answered) {
          b.classList.toggle('correct', type.id === this.question!.typeId);
          b.classList.toggle('wrong', type.id === this.chosenType && type.id !== this.question!.typeId);
        }
        return b;
      }),
    );

    // Antwort: Lage (nur wenn Umkehrungen an)
    this.el.positions.hidden = !cfg.inversions;
    // nach der Antwort immer die Lagen des gefragten Akkords zeigen (damit die richtige sichtbar ist)
    const familyType = answered
      ? findChordType(this.question!.typeId)
      : this.chosenType
        ? findChordType(this.chosenType)
        : null;
    const chosenFamily = this.chosenType ? findChordType(this.chosenType)?.family : null;
    const positions = familyType ? positionsFor(familyType) : TRIAD_POSITIONS;
    const audible = familyType ? inversionAudible(familyType.id) : true;
    this.el.positions.replaceChildren(
      ...positions.map((p) => {
        const b = radioChip('cchip pchip', p.name, () => this.choosePosition(p.index));
        b.dataset.position = String(p.index);
        const waiting = this.phase === 'asking' && (!this.chosenType || !audible);
        b.disabled = this.phase === 'idle' || waiting;
        if (answered && this.question && inversionAudible(this.question.typeId)) {
          b.classList.toggle('correct', p.index === this.question.position);
          b.classList.toggle(
            'wrong',
            this.verdict?.positionCorrect === false &&
              chosenFamily === familyType?.family &&
              p.index === this.chosenPosition,
          );
        }
        return b;
      }),
    );
  }

  private render(): void {
    const el = this.el;
    const cfg = this.ctx.settings.chordQuiz;
    // Einstellungen nur vor dem Start zeigen – während des Abfragens ist der Platz für Antworten
    el.app.classList.toggle('cq-running', this.phase !== 'idle');
    el.score.textContent = `Richtig: ${this.right} von ${this.total}`;
    el.reset.hidden = this.total === 0;
    el.status.className = 'quiz-status';
    el.replay.disabled = !this.question;
    const trouble = troubleChords(this.stats);
    el.forget.hidden = trouble.length === 0 || this.phase !== 'idle';

    if (this.phase === 'idle' || !this.question) {
      el.result.hidden = true;
      el.status.textContent = 'Bereit?';
      el.hint.textContent =
        `Du hörst einen Akkord – wähle dann die Akkordart${cfg.inversions ? ' und die Lage' : ''}.` +
        (trouble.length ? ` Kommt öfter dran: ${trouble.join(', ')}.` : '');
      el.next.textContent = this.total === 0 ? 'Start' : 'Weiter';
      return;
    }

    if (this.phase === 'asking') {
      el.result.hidden = true;
      el.status.textContent = 'Welcher Akkord?';
      el.hint.textContent = !cfg.inversions
        ? 'Wähle die Akkordart.'
        : this.chosenType
          ? 'Jetzt die Lage wählen.'
          : 'Wähle zuerst die Akkordart, dann die Lage.';
      el.next.textContent = 'Auflösen';
      return;
    }

    const chord = this.questionChord()!;
    const v = this.verdict;
    if (!v) {
      el.status.textContent = 'Aufgelöst';
      el.status.classList.add('bad');
    } else if (v.correct) {
      el.status.textContent = 'Richtig!';
      el.status.classList.add('ok');
    } else if (v.typeCorrect && v.positionCorrect === false) {
      el.status.textContent = 'Akkordart richtig, Lage falsch';
      el.status.classList.add('bad');
    } else {
      el.status.textContent = 'Leider falsch';
      el.status.classList.add('bad');
    }
    el.result.hidden = false;
    fillChordCard(chord, el);
    let hint = '';
    if (v && !v.correct && this.chosenType) {
      const t = findChordType(this.chosenType)!;
      const pos = this.chosenPosition !== null ? ` (${positionsFor(t)[this.chosenPosition].name})` : '';
      hint = `Deine Antwort: ${plain(t.label)}${pos}.`;
    }
    if (!inversionAudible(chord.type.id) && cfg.inversions) {
      hint += `${hint ? ' ' : ''}Hier klingen alle Lagen gleich.`;
    }
    el.hint.textContent = hint;
    el.next.textContent = 'Weiter';
  }
}
