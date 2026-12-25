/**
 * Klangwiedergabe mit der Web Audio API – keine Audiodateien.
 *
 * Klang: Aufnahmen eines Yamaha-Konzertflügels (Salamander Grand Piano, CC BY 3.0,
 * siehe src/samples.ts). Jede Taste spielt die nächstgelegene Aufnahme, auf
 * gleichstufig c' = 261,63 Hz nachgestimmt. Bis die Aufnahmen geladen sind (oder
 * falls das scheitert), spielt die Klaviersynthese aus src/piano.ts. Dazu kommen
 * ein leichter Raumhall und ein Stereo-Panorama wie am Klavier (tief links, hoch
 * rechts). Beim Loslassen dämpft ein kurzes Ausklingen (Dämpfer) den Ton – knackfrei.
 * Kompressor, Nachverstärkung und Begrenzer machen es laut, ohne zu übersteuern.
 *
 * iOS:
 * - Der AudioContext wird erst bei der ersten Berührung erzeugt/fortgesetzt.
 * - `navigator.audioSession.type = "playback"` (Safari ab iOS 17) sorgt dafür, dass
 *   der Ton auch bei eingeschaltetem Stummschalter zu hören ist.
 * - Ältere iOS-Versionen ohne diese Schnittstelle: Ein im Speicher erzeugtes, stummes
 *   HTML-Audio-Element (keine Datei) schaltet auf die Medien-Wiedergabe um.
 * - Nach dem Hintergrund (App-Wechsel, Sperrbildschirm) wird der AudioContext bei der
 *   nächsten Berührung neu erzeugt, weil iOS den alten oft stumm lässt.
 */

import { generateRoomImpulse, synthesizePianoNote } from './piano';
import { PIANO_SAMPLES, SAMPLE_FOLDER, sampleFor } from './samples';
import { KEYBOARD_HIGH_MIDI, KEYBOARD_LOW_MIDI, frequencyFromMidi } from './pitch';
import { isIOS } from './platform';
import type { ScheduledNote } from './playback';

/** Ereignis, das bei jeder Wiedergabe ausgelöst wird (für die automatischen Tests). */
export const PLAY_EVENT = 'intervall:play';

export interface PlayEventDetail {
  notes: { midi: number; frequency: number; offset: number; hold: number }[];
}

/** Dämpfer beim Loslassen: Zeitkonstante des Ausklingens */
const DAMPER_TIME_CONSTANT = 0.11; // s
/** nach so vielen Zeitkonstanten ist der Ton unter −60 dB → Quelle kann stoppen */
const DAMPER_TAIL = DAMPER_TIME_CONSTANT * 7;
const START_DELAY = 0.03; // s Vorlauf, damit der Anfang sauber geplant werden kann
/** Anteil des Raumhalls */
/** Anteil des Raumhalls (die Flügel-Aufnahmen bringen schon etwas Raum mit) */
const REVERB_LEVEL = 0.1;
/** Stereo-Breite: tiefster/höchster Ton der Tastatur liegt bei ∓ diesem Wert */
const PAN_WIDTH = 0.35;

/** Lautstärke der Flügel-Aufnahmen relativ zur Synthese */
const RECORDING_LEVEL = 1.0;
/** Nachverstärkung hinter dem Kompressor (gemessen: Spitze < 1, deutlich lauter am Handy) */
const MAKEUP_GAIN = 1.4;

interface Sound {
  buffer: AudioBuffer;
  rate: number;
  gain: number;
}

export interface Voice {
  sources: AudioScheduledSourceNode[];
  nodes: AudioNode[];
  kill: GainNode;
}

type AudioSessionNavigator = Navigator & { audioSession?: { type: string } };

export class AudioEngine {
  private ctx: AudioContext | null = null;
  private master: GainNode | null = null;
  private readonly voices = new Set<Voice>();
  private silentAudio: HTMLAudioElement | null = null;
  /** true, sobald die App im Hintergrund war → AudioContext wird neu aufgebaut */
  private stale = false;
  /** vorberechnete Klaviertöne (Abtastwerte) je Taste */
  private readonly samples = new Map<number, Float32Array>();
  private samplesRate = 0;
  private prewarmTimer = 0;
  /** geladene Flügel-Aufnahmen je Datei (gehören zum aktuellen AudioContext) */
  private recordings = new Map<string, AudioBuffer>();
  private recordingsReady = false;

