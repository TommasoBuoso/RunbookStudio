import { expect, test } from '@playwright/test';
import { setupProjectsMock, openMetadata, insert, blockAction, mediaField, dragCanvas } from './projects-helpers';

test.beforeEach(async ({ page }) => {
  await setupProjectsMock(page);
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
