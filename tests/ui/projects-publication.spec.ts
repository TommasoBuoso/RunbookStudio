import { expect, test } from '@playwright/test';
import { videoPixels } from '../media';
import { rm, readFile } from 'node:fs/promises';
import { basename, dirname, resolve } from 'node:path';
import { pathToFileURL } from 'node:url';
import { setupProjectsMock, runPublisherExample, expectPublished, publicationCalls, openMetadata, insert, selectBlock, preparePublication, publishable } from './projects-helpers';

test.beforeEach(async ({ page }) => {
  await setupProjectsMock(page);
});

test('clean editor keeps publication actions after panels without a verification dialog', async ({ page }) => {
  await page.getByRole('button', { name: 'Scegli archivio', exact: true }).click();
  await page.getByRole('button', { name: 'Nuova guida', exact: true }).click();
  const publish = page.getByRole('button', { name: 'Pubblica', exact: true });
  const withdraw = page.getByRole('button', { name: 'Ritira guida', exact: true });
  const cleanup = page.getByRole('button', { name: 'Pulisci versioni precedenti', exact: true });
  await expect(page.getByText('Salvato', { exact: true })).toHaveCount(0);
  await expect(page.getByRole('status')).toHaveCount(0);
  await expect(page.getByLabel('Verificatore', { exact: true })).toHaveCount(0);
  await expect(page.getByRole('dialog', { name: 'Verifica e pubblicazione', exact: true })).toHaveCount(0);
  await expect(page.getByRole('heading', { name: 'Anteprima', exact: true })).toBeVisible();
  await expect(publish).toBeEnabled();
  await expect(withdraw).toBeDisabled();
  await expect(cleanup).toBeDisabled();
  await expect(page.getByText('Registratore video', { exact: true })).toHaveCount(0);
  await expect(page.getByRole('link', { name: 'Strumenti del catalogo campione' })).toHaveCount(0);
  await expect(page.getByText('Gli originali del progetto possono contenere dati sensibili.', { exact: false })).toHaveCount(0);
  for (const action of [publish, withdraw, cleanup]) {
    expect(await action.evaluate(element => {
      const panels = document.querySelector('.panels')!;
      return !panels.contains(element) && !!(panels.compareDocumentPosition(element) & Node.DOCUMENT_POSITION_FOLLOWING);
    })).toBe(true);
  }
  await openMetadata(page);
  await page.getByLabel('Titolo guida', { exact: true }).fill('Bozza');
  await expect(publish).toBeEnabled();
  await expect(withdraw).toBeDisabled();
  await expect(cleanup).toBeDisabled();
  await expect(page.getByRole('status').filter({ hasText: 'Salvataggio' })).toBeVisible();
  await expect(page.getByRole('button', { name: 'Elenco progetti', exact: true })).toBeEnabled();
  await expect(page.getByText('Salvato', { exact: true })).toHaveCount(0);
});

test('published command copies offline in Edge and falls back to literal selection', async ({ page, context }) => {
  const stdout = await runPublisherExample('publish_sample');
  const catalog = stdout.trim();
  const temporary = dirname(dirname(catalog));
  expect(basename(temporary)).toMatch(/^runbook-sample-/);
  try {
    await context.setOffline(true);
    await page.addInitScript(() => Object.defineProperty(navigator, 'clipboard', { configurable: true, value: {
      writeText: async (text: string) => {
        if ((window as any).__denyCopy) throw new Error('Clipboard denied');
        (window as any).__copied = text;
      },
    } }));
    await page.goto(pathToFileURL(resolve(dirname(catalog), 'guides/offline-sample/index.html')).href);
    const themeToggle = page.getByRole('button', { name: 'Modalità scura', exact: true });
    await expect(themeToggle).toHaveText('☾');
    for (const width of [1280, 375]) {
      await page.setViewportSize({ width, height: 800 });
      const heading = await page.locator('h1').boundingBox();
      const toggle = await themeToggle.boundingBox();
      expect(heading).not.toBeNull();
      expect(toggle).not.toBeNull();
      expect(Math.abs(heading!.y - toggle!.y)).toBeLessThan(1);
      expect(toggle!.x).toBeGreaterThanOrEqual(heading!.x + heading!.width - 56);
      expect(toggle!.x + toggle!.width).toBeLessThanOrEqual(width);
    }
    await themeToggle.click();
    await expect(themeToggle).toHaveText('☀');
    await expect(page.locator('body')).toHaveCSS('background-color', 'rgb(0, 0, 0)');
    await expect(page.locator('body')).toHaveCSS('color', 'rgb(255, 255, 255)');
    await page.reload();
    await expect(themeToggle).toHaveAttribute('aria-pressed', 'true');
    await themeToggle.click();
    await expect(page.locator('body')).toHaveCSS('background-color', 'rgb(255, 255, 255)');
    const copy = page.getByRole('button', { name: 'Copia comando', exact: true });
    await copy.click();
    await expect(page.getByRole('status')).toHaveText('Copiato. Nessun comando eseguito.');
    expect(await page.evaluate(() => (window as any).__copied)).toBe('echo Esempio offline');
    await page.evaluate(() => (window as any).__denyCopy = true);
    await copy.click();
    await expect(page.getByRole('status')).toContainText('premi Ctrl+C');
    expect(await page.evaluate(() => window.getSelection()?.toString())).toBe('echo Esempio offline');
  } finally {
    await page.goto('about:blank');
    await rm(temporary, { recursive: true, force: true });
  }
});