  constructor() {
    // iOS: Ein AudioContext, der im Hintergrund war, lässt sich oft nicht zuverlässig
    // wecken (bleibt „interrupted" oder meldet „running", ist aber stumm; offene
    // WebKit-Fehler 263627, 273511, 291892). Deshalb: beim Verlassen pausieren und
    // bei der nächsten Berührung einen frischen AudioContext erzeugen.
    document.addEventListener('visibilitychange', () => {
      if (document.hidden) this.goneToBackground();
    });
    window.addEventListener('pagehide', () => this.goneToBackground());
    window.addEventListener('pageshow', (e) => {
      if (e.persisted) this.stale = true; // aus dem Seiten-Cache zurück
    });
  }

  private goneToBackground(): void {
    this.silentAudio?.pause();
    if (!this.ctx) return;
    this.stale = true;
    this.ctx.suspend().catch(() => undefined);
  }

  /** Alten AudioContext schließen (iOS erlaubt nur wenige gleichzeitig). */
  private discardContext(): void {
    const old = this.ctx;
    this.ctx = null;
    this.master = null;
    this.voices.clear();
    this.stale = false;
    old?.close().catch(() => undefined);
  }

  /**
   * Startet bzw. weckt den AudioContext. Muss aus einem Berührungs-, Klick- oder
   * Tastatur-Ereignis heraus aufgerufen werden (Vorgabe von iOS und Chrome).
   */
  unlock(): void {
    if (this.ctx && (this.stale || this.ctx.state === 'closed')) this.discardContext();
    if (!this.ctx) {
      setPlaybackAudioSession();
      const Ctor =
        window.AudioContext ??
        (window as unknown as { webkitAudioContext?: typeof AudioContext }).webkitAudioContext;
      if (!Ctor) return;
      const ctx = new Ctor({ latencyHint: 'interactive' });

      const compressor = ctx.createDynamicsCompressor();
      compressor.threshold.value = -20;
      compressor.knee.value = 10;
      compressor.ratio.value = 5;
      compressor.attack.value = 0.003;
      compressor.release.value = 0.25;
      const master = ctx.createGain();
      master.gain.value = 0.9;
      master.connect(compressor);
      // Nachverstärkung (Handylautsprecher) mit Begrenzer gegen Übersteuern
      const makeup = ctx.createGain();
      makeup.gain.value = MAKEUP_GAIN;
      const limiter = ctx.createDynamicsCompressor();
      limiter.threshold.value = -2;
      limiter.knee.value = 0;
      limiter.ratio.value = 20;
      limiter.attack.value = 0.001;
      limiter.release.value = 0.08;
      compressor.connect(makeup);
      makeup.connect(limiter);
      limiter.connect(ctx.destination);

      // leichter Raumhall (Impulsantwort wird ausgerechnet, keine Datei)
      try {
        const [left, right] = generateRoomImpulse(ctx.sampleRate);
        const impulse = ctx.createBuffer(2, left.length, ctx.sampleRate);
        impulse.getChannelData(0).set(left);
        impulse.getChannelData(1).set(right);
        const reverb = ctx.createConvolver();
        reverb.buffer = impulse;
        const wet = ctx.createGain();
        wet.gain.value = REVERB_LEVEL;
        master.connect(reverb);
        reverb.connect(wet);
        wet.connect(compressor);
      } catch {
        /* ohne Hall weiter */
      }

      // winziger stummer Puffer – schaltet die Ausgabe auf älteren iOS-Versionen frei
      const buffer = ctx.createBuffer(1, 1, ctx.sampleRate);
      const src = ctx.createBufferSource();
      src.buffer = buffer;
      src.connect(ctx.destination);
      src.start(0);

      this.ctx = ctx;
      this.master = master;
      this.loadRecordings(ctx);
      this.schedulePrewarm();
    }
    if (this.ctx.state !== 'running') {
      this.ctx.resume().catch(() => undefined);
    }
    this.ensureSilentAudioFallback();
  }

  /** Abtastwerte einer Taste (bei Bedarf sofort ausrechnen) */
  private samplesFor(midi: number, sampleRate: number): Float32Array {
    if (this.samplesRate !== sampleRate) {
      this.samples.clear();
      this.samplesRate = sampleRate;
    }
    let data = this.samples.get(midi);
    if (!data) {
      data = synthesizePianoNote(midi, sampleRate);
      this.samples.set(midi, data);
    }
    return data;
  }

