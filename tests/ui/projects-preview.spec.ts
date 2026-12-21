import { expect, test } from '@playwright/test';
import { readFile } from 'node:fs/promises';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { setupProjectsMock, openMetadata, insert, blockAction, mediaField } from './projects-helpers';

test.beforeEach(async ({ page }) => {
  await setupProjectsMock(page);
});

test('inline images of the active step load independently of full guide preview completion', async ({ page }) => {
  await page.getByRole('button', { name: 'Scegli archivio', exact: true }).click();
  await page.getByRole('button', { name: 'Nuova guida', exact: true }).click();
  await page.evaluate(() => (window as any).__TAURI_INTERNALS__.invoke('test_hold_preview', { hold: true }));

  const pngBytes = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNk+A8AAQUBAScY42YAAAAASUVORK5CYII=', 'base64');
  await insert(page, 'image', 0, true);
  await page.locator('input[type="file"][accept*="image/png"]').setInputFiles({
    name: 'schermata.png',
    mimeType: 'image/png',
    buffer: pngBytes,
  });

  const inlineImage = page.locator('.writing-surface img.inline-image');
  await expect(inlineImage).toBeVisible();
  const initialSrc = await inlineImage.getAttribute('src');
  expect(initialSrc).toMatch(/^blob:/);

  await expect(page.getByRole('button', { name: 'Elenco progetti', exact: true })).toBeEnabled();
  await blockAction(page, 'Modifica immagine 1');
  const dialog = page.getByRole('dialog', { name: 'Modifica immagine', exact: true });
  await expect(dialog).toBeVisible();
  await dialog.getByRole('button', { name: 'Ritaglia (C)', exact: true }).click();
  await dialog.getByRole('button', { name: 'Applica immagine', exact: true }).click();
  await expect(dialog).not.toBeVisible();
  await expect(inlineImage).not.toHaveAttribute('src', initialSrc!);

  await page.evaluate(() => (window as any).__TAURI_INTERNALS__.invoke('test_release_preview'));
  await expect(page.getByRole('alert')).toHaveCount(0);
});

test('live preview updates preserve main window and same-step preview scroll, and step selection scrolls only inside preview', async ({ page }) => {
  await page.setViewportSize({ width: 1280, height: 600 });
  await page.getByRole('button', { name: 'Scegli archivio' }).click();
  await page.getByRole('button', { name: 'Nuova guida', exact: true }).click();
  await openMetadata(page);
  await page.getByLabel('Titolo passaggio', { exact: true }).fill('Primo');
  const firstEditor = page.getByRole('textbox', { name: 'Azione testuale 1', exact: true });
  await firstEditor.fill(Array(80).fill('Contenuto lungo del primo passaggio').join('\n'));
  await page.getByRole('button', { name: 'Aggiungi passaggio', exact: true }).click();
  await page.getByLabel('Titolo passaggio', { exact: true }).fill('Secondo');
  await page.getByRole('textbox', { name: 'Azione testuale 1', exact: true }).fill(Array(60).fill('Contenuto lungo del secondo passaggio').join('\n'));

  await page.getByRole('button', { name: 'Seleziona 1: Primo', exact: true }).click();
  const preview = page.frameLocator('iframe[title="Anteprima guida"]');
  await expect(preview.getByRole('heading', { name: 'Primo', exact: true })).toBeVisible();

  await firstEditor.locator('p').nth(15).click();
  const mainScrollBeforeTyping = await page.evaluate(() => window.scrollY);
  expect(mainScrollBeforeTyping).toBeGreaterThan(200);

  await page.locator('iframe[title="Anteprima guida"]').evaluate((f: HTMLIFrameElement) => f.contentWindow!.scrollTo(0, 420));
  await expect.poll(() => page.locator('iframe[title="Anteprima guida"]').evaluate((f: HTMLIFrameElement) => f.contentWindow!.scrollY)).toBeGreaterThanOrEqual(400);
  const previewScrollBeforeTyping = await page.locator('iframe[title="Anteprima guida"]').evaluate((f: HTMLIFrameElement) => f.contentWindow!.scrollY);

  await page.keyboard.type(' aggiornamento-live');
  await expect(preview.getByText('aggiornamento-live', { exact: false })).toBeVisible();

  expect(await page.evaluate(() => window.scrollY)).toBe(mainScrollBeforeTyping);
  const previewScrollAfterTyping = await page.locator('iframe[title="Anteprima guida"]').evaluate((f: HTMLIFrameElement) => f.contentWindow!.scrollY);
  expect(Math.abs(previewScrollAfterTyping - previewScrollBeforeTyping)).toBeLessThan(20);

  const secondStepButton = page.getByRole('button', { name: 'Seleziona 2: Secondo', exact: true });
  await secondStepButton.scrollIntoViewIfNeeded();
  const mainScrollBeforeStepChange = await page.evaluate(() => window.scrollY);
  expect(mainScrollBeforeStepChange).toBeGreaterThan(100);
  await secondStepButton.click();
  await expect.poll(() => page.locator('iframe[title="Anteprima guida"]').evaluate((f: HTMLIFrameElement) => f.contentWindow!.scrollY)).toBeGreaterThan(1000);
  await expect(preview.getByRole('heading', { name: 'Secondo', exact: true })).toBeInViewport();
  expect(await page.evaluate(() => window.scrollY)).toBe(mainScrollBeforeStepChange);
});

test('autosave does not trigger a redundant preview reload when project content is unchanged', async ({ page }) => {
  await page.getByRole('button', { name: 'Scegli archivio' }).click();
  await page.getByRole('button', { name: 'Nuova guida', exact: true }).click();
  const preview = page.frameLocator('iframe[title="Anteprima guida"]');
  await page.evaluate(() => (window as any).__TAURI_INTERNALS__.invoke('test_hold_save'));

  await page.getByRole('textbox', { name: 'Azione testuale 1', exact: true }).fill('Contenuto stabile');
  await expect(preview.getByText('Contenuto stabile', { exact: true })).toBeVisible();
  const callsBeforeAutosave = await page.evaluate(() => (window as any).__TAURI_INTERNALS__.invoke('test_preview_calls'));

  await page.evaluate(() => (window as any).__TAURI_INTERNALS__.invoke('test_release_save'));
  await expect(page.getByRole('button', { name: 'Elenco progetti', exact: true })).toBeEnabled();
  await page.waitForTimeout(250);

  const callsAfterAutosave = await page.evaluate(() => (window as any).__TAURI_INTERNALS__.invoke('test_preview_calls'));
  expect(callsAfterAutosave).toBe(callsBeforeAutosave);

  await page.getByRole('textbox', { name: 'Azione testuale 1', exact: true }).fill('Contenuto aggiornato');
  await expect(preview.getByText('Contenuto aggiornato', { exact: true })).toBeVisible();
  const callsAfterNextEdit = await page.evaluate(() => (window as any).__TAURI_INTERNALS__.invoke('test_preview_calls'));
  expect(callsAfterNextEdit).toBeGreaterThan(callsAfterAutosave);
});

