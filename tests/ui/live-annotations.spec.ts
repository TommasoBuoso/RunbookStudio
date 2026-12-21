import { expect, test, type Browser, type BrowserContext, type Page } from '@playwright/test';

type BridgeCall = { source: 'toolbar' | 'overlay'; command: string; args: Record<string, unknown> | undefined };

type LivePair = {
  context: BrowserContext;
  toolbar: Page;
  overlay: Page;
  calls: BridgeCall[];
};

const TAURI_MOCK_SCRIPT = () => {
  let nextCallbackId = 1;
  let nextEventId = 1;
  const callbacks = new Map<number, (payload: unknown) => void>();
  const listeners = new Map<number, { event: string; cbId: number }>();

  (globalThis as any).isTauri = true;
  (window as any).__TAURI_EVENT_PLUGIN_INTERNALS__ = {
    unregisterListener(_event: string, eventId: number) {
      listeners.delete(eventId);
    },
  };
  (window as any).__emitMockEvent = (event: string, payload: unknown) => {
    for (const [id, entry] of listeners.entries()) {
      if (entry.event === event) {
        const cb = callbacks.get(entry.cbId);
        cb?.({ event, id, payload });
      }
    }
  };
  (window as any).__TAURI_INTERNALS__ = {
    transformCallback(cb: (payload: unknown) => void) {
      const id = nextCallbackId++;
      callbacks.set(id, cb);
      return id;
    },
    async invoke(command: string, args?: Record<string, unknown>) {
      if (command === 'plugin:event|listen') {
        const id = nextEventId++;
        listeners.set(id, { event: String(args?.event ?? ''), cbId: Number(args?.handler ?? 0) });
        return id;
      }
      if (command === 'plugin:event|unlisten') {
        listeners.delete(Number(args?.eventId ?? 0));
        return null;
      }
      return (window as any).__bridgeInvoke(command, args ?? {});
    },
  };
};

async function openLivePair(
  browser: Browser,
  options: { width?: number; height?: number; deviceScaleFactor?: number } = {},
): Promise<LivePair> {
  const width = options.width ?? 640;
  const height = options.height ?? 480;
  const deviceScaleFactor = options.deviceScaleFactor ?? 1;
  const context = await browser.newContext({
    viewport: { width, height },
    deviceScaleFactor,
  });
  const calls: BridgeCall[] = [];
  const toolbar = await context.newPage();
  const overlay = await context.newPage();
  let overlayReady = false;

  const emitTo = async (page: Page, event: string, payload: unknown) => {
    await page.evaluate(
      ({ ev, data }) => (window as any).__emitMockEvent?.(ev, data),
      { ev: event, data: payload },
    );
  };

  const handleInvoke = async (source: 'toolbar' | 'overlay', command: string, args: Record<string, unknown>) => {
    calls.push({ source, command, args });
    if (command === 'recording_status') {
      return { phase: 'recording', elapsed_ms: 1500, path: null, error: null };
    }
    if (command === 'annotation_overlay_ready') {
      overlayReady = true;
      return null;
    }
    if (command === 'set_annotation_input') {
      const enabled = Boolean(args.enabled);
      if (enabled && !overlayReady) throw new Error('Overlay in preparazione');
      await emitTo(overlay, 'annotation-input', enabled);
      await emitTo(toolbar, 'annotation-input', enabled);
      return null;
    }
    if (command === 'annotation_action') {
      if (!overlayReady) throw new Error('Overlay in preparazione');
      await emitTo(overlay, 'annotation-action', String(args.action ?? ''));
      return null;
    }
    if (command === 'annotation_state_sync') {
      await emitTo(toolbar, 'annotation-state', args.state);
      return null;
    }
    return null;
  };

  await toolbar.addInitScript(TAURI_MOCK_SCRIPT);
  await overlay.addInitScript(TAURI_MOCK_SCRIPT);
  await toolbar.exposeFunction('__bridgeInvoke', (cmd: string, args: Record<string, unknown>) =>
    handleInvoke('toolbar', cmd, args),
  );
  await overlay.exposeFunction('__bridgeInvoke', (cmd: string, args: Record<string, unknown>) =>
    handleInvoke('overlay', cmd, args),
  );

  await toolbar.goto('/?view=toolbar');
  await expect(toolbar.getByRole('button', { name: 'Rettangolo (R)', exact: true })).toBeVisible();
  await overlay.goto('/?view=overlay');
  await expect.poll(() => overlayReady).toBe(true);
  return { context, toolbar, overlay, calls };
}

