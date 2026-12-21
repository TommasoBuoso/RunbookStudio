import { expect, test } from '@playwright/test';
import { videoPixels } from '../media';
import { rm, readFile } from 'node:fs/promises';
import { basename, dirname, resolve } from 'node:path';
import { pathToFileURL } from 'node:url';
import { setupProjectsMock, runPublisherExample, expectPublished, publicationCalls, openMetadata, insert, selectBlock, preparePublication, publishable } from './projects-helpers';

let sharedSampleCatalog = '';
let sharedSampleRoot = '';

test.beforeAll(async () => {
  const stdout = await runPublisherExample('publish_sample');
  sharedSampleCatalog = stdout.trim();
  sharedSampleRoot = dirname(dirname(sharedSampleCatalog));
  expect(basename(sharedSampleRoot)).toMatch(/^runbook-sample-/);
});

test.afterAll(async () => {
  if (sharedSampleRoot) {
    await rm(sharedSampleRoot, { recursive: true, force: true });
  }
});

test.beforeEach(async ({ page }) => {
  await setupProjectsMock(page);
});

test('published command copies offline in Edge and falls back to literal selection', async ({ page, context }) => {
  const catalog = sharedSampleCatalog;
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
  const catalog = sharedSampleCatalog;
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