test('preview opens immediately without initial debounce, loads images progressively via binary blob URLs, and supports lightbox zoom', async ({ page }) => {
  await page.getByRole('button', { name: 'Scegli archivio', exact: true }).click();
  await page.getByRole('button', { name: 'Nuova guida', exact: true }).click();
  await expect.poll(() => page.evaluate(() => (window as any).__TAURI_INTERNALS__.invoke('test_preview_fired_before_debounce')))
    .toBe(true);

  await openMetadata(page);
  await page.getByLabel('Titolo guida', { exact: true }).fill('Guida progressiva');
  await page.getByLabel('Titolo passaggio', { exact: true }).fill('Passaggio iniziale');
  await page.getByRole('textbox', { name: 'Azione testuale 1', exact: true }).fill('Testo subito visibile');

  const pngBytes = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNk+A8AAQUBAScY42YAAAAASUVORK5CYII=', 'base64');
  await insert(page, 'image', 0, true);
  await page.locator('input[type="file"][accept*="image/png"]').setInputFiles({
    name: 'schermata.png',
    mimeType: 'image/png',
    buffer: pngBytes,
  });
  await (await mediaField(page, 'Descrizione immagine 2')).fill('Schermata principale');
  await expect(page.getByRole('button', { name: 'Elenco progetti', exact: true })).toBeEnabled();

  await page.getByRole('button', { name: 'Elenco progetti', exact: true }).click();
  await page.evaluate(() => (window as any).__TAURI_INTERNALS__.invoke('test_hold_preview_image', { hold: true }));
  await page.getByRole('button', { name: 'Guida progressiva', exact: true }).click();

  await expect.poll(() => page.evaluate(() => (window as any).__TAURI_INTERNALS__.invoke('test_preview_fired_before_debounce')))
    .toBe(true);

  const iframe = page.locator('iframe[title="Anteprima guida"]');
  const preview = page.frameLocator('iframe[title="Anteprima guida"]');
  await expect(preview.getByRole('heading', { name: 'Guida progressiva', exact: true })).toBeVisible();
  await expect(preview.getByText('Testo subito visibile', { exact: true })).toBeVisible();
  await expect(preview.getByText('Caricamento immagine…', { exact: true })).toBeVisible();
  expect(await iframe.getAttribute('srcdoc')).not.toContain('data:image/png');

  await page.evaluate(() => (window as any).__TAURI_INTERNALS__.invoke('test_release_preview_image'));

  const previewImg = preview.getByRole('img', { name: 'Schermata principale', exact: true });
  await expect(previewImg).toBeVisible();
  const blobSrc = await previewImg.getAttribute('src');
  expect(blobSrc).toMatch(/^blob:/);
  await expect.poll(() => previewImg.evaluate((el: HTMLImageElement) => el.naturalWidth)).toBe(1);

  await preview.locator('figure[data-preview-media="image"] a').click();
  const lightbox = page.getByRole('dialog', { name: 'Immagine ingrandita', exact: true });
  await expect(lightbox).toBeVisible();
  await expect(lightbox.getByRole('img', { name: 'Schermata principale', exact: true })).toHaveAttribute('src', blobSrc!);
  await lightbox.getByRole('button', { name: 'Chiudi', exact: true }).click();
  await expect(lightbox).not.toBeVisible();
});

test('preview isolates a broken image error to its single block while keeping the rest of the guide readable', async ({ page }) => {
  await page.getByRole('button', { name: 'Scegli archivio', exact: true }).click();
  await page.getByRole('button', { name: 'Nuova guida', exact: true }).click();
  await page.getByRole('textbox', { name: 'Azione testuale 1', exact: true }).fill('Testo leggibile della guida');

  const pngBytes = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNk+A8AAQUBAScY42YAAAAASUVORK5CYII=', 'base64');
  await insert(page, 'image', 0, true);
  await page.locator('input[type="file"][accept*="image/png"]').setInputFiles({
    name: 'prima.png',
    mimeType: 'image/png',
    buffer: pngBytes,
  });
  await (await mediaField(page, 'Descrizione immagine 2')).fill('Immagine valida');

  await page.evaluate(() => (window as any).__TAURI_INTERNALS__.invoke('test_preview_image_error', {
    path: 'risorse/importata-2.png',
    error: 'Riapplicare gli oggetti immagine: livello annotazioni obsoleto',
  }));
  await insert(page, 'image', 1, true);
  await page.locator('input[type="file"][accept*="image/png"]').setInputFiles({
    name: 'seconda.png',
    mimeType: 'image/png',
    buffer: pngBytes,
  });
  await (await mediaField(page, 'Descrizione immagine 3')).fill('Immagine corrotta');

  const preview = page.frameLocator('iframe[title="Anteprima guida"]');
  await expect(preview.getByText('Testo leggibile della guida', { exact: true })).toBeVisible();
  await expect(preview.getByRole('img', { name: 'Immagine valida', exact: true })).toBeVisible();
  const brokenFigure = preview.locator('figure[data-media-path="risorse/importata-2.png"]');
  await expect(brokenFigure.getByRole('alert')).toContainText('Riapplicare gli oggetti immagine');
  await expect(page.locator('aside[aria-label="Anteprima"] > p[role="alert"]')).toHaveCount(0);
});

test('preview opens immediately with video placeholder and loads video progressively via binary blob URL', async ({ page }) => {
  await page.getByRole('button', { name: 'Scegli archivio', exact: true }).click();
  await page.getByRole('button', { name: 'Nuova guida', exact: true }).click();

  await openMetadata(page);
  await page.getByLabel('Titolo guida', { exact: true }).fill('Guida con video');
  await page.getByLabel('Titolo passaggio', { exact: true }).fill('Passaggio video');
  await page.getByRole('textbox', { name: 'Azione testuale 1', exact: true }).fill('Istruzioni subito visibili');

  const mp4Bytes = Buffer.from([0, 0, 0, 16, 102, 116, 121, 112, 105, 115, 111, 109, 0, 0, 0, 0, 0, 0, 0, 8, 109, 111, 111, 118, 0, 0, 0, 8, 109, 100, 97, 116]);
  await insert(page, 'video', 0, true);
  await page.locator('input[type="file"][accept*="video/mp4"]').setInputFiles({
    name: 'dimostrazione.mp4',
    mimeType: 'video/mp4',
    buffer: mp4Bytes,
  });
  await (await mediaField(page, 'Descrizione video 2')).fill('Dimostrazione principale');
  await expect(page.getByRole('button', { name: 'Elenco progetti', exact: true })).toBeEnabled();

  await page.getByRole('button', { name: 'Elenco progetti', exact: true }).click();
  await page.evaluate(() => (window as any).__TAURI_INTERNALS__.invoke('test_hold_preview_video', { hold: true }));
  await page.getByRole('button', { name: 'Guida con video', exact: true }).click();

  const iframe = page.locator('iframe[title="Anteprima guida"]');
  const preview = page.frameLocator('iframe[title="Anteprima guida"]');
  await expect(preview.getByRole('heading', { name: 'Guida con video', exact: true })).toBeVisible();
  await expect(preview.getByText('Istruzioni subito visibili', { exact: true })).toBeVisible();
  await expect(preview.getByText('Caricamento video…', { exact: true })).toBeVisible();
  const srcdoc = await iframe.getAttribute('srcdoc');
  expect(srcdoc).not.toContain('data:video/mp4');
  expect(srcdoc).toContain('media-src blob:');

  await page.evaluate(() => (window as any).__TAURI_INTERNALS__.invoke('test_release_preview_video'));

  const previewVideo = preview.locator('figure[data-preview-media="video"] video');
  await expect(previewVideo).toBeVisible();
  await expect(previewVideo).toHaveAttribute('aria-label', 'Dimostrazione principale');
  await expect(previewVideo).toHaveAttribute('src', /^blob:/);
  const videoCalls = await page.evaluate(() => (window as any).__TAURI_INTERNALS__.invoke('test_preview_video_calls'));
  expect(videoCalls.length).toBeGreaterThan(0);
  expect(videoCalls.at(-1).block.path).toBe('risorse/video-1.mp4');
});