test('published catalog toggles dark mode offline, persists, and shares theme with guides', async ({ page, context }) => {
  const stdout = await runPublisherExample('publish_sample');
  const catalog = stdout.trim();
  const temporary = dirname(dirname(catalog));
  expect(basename(temporary)).toMatch(/^runbook-sample-/);
  try {
    await context.setOffline(true);
    const catalogUrl = pathToFileURL(catalog).href;
    await page.goto(catalogUrl);
    const themeToggle = page.getByRole('button', { name: 'Modalità scura', exact: true });
    await expect(themeToggle).toHaveText('☾');
    await expect(themeToggle).toHaveAttribute('aria-pressed', 'false');
    for (const width of [1280, 375]) {
      await page.setViewportSize({ width, height: 800 });
      const heading = await page.locator('h1').boundingBox();
      const toggle = await themeToggle.boundingBox();
      expect(heading).not.toBeNull();
      expect(toggle).not.toBeNull();
      expect(Math.abs(heading!.y - toggle!.y)).toBeLessThan(1);
      expect(toggle!.x).toBeGreaterThanOrEqual(heading!.x + heading!.width - 56);
      expect(toggle!.x + toggle!.width).toBeLessThanOrEqual(width);
    }
    await themeToggle.click();
    await expect(themeToggle).toHaveText('☀');
    await expect(themeToggle).toHaveAttribute('aria-pressed', 'true');
    await expect(page.locator('body')).toHaveCSS('background-color', 'rgb(0, 0, 0)');
    await expect(page.locator('body')).toHaveCSS('color', 'rgb(255, 255, 255)');
    await expect(page.locator('#search')).toHaveCSS('background-color', 'rgb(0, 0, 0)');
    await expect(page.locator('#search')).toHaveCSS('color', 'rgb(255, 255, 255)');

    await page.reload();
    await expect(themeToggle).toHaveAttribute('aria-pressed', 'true');
    await expect(page.locator('body')).toHaveCSS('background-color', 'rgb(0, 0, 0)');

    await page.locator('#guides a').first().click();
    await expect(page.locator('h1')).not.toHaveText('Catalogo');
    const guideToggle = page.getByRole('button', { name: 'Modalità scura', exact: true });
    await expect(guideToggle).toHaveAttribute('aria-pressed', 'true');
    await expect(page.locator('body')).toHaveCSS('background-color', 'rgb(0, 0, 0)');

    await guideToggle.click();
    await expect(guideToggle).toHaveAttribute('aria-pressed', 'false');
    await page.goto(catalogUrl);
    await expect(themeToggle).toHaveAttribute('aria-pressed', 'false');
    await expect(page.locator('body')).toHaveCSS('background-color', 'rgb(255, 255, 255)');
  } finally {
    await page.goto('about:blank');
    await rm(temporary, { recursive: true, force: true });
  }
});

