import { expect, test } from '@playwright/test';
import { readFile } from 'node:fs/promises';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { setupProjectsMock, openMetadata, insert, blockAction, mediaField } from './projects-helpers';

test.beforeEach(async ({ page }) => {
  await setupProjectsMock(page);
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