test('preview isolates a broken video error to its single block while keeping the rest of the guide readable', async ({ page }) => {
  await page.getByRole('button', { name: 'Scegli archivio', exact: true }).click();
  await page.getByRole('button', { name: 'Nuova guida', exact: true }).click();
  await page.getByRole('textbox', { name: 'Azione testuale 1', exact: true }).fill('Testo leggibile accanto al video');
  await expect(page.getByRole('button', { name: 'Elenco progetti', exact: true })).toBeEnabled();

  const mp4Bytes = Buffer.from([0, 0, 0, 16, 102, 116, 121, 112, 105, 115, 111, 109, 0, 0, 0, 0, 0, 0, 0, 8, 109, 111, 111, 118, 0, 0, 0, 8, 109, 100, 97, 116]);
  await insert(page, 'video', 0, true);
  await page.locator('input[type="file"][accept*="video/mp4"]').setInputFiles({
    name: 'primo.mp4',
    mimeType: 'video/mp4',
    buffer: mp4Bytes,
  });
  await (await mediaField(page, 'Descrizione video 2')).fill('Video valido');
  await expect(page.getByRole('button', { name: 'Elenco progetti', exact: true })).toBeEnabled();

  await page.evaluate(() => (window as any).__TAURI_INTERNALS__.invoke('test_preview_video_error', {
    path: 'risorse/video-2.mp4',
    error: 'Riapplicare il taglio video',
  }));
  await page.getByRole('button', { name: 'Aggiungi passaggio', exact: true }).click();
  await expect(page.getByRole('button', { name: 'Elenco progetti', exact: true })).toBeEnabled();
  await insert(page, 'video', 0, true);
  await page.locator('input[type="file"][accept*="video/mp4"]').setInputFiles({
    name: 'secondo.mp4',
    mimeType: 'video/mp4',
    buffer: mp4Bytes,
  });
  await (await mediaField(page, 'Descrizione video 1')).fill('Video con binding obsoleto');

  const preview = page.frameLocator('iframe[title="Anteprima guida"]');
  await expect(preview.getByText('Testo leggibile accanto al video', { exact: true })).toBeVisible();
  const validVideo = preview.locator('figure[data-media-path="risorse/video-1.mp4"] video');
  await expect(validVideo).toBeVisible();
  await expect(validVideo).toHaveAttribute('src', /^blob:/);
  const brokenFigure = preview.locator('figure[data-media-path="risorse/video-2.mp4"]');
  await expect(brokenFigure.getByRole('alert')).toContainText('Riapplicare il taglio video');
  await expect(page.locator('aside[aria-label="Anteprima"] > p[role="alert"]')).toHaveCount(0);
});