  /**
   * Flügel-Aufnahmen laden (aus dem Offline-Speicher der App). Bis sie bereit
   * sind – oder falls das Laden scheitert – spielt die Klaviersynthese.
   */
  private loadRecordings(ctx: AudioContext): void {
    this.recordings = new Map();
    this.recordingsReady = false;
    const base = import.meta.env.BASE_URL;
    Promise.all(
      PIANO_SAMPLES.map(async (s) => {
        const response = await fetch(`${base}${SAMPLE_FOLDER}${s.file}.wav`);
        if (!response.ok) throw new Error(`${s.file}: ${response.status}`);
        const buffer = await ctx.decodeAudioData(await response.arrayBuffer());
        return [s.file, buffer] as const;
      }),
    )
      .then((loaded) => {
        if (this.ctx !== ctx) return; // inzwischen neuer AudioContext
        this.recordings = new Map(loaded);
        this.recordingsReady = true;
        document.documentElement.dataset.klang = 'fluegel';
      })
      .catch(() => {
        document.documentElement.dataset.klang = 'synthese';
      });
  }

  /** Alle Tasten nach und nach im Hintergrund vorberechnen (eine pro Schritt) – nur als Ersatz. */
  private schedulePrewarm(): void {
    clearTimeout(this.prewarmTimer);
    const step = () => {
      const ctx = this.ctx;
      if (!ctx || this.recordingsReady) return;
      for (let midi = KEYBOARD_LOW_MIDI; midi <= KEYBOARD_HIGH_MIDI; midi++) {
        if (this.samplesRate === ctx.sampleRate && this.samples.has(midi)) continue;
        this.samplesFor(midi, ctx.sampleRate);
        this.prewarmTimer = window.setTimeout(step, 30);
        return;
      }
    };
    this.prewarmTimer = window.setTimeout(step, 1500);
  }

  /** Klang für eine Taste: Flügel-Aufnahme (wenn geladen), sonst Synthese */
  private soundFor(midi: number): Sound {
    if (this.recordingsReady) {
      const { sample, rate } = sampleFor(midi);
      const buffer = this.recordings.get(sample.file);
      if (buffer) return { buffer, rate, gain: sample.gain * RECORDING_LEVEL };
    }
    const ctx = this.ctx!;
    const data = this.samplesFor(midi, ctx.sampleRate);
    const buffer = ctx.createBuffer(1, data.length, ctx.sampleRate);
    buffer.getChannelData(0).set(data);
    return { buffer, rate: 1, gain: 1 };
  }

  /** Spielt geplante Töne; laufende Töne werden vorher kurz ausgeblendet. */
  play(notes: readonly ScheduledNote[]): void {
    const detail: PlayEventDetail = {
      notes: notes.map((n) => ({ ...n, frequency: frequencyFromMidi(n.midi) })),
    };
    window.dispatchEvent(new CustomEvent<PlayEventDetail>(PLAY_EVENT, { detail }));

    this.unlock();
    const ctx = this.ctx;
    if (!ctx || !this.master) return;

    // Töne zuerst bereitstellen (beim allerersten Mal werden sie ausgerechnet),
    // erst danach die Startzeit festlegen – so beginnt nichts „in der Vergangenheit".
    const sounds = detail.notes.map((n) => this.soundFor(n.midi));
    const now = ctx.currentTime;
    this.fadeOutAll(now);
    const start = now + START_DELAY;
    // gleichzeitige Töne leiser, damit die Summe nicht übersteuert
    const simultaneous = notes.filter((n) => n.offset === notes[0]?.offset).length;
    const level = simultaneous > 1 ? 1.3 / Math.sqrt(simultaneous) : notes.length > 2 ? 1.05 : 1.3;
    detail.notes.forEach((n, i) => this.startVoice(sounds[i], n.midi, start + n.offset, n.hold, level));
  }

  private startVoice(sound: Sound, midi: number, t: number, hold: number, level: number): void {
    const voice = scheduleVoice(
      this.ctx!,
      this.master!,
      sound.buffer,
      t,
      hold,
      level * sound.gain,
      panFor(midi),
      () => {
        this.voices.delete(voice);
      },
      sound.rate,
    );
    this.voices.add(voice);
  }

  /** Blendet alle laufenden (und geplanten) Töne in ~50 ms knackfrei aus. */
  private fadeOutAll(now: number): void {
    for (const voice of this.voices) {
      voice.kill.gain.cancelScheduledValues(now);
      voice.kill.gain.setValueAtTime(1, now);
      voice.kill.gain.setTargetAtTime(0, now, 0.015);
      for (const s of voice.sources) {
        try {
          s.stop(now + 0.15);
        } catch {
          /* bereits gestoppt */
        }
      }
      this.voices.delete(voice);
    }
  }

