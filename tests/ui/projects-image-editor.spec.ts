import { expect, test } from '@playwright/test';
import { setupProjectsMock, openMetadata, insert, blockAction, mediaField, dragCanvas } from './projects-helpers';

test.beforeEach(async ({ page }) => {
  await setupProjectsMock(page);
});

test('capture slash waits for active autosave and opens capture immediately after', async ({ page }) => {
  await page.getByRole('button', { name: 'Scegli archivio' }).click();
  await page.getByRole('button', { name: 'Nuova guida', exact: true }).click();
  await page.evaluate(() => (window as any).__TAURI_INTERNALS__.invoke('test_hold_save'));
  const editor = page.getByRole('textbox', { name: 'Azione testuale 1', exact: true });
  await editor.pressSequentially('/capture');
  const option = page.getByRole('listbox', { name: 'Inserisci contenuto', exact: true }).getByRole('option', { name: 'Cattura schermata', exact: true });
  await expect(option).toBeEnabled();
  await expect.poll(() => page.evaluate(() => (window as any).__TAURI_INTERNALS__.invoke('test_save_held'))).toBe(true);
  await editor.press('Enter');
  await expect(page.getByRole('dialog', { name: 'Cattura immagine', exact: true })).not.toBeVisible();
  await page.evaluate(() => (window as any).__TAURI_INTERNALS__.invoke('test_release_save'));
  await expect(page.getByRole('dialog', { name: 'Cattura immagine', exact: true })).toBeVisible();
  await page.getByRole('dialog', { name: 'Cattura immagine', exact: true }).press('Escape');
});

test('capture returns to chosen insertion point, replaces chosen image and supports undo and reopen', async ({ page }) => {
  await page.getByRole('button', { name: 'Scegli archivio' }).click();
  await page.getByRole('button', { name: 'Nuova guida', exact: true }).click();
  await openMetadata(page);
  await page.getByLabel('Titolo guida', { exact: true }).fill('Catture');
  await page.getByRole('button', { name: 'Aggiungi passaggio', exact: true }).click();
  await page.getByRole('textbox', { name: 'Azione testuale 1', exact: true }).fill('Prima');
  await insert(page, 'capture', 0, true);
  const dialog = page.getByRole('dialog', { name: 'Cattura immagine' });
  await expect(dialog).toBeVisible();
  await dialog.getByLabel('Monitor', { exact: true }).selectOption('2');
  await dialog.getByRole('button', { name: 'Cattura monitor', exact: true }).click();
  await expect(await mediaField(page, 'Descrizione immagine 2')).toBeVisible();
  await page.getByLabel('Descrizione immagine 2').fill('Schermata');
  await blockAction(page, 'Cattura per immagine 2');
  await dialog.getByRole('button', { name: 'Seleziona e cattura area', exact: true }).click();
  await expect(dialog).not.toBeVisible();
  await expect(page.getByLabel('Descrizione immagine 2')).toHaveValue('Schermata');
  await expect(page.locator('.writing-surface article[data-draft="false"]')).toHaveCount(2);
  await page.getByRole('button', { name: 'Annulla', exact: true }).click();
  await expect(page.getByLabel('Descrizione immagine 2')).toHaveValue('Schermata');
  await expect(page.getByRole('button', { name: 'Elenco progetti', exact: true })).toBeEnabled();
  await page.getByRole('button', { name: 'Elenco progetti', exact: true }).click();
  await page.getByRole('button', { name: 'Catture', exact: true }).click();
  await expect(page.getByLabel('Descrizione immagine 2')).toHaveCount(0);
  await page.getByRole('button', { name: 'Seleziona 2: Senza titolo', exact: true }).click();
  await expect(page.getByLabel('Descrizione immagine 2')).toHaveValue('Schermata');
  await expect(page.frameLocator('iframe[title="Anteprima guida"]').getByRole('img', { name: 'Schermata' })).toBeVisible();
});

for (const outcome of ['cancel', 'failure', 'stale']) test(`screenshot ${outcome} leaves no incomplete block and restores editor`, async ({ page }) => {
  await page.getByRole('button', { name: 'Scegli archivio' }).click();
  await page.getByRole('button', { name: 'Nuova guida', exact: true }).click();
  await page.evaluate(outcome => (window as any).__TAURI_INTERNALS__.invoke('test_capture_outcome', { outcome }), outcome);
  await insert(page, 'capture', 0, false);
  if (outcome === 'cancel') {
    await page.getByRole('dialog', { name: 'Cattura immagine' }).press('Escape');
    await expect(page.getByLabel('Titolo guida', { exact: true })).toBeEnabled();
    await insert(page, 'capture', 0, false);
  }
  await page.getByRole('button', { name: 'Seleziona e cattura area', exact: true }).click();
  await expect(page.getByRole('dialog', { name: 'Cattura immagine' })).not.toBeVisible();
  await expect(page.getByLabel('Titolo guida', { exact: true })).toBeEnabled();
  await expect(page.locator('.writing-surface .tiptap')).toHaveCount(1);
  await expect(page.getByLabel('Descrizione immagine 1')).toHaveCount(0);
  if (outcome !== 'cancel') await expect(page.getByRole('alert').filter({ hasText: outcome === 'stale' ? 'Cattura conservata' : 'No screenshot available' })).toBeVisible();
});

test('file and keyboard paste insert images at chosen positions with editable alt and undo', async ({ page }) => {
  await page.getByRole('button', { name: 'Scegli archivio' }).click();
  await page.getByRole('button', { name: 'Nuova guida', exact: true }).click();
  const png = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNk+A8AAQUBAScY42YAAAAASUVORK5CYII=', 'base64');
  const chooser = page.waitForEvent('filechooser');
  await page.getByRole('textbox', { name: 'Azione testuale 1', exact: true }).fill('Contenuto precedente'); await insert(page, 'image', 0, true);
  await (await chooser).setFiles({ name: 'screen.png', mimeType: 'image/png', buffer: png });
  await (await mediaField(page, 'Descrizione immagine 2')).fill('Controllo visibile');
  await page.getByLabel('Titolo passaggio', { exact: true }).evaluate((element, bytes) => {
    const data = new DataTransfer();
    data.items.add(new File([new Uint8Array(bytes)], 'clipboard.png', { type: 'image/png' }));
    element.dispatchEvent(new ClipboardEvent('paste', { clipboardData: data, bubbles: true, cancelable: true }));
  }, [...png]);
  await expect(page.getByLabel('Descrizione immagine 1', { exact: true })).toHaveValue('');
  await expect(page.getByLabel('Descrizione immagine 3', { exact: true })).toHaveValue('Controllo visibile');
  const previewImage = page.frameLocator('iframe[title="Anteprima guida"]').getByRole('img', { name: 'Controllo visibile', exact: true });
  await expect(previewImage).toBeVisible();
  await expect.poll(() => previewImage.evaluate((element: HTMLImageElement) => element.naturalWidth)).toBe(1);
  await page.getByRole('button', { name: 'Annulla', exact: true }).click();
  await expect(page.getByLabel('Descrizione immagine 1', { exact: true })).toHaveCount(0);
  await page.getByRole('button', { name: 'Ripristina', exact: true }).click();
  await expect(await mediaField(page, 'Descrizione immagine 1')).toBeVisible();
  await blockAction(page, 'Elimina blocco 1');
  await page.getByRole('button', { name: 'Annulla', exact: true }).click();
  await expect(await mediaField(page, 'Descrizione immagine 1')).toBeVisible();
  await expect(page.getByRole('button', { name: 'Elenco progetti', exact: true })).toBeEnabled();
  await page.reload();
  await expect(page.getByLabel('Descrizione immagine 3', { exact: true })).toHaveValue('Controllo visibile');
});