async function countRedPixels(page: Page, region?: { x: number; y: number; width: number; height: number }) {
  return page.evaluate(box => {
    const canvas = document.querySelector('canvas.annotation-canvas') as HTMLCanvasElement | null;
    if (!canvas) return 0;
    const ctx = canvas.getContext('2d');
    if (!ctx) return 0;
    const x = box ? Math.max(0, Math.floor(box.x)) : 0;
    const y = box ? Math.max(0, Math.floor(box.y)) : 0;
    const w = box ? Math.min(canvas.width - x, Math.ceil(box.width)) : canvas.width;
    const h = box ? Math.min(canvas.height - y, Math.ceil(box.height)) : canvas.height;
    if (w <= 0 || h <= 0) return 0;
    const data = ctx.getImageData(x, y, w, h).data;
    let count = 0;
    for (let i = 0; i < data.length; i += 4) {
      if (data[i] > 180 && data[i + 1] < 70 && data[i + 2] < 70 && data[i + 3] > 200) {
        count++;
      }
    }
    return count;
  }, region);
}

async function handleCenter(page: Page, endpoint: 'from' | 'to') {
  const box = await page.locator(`[data-arrow-handle="${endpoint}"]`).boundingBox();
  expect(box).not.toBeNull();
  return {
    x: Math.round(box!.x + box!.width / 2),
    y: Math.round(box!.y + box!.height / 2),
  };
}

async function selectToolbarTool(toolbar: Page, overlay: Page, label: string, toolId: string) {
  await toolbar.getByRole('button', { name: label, exact: true }).click();
  await expect(overlay.locator('.overlay-surface')).toHaveClass(/editing/);
  await expect(overlay.locator('.overlay-surface')).toHaveAttribute('data-tool', toolId);
}

test('compact ShareX toolbar omits legacy text input and delete tool and draws transparent ShareX rectangles without auto-selection', async ({
  browser,
}) => {
  const { context, toolbar, overlay } = await openLivePair(browser);
  try {
    await expect(toolbar.getByRole('button', { name: 'Attiva annotazioni', exact: true })).toBeVisible();
    await expect(toolbar.getByRole('button', { name: 'Selezione (V)', exact: true })).toBeVisible();
    await expect(toolbar.getByRole('button', { name: 'Rettangolo (R)', exact: true })).toBeVisible();
    await expect(toolbar.getByRole('button', { name: 'Cancella tutte', exact: true })).toBeDisabled();
    await expect(toolbar.getByTestId('input-mode-status')).toHaveText('Input: applicazione');
    await expect(toolbar.locator('input')).toHaveCount(0);
    await expect(toolbar.getByRole('button', { name: /Posiziona testo|Cancella un/i })).toHaveCount(0);

    await toolbar.getByRole('button', { name: 'Rettangolo (R)', exact: true }).click();
    await expect(overlay.locator('.overlay-surface')).toHaveClass(/editing/);
    await expect(toolbar.getByTestId('input-mode-status')).toHaveText('Input: annotazioni');
    await expect(toolbar.getByRole('button', { name: 'Rettangolo (R)', exact: true })).toHaveAttribute(
      'aria-pressed',
      'true',
    );
    await expect(overlay.locator('.overlay-surface')).toHaveClass(/editing/);

    const surfaceStyle = await overlay.locator('.overlay-surface').evaluate(el => {
      const style = getComputedStyle(el);
      return { backgroundColor: style.backgroundColor, borderWidth: style.borderTopWidth };
    });
    expect(surfaceStyle.backgroundColor).toBe('rgba(0, 0, 0, 0)');
    expect(surfaceStyle.borderWidth).toBe('0px');

    await overlay.mouse.move(100, 80);
    await overlay.mouse.down();
    await overlay.mouse.move(260, 180);
    await overlay.mouse.up();

    await expect(overlay.locator('.overlay-surface')).toHaveAttribute('data-annotation-count', '1');
    await expect(overlay.locator('.overlay-surface')).toHaveAttribute('data-tool', 'rectangle');
    await expect(overlay.getByTestId('selection-box')).toHaveCount(0);
    await expect(overlay.locator('[data-handle]')).toHaveCount(0);
    await expect(toolbar.getByRole('button', { name: 'Cancella tutte', exact: true })).toBeEnabled();

    expect(await countRedPixels(overlay, { x: 95, y: 75, width: 170, height: 110 })).toBeGreaterThan(200);
    expect(await countRedPixels(overlay, { x: 140, y: 110, width: 80, height: 40 })).toBe(0);
  } finally {
    await context.close();
  }
});