  /** Nur für iOS < 17 (ohne Audio-Session-API): stummes HTML-Audio im Loop. */
  private ensureSilentAudioFallback(): void {
    if (!needsSilentAudioFallback()) return;
    if (!this.silentAudio) {
      const audio = document.createElement('audio');
      audio.setAttribute('x-webkit-airplay', 'deny');
      audio.preload = 'auto';
      audio.loop = true;
      audio.src = URL.createObjectURL(createSilentWav());
      this.silentAudio = audio;
    }
    if (this.silentAudio.paused && !document.hidden) {
      this.silentAudio.play().catch(() => undefined);
    }
  }
}

/** Stereo-Position wie am Klavier: tiefe Töne links, hohe rechts */
export function panFor(midi: number): number {
  const mid = (KEYBOARD_LOW_MIDI + KEYBOARD_HIGH_MIDI) / 2;
  const half = (KEYBOARD_HIGH_MIDI - KEYBOARD_LOW_MIDI) / 2;
  return Math.max(-1, Math.min(1, ((midi - mid) / half) * PAN_WIDTH));
}

/**
 * Plant einen Ton: vorberechneter Klavierton, beim Loslassen gedämpft.
 * (eigene Funktion, damit sie sich auch mit einem OfflineAudioContext prüfen lässt)
 */
export function scheduleVoice(
  ctx: BaseAudioContext,
  destination: AudioNode,
  buffer: AudioBuffer,
  t: number,
  hold: number,
  level: number,
  pan = 0,
  onEnded?: () => void,
  rate = 1,
): Voice {
  const source = ctx.createBufferSource();
  source.buffer = buffer;
  // Tonhöhe: Aufnahme um höchstens einen Halbton verschieben (+ Stimmungsausgleich)
  source.playbackRate.value = rate;

  // Lautstärke; der Puffer selbst beginnt bei 0, daher kein Anstieg nötig
  const env = ctx.createGain();
  env.gain.setValueAtTime(level, t);
  // Dämpfer beim Loslassen
  env.gain.setTargetAtTime(0, t + hold, DAMPER_TIME_CONSTANT);

  const kill = ctx.createGain();
  kill.gain.value = 1;

  const nodes: AudioNode[] = [env, kill];
  source.connect(env);
  env.connect(kill);
  if (pan !== 0 && typeof ctx.createStereoPanner === 'function') {
    const panner = ctx.createStereoPanner();
    panner.pan.value = pan;
    kill.connect(panner);
    panner.connect(destination);
    nodes.push(panner);
  } else {
    kill.connect(destination);
  }

  const end = Math.min(t + hold + DAMPER_TAIL, t + buffer.duration / rate);
  source.start(t);
  source.stop(end);
  source.onended = () => {
    source.disconnect();
    for (const n of nodes) n.disconnect();
    onEnded?.();
  };
  return { sources: [source], nodes, kill };
}

function setPlaybackAudioSession(): void {
  const nav = navigator as AudioSessionNavigator;
  try {
    if (nav.audioSession) nav.audioSession.type = 'playback';
  } catch {
    /* nicht unterstützt */
  }
}

function needsSilentAudioFallback(): boolean {
  return isIOS() && !('audioSession' in navigator);
}

/** Erzeugt eine halbe Sekunde Stille als WAV im Speicher (8 kHz, 8 Bit, mono). */
function createSilentWav(): Blob {
  const samples = 4000;
  const buffer = new ArrayBuffer(44 + samples);
  const view = new DataView(buffer);
  const writeText = (offset: number, text: string) => {
    for (let i = 0; i < text.length; i++) view.setUint8(offset + i, text.charCodeAt(i));
  };
  writeText(0, 'RIFF');
  view.setUint32(4, 36 + samples, true);
  writeText(8, 'WAVE');
  writeText(12, 'fmt ');
  view.setUint32(16, 16, true); // Länge des fmt-Blocks
  view.setUint16(20, 1, true); // PCM
  view.setUint16(22, 1, true); // mono
  view.setUint32(24, 8000, true); // Abtastrate
  view.setUint32(28, 8000, true); // Bytes pro Sekunde
  view.setUint16(32, 1, true); // Blockgröße
  view.setUint16(34, 8, true); // Bits pro Abtastwert
  writeText(36, 'data');
  view.setUint32(40, samples, true);
  for (let i = 0; i < samples; i++) view.setUint8(44 + i, 128); // 128 = Nulllinie bei 8 Bit
  return new Blob([buffer], { type: 'audio/wav' });
}