test('image errors preserve work and a file chooser never follows a changed step', async ({ page }) => {
  await page.getByRole('button', { name: 'Scegli archivio' }).click();
  await page.getByRole('button', { name: 'Nuova guida', exact: true }).click();
  await openMetadata(page);
  await page.getByLabel('Titolo guida', { exact: true }).fill('Lavoro valido');
  let chooser = page.waitForEvent('filechooser');
  await insert(page, 'image', 0, false);
  await (await chooser).setFiles({ name: 'fake.png', mimeType: 'image/png', buffer: Buffer.from('not an image') });
  await expect(page.getByRole('alert')).toContainText('Formato immagine non supportato');
  await expect(page.getByLabel('Titolo guida', { exact: true })).toHaveValue('Lavoro valido');
  await expect(page.getByLabel(/Descrizione immagine/)).toHaveCount(0);
  chooser = page.waitForEvent('filechooser');
  await insert(page, 'image', 0, false);
  await page.getByRole('button', { name: 'Aggiungi passaggio', exact: true }).click();
  await (await chooser).setFiles({ name: 'screen.png', mimeType: 'image/png', buffer: Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNk+A8AAQUBAScY42YAAAAASUVORK5CYII=', 'base64') });
  await expect(page.getByRole('alert')).toContainText('Destinazione modificata');
  await expect(page.getByLabel(/Descrizione immagine/)).toHaveCount(0);
});

test('image editor opens only manually, occupies near-fullscreen without numeric coordinate inputs, and prevents raster races', async ({ page }) => {
  await page.getByRole('button', { name: 'Scegli archivio' }).click();
  await page.getByRole('button', { name: 'Nuova guida', exact: true }).click();
  await page.evaluate(() => {
    const canvas = document.createElement('canvas'); canvas.width = 400; canvas.height = 200;
    return (window as any).__TAURI_INTERNALS__.invoke('test_image_source', { source: canvas.toDataURL() });
  });
  await insert(page, 'capture', 0, false);
  await page.getByRole('button', { name: 'Cattura monitor', exact: true }).click();
  const dialog = page.getByRole('dialog', { name: 'Modifica immagine', exact: true });
  await expect(dialog).not.toBeVisible();

  await page.getByRole('button', { name: 'Controlli immagine 1', exact: true }).click();
  await expect(dialog).not.toBeVisible();
  await expect(page.getByLabel('Descrizione immagine 1', { exact: true })).toBeVisible();
  await page.getByRole('button', { name: 'Modifica immagine 1', exact: true }).click();
  await expect(dialog).toBeVisible();
  const editor = page.getByRole('region', { name: 'Annotazioni immagine' });
  const dialogBox = (await dialog.boundingBox())!;
  const viewportSize = page.viewportSize()!;
  expect(dialogBox.width).toBeGreaterThan(viewportSize.width * 0.85);
  expect(dialogBox.height).toBeGreaterThan(viewportSize.height * 0.85);
  await expect(editor.locator('input[type="number"]')).toHaveCount(0);
  await expect(page.getByRole('button', { name: 'Pubblica', exact: true })).toBeDisabled();
  await expect(page.getByRole('button', { name: 'Pulisci versioni precedenti', exact: true })).toBeDisabled();

  const canvas = editor.locator('canvas');
  await expect(canvas).toHaveJSProperty('width', 400);
  const box = (await canvas.boundingBox())!;
  expect(Math.round(box.width)).not.toBe(400);

  await editor.getByRole('button', { name: 'Rettangolo (R)', exact: true }).click();
  await dragCanvas(page, canvas, 400, 200, 100, 40, 200, 100);
  await page.keyboard.press('ArrowRight');

  await page.evaluate(() => (window as any).__TAURI_INTERNALS__.invoke('test_image_import', { pause: true, fail: true }));
  await editor.getByRole('button', { name: 'Applica immagine', exact: true }).click();
  await expect(editor.getByRole('button', { name: 'Rettangolo (R)', exact: true })).toBeDisabled();
  await expect(editor.getByRole('button', { name: 'Annulla modifica immagine', exact: true })).toBeDisabled();
  await expect(page.getByRole('button', { name: 'Annulla', exact: true })).toBeDisabled();
  await page.evaluate(() => (window as any).__TAURI_INTERNALS__.invoke('test_release_image_import'));
  await expect(editor.getByRole('alert')).toContainText('Scrittura livello non completata');

  await page.evaluate(() => (window as any).__TAURI_INTERNALS__.invoke('test_image_import', { pause: false, fail: false }));
  await editor.getByRole('button', { name: 'Applica immagine', exact: true }).click();
  await expect(editor).not.toBeVisible();
  await expect(page.getByRole('button', { name: 'Elenco progetti', exact: true })).toBeEnabled();

  const saved = await page.evaluate(() => JSON.parse(sessionStorage.getItem('mock-projects')!).projects[0][1].steps[0].blocks[0].edit);
  expect(saved.objects).toHaveLength(1);
  expect(saved.objects[0]).toMatchObject({ kind: 'rectangle', x: 101, y: 40, width: 100, height: 60 });
});

test('image editor supports zoom, pan, continuous rectangle and mask drawing, handle resize, clamping, crop overlay, and keyboard shortcuts', async ({ page }) => {
  await page.getByRole('button', { name: 'Scegli archivio' }).click();
  await page.getByRole('button', { name: 'Nuova guida', exact: true }).click();
  await openMetadata(page);
  await page.getByLabel('Titolo guida', { exact: true }).fill('Canvas ShareX');
  await page.evaluate(() => {
    const source = document.createElement('canvas'); source.width = 400; source.height = 200;
    const ctx = source.getContext('2d')!; ctx.fillStyle = '#336699'; ctx.fillRect(0, 0, 400, 200);
    return (window as any).__TAURI_INTERNALS__.invoke('test_image_source', { source: source.toDataURL() });
  });
  await insert(page, 'capture', 0, false);
  await page.getByRole('button', { name: 'Cattura monitor', exact: true }).click();
  await blockAction(page, 'Modifica immagine 1');
  const editor = page.getByRole('region', { name: 'Annotazioni immagine' });
  const canvas = editor.locator('canvas');
  const stage = editor.getByRole('application', { name: 'Area di modifica immagine', exact: true });
  await expect(canvas).toHaveJSProperty('width', 400);

  const initialZoom = await editor.getByTestId('zoom-level').textContent();
  await editor.getByRole('button', { name: '100%', exact: true }).click();
  await expect(editor.getByTestId('zoom-level')).toHaveText('100%');
  await editor.getByRole('button', { name: 'Aumenta zoom', exact: true }).click();
  await expect(editor.getByTestId('zoom-level')).toHaveText('125%');
  await editor.getByRole('button', { name: 'Riduci zoom', exact: true }).click();
  await expect(editor.getByTestId('zoom-level')).toHaveText('100%');
  const stageBox = (await stage.boundingBox())!;
  await page.mouse.move(stageBox.x + stageBox.width / 2, stageBox.y + stageBox.height / 2);
  await page.keyboard.down('Control');
  await page.mouse.wheel(0, -120);
  await page.keyboard.up('Control');
  expect(Number.parseInt((await editor.getByTestId('zoom-level').textContent())!, 10)).toBeGreaterThan(100);
  await editor.getByRole('button', { name: 'Adatta', exact: true }).click();
  await expect(editor.getByTestId('zoom-level')).toHaveText(initialZoom!);

  const beforePan = (await canvas.boundingBox())!;
  await page.keyboard.down('Space');
  await page.mouse.move(stageBox.x + 200, stageBox.y + 200);
  await page.mouse.down();
  await page.mouse.move(stageBox.x + 260, stageBox.y + 230, { steps: 4 });
  await page.mouse.up();
  await page.keyboard.up('Space');
  const afterPan = (await canvas.boundingBox())!;
  expect(Math.round(afterPan.x - beforePan.x)).toBe(60);
  expect(Math.round(afterPan.y - beforePan.y)).toBe(30);
  await editor.getByRole('button', { name: 'Adatta', exact: true }).click();

  await page.keyboard.press('r');
  await expect(editor.getByRole('button', { name: 'Rettangolo (R)', exact: true })).toHaveAttribute('aria-pressed', 'true');
  await dragCanvas(page, canvas, 400, 200, 20, 20, 120, 80);
  await expect(editor.getByRole('button', { name: 'Rettangolo (R)', exact: true })).toHaveAttribute('aria-pressed', 'true');
  await dragCanvas(page, canvas, 400, 200, 200, 40, 280, 120);

  await dragCanvas(page, canvas, 400, 200, 70, 20, 90, 30);
  const seHandle = editor.locator('[data-handle="se"]');
  const handleBox = (await seHandle.boundingBox())!;
  await page.mouse.move(handleBox.x + handleBox.width / 2, handleBox.y + handleBox.height / 2);
  await page.mouse.down();
  const canvasBox = (await canvas.boundingBox())!;
  await page.mouse.move(canvasBox.x + canvasBox.width + 80, canvasBox.y + canvasBox.height + 80, { steps: 4 });
  await page.mouse.up();

  await page.keyboard.press('Escape');
  await expect(editor.getByTestId('selection-box')).toHaveCount(0);
  await page.keyboard.press('Escape');
  await expect(editor.getByRole('button', { name: 'Selezione (V)', exact: true })).toHaveAttribute('aria-pressed', 'true');

  await page.keyboard.press('m');
  await expect(editor.getByRole('button', { name: 'Oscuramento (M)', exact: true })).toHaveAttribute('aria-pressed', 'true');
  await dragCanvas(page, canvas, 400, 200, 10, 140, 90, 190);
  await dragCanvas(page, canvas, 400, 200, 100, 140, 150, 180);
  await expect(editor.getByTestId('mask-1')).toBeVisible();
  await page.keyboard.press('Delete');
  await expect(editor.getByTestId('mask-1')).toHaveCount(0);
  await expect(editor.getByTestId('mask-0')).toBeVisible();

  await page.keyboard.press('c');
  await expect(editor.getByRole('button', { name: 'Ritaglia (C)', exact: true })).toHaveAttribute('aria-pressed', 'true');
  const cropSe = editor.locator('[data-crop-handle="se"]');
  const cropSeBox = (await cropSe.boundingBox())!;
  const currentCanvasBox = (await canvas.boundingBox())!;
  await page.mouse.move(cropSeBox.x + cropSeBox.width / 2, cropSeBox.y + cropSeBox.height / 2);
  await page.mouse.down();
  await page.mouse.move(currentCanvasBox.x + currentCanvasBox.width * 0.75, currentCanvasBox.y + currentCanvasBox.height * 0.75, { steps: 4 });
  await page.mouse.up();

  await page.keyboard.press('v');
  await expect(editor.getByTestId('crop-frame')).toBeVisible();
  await expect(editor.getByTestId('crop-shade-right')).toBeVisible();

  await page.keyboard.press('Control+Enter');
  await expect(editor).not.toBeVisible();
  await expect(page.getByRole('button', { name: 'Elenco progetti', exact: true })).toBeEnabled();

  const stored = await page.evaluate(() => JSON.parse(sessionStorage.getItem('mock-projects')!).projects[0][1].steps[0].blocks[0].edit);
  expect(stored.objects).toHaveLength(2);
  for (const obj of stored.objects) {
    expect(obj.x).toBeGreaterThanOrEqual(0);
    expect(obj.y).toBeGreaterThanOrEqual(0);
    expect(obj.x + obj.width).toBeLessThanOrEqual(400);
    expect(obj.y + obj.height).toBeLessThanOrEqual(200);
  }
  expect(stored.objects[0].x + stored.objects[0].width).toBe(400);
  expect(stored.objects[0].y + stored.objects[0].height).toBe(200);
  expect(stored.masks).toEqual([{ x: 10, y: 140, width: 80, height: 50 }]);
  expect(stored.crop.width).toBeLessThan(400);
  expect(stored.crop.height).toBeLessThan(200);
});

test('legacy arrows and existing text annotations render, persist identically on reopen, and deleting all clears the layer', async ({ page }) => {
  await page.getByRole('button', { name: 'Scegli archivio' }).click();
  await page.getByRole('button', { name: 'Nuova guida', exact: true }).click();
  await openMetadata(page);
  await page.getByLabel('Titolo guida', { exact: true }).fill('Legacy oggetti');
  await page.evaluate(() => {
    const source = document.createElement('canvas'); source.width = 200; source.height = 100;
    const ctx = source.getContext('2d')!; ctx.fillStyle = '#ddeeff'; ctx.fillRect(0, 0, 200, 100);
    return (window as any).__TAURI_INTERNALS__.invoke('test_image_source', { source: source.toDataURL() });
  });
  await insert(page, 'capture', 0, false);
  await page.getByRole('button', { name: 'Cattura monitor', exact: true }).click();
  await expect(page.getByRole('button', { name: 'Elenco progetti', exact: true })).toBeEnabled();

  await page.evaluate(() => {
    const stored = JSON.parse(sessionStorage.getItem('mock-projects')!);
    const project = stored.projects[0][1];
    const image = project.steps[0].blocks[0];
    project.schema_version = 3;
    project.steps[0].blocks[0] = {
      type: 'editedimage',
      path: image.path,
      alt: image.alt,
      edit: {
        version: 1,
        layer: 'risorse/legacy.png',
        crop: null,
        masks: [],
        objects: [
          { id: 'arrow-legacy', kind: 'arrow', direction: 'right', x: 10, y: 10, width: 80, height: 40 },
          { id: 'text-legacy', kind: 'text', text: 'Nota esistente', x: 100, y: 20, width: 90, height: 40 },
        ],
      },
    };
    sessionStorage.setItem('mock-projects', JSON.stringify(stored));
  });
  await page.reload();
  await page.evaluate(() => {
    const source = document.createElement('canvas'); source.width = 200; source.height = 100;
    const ctx = source.getContext('2d')!; ctx.fillStyle = '#ddeeff'; ctx.fillRect(0, 0, 200, 100);
    return (window as any).__TAURI_INTERNALS__.invoke('test_image_source', { source: source.toDataURL() });
  });
  await page.getByRole('button', { name: 'Scegli archivio' }).click();
  await page.getByRole('button', { name: 'Legacy oggetti', exact: true }).click();

  await blockAction(page, 'Modifica immagine 1');
  const editor = page.getByRole('region', { name: 'Annotazioni immagine' });
  const canvas = editor.locator('canvas');
  await expect(canvas).toHaveJSProperty('width', 200);
  const livePixels = await canvas.evaluate((el: HTMLCanvasElement) => Array.from(el.getContext('2d')!.getImageData(0, 0, 200, 100).data));
  expect(livePixels.some((value, index) => index % 4 === 3 && value > 0)).toBe(true);

  await editor.getByRole('button', { name: 'Applica immagine', exact: true }).click();
  await expect(editor).not.toBeVisible();

  const captured = await page.evaluate(async () => {
    const invoke = (window as any).__TAURI_INTERNALS__.invoke;
    const objects = await invoke('test_image_objects');
    const bytes = await invoke('test_image_layer');
    const bitmap = await createImageBitmap(new Blob([new Uint8Array(bytes)], { type: 'image/png' }));
    const offscreen = document.createElement('canvas'); offscreen.width = 200; offscreen.height = 100;
    const ctx = offscreen.getContext('2d')!; ctx.drawImage(bitmap, 0, 0); bitmap.close();
    return { objects, pixels: Array.from(ctx.getImageData(0, 0, 200, 100).data) };
  });
  expect(captured.objects).toEqual([
    { id: 'arrow-legacy', kind: 'arrow', direction: 'right', x: 10, y: 10, width: 80, height: 40 },
    { id: 'text-legacy', kind: 'text', text: 'Nota esistente', x: 100, y: 20, width: 90, height: 40 },
  ]);
  expect(captured.pixels).toEqual(livePixels);

  await blockAction(page, 'Modifica immagine 1');
  await expect(canvas).toHaveJSProperty('width', 200);
  const reopenedPixels = await canvas.evaluate((el: HTMLCanvasElement) => Array.from(el.getContext('2d')!.getImageData(0, 0, 200, 100).data));
  expect(reopenedPixels).toEqual(captured.pixels);

  const box = (await canvas.boundingBox())!;
  await page.mouse.click(box.x + (50 / 200) * box.width, box.y + (30 / 100) * box.height);
  await page.keyboard.press('Delete');
  await page.mouse.click(box.x + (140 / 200) * box.width, box.y + (40 / 100) * box.height);
  await page.keyboard.press('Backspace');
  await editor.getByRole('button', { name: 'Applica immagine', exact: true }).click();
  await expect(editor).not.toBeVisible();
  await expect(page.getByRole('button', { name: 'Elenco progetti', exact: true })).toBeEnabled();
  expect(await page.evaluate(() => JSON.parse(sessionStorage.getItem('mock-projects')!).projects[0][1].steps[0].blocks[0].edit)).toMatchObject({ objects: [], layer: null });
});

test('arrow tool draws free-point arrows with independent handles, Shift 45/90 snap, bounds clamping, and converts legacy arrows only on explicit edit', async ({ page }) => {
  await page.getByRole('button', { name: 'Scegli archivio' }).click();
  await page.getByRole('button', { name: 'Nuova guida', exact: true }).click();
  await openMetadata(page);
  await page.getByLabel('Titolo guida', { exact: true }).fill('Frecce libere');
  await page.evaluate(() => {
    const source = document.createElement('canvas'); source.width = 400; source.height = 200;
    const ctx = source.getContext('2d')!; ctx.fillStyle = '#ddeeff'; ctx.fillRect(0, 0, 400, 200);
    return (window as any).__TAURI_INTERNALS__.invoke('test_image_source', { source: source.toDataURL() });
  });
  await insert(page, 'capture', 0, false);
  await page.getByRole('button', { name: 'Cattura monitor', exact: true }).click();
  await expect(page.getByRole('button', { name: 'Elenco progetti', exact: true })).toBeEnabled();

  await page.evaluate(() => {
    const stored = JSON.parse(sessionStorage.getItem('mock-projects')!);
    const project = stored.projects[0][1];
    const image = project.steps[0].blocks[0];
    project.schema_version = 3;
    project.steps[0].blocks[0] = {
      type: 'editedimage',
      path: image.path,
      alt: image.alt,
      edit: {
        version: 1,
        layer: 'risorse/legacy.png',
        crop: null,
        masks: [],
        objects: [
          { id: 'arrow-legacy-keep', kind: 'arrow', direction: 'up-right', x: 20, y: 120, width: 60, height: 60 },
          { id: 'arrow-legacy-edit', kind: 'arrow', direction: 'right', x: 220, y: 120, width: 80, height: 40 },
        ],
      },
    };
    sessionStorage.setItem('mock-projects', JSON.stringify(stored));
  });
  await page.reload();
  await page.evaluate(() => {
    const source = document.createElement('canvas'); source.width = 400; source.height = 200;
    const ctx = source.getContext('2d')!; ctx.fillStyle = '#ddeeff'; ctx.fillRect(0, 0, 400, 200);
    return (window as any).__TAURI_INTERNALS__.invoke('test_image_source', { source: source.toDataURL() });
  });
  await page.getByRole('button', { name: 'Scegli archivio' }).click();
  await page.getByRole('button', { name: 'Frecce libere', exact: true }).click();

  await blockAction(page, 'Modifica immagine 1');
  const editor = page.getByRole('region', { name: 'Annotazioni immagine' });
  const canvas = editor.locator('canvas');
  await expect(canvas).toHaveJSProperty('width', 400);

  await page.keyboard.press('a');
  await expect(editor.getByRole('button', { name: 'Freccia (A)', exact: true })).toHaveAttribute('aria-pressed', 'true');

  await page.keyboard.down('Shift');
  await dragCanvas(page, canvas, 400, 200, 40, 40, 200, 52);
  await page.keyboard.up('Shift');

  await expect(editor.getByRole('button', { name: 'Freccia (A)', exact: true })).toHaveAttribute('aria-pressed', 'true');
  const fromHandle = editor.locator('[data-arrow-handle="from"]');
  const toHandle = editor.locator('[data-arrow-handle="to"]');
  await expect(fromHandle).toBeVisible();
  await expect(toHandle).toBeVisible();

  const toBox = (await toHandle.boundingBox())!;
  const canvasBox = (await canvas.boundingBox())!;
  await page.mouse.move(toBox.x + toBox.width / 2, toBox.y + toBox.height / 2);
  await page.mouse.down();
  await page.mouse.move(canvasBox.x + canvasBox.width + 80, canvasBox.y + (90 / 200) * canvasBox.height, { steps: 5 });
  await page.mouse.up();

  const fromBox = (await fromHandle.boundingBox())!;
  await page.mouse.move(fromBox.x + fromBox.width / 2, fromBox.y + fromBox.height / 2);
  await page.mouse.down();
  await page.mouse.move(canvasBox.x + (60 / 400) * canvasBox.width, canvasBox.y + (20 / 200) * canvasBox.height, { steps: 5 });
  await page.mouse.up();

  await page.keyboard.press('v');
  await page.mouse.click(canvasBox.x + (260 / 400) * canvasBox.width, canvasBox.y + (140 / 200) * canvasBox.height);
  const legacyToHandle = editor.locator('[data-arrow-handle="to"]');
  await expect(legacyToHandle).toBeVisible();
  const legacyToBox = (await legacyToHandle.boundingBox())!;
  await page.mouse.move(legacyToBox.x + legacyToBox.width / 2, legacyToBox.y + legacyToBox.height / 2);
  await page.mouse.down();
  await page.keyboard.down('Shift');
  await page.mouse.move(canvasBox.x + (320 / 400) * canvasBox.width, canvasBox.y + (150 / 200) * canvasBox.height, { steps: 5 });
  await page.mouse.up();
  await page.keyboard.up('Shift');

  await editor.getByRole('button', { name: 'Applica immagine', exact: true }).click();
  await expect(editor).not.toBeVisible();
  await expect(page.getByRole('button', { name: 'Elenco progetti', exact: true })).toBeEnabled();

  const saved = await page.evaluate(() => JSON.parse(sessionStorage.getItem('mock-projects')!).projects[0][1].steps[0].blocks[0].edit);
  expect(saved.objects).toHaveLength(3);
  expect(saved.objects[0]).toEqual({ id: 'arrow-legacy-keep', kind: 'arrow', direction: 'up-right', x: 20, y: 120, width: 60, height: 60 });
  expect(saved.objects[1].direction).toBeUndefined();
  expect(saved.objects[1].from).toEqual({ x: 220, y: 140 });
  expect(saved.objects[1].to.y).toBe(140);
  expect(saved.objects[1].to.x).toBeGreaterThan(300);

  expect(saved.objects[2].kind).toBe('arrow');
  expect(saved.objects[2].direction).toBeUndefined();
  expect(saved.objects[2].from.x).toBeGreaterThanOrEqual(55);
  expect(saved.objects[2].from.x).toBeLessThanOrEqual(65);
  expect(saved.objects[2].from.y).toBeGreaterThanOrEqual(15);
  expect(saved.objects[2].from.y).toBeLessThanOrEqual(25);
  expect(saved.objects[2].to.x).toBe(400);
  expect(saved.objects[2].to.y).toBeGreaterThanOrEqual(85);
  expect(saved.objects[2].to.y).toBeLessThanOrEqual(95);
});

test('image objects, crop, and masks remain independently editable after apply, undo and reopen', async ({ page }) => {
  await page.getByRole('button', { name: 'Scegli archivio' }).click();
  await page.getByRole('button', { name: 'Nuova guida', exact: true }).click();
  await openMetadata(page);
  await page.getByLabel('Titolo guida', { exact: true }).fill('Oggetti');
  await page.evaluate(() => {
    const canvas = document.createElement('canvas'); canvas.width = 200; canvas.height = 100;
    return (window as any).__TAURI_INTERNALS__.invoke('test_image_source', { source: canvas.toDataURL() });
  });
  await insert(page, 'capture', 0, false);
  await page.getByRole('button', { name: 'Cattura monitor', exact: true }).click();
  await blockAction(page, 'Modifica immagine 1');
  const editor = page.getByRole('region', { name: 'Annotazioni immagine' });
  const canvas = editor.locator('canvas');
  await expect(canvas).toHaveJSProperty('width', 200);

  await editor.getByRole('button', { name: 'Rettangolo (R)', exact: true }).click();
  await dragCanvas(page, canvas, 200, 100, 20, 15, 90, 55);
  await editor.getByRole('button', { name: 'Ritaglia (C)', exact: true }).click();
  await dragCanvas(page, canvas, 200, 100, 10, 10, 190, 90);
  await editor.getByRole('button', { name: 'Oscuramento (M)', exact: true }).click();
  await dragCanvas(page, canvas, 200, 100, 110, 20, 180, 70);
  await editor.getByRole('button', { name: 'Applica immagine', exact: true }).click();
  await expect(editor).not.toBeVisible();

  await page.getByRole('button', { name: 'Annulla', exact: true }).click();
  await page.getByRole('button', { name: 'Ripristina', exact: true }).click();
  await expect(page.getByRole('button', { name: 'Elenco progetti', exact: true })).toBeEnabled();
  await page.getByRole('button', { name: 'Elenco progetti', exact: true }).click();
  await page.getByRole('button', { name: 'Oggetti', exact: true }).click();

  await blockAction(page, 'Modifica immagine 1');
  await expect(canvas).toHaveJSProperty('width', 200);
  await expect(editor.getByTestId('crop-frame')).toBeVisible();
  await expect(editor.getByTestId('mask-0')).toBeVisible();
  await editor.getByRole('button', { name: 'Rimuovi ritaglio', exact: true }).click();
  await expect(editor.getByTestId('crop-frame')).toHaveCount(0);
  await editor.getByRole('button', { name: 'Applica immagine', exact: true }).click();
  await expect(editor).not.toBeVisible();
  await expect(page.getByRole('button', { name: 'Elenco progetti', exact: true })).toBeEnabled();
  const reopenedEdit = await page.evaluate(() => JSON.parse(sessionStorage.getItem('mock-projects')!).projects[0][1].steps[0].blocks[0].edit);
  expect(reopenedEdit.crop).toBeNull();
  expect(reopenedEdit.objects).toHaveLength(1);
  expect(reopenedEdit.masks).toHaveLength(1);
});

test('inline text tool supports click auto-expand, drag wrap width, multiline Enter, Ctrl+Enter/click-outside confirm, empty discard, double-click edit, shortcut isolation, move/resize/delete, and persistence', async ({ page }) => {
  await page.getByRole('button', { name: 'Scegli archivio' }).click();
  await page.getByRole('button', { name: 'Nuova guida', exact: true }).click();
  await openMetadata(page);
  await page.getByLabel('Titolo guida', { exact: true }).fill('Testo inline');
  await page.evaluate(() => {
    const source = document.createElement('canvas'); source.width = 400; source.height = 200;
    const ctx = source.getContext('2d')!; ctx.fillStyle = '#ddeeff'; ctx.fillRect(0, 0, 400, 200);
    return (window as any).__TAURI_INTERNALS__.invoke('test_image_source', { source: source.toDataURL() });
  });
  await insert(page, 'capture', 0, false);
  await page.getByRole('button', { name: 'Cattura monitor', exact: true }).click();
  await blockAction(page, 'Modifica immagine 1');
  const editor = page.getByRole('region', { name: 'Annotazioni immagine' });
  const canvas = editor.locator('canvas');
  await expect(canvas).toHaveJSProperty('width', 400);

  await page.keyboard.press('t');
  await expect(editor.getByRole('button', { name: 'Testo (T)', exact: true })).toHaveAttribute('aria-pressed', 'true');

  const canvasBox = (await canvas.boundingBox())!;
  const clickAt = async (x: number, y: number) => {
    await page.mouse.click(canvasBox.x + (x / 400) * canvasBox.width, canvasBox.y + (y / 200) * canvasBox.height);
  };

  await clickAt(40, 30);
  const inlineInput = editor.getByTestId('inline-text-editor');
  await expect(inlineInput).toBeVisible();
  await expect(inlineInput).toBeFocused();
  const initialBox = (await inlineInput.boundingBox())!;

  await page.keyboard.type('vr cm test');
  await page.keyboard.press('Backspace');
  await page.keyboard.type('t');
  await page.keyboard.press('Enter');
  await page.keyboard.type('Seconda riga');
  await expect(editor.getByRole('button', { name: 'Testo (T)', exact: true })).toHaveAttribute('aria-pressed', 'true');

  const expandedBox = (await inlineInput.boundingBox())!;
  expect(expandedBox.width).toBeGreaterThan(initialBox.width);
  expect(expandedBox.height).toBeGreaterThan(initialBox.height);

  await page.keyboard.press('Control+Enter');
  await expect(inlineInput).toHaveCount(0);
  await expect(editor).toBeVisible();
  await expect(editor.getByTestId('selection-box')).toBeVisible();

  await clickAt(250, 30);
  await expect(inlineInput).toBeVisible();
  await page.keyboard.type('Bozza annullata');
  await page.keyboard.press('Escape');
  await expect(inlineInput).toHaveCount(0);

  await clickAt(250, 30);
  await expect(inlineInput).toBeVisible();
  await page.keyboard.type('   ');
  await page.keyboard.press('Control+Enter');
  await expect(inlineInput).toHaveCount(0);

  await dragCanvas(page, canvas, 400, 200, 220, 40, 340, 90);
  await expect(inlineInput).toBeVisible();
  await page.keyboard.type('Testo avvolto su larghezza fissa');
  await clickAt(10, 180);
  await expect(inlineInput).toHaveCount(0);

  await page.keyboard.press('v');
  await expect(editor.getByRole('button', { name: 'Selezione (V)', exact: true })).toHaveAttribute('aria-pressed', 'true');

  await page.mouse.dblclick(canvasBox.x + (80 / 400) * canvasBox.width, canvasBox.y + (50 / 200) * canvasBox.height);
  await expect(inlineInput).toBeVisible();
  await expect(inlineInput).toHaveValue('vr cm test\nSeconda riga');
  const beforeReeditBox = (await inlineInput.boundingBox())!;
  await page.keyboard.type(' annullata');
  await page.keyboard.press('Escape');
  await expect(inlineInput).toHaveCount(0);

  await page.mouse.dblclick(canvasBox.x + (80 / 400) * canvasBox.width, canvasBox.y + (50 / 200) * canvasBox.height);
  await expect(inlineInput).toBeVisible();
  await expect(inlineInput).toHaveValue('vr cm test\nSeconda riga');
  await page.keyboard.type(' ok estesa');
  const reeditedBox = (await inlineInput.boundingBox())!;
  expect(reeditedBox.width).toBeGreaterThan(beforeReeditBox.width);
  await page.keyboard.press('Control+Enter');
  await expect(inlineInput).toHaveCount(0);

  await dragCanvas(page, canvas, 400, 200, 80, 50, 95, 60);
  const seHandle = editor.locator('[data-handle="se"]');
  const handleBox = (await seHandle.boundingBox())!;
  await page.mouse.move(handleBox.x + handleBox.width / 2, handleBox.y + handleBox.height / 2);
  await page.mouse.down();
  await page.mouse.move(handleBox.x + 25, handleBox.y + 15, { steps: 4 });
  await page.mouse.up();

  await clickAt(260, 60);
  await page.keyboard.press('Delete');

  const livePixels = await canvas.evaluate((el: HTMLCanvasElement) => Array.from(el.getContext('2d')!.getImageData(0, 0, 400, 200).data));
  expect(livePixels.some((value, index) => index % 4 === 3 && value > 0)).toBe(true);

  await editor.getByRole('button', { name: 'Applica immagine', exact: true }).click();
  await expect(editor).not.toBeVisible();

  const captured = await page.evaluate(async () => {
    const invoke = (window as any).__TAURI_INTERNALS__.invoke;
    const objects = await invoke('test_image_objects');
    const bytes = await invoke('test_image_layer');
    const bitmap = await createImageBitmap(new Blob([new Uint8Array(bytes)], { type: 'image/png' }));
    const offscreen = document.createElement('canvas'); offscreen.width = 400; offscreen.height = 200;
    const ctx = offscreen.getContext('2d')!; ctx.drawImage(bitmap, 0, 0); bitmap.close();
    return { objects, pixels: Array.from(ctx.getImageData(0, 0, 400, 200).data) };
  });
  expect(captured.objects).toHaveLength(1);
  expect(captured.objects[0]).toMatchObject({ kind: 'text', text: 'vr cm test\nSeconda riga ok estesa' });
  expect(captured.objects[0].x).toBeGreaterThanOrEqual(0);
  expect(captured.objects[0].y).toBeGreaterThanOrEqual(0);
  expect(captured.objects[0].x + captured.objects[0].width).toBeLessThanOrEqual(400);
  expect(captured.objects[0].y + captured.objects[0].height).toBeLessThanOrEqual(200);
  expect(captured.pixels).toEqual(livePixels);

  await blockAction(page, 'Modifica immagine 1');
  await expect(canvas).toHaveJSProperty('width', 400);
  const reopenedPixels = await canvas.evaluate((el: HTMLCanvasElement) => Array.from(el.getContext('2d')!.getImageData(0, 0, 400, 200).data));
  expect(reopenedPixels).toEqual(captured.pixels);
});

test('numbered badge tool (N) places max+1 badges without renumbering on delete, drags clamped to bounds, and edits numbers inline', async ({ page }) => {
  await page.getByRole('button', { name: 'Scegli archivio' }).click();
  await page.getByRole('button', { name: 'Nuova guida', exact: true }).click();
  await openMetadata(page);
  await page.getByLabel('Titolo guida', { exact: true }).fill('Badge numerati');
  await page.evaluate(() => {
    const source = document.createElement('canvas'); source.width = 400; source.height = 200;
    const ctx = source.getContext('2d')!; ctx.fillStyle = '#e8eef5'; ctx.fillRect(0, 0, 400, 200);
    return (window as any).__TAURI_INTERNALS__.invoke('test_image_source', { source: source.toDataURL() });
  });
  await insert(page, 'capture', 0, false);
  await page.getByRole('button', { name: 'Cattura monitor', exact: true }).click();
  await blockAction(page, 'Modifica immagine 1');
  const editor = page.getByRole('region', { name: 'Annotazioni immagine' });
  const canvas = editor.locator('canvas');
  await expect(canvas).toHaveJSProperty('width', 400);

  const clickCanvas = async (x: number, y: number) => {
    const box = (await canvas.boundingBox())!;
    await page.mouse.click(box.x + (x / 400) * box.width, box.y + (y / 200) * box.height);
  };
  const dblClickCanvas = async (x: number, y: number) => {
    const box = (await canvas.boundingBox())!;
    await page.mouse.dblclick(box.x + (x / 400) * box.width, box.y + (y / 200) * box.height);
  };

  await page.keyboard.press('n');
  await expect(editor.getByRole('button', { name: 'Badge (N)', exact: true })).toHaveAttribute('aria-pressed', 'true');

  await clickCanvas(60, 60);
  await clickCanvas(160, 60);
  await clickCanvas(260, 60);

  const renderedStats = await canvas.evaluate((el: HTMLCanvasElement) => {
    const data = el.getContext('2d')!.getImageData(0, 0, 400, 200).data;
    let redPixels = 0;
    let whitePixels = 0;
    for (let i = 0; i < data.length; i += 4) {
      if (data[i + 3] > 200 && data[i] > 200 && data[i + 1] < 60 && data[i + 2] < 60) redPixels++;
      if (data[i + 3] > 200 && data[i] > 240 && data[i + 1] > 240 && data[i + 2] > 240) whitePixels++;
    }
    return { redPixels, whitePixels };
  });
  expect(renderedStats.redPixels).toBeGreaterThan(200);
  expect(renderedStats.whitePixels).toBeGreaterThan(50);

  await clickCanvas(160, 60);
  await page.keyboard.press('Delete');

  await clickCanvas(340, 140);

  await dragCanvas(page, canvas, 400, 200, 60, 60, -80, -80);

  await dblClickCanvas(260, 60);
  const badgeInput = editor.getByLabel('Numero badge', { exact: true });
  await expect(badgeInput).toBeVisible();
  await badgeInput.fill('0');
  await badgeInput.press('Enter');
  await expect(badgeInput).toBeVisible();
  await expect(editor.getByTestId('badge-number-editor').getByRole('alert')).toBeVisible();

  await badgeInput.fill('v');
  await expect(editor.getByRole('button', { name: 'Badge (N)', exact: true })).toHaveAttribute('aria-pressed', 'true');
  await badgeInput.fill('9');
  await badgeInput.press('Enter');
  await expect(badgeInput).toHaveCount(0);

  await clickCanvas(160, 140);

  await editor.getByRole('button', { name: 'Applica immagine', exact: true }).click();
  await expect(editor).not.toBeVisible();
  await expect(page.getByRole('button', { name: 'Elenco progetti', exact: true })).toBeEnabled();

  const saved = await page.evaluate(async () => {
    const invoke = (window as any).__TAURI_INTERNALS__.invoke;
    const objects = await invoke('test_image_objects');
    const edit = JSON.parse(sessionStorage.getItem('mock-projects')!).projects[0][1].steps[0].blocks[0].edit;
    return { objects, edit };
  });
  expect(saved.objects).toEqual(saved.edit.objects);
  expect(saved.edit.objects.map((o: any) => ({ kind: o.kind, number: o.number }))).toEqual([
    { kind: 'badge', number: 1 },
    { kind: 'badge', number: 9 },
    { kind: 'badge', number: 4 },
    { kind: 'badge', number: 10 },
  ]);
  expect(saved.edit.objects[0].x).toBe(0);
  expect(saved.edit.objects[0].y).toBe(0);
  for (const obj of saved.edit.objects) {
    expect(obj.x).toBeGreaterThanOrEqual(0);
    expect(obj.y).toBeGreaterThanOrEqual(0);
    expect(obj.x + obj.width).toBeLessThanOrEqual(400);
    expect(obj.y + obj.height).toBeLessThanOrEqual(200);
  }

  await blockAction(page, 'Modifica immagine 1');
  await expect(canvas).toHaveJSProperty('width', 400);
  await editor.getByRole('button', { name: 'Annulla modifica immagine', exact: true }).click();
  await expect(editor).not.toBeVisible();
});

test('image editor undo/redo (Ctrl+Z/Y and toolbar) and Ctrl+D duplication cover all annotations, crop, masks, atomic drags, and inline shortcut isolation', async ({ page }) => {
  await page.getByRole('button', { name: 'Scegli archivio' }).click();
  await page.getByRole('button', { name: 'Nuova guida', exact: true }).click();
  await openMetadata(page);
  await page.getByLabel('Titolo guida', { exact: true }).fill('Cronologia e duplicazione');
  await page.evaluate(() => {
    const source = document.createElement('canvas'); source.width = 400; source.height = 200;
    const ctx = source.getContext('2d')!; ctx.fillStyle = '#e8eef5'; ctx.fillRect(0, 0, 400, 200);
    return (window as any).__TAURI_INTERNALS__.invoke('test_image_source', { source: source.toDataURL() });
  });
  await insert(page, 'capture', 0, false);
  await page.getByRole('button', { name: 'Cattura monitor', exact: true }).click();
  await blockAction(page, 'Modifica immagine 1');
  const editor = page.getByRole('region', { name: 'Annotazioni immagine' });
  const canvas = editor.locator('canvas');
  await expect(canvas).toHaveJSProperty('width', 400);

  const undoBtn = editor.getByRole('button', { name: 'Annulla (Ctrl+Z)', exact: true });
  const redoBtn = editor.getByRole('button', { name: 'Ripeti (Ctrl+Y)', exact: true });
  await expect(undoBtn).toBeDisabled();
  await expect(redoBtn).toBeDisabled();

  await page.keyboard.press('c');
  await expect(editor.getByRole('button', { name: 'Ritaglia (C)', exact: true })).toHaveAttribute('aria-pressed', 'true');
  await expect(undoBtn).toBeDisabled();
  await expect(editor.getByTestId('crop-frame')).toHaveCount(0);
  await expect(editor.locator('[data-crop-handle="se"]')).toBeVisible();
  await page.keyboard.press('v');
  await expect(undoBtn).toBeDisabled();

  const clickCanvas = async (x: number, y: number) => {
    const box = (await canvas.boundingBox())!;
    await page.mouse.click(box.x + (x / 400) * box.width, box.y + (y / 200) * box.height);
  };
  const dblClickCanvas = async (x: number, y: number) => {
    const box = (await canvas.boundingBox())!;
    await page.mouse.dblclick(box.x + (x / 400) * box.width, box.y + (y / 200) * box.height);
  };

  await page.keyboard.press('r');
  await dragCanvas(page, canvas, 400, 200, 20, 20, 90, 60);
  await expect(undoBtn).toBeEnabled();
  await expect(redoBtn).toBeDisabled();
  await expect(editor.getByTestId('selection-box')).toBeVisible();

  await page.keyboard.press('Control+z');
  await expect(undoBtn).toBeDisabled();
  await expect(redoBtn).toBeEnabled();
  await expect(editor.getByTestId('selection-box')).toHaveCount(0);
  await expect(editor.getByRole('button', { name: 'Elimina selezione', exact: true })).toHaveCount(0);

  await redoBtn.click();
  await expect(undoBtn).toBeEnabled();
  await expect(redoBtn).toBeDisabled();

  await clickCanvas(35, 20);
  const boxBeforeMove = (await editor.getByTestId('selection-box').boundingBox())!;
  await dragCanvas(page, canvas, 400, 200, 35, 20, 105, 60);
  const boxAfterMove = (await editor.getByTestId('selection-box').boundingBox())!;
  expect(boxAfterMove.x).toBeGreaterThan(boxBeforeMove.x + 20);
  await clickCanvas(105, 60);
  await undoBtn.click();
  const boxAfterSingleUndo = (await editor.getByTestId('selection-box').boundingBox())!;
  expect(Math.abs(boxAfterSingleUndo.x - boxBeforeMove.x)).toBeLessThan(3);
  await page.keyboard.press('Control+y');
  const boxAfterRedoMove = (await editor.getByTestId('selection-box').boundingBox())!;
  expect(Math.abs(boxAfterRedoMove.x - boxAfterMove.x)).toBeLessThan(3);

  await page.keyboard.press('Control+d');
  await expect(editor.locator('footer')).toContainText('Annotazioni: 2');

  await page.keyboard.press('a');
  await dragCanvas(page, canvas, 400, 200, 40, 130, 130, 170);
  await page.keyboard.press('Control+d');
  await expect(editor.locator('footer')).toContainText('Annotazioni: 4');

  await page.keyboard.press('t');
  await clickCanvas(210, 30);
  const textEditor = editor.getByTestId('inline-text-editor');
  await expect(textEditor).toBeVisible();
  await textEditor.fill('Nota');
  await textEditor.press('Control+d');
  await textEditor.press('Control+z');
  await expect(editor.locator('footer')).toContainText('Annotazioni: 4');
  await textEditor.fill('Etichetta');
  await textEditor.press('Control+Enter');
  await expect(editor.locator('footer')).toContainText('Annotazioni: 5');
  await page.keyboard.press('Control+d');
  await expect(editor.locator('footer')).toContainText('Annotazioni: 6');

  await page.keyboard.press('n');
  await clickCanvas(355, 45);
  await dblClickCanvas(355, 45);
  const badgeInput = editor.getByLabel('Numero badge', { exact: true });
  await expect(badgeInput).toBeVisible();
  await badgeInput.fill('3');
  await badgeInput.press('Control+d');
  await badgeInput.press('Control+z');
  await expect(editor.locator('footer')).toContainText('Annotazioni: 7');
  await badgeInput.fill('3');
  await badgeInput.press('Enter');
  await expect(badgeInput).toHaveCount(0);
  await page.keyboard.press('Control+d');
  await expect(editor.locator('footer')).toContainText('Annotazioni: 8');

  await page.keyboard.press('m');
  await dragCanvas(page, canvas, 400, 200, 330, 150, 398, 198);
  await expect(editor.locator('footer')).toContainText('Oscuramenti: 1');
  await page.keyboard.press('Control+d');
  await expect(editor.locator('footer')).toContainText('Oscuramenti: 2');

  await page.keyboard.press('c');
  const cropSe = editor.locator('[data-crop-handle="se"]');
  const cropSeBox = (await cropSe.boundingBox())!;
  const cropCanvasBox = (await canvas.boundingBox())!;
  await page.mouse.move(cropSeBox.x + cropSeBox.width / 2, cropSeBox.y + cropSeBox.height / 2);
  await page.mouse.down();
  await page.mouse.move(cropCanvasBox.x + cropCanvasBox.width * 0.85, cropCanvasBox.y + cropCanvasBox.height * 0.85, { steps: 4 });
  await page.mouse.up();
  await expect(editor.getByTestId('crop-frame')).toBeVisible();
  await page.keyboard.press('Control+z');
  await expect(editor.getByTestId('crop-frame')).toHaveCount(0);
  await page.keyboard.press('Control+y');
  await expect(editor.getByTestId('crop-frame')).toBeVisible();
  await editor.getByRole('button', { name: 'Rimuovi ritaglio', exact: true }).click();
  await expect(editor.getByTestId('crop-frame')).toHaveCount(0);
  await page.keyboard.press('Control+z');
  await expect(editor.getByTestId('crop-frame')).toBeVisible();

  await editor.getByRole('button', { name: 'Applica immagine', exact: true }).click();
  await expect(editor).not.toBeVisible();
  await expect(page.getByRole('button', { name: 'Elenco progetti', exact: true })).toBeEnabled();

  const saved = await page.evaluate(async () => {
    const invoke = (window as any).__TAURI_INTERNALS__.invoke;
    const objects = await invoke('test_image_objects');
    const edit = JSON.parse(sessionStorage.getItem('mock-projects')!).projects[0][1].steps[0].blocks[0].edit;
    return { objects, edit };
  });

  expect(saved.objects).toEqual(saved.edit.objects);
  expect(saved.edit.objects.filter((o: any) => o.kind === 'rectangle')).toHaveLength(2);
  expect(saved.edit.objects.filter((o: any) => o.kind === 'arrow')).toHaveLength(2);
  expect(saved.edit.objects.filter((o: any) => o.kind === 'text').map((o: any) => o.text)).toEqual(['Etichetta', 'Etichetta']);
  expect(saved.edit.objects.filter((o: any) => o.kind === 'badge').map((o: any) => o.number)).toEqual([3, 4]);
  expect(saved.edit.masks).toHaveLength(2);
  expect(saved.edit.masks[1]).not.toEqual(saved.edit.masks[0]);
  expect(saved.edit.crop).not.toBeNull();

  for (const rect of [...saved.edit.objects, ...saved.edit.masks, saved.edit.crop]) {
    expect(rect.x).toBeGreaterThanOrEqual(0);
    expect(rect.y).toBeGreaterThanOrEqual(0);
    expect(rect.x + rect.width).toBeLessThanOrEqual(400);
    expect(rect.y + rect.height).toBeLessThanOrEqual(200);
  }
});