test('preview lazily loads media near the viewport on open, loads off-screen media on scroll or step selection, and avoids duplicate requests', async ({ page }) => {
  await page.setViewportSize({ width: 1280, height: 600 });
  await page.getByRole('button', { name: 'Scegli archivio', exact: true }).click();
  await page.getByRole('button', { name: 'Nuova guida', exact: true }).click();

  const pngBytes = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNk+A8AAQUBAScY42YAAAAASUVORK5CYII=', 'base64');
  const mp4Bytes = Buffer.from([0, 0, 0, 16, 102, 116, 121, 112, 105, 115, 111, 109, 0, 0, 0, 0, 0, 0, 0, 8, 109, 111, 111, 118, 0, 0, 0, 8, 109, 100, 97, 116]);

  await openMetadata(page);
  await page.getByLabel('Titolo guida', { exact: true }).fill('Guida lunga lazy');
  await page.getByLabel('Titolo passaggio', { exact: true }).fill('Primo visibile');
  await page.getByRole('textbox', { name: 'Azione testuale 1', exact: true }).fill('Introduzione breve');
  await insert(page, 'image', 0, true);
  await page.locator('input[type="file"][accept*="image/png"]').setInputFiles({
    name: 'visibile.png',
    mimeType: 'image/png',
    buffer: pngBytes,
  });
  await (await mediaField(page, 'Descrizione immagine 2')).fill('Immagine visibile');
  await insert(page, 'video', 1, true);
  await page.locator('input[type="file"][accept*="video/mp4"]').setInputFiles({
    name: 'visibile.mp4',
    mimeType: 'video/mp4',
    buffer: mp4Bytes,
  });
  await (await mediaField(page, 'Descrizione video 3')).fill('Video visibile');

  await page.getByRole('button', { name: 'Aggiungi passaggio', exact: true }).click();
  await page.getByLabel('Titolo passaggio', { exact: true }).fill('Secondo spaziatore');
  await page.getByRole('textbox', { name: 'Azione testuale 1', exact: true }).fill(Array(90).fill('Contenuto di separazione per spingere i media fuori schermo').join('\n'));

  await page.getByRole('button', { name: 'Aggiungi passaggio', exact: true }).click();
  await page.getByLabel('Titolo passaggio', { exact: true }).fill('Terzo lontano');
  await page.getByRole('textbox', { name: 'Azione testuale 1', exact: true }).fill('Passaggio lontano fuori viewport');
  await insert(page, 'image', 0, true);
  await page.locator('input[type="file"][accept*="image/png"]').setInputFiles({
    name: 'lontana.png',
    mimeType: 'image/png',
    buffer: pngBytes,
  });
  await (await mediaField(page, 'Descrizione immagine 2')).fill('Immagine lontana');
  await insert(page, 'video', 1, true);
  await page.locator('input[type="file"][accept*="video/mp4"]').setInputFiles({
    name: 'lontano.mp4',
    mimeType: 'video/mp4',
    buffer: mp4Bytes,
  });
  await (await mediaField(page, 'Descrizione video 3')).fill('Video lontano');
  await expect(page.getByRole('button', { name: 'Elenco progetti', exact: true })).toBeEnabled();

  await page.getByRole('button', { name: 'Elenco progetti', exact: true }).click();
  const imageCallsBeforeOpen = (await page.evaluate(() => (window as any).__TAURI_INTERNALS__.invoke('test_preview_image_calls'))).length;
  const videoCallsBeforeOpen = (await page.evaluate(() => (window as any).__TAURI_INTERNALS__.invoke('test_preview_video_calls'))).length;

  await page.getByRole('button', { name: 'Guida lunga lazy', exact: true }).click();
  const iframe = page.locator('iframe[title="Anteprima guida"]');
  const preview = page.frameLocator('iframe[title="Anteprima guida"]');

  await expect(preview.getByRole('img', { name: 'Immagine visibile', exact: true })).toBeVisible();
  await expect(preview.locator('figure[data-media-path="risorse/video-1.mp4"] video')).toBeVisible();
  await page.waitForTimeout(150);

  const imageCallsAfterOpen = (await page.evaluate(() => (window as any).__TAURI_INTERNALS__.invoke('test_preview_image_calls'))).slice(imageCallsBeforeOpen);
  const videoCallsAfterOpen = (await page.evaluate(() => (window as any).__TAURI_INTERNALS__.invoke('test_preview_video_calls'))).slice(videoCallsBeforeOpen);
  expect(imageCallsAfterOpen.some((call: any) => call.path === 'risorse/importata-1.png')).toBe(true);
  expect(imageCallsAfterOpen.some((call: any) => call.path === 'risorse/importata-2.png')).toBe(false);
  expect(videoCallsAfterOpen.map((call: any) => call.block.path)).toEqual(['risorse/video-1.mp4']);
  await expect(preview.locator('figure[data-media-path="risorse/importata-2.png"] .preview-media-slot')).toHaveText('Caricamento immagine…');
  await expect(preview.locator('figure[data-media-path="risorse/video-2.mp4"] .preview-media-slot')).toHaveText('Caricamento video…');

  await iframe.evaluate((el: HTMLIFrameElement) => {
    const win = el.contentWindow!;
    win.scrollTo(0, el.contentDocument!.documentElement.scrollHeight);
  });

  await expect(preview.getByRole('img', { name: 'Immagine lontana', exact: true })).toBeVisible();
  await expect(preview.locator('figure[data-media-path="risorse/video-2.mp4"] video')).toBeVisible();

  const imageCallsAfterScroll = (await page.evaluate(() => (window as any).__TAURI_INTERNALS__.invoke('test_preview_image_calls'))).slice(imageCallsBeforeOpen);
  const videoCallsAfterScroll = (await page.evaluate(() => (window as any).__TAURI_INTERNALS__.invoke('test_preview_video_calls'))).slice(videoCallsBeforeOpen);
  const farImageCount = imageCallsAfterScroll.filter((call: any) => call.path === 'risorse/importata-2.png').length;
  const farVideoCount = videoCallsAfterScroll.filter((call: any) => call.block.path === 'risorse/video-2.mp4').length;
  expect(farImageCount).toBe(1);
  expect(farVideoCount).toBe(1);

  await iframe.evaluate((el: HTMLIFrameElement) => el.contentWindow!.scrollTo(0, 0));
  await page.waitForTimeout(100);
  await iframe.evaluate((el: HTMLIFrameElement) => el.contentWindow!.scrollTo(0, el.contentDocument!.documentElement.scrollHeight));
  await page.waitForTimeout(100);

  const imageCallsAfterRepeatedScroll = (await page.evaluate(() => (window as any).__TAURI_INTERNALS__.invoke('test_preview_image_calls'))).slice(imageCallsBeforeOpen);
  const videoCallsAfterRepeatedScroll = (await page.evaluate(() => (window as any).__TAURI_INTERNALS__.invoke('test_preview_video_calls'))).slice(videoCallsBeforeOpen);
  expect(imageCallsAfterRepeatedScroll.filter((call: any) => call.path === 'risorse/importata-2.png').length).toBe(1);
  expect(videoCallsAfterRepeatedScroll.filter((call: any) => call.block.path === 'risorse/video-2.mp4').length).toBe(1);

  await page.getByRole('button', { name: 'Elenco progetti', exact: true }).click();
  const imageCallsBeforeSecondOpen = (await page.evaluate(() => (window as any).__TAURI_INTERNALS__.invoke('test_preview_image_calls'))).length;
  const videoCallsBeforeSecondOpen = (await page.evaluate(() => (window as any).__TAURI_INTERNALS__.invoke('test_preview_video_calls'))).length;

  await page.getByRole('button', { name: 'Guida lunga lazy', exact: true }).click();
  await expect(preview.getByRole('img', { name: 'Immagine visibile', exact: true })).toBeVisible();
  await page.waitForTimeout(150);

  const videoCallsBeforeStepSelect = (await page.evaluate(() => (window as any).__TAURI_INTERNALS__.invoke('test_preview_video_calls'))).slice(videoCallsBeforeSecondOpen);
  expect(videoCallsBeforeStepSelect.map((call: any) => call.block.path)).toEqual(['risorse/video-1.mp4']);

  await page.getByRole('button', { name: 'Seleziona 3: Terzo lontano', exact: true }).click();
  await expect(preview.getByRole('img', { name: 'Immagine lontana', exact: true })).toBeVisible();
  await expect(preview.locator('figure[data-media-path="risorse/video-2.mp4"] video')).toBeVisible();

  const imageCallsAfterStepSelect = (await page.evaluate(() => (window as any).__TAURI_INTERNALS__.invoke('test_preview_image_calls'))).slice(imageCallsBeforeSecondOpen);
  const videoCallsAfterStepSelect = (await page.evaluate(() => (window as any).__TAURI_INTERNALS__.invoke('test_preview_video_calls'))).slice(videoCallsBeforeSecondOpen);
  expect(imageCallsAfterStepSelect.some((call: any) => call.path === 'risorse/importata-2.png')).toBe(true);
  expect(videoCallsAfterStepSelect.filter((call: any) => call.block.path === 'risorse/video-2.mp4').length).toBe(1);
});

