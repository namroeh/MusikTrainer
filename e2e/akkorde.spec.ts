import { expect, test, type Page } from '@playwright/test';
import { CHORD_TYPES, buildChord, chordPattern, findChordType, positionsFor } from '../src/chords';
import { quizItems } from '../src/chord-quiz';
import { findRoot } from '../src/notes';
import { clearPlays, freq, plays, recordPlays } from './helpers';

test.beforeEach(async ({ page }) => {
  await recordPlays(page);
  await page.goto('/');
  await expect(page.locator('.key')).toHaveCount(25);
  await page.getByRole('radio', { name: 'Akkorde', exact: true }).click();
});

const lit = (page: Page) =>
  page.locator('.key.lit').evaluateAll((els) => els.map((e) => Number((e as HTMLElement).dataset.midi)).sort((a, b) => a - b));

test('Akkorde lernen: Standard C-Dur, Töne leuchten mit Namen, erklingt gleichzeitig', async ({ page }) => {
  await expect(page.locator('#chord-types .cchip[data-type="dur"]')).toHaveAttribute('aria-checked', 'true');
  await clearPlays(page);
  await page.locator('#chord-again').click();
  const notes = (await plays(page))[0];
  expect(notes.map((n) => n.midi)).toEqual([60, 64, 67]);
  expect(notes.every((n) => n.offset === 0)).toBe(true);
  notes.forEach((n) => expect(n.frequency).toBeCloseTo(freq(n.midi), 6));
  expect(await lit(page)).toEqual([60, 64, 67]);
  await expect(page.locator('.key[data-midi="64"] .key-note')).toHaveText('E');
  await expect(page.locator('#chord-title')).toHaveText('C-Dur');
  await expect(page.locator('#chord-notes')).toHaveText('C – E – G');
  await expect(page.locator('#chord-structure')).toHaveText('Aufbau: große Terz + kleine Terz');
  // Akkorde: keine Intervall-Symbole, keine abgedunkelten Tasten
  await expect(page.locator('.key-symbol:not([hidden])')).toHaveCount(0);
  await expect(page.locator('.key.out-of-range')).toHaveCount(0);
});

test('Akkorde lernen: Grundton, Akkordart und Lage wählen', async ({ page }) => {
  await page.locator('#chord-root').selectOption('D');
  await page.locator('#chord-types .cchip[data-type="moll"]').click();
  await expect(page.locator('#chord-title')).toHaveText('d-Moll');
  await expect(page.locator('#chord-notes')).toHaveText('D – F – A');

  await clearPlays(page);
  await page.locator('#chord-position').selectOption({ label: 'Sextakkord' });
  expect((await plays(page))[0].map((n) => n.midi)).toEqual([65, 69, 74]);
  await expect(page.locator('#chord-notes')).toHaveText('F – A – D');
  await expect(page.locator('#chord-sub')).toContainText('Sextakkord');

  // Septakkord: vier Lagen
  await page.locator('#chord-root').selectOption('G');
  await page.locator('#chord-types .cchip[data-type="dom7"]').click();
  await expect(page.locator('#chord-position option')).toHaveCount(4);
  await page.locator('#chord-position').selectOption({ label: 'Sekundakkord' });
  await expect(page.locator('#chord-notes')).toHaveText('F – G – H – D');
  expect(await lit(page)).toEqual([65, 67, 71, 74]);

  // Doppelvorzeichen mit Tastenname
  await page.locator('#chord-root').selectOption('C');
  await page.locator('#chord-types .cchip[data-type="vermindert7"]').click();
  await page.locator('#chord-position').selectOption({ label: 'Grundstellung' });
  await expect(page.locator('#chord-notes')).toHaveText('C – Es – Ges – Heses (A)');
});

test('Akkorde lernen: gebrochen auf- und abwärts', async ({ page }) => {
  await page.getByRole('radio', { name: 'nacheinander', exact: true }).click();
  await clearPlays(page);
  await page.locator('#chord-again').click();
  let notes = (await plays(page))[0];
  expect(notes.map((n) => n.midi)).toEqual([60, 64, 67]);
  expect(notes[1].offset).toBeGreaterThan(notes[0].offset);

  await page.getByRole('radio', { name: 'abwärts', exact: true }).click();
  await clearPlays(page);
  await page.locator('#chord-again').click();
  notes = (await plays(page))[0];
  expect(notes.map((n) => n.midi)).toEqual([67, 64, 60]);

  // die Wiedergabeart der Intervalle bleibt davon unberührt
  await page.getByRole('radio', { name: 'Intervalle', exact: true }).click();
  await expect(page.getByRole('radio', { name: 'nacheinander', exact: true })).toHaveAttribute('aria-checked', 'true');
});