test('undo and redo sync toolbar buttons, work via keyboard and toolbar across all edits, recover clear all while external app has input, and sanitize selection', async ({
  browser,
}) => {
  const { context, toolbar, overlay, calls } = await openLivePair(browser, { width: 640, height: 480 });
  try {
    const undoBtn = toolbar.getByRole('button', { name: 'Annulla', exact: true });
    const redoBtn = toolbar.getByRole('button', { name: 'Ripeti', exact: true });
    const clearBtn = toolbar.getByRole('button', { name: 'Cancella tutte', exact: true });

    await expect(undoBtn).toBeDisabled();
    await expect(redoBtn).toBeDisabled();

    await selectToolbarTool(toolbar, overlay, 'Rettangolo (R)', 'rectangle');
    await overlay.mouse.move(60, 60);
    await overlay.mouse.down();
    await overlay.mouse.move(180, 140);
    await overlay.mouse.up();
    await expect(overlay.locator('.overlay-surface')).toHaveAttribute('data-annotation-count', '1');
    await expect(undoBtn).toBeEnabled();
    await expect(redoBtn).toBeDisabled();

    await overlay.keyboard.press('v');
    await overlay.mouse.click(60, 100);
    const box = overlay.getByTestId('selection-box');
    await expect(box).toBeVisible();
    const origRectBox = await box.boundingBox();

    await overlay.mouse.move(60, 100);
    await overlay.mouse.down();
    await overlay.mouse.move(90, 115);
    await overlay.mouse.move(120, 130);
    await overlay.mouse.up();
    const movedRectBox = await box.boundingBox();
    expect(Math.round(movedRectBox!.x - origRectBox!.x)).toBe(60);

    const seHandle = overlay.locator('[data-handle="se"]');
    const seBox = await seHandle.boundingBox();
    await overlay.mouse.move(seBox!.x + seBox!.width / 2, seBox!.y + seBox!.height / 2);
    await overlay.mouse.down();
    await overlay.mouse.move(seBox!.x + 40, seBox!.y + 20);
    await overlay.mouse.up();
    const resizedRectBox = await box.boundingBox();
    expect(resizedRectBox!.width).toBeGreaterThan(movedRectBox!.width);

    await overlay.keyboard.press('Shift+ArrowRight');
    const nudgedRectBox = await box.boundingBox();
    expect(Math.round(nudgedRectBox!.x - resizedRectBox!.x)).toBe(10);

    await overlay.keyboard.press('Control+z');
    expect(Math.round((await box.boundingBox())!.x)).toBe(Math.round(resizedRectBox!.x));
    await expect(redoBtn).toBeEnabled();

    await overlay.keyboard.press('Control+z');
    expect(Math.round((await box.boundingBox())!.width)).toBe(Math.round(movedRectBox!.width));

    await overlay.keyboard.press('Control+z');
    expect(Math.round((await box.boundingBox())!.x)).toBe(Math.round(origRectBox!.x));

    await overlay.keyboard.press('Control+y');
    expect(Math.round((await box.boundingBox())!.x)).toBe(Math.round(movedRectBox!.x));

    await overlay.keyboard.press('Control+Shift+Z');
    expect(Math.round((await box.boundingBox())!.width)).toBe(Math.round(resizedRectBox!.width));

    await overlay.keyboard.press('a');
    await overlay.mouse.move(260, 80);
    await overlay.mouse.down();
    await overlay.mouse.move(380, 140);
    await overlay.mouse.up();
    await expect(overlay.locator('.overlay-surface')).toHaveAttribute('data-annotation-count', '2');

    await overlay.keyboard.press('v');
    await overlay.mouse.click(320, 110);
    await expect(overlay.locator('[data-arrow-handle="to"]')).toBeVisible();
    await overlay.mouse.move(380, 140);
    await overlay.mouse.down();
    await overlay.mouse.move(430, 180);
    await overlay.mouse.up();
    expect(await handleCenter(overlay, 'to')).toEqual({ x: 430, y: 180 });

    await overlay.keyboard.press('Control+z');
    expect(await handleCenter(overlay, 'to')).toEqual({ x: 380, y: 140 });

    await overlay.keyboard.press('Control+z');
    await expect(overlay.locator('.overlay-surface')).toHaveAttribute('data-annotation-count', '1');
    await expect(overlay.locator('[data-arrow-handle]')).toHaveCount(0);
    await expect(overlay.locator('.overlay-surface')).toHaveAttribute('data-selected-id', '');

    await overlay.keyboard.press('Control+y');
    await expect(overlay.locator('.overlay-surface')).toHaveAttribute('data-annotation-count', '2');

    await overlay.keyboard.press('t');
    await overlay.mouse.click(80, 260);
    const textEditor = overlay.getByTestId('inline-text-editor');
    await expect(textEditor).toBeVisible();
    await overlay.keyboard.type('Primo testo');
    await overlay.keyboard.press('Control+Enter');
    await expect(overlay.locator('.overlay-surface')).toHaveAttribute('data-annotation-count', '3');

    await overlay.keyboard.press('v');
    await overlay.mouse.dblclick(100, 275);
    await expect(textEditor).toHaveValue('Primo testo');
    await overlay.keyboard.press('Control+a');
    await overlay.keyboard.type('Testo modificato');
    await overlay.keyboard.press('Control+Enter');

    await overlay.keyboard.press('Control+z');
    await overlay.mouse.dblclick(100, 275);
    await expect(textEditor).toHaveValue('Primo testo');
    await overlay.keyboard.press('Escape');

    await overlay.keyboard.press('n');
    await overlay.mouse.click(320, 280);
    await overlay.mouse.click(400, 280);
    await expect(overlay.locator('.overlay-surface')).toHaveAttribute('data-annotation-count', '5');

    await overlay.keyboard.press('v');
    const badgeEditor = overlay.getByTestId('badge-number-editor');
    const badgeInput = badgeEditor.getByRole('textbox', { name: 'Numero badge' });
    await overlay.mouse.dblclick(400, 280);
    await expect(badgeInput).toHaveValue('2');
    await badgeInput.fill('7');
    await badgeInput.press('Enter');
    await expect(badgeEditor).toHaveCount(0);

    await overlay.keyboard.press('Control+z');
    await overlay.mouse.dblclick(400, 280);
    await expect(badgeInput).toHaveValue('2');
    await badgeInput.press('Escape');

    await overlay.mouse.click(400, 280);
    await overlay.keyboard.press('Delete');
    await expect(overlay.locator('.overlay-surface')).toHaveAttribute('data-annotation-count', '4');
    await overlay.keyboard.press('Control+z');
    await expect(overlay.locator('.overlay-surface')).toHaveAttribute('data-annotation-count', '5');

    await overlay.keyboard.press('Escape');
    await expect(toolbar.getByTestId('input-mode-status')).toHaveText('Input: applicazione');

    const enableCallsBefore = calls.filter(
      c => c.command === 'set_annotation_input' && c.args?.enabled === true,
    ).length;

    await clearBtn.click();
    await expect(overlay.locator('.overlay-surface')).toHaveAttribute('data-annotation-count', '0');
    await expect(clearBtn).toBeDisabled();
    await expect(undoBtn).toBeEnabled();
    await expect(toolbar.getByTestId('input-mode-status')).toHaveText('Input: applicazione');

    await undoBtn.click();
    await expect(overlay.locator('.overlay-surface')).toHaveAttribute('data-annotation-count', '5');
    await expect(clearBtn).toBeEnabled();
    await expect(redoBtn).toBeEnabled();
    await expect(toolbar.getByTestId('input-mode-status')).toHaveText('Input: applicazione');

    await redoBtn.click();
    await expect(overlay.locator('.overlay-surface')).toHaveAttribute('data-annotation-count', '0');
    await expect(toolbar.getByTestId('input-mode-status')).toHaveText('Input: applicazione');

    await toolbar.keyboard.press('Control+z');
    await expect(overlay.locator('.overlay-surface')).toHaveAttribute('data-annotation-count', '5');
    await expect(toolbar.getByTestId('input-mode-status')).toHaveText('Input: applicazione');

    const enableCallsAfter = calls.filter(
      c => c.command === 'set_annotation_input' && c.args?.enabled === true,
    ).length;
    expect(enableCallsAfter).toBe(enableCallsBefore);

    await selectToolbarTool(toolbar, overlay, 'Badge (N)', 'badge');
    await overlay.mouse.click(480, 280);
    await overlay.keyboard.press('v');
    await overlay.mouse.dblclick(480, 280);
    await expect(badgeInput).toHaveValue('3');
  } finally {
    await context.close();
  }
});