test('preview revokes blob URLs on single-media replacement, hiding preview, and switching project', async ({ page }) => {
  await page.evaluate(() => {
    const revoked: string[] = [];
    const originalRevoke = URL.revokeObjectURL.bind(URL);
    (window as any).__revokedBlobUrls = revoked;
    URL.revokeObjectURL = (url: string) => {
      revoked.push(url);
      return originalRevoke(url);
    };
  });

  await page.getByRole('button', { name: 'Scegli archivio', exact: true }).click();
  await page.getByRole('button', { name: 'Nuova guida', exact: true }).click();

  const pngBytes = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNk+A8AAQUBAScY42YAAAAASUVORK5CYII=', 'base64');
  const mp4Bytes = Buffer.from([0, 0, 0, 16, 102, 116, 121, 112, 105, 115, 111, 109, 0, 0, 0, 0, 0, 0, 0, 8, 109, 111, 111, 118, 0, 0, 0, 8, 109, 100, 97, 116]);

  await page.getByRole('textbox', { name: 'Azione testuale 1', exact: true }).fill('Testo iniziale');
  await insert(page, 'image', 0, true);
  await page.locator('input[type="file"][accept*="image/png"]').setInputFiles({
    name: 'schermata.png',
    mimeType: 'image/png',
    buffer: pngBytes,
  });
  await (await mediaField(page, 'Descrizione immagine 2')).fill('Schermata da modificare');
  await insert(page, 'video', 1, true);
  await page.locator('input[type="file"][accept*="video/mp4"]').setInputFiles({
    name: 'clip.mp4',
    mimeType: 'video/mp4',
    buffer: mp4Bytes,
  });
  await (await mediaField(page, 'Descrizione video 3')).fill('Clip di prova');
  await expect(page.getByRole('button', { name: 'Elenco progetti', exact: true })).toBeEnabled();

  const preview = page.frameLocator('iframe[title="Anteprima guida"]');
  const previewImg = preview.getByRole('img', { name: 'Schermata da modificare', exact: true });
  const previewVideo = preview.locator('figure[data-media-path="risorse/video-1.mp4"] video');
  await expect(previewImg).toBeVisible();
  await expect(previewVideo).toBeVisible();

  const initialImageBlob = await previewImg.getAttribute('src');
  const initialVideoBlob = await previewVideo.getAttribute('src');
  expect(initialImageBlob).toMatch(/^blob:/);
  expect(initialVideoBlob).toMatch(/^blob:/);

  await blockAction(page, 'Modifica immagine 2');
  const dialog = page.getByRole('dialog', { name: 'Modifica immagine', exact: true });
  await expect(dialog).toBeVisible();
  await dialog.getByRole('button', { name: 'Ritaglia (C)', exact: true }).click();
  await dialog.getByRole('button', { name: 'Applica immagine', exact: true }).click();
  await expect(dialog).not.toBeVisible();

  await expect(previewImg).not.toHaveAttribute('src', initialImageBlob!);
  const replacedImageBlob = await previewImg.getAttribute('src');
  expect(replacedImageBlob).toMatch(/^blob:/);
  await expect.poll(() => page.evaluate((url) => (window as any).__revokedBlobUrls.includes(url), initialImageBlob!)).toBe(true);

  const videoBlobBeforeHide = await previewVideo.getAttribute('src');
  expect(videoBlobBeforeHide).toMatch(/^blob:/);

  await page.getByRole('button', { name: 'Nascondi anteprima', exact: true }).click();
  await expect(page.locator('iframe[title="Anteprima guida"]')).toHaveCount(0);
  await expect.poll(() => page.evaluate((urls: string[]) => urls.every(url => (window as any).__revokedBlobUrls.includes(url)), [replacedImageBlob!, videoBlobBeforeHide!])).toBe(true);

  await page.getByRole('button', { name: 'Mostra anteprima', exact: true }).click();
  await expect(previewImg).toBeVisible();
  await expect(previewVideo).toBeVisible();
  const reopenedImageBlob = await previewImg.getAttribute('src');
  const reopenedVideoBlob = await previewVideo.getAttribute('src');
  expect(reopenedImageBlob).toMatch(/^blob:/);
  expect(reopenedVideoBlob).toMatch(/^blob:/);
  expect(reopenedImageBlob).not.toBe(replacedImageBlob);
  expect(reopenedVideoBlob).not.toBe(videoBlobBeforeHide);

  await expect(page.getByRole('button', { name: 'Elenco progetti', exact: true })).toBeEnabled();
  await page.getByRole('button', { name: 'Elenco progetti', exact: true }).click();
  await expect.poll(() => page.evaluate((urls: string[]) => urls.every(url => (window as any).__revokedBlobUrls.includes(url)), [reopenedImageBlob!, reopenedVideoBlob!])).toBe(true);
});