test('author imported and trimmed publication plays actual local MP4 offline in Edge', async ({ page, context }) => {
  test.slow();
  const stdout = await runPublisherExample('video_sample');
  const { html, root } = JSON.parse(stdout);
  expect(basename(root)).toMatch(/^runbook-video-/);
  try {
    await context.setOffline(true);
    await page.goto(pathToFileURL(html).href);
    const video = page.locator('video[aria-label="Dimostrazione tagliata"]');
    await expect(video).toBeVisible();
    await expect.poll(() => video.evaluate((node: HTMLVideoElement) => node.readyState)).toBeGreaterThanOrEqual(2);
    const duration = await video.evaluate((node: HTMLVideoElement) => node.duration);
    expect(duration).toBeGreaterThan(0.9); expect(duration).toBeLessThan(1.1);
    await video.evaluate((node: HTMLVideoElement) => { node.muted = true; return node.play(); });
    await expect.poll(() => video.evaluate((node: HTMLVideoElement) => node.currentTime)).toBeGreaterThan(0);
    await expect.poll(() => video.evaluate((node: HTMLVideoElement) => (node as any).webkitAudioDecodedByteCount)).toBeGreaterThan(0);
    const src = await video.evaluate((node: HTMLVideoElement) => node.currentSrc);
    expect(src).toMatch(/^file:.*\.mp4$/);
    const exported = await readFile(new URL(src));
    const pixel = await videoPixels(page, exported, 1, 1, 0.5);
    expect(pixel[1]).toBeGreaterThan(220); expect(pixel[0]).toBeLessThan(35); expect(pixel[2]).toBeLessThan(35);
    const frequency = await page.evaluate(async bytes => {
      const context = new AudioContext();
      try {
        const audio = await context.decodeAudioData(new Uint8Array(bytes).buffer);
        const samples = audio.getChannelData(0);
        const start = Math.floor(audio.sampleRate * 0.2), end = Math.floor(audio.sampleRate * 0.8);
        let crossings = 0;
        for (let i = start + 1; i < end; i++) if (samples[i - 1] <= 0 && samples[i] > 0) crossings++;
        return crossings * audio.sampleRate / (end - start);
      } finally { await context.close(); }
    }, [...exported]);
    expect(frequency).toBeGreaterThan(860); expect(frequency).toBeLessThan(900);
  } finally {
    await page.goto('about:blank');
    await rm(root, { recursive: true, force: true });
  }
});