/** Liest die gefragte Akkordart+Lage aus den gespielten Tönen ab (wie ein gutes Gehör) */
function identify(midis: number[], inversions: boolean) {
  const pattern = [...midis].sort((a, b) => a - b).map((m, _i, arr) => m - arr[0]).join(',');
  const cfg = { basic: true, altered: true, seventh: true, inversions };
  for (const item of quizItems(cfg)) {
    const p = chordPattern(buildChord(findRoot('C')!, findChordType(item.typeId)!, item.position)).join(',');
    if (p === pattern) return item;
  }
  throw new Error(`unbekanntes Muster ${pattern}`);
}

async function startQuiz(page: Page) {
  await page.getByRole('radio', { name: 'Quiz', exact: true }).click();
  await expect(page.locator('#cq-next')).toHaveText('Start');
}

async function nextChord(page: Page) {
  await clearPlays(page);
  await page.locator('#cq-next').click();
  const all = await plays(page);
  expect(all).toHaveLength(1);
  return all[0].map((n) => n.midi);
}

test('Akkord-Quiz: richtig und falsch, Auflösung und Zähler', async ({ page }) => {
  await startQuiz(page);
  // Standard: Dur/Moll + vermindert/übermäßig, ohne Septakkorde und Umkehrungen
  await expect(page.locator('#cq-cats .cat-toggle[aria-pressed="true"]')).toHaveCount(2);
  await expect(page.locator('#cq-inversions')).toHaveAttribute('aria-checked', 'false');

  let midis = await nextChord(page);
  expect(midis).toHaveLength(3);
  await expect(page.locator('#cq-types .cchip')).toHaveCount(4);
  // Einstellungen während der Frage ausgeblendet
  await expect(page.locator('#cq-cats')).toBeHidden();
  // Tonnamen erst nach der Antwort
  await expect(page.locator('.key-note:not([hidden])')).toHaveCount(0);

  let item = identify(midis, false);
  await page.locator(`#cq-types .cchip[data-type="${item.typeId}"]`).click();
  await expect(page.locator('#cq-status')).toHaveText('Richtig!');
  await expect(page.locator('#cq-score')).toHaveText('Richtig: 1 von 1');
  await expect(page.locator('#cq-result')).toBeVisible();
  await expect(page.locator('.key-note:not([hidden])')).toHaveCount(3);

  midis = await nextChord(page);
  item = identify(midis, false);
  const wrong = ['dur', 'moll', 'vermindert', 'uebermaessig'].find((t) => t !== item.typeId)!;
  await page.locator(`#cq-types .cchip[data-type="${wrong}"]`).click();
  await expect(page.locator('#cq-status')).toHaveText('Leider falsch');
  await expect(page.locator(`#cq-types .cchip[data-type="${wrong}"]`)).toHaveClass(/wrong/);
  await expect(page.locator(`#cq-types .cchip[data-type="${item.typeId}"]`)).toHaveClass(/correct/);
  await expect(page.locator('#cq-score')).toHaveText('Richtig: 1 von 2');
  const stats = await page.evaluate(() => JSON.parse(localStorage.getItem('intervall-trainer:akkord-statistik') ?? '{}'));
  expect(stats[`${item.typeId}:0`].wrong).toBe(1);
});