test('live text edits update preview in-place without reloading iframe, triggering media IPCs, or losing scroll, theme, and mounted media nodes', async ({ page }) => {
  await page.setViewportSize({ width: 1280, height: 600 });
  const sampleMp4 = await readFile(resolve(dirname(fileURLToPath(import.meta.url)), '../../fixtures/sample/risorse/esempio.mp4'));
  await page.evaluate(source => (window as any).__TAURI_INTERNALS__.invoke('test_recording_source', { source }), `data:video/mp4;base64,${sampleMp4.toString('base64')}`);
  await page.getByRole('button', { name: 'Modalità scura', exact: true }).click();
  await page.getByRole('button', { name: 'Scegli archivio', exact: true }).click();
  await page.getByRole('button', { name: 'Nuova guida', exact: true }).click();

  const pngBytes = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNk+A8AAQUBAScY42YAAAAASUVORK5CYII=', 'base64');

  await openMetadata(page);
  await page.getByLabel('Titolo guida', { exact: true }).fill('Guida iniziale');
  await page.getByLabel('Titolo passaggio', { exact: true }).fill('Passaggio iniziale');
  const textEditor = page.getByRole('textbox', { name: 'Azione testuale 1', exact: true });
  await textEditor.fill('Testo iniziale');

  await insert(page, 'image', 0, true);
  await page.locator('input[type="file"][accept*="image/png"]').setInputFiles({
    name: 'schermata.png',
    mimeType: 'image/png',
    buffer: pngBytes,
  });
  await (await mediaField(page, 'Descrizione immagine 2')).fill('Schermata stabile');

  await insert(page, 'video', 1, true);
  await page.locator('input[type="file"][accept*="video/mp4"]').setInputFiles({
    name: 'clip.mp4',
    mimeType: 'video/mp4',
    buffer: sampleMp4,
  });
  await (await mediaField(page, 'Descrizione video 3')).fill('Video stabile');

  await insert(page, 'command', 2, true);
  const commandField = page.getByRole('textbox', { name: /^Testo comando \d+$/ });
  await commandField.fill('echo prima');

  await insert(page, 'warning', 2, true);
  const warningField = page.getByRole('textbox', { name: /^Testo avviso \d+$/ });
  await warningField.fill('Avviso iniziale');

  await page.getByRole('button', { name: 'Aggiungi passaggio', exact: true }).click();
  await page.getByLabel('Titolo passaggio', { exact: true }).fill('Secondo passaggio lungo');
  await page.getByRole('textbox', { name: 'Azione testuale 1', exact: true }).fill(Array(60).fill('Riga di contesto').join('\n'));
  await page.getByRole('button', { name: 'Seleziona 1: Passaggio iniziale', exact: true }).click();

  const iframe = page.locator('iframe[title="Anteprima guida"]');
  const preview = page.frameLocator('iframe[title="Anteprima guida"]');
  const previewImg = preview.getByRole('img', { name: 'Schermata stabile', exact: true });
  const previewVideo = preview.locator('figure[data-media-path="risorse/video-1.mp4"] video');

  await expect(previewImg).toBeVisible();
  await expect(previewVideo).toBeVisible();
  await expect(preview.locator('html')).toHaveAttribute('data-theme', 'dark');
  await expect(preview.getByText('Avviso iniziale', { exact: true })).toBeVisible();

  await expect.poll(() => previewVideo.evaluate((node: HTMLVideoElement) => node.readyState)).toBeGreaterThanOrEqual(2);
  await previewVideo.evaluate(async (node: HTMLVideoElement) => {
    node.muted = true;
    node.loop = true;
    node.playbackRate = 0.25;
    node.currentTime = 0.2;
    await node.play();
  });
  await expect.poll(() => previewVideo.evaluate((node: HTMLVideoElement) => !node.paused && node.currentTime >= 0.2)).toBe(true);
  const videoTimeBefore = await previewVideo.evaluate((node: HTMLVideoElement) => node.currentTime);

  await iframe.evaluate((el: HTMLIFrameElement) => {
    const doc = el.contentDocument!;
    el.contentWindow!.scrollTo(0, 180);
    const img = doc.querySelector('figure[data-preview-media="image"] img')!;
    const video = doc.querySelector('figure[data-preview-media="video"] video')!;
    let mediaDetached = false;
    const observer = new MutationObserver(mutations => {
      for (const mutation of mutations) {
        for (const removed of mutation.removedNodes) {
          if (removed === img || removed === video || (removed instanceof Element && (removed.contains(img) || removed.contains(video)))) {
            mediaDetached = true;
          }
        }
      }
    });
    observer.observe(doc.body, { childList: true, subtree: true });
    (window as any).__previewInPlaceCheck = {
      doc,
      img,
      video,
      imgSrc: img.getAttribute('src'),
      videoSrc: video.getAttribute('src'),
      wasDetached: () => mediaDetached,
      disconnect: () => observer.disconnect(),
    };
  });

  const scrollBefore = await iframe.evaluate((el: HTMLIFrameElement) => el.contentWindow!.scrollY);
  expect(scrollBefore).toBeGreaterThan(100);
  const imageCallsBefore = (await page.evaluate(() => (window as any).__TAURI_INTERNALS__.invoke('test_preview_image_calls'))).length;
  const videoCallsBefore = (await page.evaluate(() => (window as any).__TAURI_INTERNALS__.invoke('test_preview_video_calls'))).length;

  await commandField.fill('echo dopo');
  await warningField.fill('Avviso aggiornato');
  await expect(preview.getByText('echo dopo', { exact: true })).toBeVisible();
  await expect(preview.getByText('Avviso aggiornato', { exact: true })).toBeVisible();
  const scrollAfterInViewEdits = await iframe.evaluate((el: HTMLIFrameElement) => el.contentWindow!.scrollY);
  expect(Math.abs(scrollAfterInViewEdits - scrollBefore)).toBeLessThan(20);

  await page.getByLabel('Titolo guida', { exact: true }).fill('Guida aggiornata');
  await page.getByLabel('Titolo passaggio', { exact: true }).fill('Passaggio aggiornato');
  await textEditor.locator('p').first().click();
  await page.keyboard.type(' modificato');

  await expect(preview.getByRole('heading', { name: 'Guida aggiornata', exact: true })).toBeVisible();
  await expect(preview.getByRole('heading', { name: 'Passaggio aggiornato', exact: true })).toBeVisible();
  await expect(preview.getByText('modificato', { exact: false })).toBeVisible();

  const imageCallsAfter = (await page.evaluate(() => (window as any).__TAURI_INTERNALS__.invoke('test_preview_image_calls'))).length;
  const videoCallsAfter = (await page.evaluate(() => (window as any).__TAURI_INTERNALS__.invoke('test_preview_video_calls'))).length;
  expect(imageCallsAfter).toBe(imageCallsBefore);
  expect(videoCallsAfter).toBe(videoCallsBefore);

  const inPlace = await iframe.evaluate((el: HTMLIFrameElement) => {
    const check = (window as any).__previewInPlaceCheck;
    check.disconnect();
    const doc = el.contentDocument!;
    const img = doc.querySelector('figure[data-preview-media="image"] img');
    const video = doc.querySelector('figure[data-preview-media="video"] video');
    return {
      sameDoc: doc === check.doc,
      sameImg: img === check.img,
      sameVideo: video === check.video,
      sameImgSrc: img?.getAttribute('src') === check.imgSrc,
      sameVideoSrc: video?.getAttribute('src') === check.videoSrc,
      videoPaused: (video as HTMLVideoElement | null)?.paused ?? true,
      videoCurrentTime: (video as HTMLVideoElement | null)?.currentTime ?? 0,
      videoPlaybackRate: (video as HTMLVideoElement | null)?.playbackRate ?? 1,
      detached: check.wasDetached(),
      theme: doc.documentElement.dataset.theme,
      scrollY: el.contentWindow!.scrollY,
    };
  });

  expect(inPlace.sameDoc).toBe(true);
  expect(inPlace.sameImg).toBe(true);
  expect(inPlace.sameVideo).toBe(true);
  expect(inPlace.sameImgSrc).toBe(true);
  expect(inPlace.sameVideoSrc).toBe(true);
  expect(inPlace.videoPaused).toBe(false);
  expect(inPlace.videoCurrentTime).toBeGreaterThan(0);
  expect(inPlace.videoCurrentTime).toBeGreaterThanOrEqual(videoTimeBefore);
  expect(inPlace.videoPlaybackRate).toBe(0.25);
  expect(inPlace.detached).toBe(false);
  expect(inPlace.theme).toBe('dark');
});

test('empty srcdoc reset during recovery does not mark preview ready or drop head CSP and styles', async ({ page }) => {
  await page.getByRole('button', { name: 'Scegli archivio', exact: true }).click();
  await page.getByRole('button', { name: 'Nuova guida', exact: true }).click();
  await openMetadata(page);
  await page.getByLabel('Titolo guida', { exact: true }).fill('Guida prima del conflitto');
  await expect(page.getByRole('button', { name: 'Elenco progetti', exact: true })).toBeEnabled();

  const iframe = page.locator('iframe[title="Anteprima guida"]');
  const preview = page.frameLocator('iframe[title="Anteprima guida"]');
  await expect(preview.getByRole('heading', { name: 'Guida prima del conflitto', exact: true })).toBeVisible();

  await page.evaluate(() => (window as any).__TAURI_INTERNALS__.invoke('test_conflict'));
  await page.getByLabel('Titolo guida', { exact: true }).fill('Guida in conflitto');
  await expect(page.getByRole('alert')).toContainText('Conflitto');

  await page.evaluate(() => (window as any).__TAURI_INTERNALS__.invoke('test_hold_preview', { hold: true }));
  await page.getByRole('button', { name: 'Riapri versione locale', exact: true }).click();

  await expect.poll(() => iframe.evaluate((el: HTMLIFrameElement) => ({
    srcdoc: el.getAttribute('srcdoc'),
    hasCsp: !!el.contentDocument?.head.querySelector('meta[http-equiv="Content-Security-Policy"]'),
  }))).toEqual({ srcdoc: '', hasCsp: false });

  await page.evaluate(() => (window as any).__TAURI_INTERNALS__.invoke('test_release_preview'));
  await expect(preview.getByRole('heading', { name: 'Guida in conflitto', exact: true })).toBeVisible();

  const headState = await iframe.evaluate((el: HTMLIFrameElement) => ({
    csp: el.contentDocument?.head.querySelector('meta[http-equiv="Content-Security-Policy"]')?.getAttribute('content') ?? null,
    styleCount: el.contentDocument?.head.querySelectorAll('style').length ?? 0,
  }));
  expect(headState.csp).toContain("default-src 'none'");
  expect(headState.styleCount).toBeGreaterThan(0);
});