test('published choices and distinct error paths are explicit offline reader links in Edge', async ({ page, context }) => {
  const stdout = await runPublisherExample('publish_sample');
  const catalog = stdout.trim();
  const temporary = dirname(dirname(catalog));
  expect(basename(temporary)).toMatch(/^runbook-sample-/);
  try {
    await context.setOffline(true);
    const caller = pathToFileURL(resolve(dirname(catalog), 'guides/choice-sample/index.html')).href;
    await page.goto(caller);
    await expect(page.getByRole('heading', { name: 'Scelta condizionale', exact: true })).toBeVisible();
    await expect(page.getByRole('link', { name: 'Se serve aiuto', exact: true })).toBeVisible();
    await page.getByRole('link', { name: 'Se pronto', exact: true }).click();
    await expect(page).toHaveURL(/#fine$/);
    await expect(page.getByRole('heading', { name: 'Fine', exact: true })).toBeInViewport();
    await page.getByRole('link', { name: 'In caso di errore: percorso alternativo', exact: true }).click();
    await expect(page.getByRole('heading', { name: 'Consultare una guida offline', exact: true })).toBeVisible();
    await page.goto(caller);
    await page.getByRole('link', { name: 'Se serve aiuto', exact: true }).click();
    await expect(page.getByRole('heading', { name: 'Consultare una guida offline', exact: true })).toBeVisible();
  } finally {
    await page.goto('about:blank');
    await rm(temporary, { recursive: true, force: true });
  }
});

test('direct publish autosaves dirty draft, locks editor while publishing, shows errors inline, and retries after reopen', async ({ page }) => {
  await page.clock.install();
  await preparePublication(page, 'Pubblicabile');
  const publishButton = page.getByRole('button', { name: 'Pubblica', exact: true });
  await page.evaluate(() => (window as any).__TAURI_INTERNALS__.invoke('test_readiness', { blockers: ['Dati della guida incompleti'] }));
  await publishButton.click();
  await expect(page.getByRole('alert')).toContainText('Dati della guida incompleti');
  await page.evaluate(() => (window as any).__TAURI_INTERNALS__.invoke('test_readiness', { blockers: [] }));
  await page.evaluate(() => (window as any).__TAURI_INTERNALS__.invoke('test_publication', { fail: true, pause: true }));
  await publishButton.click();
  await expect(page.getByLabel('Titolo guida', { exact: true })).toBeDisabled();
  await expect(page.getByRole('textbox', { name: 'Azione testuale 1', exact: true })).toHaveAttribute('contenteditable', 'false');
  await expect(page.getByRole('button', { name: 'Grassetto', exact: true })).toHaveCount(0);
  await expect(page.getByRole('button', { name: 'Annulla', exact: true })).toBeDisabled();
  await expect(page.getByRole('button', { name: 'Elenco progetti', exact: true })).toBeDisabled();
  await expect(page.getByRole('button', { name: 'Seleziona 1: Controlla', exact: true })).toBeDisabled();
  await expect(page.getByRole('button', { name: 'Ritira guida', exact: true })).toBeDisabled();
  await expect(publishButton).toBeDisabled();
  await expect(page.getByRole('button', { name: 'Pulisci versioni precedenti', exact: true })).toBeDisabled();
  expect((await publicationCalls(page)).at(-1)).toEqual({ command: 'publish_project', args: {} });
  await page.evaluate(() => (window as any).__TAURI_INTERNALS__.invoke('test_release_publication'));
  await expect(page.getByRole('alert')).toContainText('Destinazione non scrivibile');
  await page.clock.fastForward(5000);
  await expect(page.getByRole('alert')).toHaveCount(0);
  await page.getByRole('button', { name: 'Elenco progetti', exact: true }).click();
  await page.getByRole('button', { name: 'Pubblicabile', exact: true }).click();
  await page.evaluate(() => (window as any).__TAURI_INTERNALS__.invoke('test_publication', { fail: false, pause: false }));
  await publishButton.click();
  await expectPublished(page);
  await expect(page.getByRole('status')).toContainText('Guida pubblicata');
  expect((await publicationCalls(page)).at(-1)).toEqual({ command: 'publish_project', args: {} });
  await openMetadata(page);
  await page.getByLabel('Titolo guida', { exact: true }).fill('Bozza successiva');
  await expect(page.getByText('Versione pubblicata: ogni modifica crea una bozza.', { exact: true })).toHaveCount(0);
  await publishButton.click();
  await expectPublished(page);
  await expect(page.getByRole('button', { name: 'Elenco progetti', exact: true })).toBeEnabled();
});

for (const fail of [false, true]) test(`undo after ${fail ? 'failed' : 'successful'} publication keeps authoritative metadata and creates a draft`, async ({ page }) => {
  await preparePublication(page, 'Pubblica e annulla');
  const editor = page.getByRole('textbox', { name: 'Azione testuale 1', exact: true });
  const publishButton = page.getByRole('button', { name: 'Pubblica', exact: true });
  await expect(publishButton).toBeEnabled();
  await page.evaluate(fail => (window as any).__TAURI_INTERNALS__.invoke('test_publication', { fail, pause: false }), fail);
  await publishButton.click();
  if (fail) await expect(page.getByRole('alert')).toContainText('Destinazione non scrivibile');
  else await expectPublished(page);
  await page.getByRole('button', { name: 'Annulla', exact: true }).click();
  await expect(editor).toBeEmpty();
  await expect(page.getByText('Versione pubblicata: ogni modifica crea una bozza.', { exact: true })).toHaveCount(0);
  await expect(page.getByRole('button', { name: 'Elenco progetti', exact: true })).toBeEnabled();
  await expect(page.getByRole('alert')).toHaveCount(0);
  await page.getByRole('button', { name: 'Ripristina', exact: true }).click();
  await expect(editor).toHaveText('Apri la console');
  await expect(page.getByRole('button', { name: 'Elenco progetti', exact: true })).toBeEnabled();
  await expect(page.getByRole('alert')).toHaveCount(0);
  await page.getByRole('button', { name: 'Elenco progetti', exact: true }).click();
  await page.getByRole('button', { name: 'Pubblica e annulla', exact: true }).click();
  await expect(page.getByText('Versione pubblicata: ogni modifica crea una bozza.', { exact: true })).toHaveCount(0);
  await expect(editor).toHaveText('Apri la console');
});

test('manual withdrawal in action bar requires consent, shows errors in editor, survives reopen and allows republication', async ({ page }) => {
  await preparePublication(page, 'Da ritirare');
  const publishButton = page.getByRole('button', { name: 'Pubblica', exact: true });
  const withdraw = page.getByRole('button', { name: 'Ritira guida', exact: true });
  await expect(withdraw).toBeDisabled();
  await publishButton.click();
  await expectPublished(page);
  await expect(withdraw).toBeEnabled();
  page.once('dialog', dialog => dialog.dismiss());
  await withdraw.click();
  expect((await publicationCalls(page)).map((call: any) => call.command)).toEqual(['publish_project']);
  await page.evaluate(() => (window as any).__TAURI_INTERNALS__.invoke('test_withdrawal_blocked', { blocked: true }));
  page.once('dialog', dialog => dialog.accept());
  await withdraw.click();
  await expect(page.getByRole('alert')).toContainText('Riferimenti entranti: altra-guida');
  await expect(page.getByText('Versione pubblicata: ogni modifica crea una bozza.', { exact: true })).toBeVisible();
  await expect(withdraw).toBeEnabled();
  await page.evaluate(() => (window as any).__TAURI_INTERNALS__.invoke('test_withdrawal_blocked', { blocked: false }));
  await page.evaluate(() => (window as any).__TAURI_INTERNALS__.invoke('test_publication', { fail: false, pause: true }));
  page.once('dialog', dialog => dialog.accept());
  await withdraw.click();
  await expect(page.getByLabel('Titolo guida', { exact: true })).toBeDisabled();
  await expect(page.getByRole('button', { name: 'Annulla', exact: true })).toBeDisabled();
  await expect(page.getByRole('button', { name: 'Elenco progetti', exact: true })).toBeDisabled();
  await expect(publishButton).toBeDisabled();
  await expect(withdraw).toBeDisabled();
  await page.evaluate(() => (window as any).__TAURI_INTERNALS__.invoke('test_release_publication'));
  await page.evaluate(() => (window as any).__TAURI_INTERNALS__.invoke('test_publication', { fail: false, pause: false }));
  await expect(page.getByLabel('Titolo guida', { exact: true })).toHaveValue('Da ritirare');
  expect((await publicationCalls(page)).at(-1)).toEqual({ command: 'withdraw_project', args: { confirmed: true } });
  await page.getByRole('button', { name: 'Elenco progetti', exact: true }).click();
  await page.getByRole('button', { name: 'Da ritirare', exact: true }).click();
  await expect(withdraw).toBeDisabled();
  await expect(publishButton).toBeEnabled();
  await publishButton.click();
  await expectPublished(page);
  expect((await publicationCalls(page)).at(-1)).toEqual({ command: 'publish_project', args: {} });
  await expect(withdraw).toBeEnabled();
});

test('new operational blocks transition to draft while incomplete drafts still reopen and block publication', async ({ page }) => {
  await publishable(page);
  await page.evaluate(() => (window as any).__TAURI_INTERNALS__.invoke('test_readiness', { blockers: ['Contenuto incompleto'] }));
  await insert(page, 'command', 0, false);
  await expect(page.getByText('Versione pubblicata: ogni modifica crea una bozza.', { exact: true })).toHaveCount(0);
  await expect(page.getByRole('button', { name: 'Elenco progetti', exact: true })).toBeEnabled();
  await page.getByRole('button', { name: 'Elenco progetti', exact: true }).click();
  await page.getByRole('button', { name: 'Revisioni', exact: true }).click();
  await expect(page.getByLabel('Testo comando 1', { exact: true })).toHaveValue('');
  await page.getByRole('button', { name: 'Pubblica', exact: true }).click();
  await expect(page.getByRole('alert')).toContainText('Contenuto incompleto');
  await page.getByLabel('Etichetta comando 1', { exact: true }).fill('Console');
  const command = page.getByLabel('Testo comando 1', { exact: true });
  await command.fill('echo offline');
  await command.press('ControlOrMeta+z');
  await expect(command).toHaveValue('');
  await command.press('ControlOrMeta+Shift+z');
  await expect(command).toHaveValue('echo offline');
  await insert(page, 'warning', 0, false);
  await expect(page.getByRole('button', { name: 'Elenco progetti', exact: true })).toBeEnabled();
  await page.getByRole('button', { name: 'Pubblica', exact: true }).click();
  await expect(page.getByRole('alert')).toContainText('Contenuto incompleto');
  await page.evaluate(() => (window as any).__TAURI_INTERNALS__.invoke('test_readiness', { blockers: [] }));
  await page.getByLabel('Testo avviso 1', { exact: true }).fill('Non eseguire senza controllo');
  await expect(page.getByRole('button', { name: 'Elenco progetti', exact: true })).toBeEnabled();
  await page.getByRole('button', { name: 'Pubblica', exact: true }).click();
  await expectPublished(page);
  await page.evaluate(() => Object.defineProperty(navigator, 'clipboard', { configurable: true, value: { writeText: async (text: string) => { (window as any).__copied = text; } } }));
  await selectBlock(page, 2);
  await page.getByRole('button', { name: 'Copia comando', exact: true }).click();
  await expect(page.getByRole('status').filter({ hasText: 'Copiato. Nessun comando eseguito.' })).toBeVisible();
  expect(await page.evaluate(() => (window as any).__copied)).toBe('echo offline');
  await page.getByLabel('Testo avviso 1', { exact: true }).fill('Modificato');
  await expect(page.getByText('Versione pubblicata: ogni modifica crea una bozza.', { exact: true })).toHaveCount(0);
  await expect(page.getByRole('button', { name: 'Elenco progetti', exact: true })).toBeEnabled();
});

test('unavailable publication on reopen reports error and allows direct republication', async ({ page }) => {
  await publishable(page);
  await page.evaluate(() => (window as any).__TAURI_INTERNALS__.invoke('test_damage_catalog'));
  await page.getByRole('button', { name: 'Elenco progetti', exact: true }).click();
  await page.getByRole('button', { name: 'Revisioni', exact: true }).click();
  await expect(page.getByRole('alert')).toContainText('catalogo non valido');
  await page.getByRole('button', { name: 'Pubblica', exact: true }).click();
  await expectPublished(page);
  expect((await publicationCalls(page)).at(-1)).toEqual({ command: 'publish_project', args: {} });
});

test('replacement publishes directly without a version prompt; separate cleanup warns about OneDrive and stays enabled on drafts', async ({ page }) => {
  await publishable(page);
  const cleanup = page.getByRole('button', { name: 'Pulisci versioni precedenti', exact: true });
  await expect(cleanup).toBeDisabled();
  await openMetadata(page);
  await page.getByLabel('Titolo guida', { exact: true }).fill('Nuova revisione');
  await expect(page.getByRole('button', { name: 'Elenco progetti', exact: true })).toBeEnabled();
  await page.getByRole('button', { name: 'Pubblica', exact: true }).click();
  await expectPublished(page);
  await expect(cleanup).toBeEnabled();
  await expect(page.getByRole('region', { name: 'Versioni precedenti', exact: true })).toHaveCount(0);
  await expect(page.getByRole('button', { name: /^(Conserva|Elimina) versioni precedenti/ })).toHaveCount(0);
  expect((await publicationCalls(page)).map((call: any) => call.command)).toEqual(['publish_project', 'publish_project']);
  await page.getByLabel('Titolo guida', { exact: true }).fill('Bozza con versioni precedenti');
  await expect(cleanup).toBeEnabled();
  let warning = '';
  page.once('dialog', dialog => { warning = dialog.message(); return dialog.dismiss(); });
  await cleanup.click();
  expect(warning).toMatch(/OneDrive/);
  expect(warning).toMatch(/sincronizzate/);
  expect(warning).toMatch(/prima delle nuove risorse/);
  expect(warning).toMatch(/recupero/);
  expect(warning).toMatch(/non \u00e8 un backup/);
  expect(warning).toMatch(/sorgenti/);
  expect((await publicationCalls(page)).map((call: any) => call.command)).toEqual(['publish_project', 'publish_project']);
  page.once('dialog', dialog => dialog.accept());
  await cleanup.click();
  await expect.poll(async () => (await publicationCalls(page)).at(-1)).toEqual({ command: 'cleanup_project_publications', args: { confirmed: true } });
  await expect(cleanup).toBeDisabled();
});

test('non-blocking auto-cleanup warning is shown while keeping publication succeeded', async ({ page }) => {
  await preparePublication(page, 'Avviso pulizia');
  await page.evaluate(() => (window as any).__TAURI_INTERNALS__.invoke('test_cleanup_warning', { warning: 'Versione r1-v1: file bloccato' }));
  await page.getByRole('button', { name: 'Pubblica', exact: true }).click();
  await expectPublished(page);
  const warning = page.getByRole('note', { name: 'Avviso pulizia automatica', exact: true });
  await expect(warning).toBeVisible();
  await expect(warning).toContainText('Versione r1-v1: file bloccato');
  await expect(warning).toContainText('La guida è stata comunque pubblicata.');
  await openMetadata(page);
  await page.getByLabel('Titolo guida', { exact: true }).fill('Avviso pulizia aggiornato');
  await expect(warning).toHaveCount(0);
  await page.evaluate(() => (window as any).__TAURI_INTERNALS__.invoke('test_cleanup_warning', { warning: null }));
  await page.getByRole('button', { name: 'Pubblica', exact: true }).click();
  await expectPublished(page);
  await expect(warning).toHaveCount(0);
});

test('publication blockers are listed individually and cleared on edit', async ({ page }) => {
  await preparePublication(page, 'Guida con blocchi');
  await page.evaluate(() => (window as any).__TAURI_INTERNALS__.invoke('test_readiness', {
    blockers: [
      'Passaggio 1 (Prerequisiti), Blocco 1 (Comando): testo del comando mancante o non valido',
      'Passaggio 2 (Arresto), Blocco 1 (Avviso): testo dell’avviso mancante o non valido',
    ],
  }));
  await page.getByRole('button', { name: 'Pubblica', exact: true }).click();
  const problems = page.getByRole('region', { name: 'Problemi di pubblicazione', exact: true });
  await expect(problems).toBeVisible();
  await expect(problems.locator('li')).toHaveText([
    'Passaggio 1 (Prerequisiti), Blocco 1 (Comando): testo del comando mancante o non valido',
    'Passaggio 2 (Arresto), Blocco 1 (Avviso): testo dell’avviso mancante o non valido',
  ]);
  await page.getByLabel('Titolo passaggio', { exact: true }).fill('Prerequisiti aggiornati');
  await expect(problems).toHaveCount(0);
});

test('editor and published catalog display adaptive P1 logo and favicon in light and dark modes', async ({ page, context }) => {
  const favicon = page.locator('head link[rel="icon"]');
  await expect(favicon).toHaveAttribute('type', 'image/svg+xml');
  await expect(favicon).toHaveAttribute('href', '/favicon.svg');

  const heading = page.getByRole('heading', { name: 'RunbookStudio', exact: true });
  await expect(heading).toBeVisible();
  const mark = heading.locator('svg.brand-mark');
  await expect(mark).toBeVisible();
  await expect(mark).toHaveAttribute('aria-hidden', 'true');
  await expect(mark.locator('path.bg')).toHaveCSS('fill', 'rgb(255, 255, 255)');
  await expect(mark.locator('rect.fg')).toHaveCSS('fill', 'rgb(0, 0, 0)');

  const toggle = page.getByRole('button', { name: 'Modalità scura', exact: true });
  await toggle.click();
  await expect(mark.locator('path.bg')).toHaveCSS('fill', 'rgb(0, 0, 0)');
  await expect(mark.locator('rect.fg')).toHaveCSS('fill', 'rgb(255, 255, 255)');

  const stdout = await runPublisherExample('publish_sample');
  const catalog = stdout.trim();
  const temporary = dirname(dirname(catalog));
  try {
    await context.setOffline(true);
    await page.goto(pathToFileURL(catalog).href);
    await expect(page.locator('head link[rel="icon"]')).toHaveAttribute('href', 'favicon.svg');
    const catalogHeading = page.getByRole('heading', { name: 'Catalogo', exact: true });
    await expect(catalogHeading).toBeVisible();
    const catalogMark = catalogHeading.locator('svg.brand-mark');
    await expect(catalogMark).toBeVisible();
    await expect(catalogMark).toHaveAttribute('aria-hidden', 'true');
    await expect(catalogMark.locator('path.bg')).toHaveCSS('fill', 'rgb(255, 255, 255)');
    await expect(catalogMark.locator('rect.fg')).toHaveCSS('fill', 'rgb(0, 0, 0)');

    await page.getByRole('button', { name: 'Modalità scura', exact: true }).click();
    await expect(catalogMark.locator('path.bg')).toHaveCSS('fill', 'rgb(0, 0, 0)');
    await expect(catalogMark.locator('rect.fg')).toHaveCSS('fill', 'rgb(255, 255, 255)');

    await page.locator('#guides a').first().click();
    await expect(page.locator('head link[rel="icon"]')).toHaveAttribute('href', 'favicon.svg');
    await expect(page.locator('svg.brand-mark')).toHaveCount(0);
  } finally {
    await rm(temporary, { recursive: true, force: true });
  }
});