test('Akkord-Quiz mit Septakkorden und Umkehrungen', async ({ page }) => {
  await startQuiz(page);
  await page.locator('#cq-cats .cat-toggle', { hasText: 'Septakkorde' }).click();
  await page.locator('#cq-inversions').click();
  await expect(page.locator('#cq-cats .cat-toggle[aria-pressed="true"]')).toHaveCount(3);

  let rightOnes = 0;
  for (let i = 0; i < 12; i++) {
    const midis = await nextChord(page);
    const item = identify(midis, true);
    await expect(page.locator('#cq-types .cchip')).toHaveCount(9);
    // Lage erst nach der Akkordart wählbar
    await expect(page.locator('#cq-positions .cchip').first()).toBeDisabled();
    await page.locator(`#cq-types .cchip[data-type="${item.typeId}"]`).click();
    if (findChordType(item.typeId)!.symmetric) {
      await expect(page.locator('#cq-status')).toHaveText('Richtig!');
    } else {
      await expect(page.locator('#cq-positions .cchip')).toHaveCount(positionsFor(findChordType(item.typeId)!).length);
      await page.locator(`#cq-positions .cchip[data-position="${item.position}"]`).click();
      await expect(page.locator('#cq-status')).toHaveText('Richtig!');
    }
    rightOnes++;
  }
  await expect(page.locator('#cq-score')).toHaveText(`Richtig: ${rightOnes} von ${rightOnes}`);

  // Akkordart richtig, Lage falsch
  let midis: number[];
  let item: ReturnType<typeof identify>;
  do {
    midis = await nextChord(page);
    item = identify(midis, true);
    if (findChordType(item.typeId)!.symmetric) await page.locator('#cq-next').click(); // auflösen, nächste
  } while (findChordType(item.typeId)!.symmetric);
  await page.locator(`#cq-types .cchip[data-type="${item.typeId}"]`).click();
  const wrongPos = item.position === 0 ? 1 : 0;
  await page.locator(`#cq-positions .cchip[data-position="${wrongPos}"]`).click();
  await expect(page.locator('#cq-status')).toHaveText('Akkordart richtig, Lage falsch');
  await expect(page.locator(`#cq-positions .cchip[data-position="${item.position}"]`)).toHaveClass(/correct/);
  await expect(page.locator(`#cq-positions .cchip[data-position="${wrongPos}"]`)).toHaveClass(/wrong/);
  // Auflösung zeigt die Töne in der gefragten Lage (Anzahl wie gespielt)
  await expect(page.locator('#cq-notes')).toHaveText(new RegExp(`^[^–]+( – [^–]+){${midis.length - 1}}$`));
  await expect(page.locator('#cq-sub')).toContainText(positionsFor(findChordType(item.typeId)!)[item.position].name);

  // „Auswahl ändern" bringt die Einstellungen zurück
  await page.locator('#cq-settings').or(page.locator('#cq-settings-inline')).locator('visible=true').first().click();
  await expect(page.locator('#cq-cats')).toBeVisible();
  await expect(page.locator('#cq-next')).toHaveText('Weiter');
});

test('Akkord-Quiz: Grundton fest und mindestens eine Gruppe', async ({ page }) => {
  await startQuiz(page);
  await page.locator('#cq-root').selectOption('Es');
  // alle Gruppen aus → die letzte bleibt an
  await page.locator('#cq-cats .cat-toggle', { hasText: 'vermindert' }).click();
  await page.locator('#cq-cats .cat-toggle', { hasText: 'Dur & Moll' }).click();
  await expect(page.locator('#cq-cats .cat-toggle[aria-pressed="true"]')).toHaveCount(1);
  for (let i = 0; i < 5; i++) {
    const midis = await nextChord(page);
    expect(midis[0]).toBe(63); // Grundstellung auf Es
    await page.locator('#cq-next').click(); // auflösen
    await expect(page.locator('#cq-sub')).toContainText('Grundstellung');
  }
  // Einstellungen bleiben nach dem Neuladen
  await page.reload();
  await expect(page.getByRole('radio', { name: 'Akkorde', exact: true })).toHaveAttribute('aria-checked', 'true');
  await expect(page.locator('#cq-root')).toHaveValue('Es');
  await expect(page.locator('#cq-cats .cat-toggle[aria-pressed="true"]')).toHaveCount(1);
});

test('alle Akkordarten sind im Lernbereich wählbar', async ({ page }) => {
  for (const type of CHORD_TYPES) {
    await page.locator(`#chord-types .cchip[data-type="${type.id}"]`).click();
    await expect(page.locator(`#chord-types .cchip[data-type="${type.id}"]`)).toHaveAttribute('aria-checked', 'true');
    await expect(page.locator('.key.lit')).toHaveCount(type.tones.length);
  }
});