test('adding, modifying, or removing a single media block updates only that media in preview without disturbing unchanged media, and re-showing preview reflects in-place edits', async ({ page }) => {
  await page.evaluate(() => {
    const revoked: string[] = [];
    const originalRevoke = URL.revokeObjectURL.bind(URL);
    (window as any).__revokedBlobUrls = revoked;
    URL.revokeObjectURL = (url: string) => {
      revoked.push(url);
      return originalRevoke(url);
    };
  });

  await page.getByRole('button', { name: 'Scegli archivio', exact: true }).click();
  await page.getByRole('button', { name: 'Nuova guida', exact: true }).click();

  const pngBytes = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNk+A8AAQUBAScY42YAAAAASUVORK5CYII=', 'base64');
  const mp4Bytes = Buffer.from([0, 0, 0, 16, 102, 116, 121, 112, 105, 115, 111, 109, 0, 0, 0, 0, 0, 0, 0, 8, 109, 111, 111, 118, 0, 0, 0, 8, 109, 100, 97, 116]);

  await page.getByRole('textbox', { name: 'Azione testuale 1', exact: true }).fill('Testo iniziale selettivo');
  await insert(page, 'image', 0, true);
  await page.locator('input[type="file"][accept*="image/png"]').setInputFiles({
    name: 'prima.png',
    mimeType: 'image/png',
    buffer: pngBytes,
  });
  await (await mediaField(page, 'Descrizione immagine 2')).fill('Prima immagine');

  await insert(page, 'video', 1, true);
  await page.locator('input[type="file"][accept*="video/mp4"]').setInputFiles({
    name: 'clip.mp4',
    mimeType: 'video/mp4',
    buffer: mp4Bytes,
  });
  await (await mediaField(page, 'Descrizione video 3')).fill('Video invariato');

  const iframe = page.locator('iframe[title="Anteprima guida"]');
  const preview = page.frameLocator('iframe[title="Anteprima guida"]');
  const firstImg = preview.getByRole('img', { name: 'Prima immagine', exact: true });
  const unchangedVideo = preview.locator('figure[data-media-path="risorse/video-1.mp4"] video');

  await expect(firstImg).toBeVisible();
  await expect(unchangedVideo).toBeVisible();

  await iframe.evaluate((el: HTMLIFrameElement) => {
    const doc = el.contentDocument!;
    const img1 = doc.querySelector('figure[data-media-path="risorse/importata-1.png"] img')!;
    const video = doc.querySelector('figure[data-media-path="risorse/video-1.mp4"] video')!;
    (window as any).__selectiveMedia = {
      doc,
      img1,
      img1Src: img1.getAttribute('src'),
      video,
      videoSrc: video.getAttribute('src'),
    };
  });

  const videoCallsBeforeEdit = (await page.evaluate(() => (window as any).__TAURI_INTERNALS__.invoke('test_preview_video_calls'))).length;

  await blockAction(page, 'Modifica immagine 2');
  const dialog = page.getByRole('dialog', { name: 'Modifica immagine', exact: true });
  await expect(dialog).toBeVisible();
  await dialog.getByRole('button', { name: 'Ritaglia (C)', exact: true }).click();
  await dialog.getByRole('button', { name: 'Applica immagine', exact: true }).click();
  await expect(dialog).not.toBeVisible();

  const img1OldSrc = await iframe.evaluate(() => (window as any).__selectiveMedia.img1Src as string);
  await expect(firstImg).not.toHaveAttribute('src', img1OldSrc);
  const img1EditedSrc = await firstImg.getAttribute('src');
  expect(img1EditedSrc).toMatch(/^blob:/);
  await expect.poll(() => page.evaluate((url) => (window as any).__revokedBlobUrls.includes(url), img1OldSrc)).toBe(true);

  const afterEdit = await iframe.evaluate((el: HTMLIFrameElement) => {
    const state = (window as any).__selectiveMedia;
    const doc = el.contentDocument!;
    const video = doc.querySelector('figure[data-media-path="risorse/video-1.mp4"] video');
    const img1 = doc.querySelector('figure[data-media-path="risorse/importata-1.png"] img')!;
    state.img1Edited = img1;
    state.img1EditedSrc = img1.getAttribute('src');
    return {
      sameDoc: doc === state.doc,
      sameVideo: video === state.video,
      sameVideoSrc: video?.getAttribute('src') === state.videoSrc,
    };
  });
  expect(afterEdit).toEqual({ sameDoc: true, sameVideo: true, sameVideoSrc: true });
  expect((await page.evaluate(() => (window as any).__TAURI_INTERNALS__.invoke('test_preview_video_calls'))).length).toBe(videoCallsBeforeEdit);

  const imageCallsBeforeAdd = (await page.evaluate(() => (window as any).__TAURI_INTERNALS__.invoke('test_preview_image_calls'))).length;
  await insert(page, 'image', 1, true);
  await page.locator('input[type="file"][accept*="image/png"]').setInputFiles({
    name: 'seconda.png',
    mimeType: 'image/png',
    buffer: pngBytes,
  });
  await (await mediaField(page, 'Descrizione immagine 3')).fill('Seconda immagine aggiunta');

  const secondImg = preview.getByRole('img', { name: 'Seconda immagine aggiunta', exact: true });
  await expect(secondImg).toBeVisible();
  const secondImgSrc = await secondImg.getAttribute('src');
  expect(secondImgSrc).toMatch(/^blob:/);

  const imageCallsAfterAdd = (await page.evaluate(() => (window as any).__TAURI_INTERNALS__.invoke('test_preview_image_calls'))).slice(imageCallsBeforeAdd);
  expect(imageCallsAfterAdd.some((call: any) => call.path === 'risorse/importata-2.png')).toBe(true);
  expect(imageCallsAfterAdd.some((call: any) => call.path === 'risorse/importata-1.png')).toBe(false);
  expect((await page.evaluate(() => (window as any).__TAURI_INTERNALS__.invoke('test_preview_video_calls'))).length).toBe(videoCallsBeforeEdit);

  const afterAdd = await iframe.evaluate((el: HTMLIFrameElement) => {
    const state = (window as any).__selectiveMedia;
    const doc = el.contentDocument!;
    const img1 = doc.querySelector('figure[data-media-path="risorse/importata-1.png"] img');
    const video = doc.querySelector('figure[data-media-path="risorse/video-1.mp4"] video');
    return {
      sameDoc: doc === state.doc,
      sameImg1: img1 === state.img1Edited,
      sameImg1Src: img1?.getAttribute('src') === state.img1EditedSrc,
      sameVideo: video === state.video,
      sameVideoSrc: video?.getAttribute('src') === state.videoSrc,
    };
  });
  expect(afterAdd).toEqual({ sameDoc: true, sameImg1: true, sameImg1Src: true, sameVideo: true, sameVideoSrc: true });

  const imageCallsBeforeDelete = (await page.evaluate(() => (window as any).__TAURI_INTERNALS__.invoke('test_preview_image_calls'))).length;
  await blockAction(page, 'Elimina blocco 3');
  await expect(secondImg).toHaveCount(0);
  await expect.poll(() => page.evaluate((url) => (window as any).__revokedBlobUrls.includes(url), secondImgSrc!)).toBe(true);
  expect((await page.evaluate(() => (window as any).__TAURI_INTERNALS__.invoke('test_preview_image_calls'))).length).toBe(imageCallsBeforeDelete);
  expect((await page.evaluate(() => (window as any).__TAURI_INTERNALS__.invoke('test_preview_video_calls'))).length).toBe(videoCallsBeforeEdit);

  await page.getByRole('textbox', { name: 'Azione testuale 1', exact: true }).fill('Testo finale dopo patch in-place');
  await expect(preview.getByText('Testo finale dopo patch in-place', { exact: true })).toBeVisible();

  await page.getByRole('button', { name: 'Nascondi anteprima', exact: true }).click();
  await expect(iframe).toHaveCount(0);
  await page.getByRole('button', { name: 'Mostra anteprima', exact: true }).click();
  await expect(preview.getByText('Testo finale dopo patch in-place', { exact: true })).toBeVisible();
  await expect(firstImg).toBeVisible();
  await expect(unchangedVideo).toBeVisible();
});