test('Ctrl+D duplicates selected rectangle, arrow, text, and numbered badge clamped to bounds and records undo history', async ({
  browser,
}) => {
  const { context, toolbar, overlay } = await openLivePair(browser, { width: 420, height: 320 });
  try {
    await selectToolbarTool(toolbar, overlay, 'Rettangolo (R)', 'rectangle');
    await overlay.mouse.move(340, 240);
    await overlay.mouse.down();
    await overlay.mouse.move(419, 319);
    await overlay.mouse.up();
    await expect(overlay.locator('.overlay-surface')).toHaveAttribute('data-annotation-count', '1');

    await overlay.keyboard.press('Control+d');
    await expect(overlay.locator('.overlay-surface')).toHaveAttribute('data-annotation-count', '1');

    await overlay.keyboard.press('v');
    await overlay.mouse.click(340, 280);
    const box = overlay.getByTestId('selection-box');
    await expect(box).toBeVisible();
    const origRectId = await overlay.locator('.overlay-surface').getAttribute('data-selected-id');
    const origRectBox = await box.boundingBox();

    await overlay.keyboard.press('Control+d');
    await expect(overlay.locator('.overlay-surface')).toHaveAttribute('data-annotation-count', '2');
    const dupRectId = await overlay.locator('.overlay-surface').getAttribute('data-selected-id');
    expect(dupRectId).not.toBe(origRectId);
    const dupRectBox = await box.boundingBox();
    expect(Math.round(dupRectBox!.x + dupRectBox!.width)).toBeLessThanOrEqual(420);
    expect(Math.round(dupRectBox!.y + dupRectBox!.height)).toBeLessThanOrEqual(320);
    expect(Math.round(dupRectBox!.x) !== Math.round(origRectBox!.x) || Math.round(dupRectBox!.y) !== Math.round(origRectBox!.y)).toBe(true);

    await overlay.keyboard.press('Control+z');
    await expect(overlay.locator('.overlay-surface')).toHaveAttribute('data-annotation-count', '1');
    await expect(overlay.locator('.overlay-surface')).toHaveAttribute('data-selected-id', '');

    await overlay.keyboard.press('a');
    await overlay.mouse.move(60, 60);
    await overlay.mouse.down();
    await overlay.mouse.move(160, 100);
    await overlay.mouse.up();
    await overlay.keyboard.press('v');
    await overlay.mouse.click(110, 80);
    await expect(overlay.locator('[data-arrow-handle="from"]')).toBeVisible();
    const origArrowFrom = await handleCenter(overlay, 'from');

    await overlay.keyboard.press('Control+d');
    await expect(overlay.locator('.overlay-surface')).toHaveAttribute('data-annotation-count', '3');
    const dupArrowFrom = await handleCenter(overlay, 'from');
    expect(dupArrowFrom).toEqual({ x: origArrowFrom.x + 16, y: origArrowFrom.y + 16 });

    await overlay.keyboard.press('t');
    await overlay.mouse.click(50, 160);
    const textEditor = overlay.getByTestId('inline-text-editor');
    await expect(textEditor).toBeVisible();
    await overlay.keyboard.type('Copia testo');
    await overlay.keyboard.press('Control+Enter');
    await overlay.keyboard.press('v');
    await overlay.mouse.click(70, 175);
    await expect(box).toBeVisible();
    const origTextBox = await box.boundingBox();

    await overlay.keyboard.press('Control+d');
    await expect(overlay.locator('.overlay-surface')).toHaveAttribute('data-annotation-count', '5');
    const dupTextBox = await box.boundingBox();
    expect(Math.round(dupTextBox!.x - origTextBox!.x)).toBe(16);
    expect(Math.round(dupTextBox!.y - origTextBox!.y)).toBe(16);
    await overlay.mouse.dblclick(dupTextBox!.x + 15, dupTextBox!.y + 12);
    await expect(textEditor).toHaveValue('Copia testo');
    await overlay.keyboard.press('Escape');

    await overlay.keyboard.press('n');
    await overlay.mouse.click(415, 40);
    await overlay.keyboard.press('v');
    await overlay.mouse.click(405, 40);
    await expect(box).toBeVisible();
    const origBadgeBox = await box.boundingBox();

    await overlay.keyboard.press('Control+d');
    await expect(overlay.locator('.overlay-surface')).toHaveAttribute('data-annotation-count', '7');
    const dupBadgeBox = await box.boundingBox();
    expect(Math.round(dupBadgeBox!.x + dupBadgeBox!.width)).toBeLessThanOrEqual(420);
    expect(Math.round(dupBadgeBox!.y + dupBadgeBox!.height)).toBeLessThanOrEqual(320);
    expect(Math.round(dupBadgeBox!.x) !== Math.round(origBadgeBox!.x) || Math.round(dupBadgeBox!.y) !== Math.round(origBadgeBox!.y)).toBe(true);

    const badgeEditor = overlay.getByTestId('badge-number-editor');
    const badgeInput = badgeEditor.getByRole('textbox', { name: 'Numero badge' });
    await overlay.mouse.dblclick(dupBadgeBox!.x + dupBadgeBox!.width / 2, dupBadgeBox!.y + dupBadgeBox!.height / 2);
    await expect(badgeInput).toHaveValue('2');
    await badgeInput.press('Escape');

    await overlay.keyboard.press('Control+z');
    await expect(overlay.locator('.overlay-surface')).toHaveAttribute('data-annotation-count', '6');
    await overlay.keyboard.press('Control+y');
    await expect(overlay.locator('.overlay-surface')).toHaveAttribute('data-annotation-count', '7');
  } finally {
    await context.close();
  }
});