test('editing scrolls preview to the edited element only when out of view, without jumping on focus or undo', async ({ page }) => {
  await page.setViewportSize({ width: 1280, height: 600 });
  await page.getByRole('button', { name: 'Scegli archivio', exact: true }).click();
  await page.getByRole('button', { name: 'Nuova guida', exact: true }).click();
  await openMetadata(page);
  await page.getByLabel('Titolo guida', { exact: true }).fill('Guida lunga');
  await page.getByLabel('Titolo passaggio', { exact: true }).fill('Passaggio lungo');

  const pngBytes = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNk+A8AAQUBAScY42YAAAAASUVORK5CYII=', 'base64');
  const textEditor = page.getByRole('textbox', { name: 'Azione testuale 1', exact: true });
  const paragraphs = Array.from({ length: 40 }, (_, i) => `Paragrafo numero ${i + 1} con testo di riempimento per superare la viewport.`);
  await textEditor.fill(paragraphs.join('\n'));

  await insert(page, 'warning', 0, true);
  const warningField = page.getByRole('textbox', { name: /^Testo avviso \d+$/ });
  await warningField.fill('Avviso in fondo al passaggio');

  await insert(page, 'image', 1, true);
  await page.locator('input[type="file"][accept*="image/png"]').setInputFiles({
    name: 'foto.png',
    mimeType: 'image/png',
    buffer: pngBytes,
  });
  const altField = await mediaField(page, 'Descrizione immagine 3');
  await altField.fill('Didascalia iniziale');

  const iframe = page.locator('iframe[title="Anteprima guida"]');
  const preview = page.frameLocator('iframe[title="Anteprima guida"]');
  await expect(preview.getByText('Didascalia iniziale — apri per ingrandire', { exact: true })).toBeVisible();

  const isInPreviewViewport = (selector: string) => iframe.evaluate((el: HTMLIFrameElement, sel: string) => {
    const target = el.contentDocument!.querySelector(sel);
    if (!target) return false;
    const rect = target.getBoundingClientRect();
    const height = el.contentWindow!.innerHeight;
    return rect.top >= 0 && rect.bottom <= height;
  }, selector);

  await iframe.evaluate((el: HTMLIFrameElement) => el.contentWindow!.scrollTo(0, 0));
  expect(await isInPreviewViewport('p[data-block-index="0"][data-node-path="35"]')).toBe(false);

  await textEditor.locator('p').nth(35).click();
  await page.waitForTimeout(150);
  expect(await iframe.evaluate((el: HTMLIFrameElement) => el.contentWindow!.scrollY)).toBe(0);

  await page.keyboard.type(' aggiornato');
  await expect(preview.getByText('aggiornato', { exact: false })).toBeVisible();
  await expect.poll(() => isInPreviewViewport('p[data-block-index="0"][data-node-path="35"]')).toBe(true);

  const scrollAfterVisibleEdit = await iframe.evaluate((el: HTMLIFrameElement) => el.contentWindow!.scrollY);
  await page.keyboard.type(' ancora');
  await expect(preview.getByText('aggiornato ancora', { exact: false })).toBeVisible();
  expect(await iframe.evaluate((el: HTMLIFrameElement) => el.contentWindow!.scrollY)).toBe(scrollAfterVisibleEdit);

  await iframe.evaluate((el: HTMLIFrameElement) => el.contentWindow!.scrollTo(0, 0));
  await (await mediaField(page, 'Descrizione immagine 3')).fill('Didascalia modificata');
  await expect(preview.getByText('Didascalia modificata — apri per ingrandire', { exact: true })).toBeVisible();
  await expect.poll(() => isInPreviewViewport('figure[data-block-index="2"] figcaption')).toBe(true);

  await page.getByLabel('Titolo guida', { exact: true }).fill('Guida lunga aggiornata');
  await expect(preview.getByRole('heading', { name: 'Guida lunga aggiornata', exact: true })).toBeVisible();
  await expect.poll(() => isInPreviewViewport('h1')).toBe(true);

  await iframe.evaluate((el: HTMLIFrameElement) => el.contentWindow!.scrollTo(0, el.contentDocument!.documentElement.scrollHeight));
  await page.getByLabel('Titolo passaggio', { exact: true }).fill('Passaggio lungo aggiornato');
  await expect(preview.getByRole('heading', { name: 'Passaggio lungo aggiornato', exact: true })).toBeVisible();
  await expect.poll(() => isInPreviewViewport('section > h2')).toBe(true);

  await iframe.evaluate((el: HTMLIFrameElement) => el.contentWindow!.scrollTo(0, 0));
  await blockAction(page, 'Sposta blocco 3 su');
  await expect.poll(() => isInPreviewViewport('figure[data-block-index="1"]')).toBe(true);

  await iframe.evaluate((el: HTMLIFrameElement) => el.contentWindow!.scrollTo(0, 0));
  await blockAction(page, 'Elimina blocco 3');
  await expect(preview.locator('aside[data-block-index="2"]')).toHaveCount(0);
  await expect.poll(() => isInPreviewViewport('figure[data-block-index="1"]')).toBe(true);

  await iframe.evaluate((el: HTMLIFrameElement) => el.contentWindow!.scrollTo(0, 0));
  await page.getByRole('button', { name: 'Annulla', exact: true }).click();
  await expect(preview.locator('aside[data-block-index="2"]')).toHaveCount(1);
  expect(await iframe.evaluate((el: HTMLIFrameElement) => el.contentWindow!.scrollY)).toBe(0);
});
