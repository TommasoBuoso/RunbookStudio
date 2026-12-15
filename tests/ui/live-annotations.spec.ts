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

test('selection tool syncs via keyboard shortcut and supports move, clamped 8-handle resize, nudge, and delete', async ({
  browser,
}) => {
  const { context, toolbar, overlay } = await openLivePair(browser, { width: 500, height: 400 });
  try {
    await toolbar.getByRole('button', { name: 'Rettangolo (R)', exact: true }).click();
    await expect(overlay.locator('.overlay-surface')).toHaveClass(/editing/);
    await overlay.mouse.move(100, 100);
    await overlay.mouse.down();
    await overlay.mouse.move(220, 180);
    await overlay.mouse.up();

    await overlay.keyboard.press('v');
    await expect(overlay.locator('.overlay-surface')).toHaveAttribute('data-tool', 'select');
    await expect(toolbar.getByRole('button', { name: 'Selezione (V)', exact: true })).toHaveAttribute(
      'aria-pressed',
      'true',
    );

    await overlay.mouse.click(100, 140);
    const box = overlay.getByTestId('selection-box');
    await expect(box).toBeVisible();
    await expect(overlay.locator('[data-handle]')).toHaveCount(8);

    const beforeMove = await box.boundingBox();
    expect(beforeMove).not.toBeNull();
    await overlay.mouse.move(100, 120);
    await overlay.mouse.down();
    await overlay.mouse.move(140, 140);
    await overlay.mouse.up();

    const afterMove = await box.boundingBox();
    expect(Math.round(afterMove!.x - beforeMove!.x)).toBe(40);
    expect(Math.round(afterMove!.y - beforeMove!.y)).toBe(20);

    const seHandle = overlay.locator('[data-handle="se"]');
    const seBox = await seHandle.boundingBox();
    await overlay.mouse.move(seBox!.x + seBox!.width / 2, seBox!.y + seBox!.height / 2);
    await overlay.mouse.down();
    await overlay.mouse.move(580, 460);
    await overlay.mouse.up();

    const afterResize = await box.boundingBox();
    expect(Math.round(afterResize!.x + afterResize!.width)).toBeLessThanOrEqual(500);
    expect(Math.round(afterResize!.y + afterResize!.height)).toBeLessThanOrEqual(400);
    expect(afterResize!.width).toBeGreaterThan(afterMove!.width);

    const beforeNudge = await box.boundingBox();
    await overlay.keyboard.press('ArrowLeft');
    const after1px = await box.boundingBox();
    expect(Math.round(beforeNudge!.x - after1px!.x)).toBe(1);

    await overlay.keyboard.press('Shift+ArrowUp');
    const after10px = await box.boundingBox();
    expect(Math.round(after1px!.y - after10px!.y)).toBe(10);

    await overlay.keyboard.press('Delete');
    await expect(overlay.locator('.overlay-surface')).toHaveAttribute('data-annotation-count', '0');
    await expect(box).toHaveCount(0);
    await expect(toolbar.getByRole('button', { name: 'Cancella tutte', exact: true })).toBeDisabled();

    await overlay.keyboard.press('r');
    await expect(toolbar.getByRole('button', { name: 'Rettangolo (R)', exact: true })).toHaveAttribute(
      'aria-pressed',
      'true',
    );
    await overlay.mouse.move(60, 60);
    await overlay.mouse.down();
    await overlay.mouse.move(160, 140);
    await overlay.mouse.up();
    await overlay.keyboard.press('v');
    await overlay.mouse.click(60, 100);
    await expect(box).toBeVisible();
    await overlay.keyboard.press('Backspace');
    await expect(overlay.locator('.overlay-surface')).toHaveAttribute('data-annotation-count', '0');
  } finally {
    await context.close();
  }
});

test('Esc cancels active drag or exits editing mode immediately, and clear all works while input is on external app', async ({
  browser,
}) => {
  const { context, toolbar, overlay, calls } = await openLivePair(browser);
  try {
    await toolbar.getByRole('button', { name: 'Rettangolo (R)', exact: true }).click();
    await expect(overlay.locator('.overlay-surface')).toHaveClass(/editing/);
    await overlay.mouse.move(80, 80);
    await overlay.mouse.down();
    await overlay.mouse.move(200, 160);
    await overlay.keyboard.press('Escape');
    await overlay.mouse.up();

    await expect(overlay.locator('.overlay-surface')).toHaveAttribute('data-annotation-count', '0');
    await expect(overlay.locator('.overlay-surface')).toHaveClass(/editing/);

    await overlay.mouse.move(80, 80);
    await overlay.mouse.down();
    await overlay.mouse.move(200, 160);
    await overlay.mouse.up();
    await expect(overlay.locator('.overlay-surface')).toHaveAttribute('data-annotation-count', '1');

    await overlay.keyboard.press('v');
    await overlay.mouse.click(80, 120);
    await expect(overlay.getByTestId('selection-box')).toBeVisible();

    await overlay.keyboard.press('Escape');
    await expect(overlay.getByTestId('selection-box')).toHaveCount(0);
    await expect(overlay.locator('.overlay-surface')).not.toHaveClass(/editing/);
    await expect(toolbar.getByTestId('input-mode-status')).toHaveText('Input: applicazione');
    expect(await countRedPixels(overlay)).toBeGreaterThan(200);

    await toolbar.getByRole('button', { name: 'Attiva annotazioni', exact: true }).click();
    await overlay.mouse.click(80, 120);
    await expect(overlay.getByTestId('selection-box')).toBeVisible();
    await toolbar.getByRole('button', { name: 'Torna all’applicazione (Esc)', exact: true }).click();
    await expect(overlay.getByTestId('selection-box')).toHaveCount(0);
    await expect(toolbar.getByTestId('input-mode-status')).toHaveText('Input: applicazione');

    const inputCallsBeforeClear = calls.filter(
      c => c.command === 'set_annotation_input' && c.args?.enabled === true,
    ).length;
    await toolbar.getByRole('button', { name: 'Cancella tutte', exact: true }).click();
    await expect(overlay.locator('.overlay-surface')).toHaveAttribute('data-annotation-count', '0');
    await expect(toolbar.getByRole('button', { name: 'Cancella tutte', exact: true })).toBeDisabled();
    await expect(toolbar.getByTestId('input-mode-status')).toHaveText('Input: applicazione');
    expect(await countRedPixels(overlay)).toBe(0);
    const inputCallsAfterClear = calls.filter(
      c => c.command === 'set_annotation_input' && c.args?.enabled === true,
    ).length;
    expect(inputCallsAfterClear).toBe(inputCallsBeforeClear);
  } finally {
    await context.close();
  }
});

test('maps CSS coordinates to physical canvas resolution at 1.5x DPI scale', async ({ browser }) => {
  const { context, toolbar, overlay } = await openLivePair(browser, {
    width: 400,
    height: 300,
    deviceScaleFactor: 1.5,
  });
  try {
    await expect(overlay.locator('.overlay-surface')).toHaveAttribute('data-surface-width', '600');
    await expect(overlay.locator('.overlay-surface')).toHaveAttribute('data-surface-height', '450');

    await toolbar.getByRole('button', { name: 'Rettangolo (R)', exact: true }).click();
    await expect(overlay.locator('.overlay-surface')).toHaveClass(/editing/);
    await overlay.mouse.move(100, 100);
    await overlay.mouse.down();
    await overlay.mouse.move(200, 180);
    await overlay.mouse.up();

    expect(await countRedPixels(overlay, { x: 145, y: 145, width: 160, height: 130 })).toBeGreaterThan(200);

    await overlay.keyboard.press('v');
    await overlay.mouse.click(100, 140);
    const box = await overlay.getByTestId('selection-box').boundingBox();
    expect(box).not.toBeNull();
    expect(Math.round(box!.x)).toBe(100);
    expect(Math.round(box!.y)).toBe(100);
    expect(Math.round(box!.width)).toBe(100);
    expect(Math.round(box!.height)).toBe(80);
  } finally {
    await context.close();
  }
});

test('arrow tool syncs between toolbar and overlay, draws free-point arrows with live preview and Shift 45° snap, and avoids auto-selection', async ({
  browser,
}) => {
  const { context, toolbar, overlay } = await openLivePair(browser, { width: 640, height: 480 });
  try {
    const arrowBtn = toolbar.getByRole('button', { name: 'Freccia (A)', exact: true });
    await expect(arrowBtn).toBeVisible();
    await arrowBtn.click();
    await expect(toolbar.getByTestId('input-mode-status')).toHaveText('Input: annotazioni');
    await expect(arrowBtn).toHaveAttribute('aria-pressed', 'true');
    await expect(overlay.locator('.overlay-surface')).toHaveAttribute('data-tool', 'arrow');

    await overlay.keyboard.press('r');
    await expect(overlay.locator('.overlay-surface')).toHaveAttribute('data-tool', 'rectangle');
    await expect(toolbar.getByRole('button', { name: 'Rettangolo (R)', exact: true })).toHaveAttribute(
      'aria-pressed',
      'true',
    );

    await toolbar.keyboard.press('a');
    await expect(overlay.locator('.overlay-surface')).toHaveAttribute('data-tool', 'arrow');
    await expect(arrowBtn).toHaveAttribute('aria-pressed', 'true');

    await overlay.mouse.move(80, 90);
    await overlay.mouse.down();
    await overlay.mouse.move(280, 170);
    await expect(overlay.locator('.overlay-surface')).toHaveAttribute('data-annotation-count', '0');
    expect(await countRedPixels(overlay, { x: 70, y: 80, width: 225, height: 105 })).toBeGreaterThan(80);
    await overlay.mouse.up();

    await expect(overlay.locator('.overlay-surface')).toHaveAttribute('data-annotation-count', '1');
    await expect(overlay.locator('.overlay-surface')).toHaveAttribute('data-tool', 'arrow');
    await expect(overlay.locator('[data-arrow-handle]')).toHaveCount(0);
    await expect(overlay.getByTestId('selection-box')).toHaveCount(0);
    await expect(toolbar.getByRole('button', { name: 'Cancella tutte', exact: true })).toBeEnabled();

    await overlay.keyboard.down('Shift');
    await overlay.mouse.move(100, 300);
    await overlay.mouse.down();
    await overlay.mouse.move(260, 322);
    await overlay.mouse.up();
    await overlay.keyboard.up('Shift');

    await expect(overlay.locator('.overlay-surface')).toHaveAttribute('data-annotation-count', '2');
    await expect(overlay.locator('.overlay-surface')).toHaveAttribute('data-tool', 'arrow');
    await expect(overlay.locator('[data-arrow-handle]')).toHaveCount(0);

    await overlay.keyboard.press('v');
    await overlay.mouse.click(180, 300);
    const fromHandle = overlay.locator('[data-arrow-handle="from"]');
    const toHandle = overlay.locator('[data-arrow-handle="to"]');
    await expect(fromHandle).toBeVisible();
    await expect(toHandle).toBeVisible();

    const fromBox = await fromHandle.boundingBox();
    const toBox = await toHandle.boundingBox();
    expect(Math.round(fromBox!.x + fromBox!.width / 2)).toBe(100);
    expect(Math.round(fromBox!.y + fromBox!.height / 2)).toBe(300);
    expect(Math.round(toBox!.y + toBox!.height / 2)).toBe(300);
    expect(Math.round(toBox!.x + toBox!.width / 2)).toBeGreaterThan(250);
  } finally {
    await context.close();
  }
});

test('text tool syncs via toolbar and T shortcut, creates auto-sized text on click, confirms without auto-selection, and discards empty drafts', async ({
  browser,
}) => {
  const { context, toolbar, overlay } = await openLivePair(browser, { width: 640, height: 480 });
  try {
    const textBtn = toolbar.getByRole('button', { name: 'Testo (T)', exact: true });
    await expect(textBtn).toBeVisible();
    await textBtn.click();
    await expect(textBtn).toHaveAttribute('aria-pressed', 'true');
    await expect(overlay.locator('.overlay-surface')).toHaveAttribute('data-tool', 'text');

    await overlay.mouse.click(120, 100);
    const editor = overlay.getByTestId('inline-text-editor');
    await expect(editor).toBeVisible();
    await expect(editor).toBeFocused();
    const initialBox = await editor.boundingBox();
    expect(initialBox).not.toBeNull();

    await overlay.keyboard.type('Etichetta di prova lunga');
    const grownBox = await editor.boundingBox();
    expect(grownBox!.width).toBeGreaterThan(initialBox!.width);

    await overlay.keyboard.press('Control+Enter');
    await expect(editor).toHaveCount(0);
    await expect(overlay.locator('.overlay-surface')).toHaveAttribute('data-annotation-count', '1');
    await expect(overlay.locator('.overlay-surface')).toHaveAttribute('data-tool', 'text');
    await expect(overlay.getByTestId('selection-box')).toHaveCount(0);
    await expect(overlay.locator('[data-handle]')).toHaveCount(0);
    expect(await countRedPixels(overlay, { x: 110, y: 90, width: 320, height: 80 })).toBeGreaterThan(40);

    await overlay.mouse.click(120, 220);
    await expect(editor).toBeVisible();
    await overlay.keyboard.type('   ');
    await overlay.mouse.click(40, 40);
    await expect(editor).toHaveCount(0);
    await expect(overlay.locator('.overlay-surface')).toHaveAttribute('data-annotation-count', '1');

    await overlay.keyboard.press('r');
    await expect(overlay.locator('.overlay-surface')).toHaveAttribute('data-tool', 'rectangle');
    await overlay.keyboard.press('t');
    await expect(overlay.locator('.overlay-surface')).toHaveAttribute('data-tool', 'text');
    await expect(textBtn).toHaveAttribute('aria-pressed', 'true');

    await overlay.mouse.click(120, 220);
    await expect(editor).toBeVisible();
    await overlay.keyboard.type('Seconda nota');
    await overlay.mouse.click(40, 40);
    await expect(editor).toHaveCount(0);
    await expect(overlay.locator('.overlay-surface')).toHaveAttribute('data-annotation-count', '2');
  } finally {
    await context.close();
  }
});

async function handleCenter(page: Page, endpoint: 'from' | 'to') {
  const box = await page.locator(`[data-arrow-handle="${endpoint}"]`).boundingBox();
  expect(box).not.toBeNull();
  return {
    x: Math.round(box!.x + box!.width / 2),
    y: Math.round(box!.y + box!.height / 2),
  };
}

test('selected arrow supports endpoint dragging with Shift 45° snap and bounds clamping, move, nudge, Esc cancel/exit, and Delete/Backspace', async ({
  browser,
}) => {
  const { context, toolbar, overlay } = await openLivePair(browser, { width: 500, height: 400 });
  try {
    await toolbar.getByRole('button', { name: 'Freccia (A)', exact: true }).click();
    await overlay.mouse.move(100, 120);
    await overlay.mouse.down();
    await overlay.mouse.move(260, 200);
    await overlay.mouse.up();

    await overlay.keyboard.press('v');
    await overlay.mouse.click(180, 160);
    await expect(overlay.locator('[data-arrow-handle="from"]')).toBeVisible();
    await expect(overlay.locator('[data-arrow-handle="to"]')).toBeVisible();
    await expect(overlay.getByTestId('selection-box')).toHaveCount(0);
    await expect(overlay.locator('[data-handle]')).toHaveCount(0);

    expect(await handleCenter(overlay, 'from')).toEqual({ x: 100, y: 120 });
    expect(await handleCenter(overlay, 'to')).toEqual({ x: 260, y: 200 });

    await overlay.keyboard.down('Shift');
    await overlay.mouse.move(260, 200);
    await overlay.mouse.down();
    await overlay.mouse.move(250, 138);
    await overlay.mouse.up();
    await overlay.keyboard.up('Shift');

    expect(await handleCenter(overlay, 'from')).toEqual({ x: 100, y: 120 });
    const snappedTip = await handleCenter(overlay, 'to');
    expect(snappedTip.y).toBe(120);
    expect(snappedTip.x).toBeGreaterThan(240);

    await overlay.mouse.move(100, 120);
    await overlay.mouse.down();
    await overlay.mouse.move(-40, -30);
    await overlay.mouse.up();
    expect(await handleCenter(overlay, 'from')).toEqual({ x: 0, y: 0 });

    await overlay.mouse.move(snappedTip.x, snappedTip.y);
    await overlay.mouse.down();
    await overlay.mouse.move(620, 480);
    await overlay.mouse.up();
    expect(await handleCenter(overlay, 'to')).toEqual({ x: 500, y: 400 });

    await overlay.mouse.move(4, 4);
    await overlay.mouse.down();
    await overlay.mouse.move(100, 100);
    await overlay.mouse.up();
    await overlay.mouse.move(495, 395);
    await overlay.mouse.down();
    await overlay.mouse.move(220, 100);
    await overlay.mouse.up();

    await overlay.mouse.move(160, 100);
    await overlay.mouse.down();
    await overlay.mouse.move(200, 140);
    await overlay.mouse.up();
    expect(await handleCenter(overlay, 'from')).toEqual({ x: 140, y: 140 });
    expect(await handleCenter(overlay, 'to')).toEqual({ x: 260, y: 140 });

    await overlay.mouse.move(260, 140);
    await overlay.mouse.down();
    await overlay.mouse.move(360, 240);
    await overlay.keyboard.press('Escape');
    await overlay.mouse.up();
    await expect(overlay.locator('.overlay-surface')).toHaveClass(/editing/);
    expect(await handleCenter(overlay, 'to')).toEqual({ x: 260, y: 140 });

    await overlay.keyboard.press('ArrowRight');
    expect(await handleCenter(overlay, 'from')).toEqual({ x: 141, y: 140 });
    expect(await handleCenter(overlay, 'to')).toEqual({ x: 261, y: 140 });

    await overlay.keyboard.press('Shift+ArrowDown');
    expect(await handleCenter(overlay, 'from')).toEqual({ x: 141, y: 150 });
    expect(await handleCenter(overlay, 'to')).toEqual({ x: 261, y: 150 });

    await overlay.keyboard.press('Escape');
    await expect(overlay.locator('[data-arrow-handle]')).toHaveCount(0);
    await expect(overlay.locator('.overlay-surface')).not.toHaveClass(/editing/);
    await expect(toolbar.getByTestId('input-mode-status')).toHaveText('Input: applicazione');
    expect(await countRedPixels(overlay)).toBeGreaterThan(80);

    await toolbar.getByRole('button', { name: 'Attiva annotazioni', exact: true }).click();
    await overlay.mouse.click(200, 150);
    await expect(overlay.locator('[data-arrow-handle="from"]')).toBeVisible();
    await overlay.keyboard.press('Delete');
    await expect(overlay.locator('.overlay-surface')).toHaveAttribute('data-annotation-count', '0');
    await expect(overlay.locator('[data-arrow-handle]')).toHaveCount(0);

    await overlay.keyboard.press('a');
    await overlay.mouse.move(80, 80);
    await overlay.mouse.down();
    await overlay.mouse.move(220, 180);
    await overlay.keyboard.press('Escape');
    await overlay.mouse.up();
    await expect(overlay.locator('.overlay-surface')).toHaveAttribute('data-annotation-count', '0');
    await expect(overlay.locator('.overlay-surface')).toHaveClass(/editing/);

    await overlay.mouse.move(80, 80);
    await overlay.mouse.down();
    await overlay.mouse.move(220, 180);
    await overlay.mouse.up();
    await expect(overlay.locator('.overlay-surface')).toHaveAttribute('data-annotation-count', '1');
    await overlay.keyboard.press('v');
    await overlay.mouse.click(150, 130);
    await expect(overlay.locator('[data-arrow-handle="from"]')).toBeVisible();
    await overlay.keyboard.press('Backspace');
    await expect(overlay.locator('.overlay-surface')).toHaveAttribute('data-annotation-count', '0');
  } finally {
    await context.close();
  }
});

test('dragging with text tool creates a fixed-width wrapping box clamped to surface bounds with shared label style', async ({
  browser,
}) => {
  const { context, toolbar, overlay } = await openLivePair(browser, { width: 500, height: 360 });
  try {
    await toolbar.getByRole('button', { name: 'Testo (T)', exact: true }).click();
    await expect(overlay.locator('.overlay-surface')).toHaveAttribute('data-tool', 'text');
    await expect(overlay.locator('.overlay-surface')).toHaveClass(/editing/);

    await overlay.mouse.move(380, 100);
    await overlay.mouse.down();
    await overlay.mouse.move(540, 140);
    await overlay.mouse.up();

    const editor = overlay.getByTestId('inline-text-editor');
    await expect(editor).toBeVisible();
    const beforeTyping = await editor.boundingBox();
    expect(beforeTyping).not.toBeNull();
    expect(Math.round(beforeTyping!.x + beforeTyping!.width)).toBeLessThanOrEqual(500);

    await overlay.keyboard.type('Una frase molto lunga che deve andare a capo nella larghezza fissa');
    const afterTyping = await editor.boundingBox();
    expect(Math.round(afterTyping!.width)).toBe(Math.round(beforeTyping!.width));
    expect(afterTyping!.height).toBeGreaterThan(beforeTyping!.height);
    expect(Math.round(afterTyping!.x + afterTyping!.width)).toBeLessThanOrEqual(500);
    expect(Math.round(afterTyping!.y + afterTyping!.height)).toBeLessThanOrEqual(360);

    await overlay.keyboard.press('Control+Enter');
    await expect(editor).toHaveCount(0);
    await expect(overlay.locator('.overlay-surface')).toHaveAttribute('data-annotation-count', '1');

    const pixelProfile = await overlay.evaluate(box => {
      const canvas = document.querySelector('canvas.annotation-canvas') as HTMLCanvasElement | null;
      const ctx = canvas?.getContext('2d');
      if (!canvas || !ctx) return { red: 0, white: 0, dark: 0 };
      const data = ctx.getImageData(
        Math.max(0, Math.floor(box.x)),
        Math.max(0, Math.floor(box.y)),
        Math.min(canvas.width - Math.floor(box.x), Math.ceil(box.width)),
        Math.min(canvas.height - Math.floor(box.y), Math.ceil(box.height)),
      ).data;
      let red = 0;
      let white = 0;
      let dark = 0;
      for (let i = 0; i < data.length; i += 4) {
        const [r, g, b, a] = [data[i], data[i + 1], data[i + 2], data[i + 3]];
        if (a < 200) continue;
        if (r > 180 && g < 70 && b < 70) red++;
        else if (r > 240 && g > 240 && b > 240) white++;
        else if (r < 60 && g < 60 && b < 60) dark++;
      }
      return { red, white, dark };
    }, afterTyping!);

    expect(pixelProfile.red).toBeGreaterThan(40);
    expect(pixelProfile.white).toBeGreaterThan(200);
    expect(pixelProfile.dark).toBeGreaterThan(40);
  } finally {
    await context.close();
  }
});

test('inline text editing isolates single-key shortcuts and Esc cancels draft before second Esc exits editing mode', async ({
  browser,
}) => {
  const { context, toolbar, overlay } = await openLivePair(browser, { width: 600, height: 420 });
  try {
    await toolbar.getByRole('button', { name: 'Rettangolo (R)', exact: true }).click();
    await expect(overlay.locator('.overlay-surface')).toHaveClass(/editing/);
    await overlay.mouse.move(40, 40);
    await overlay.mouse.down();
    await overlay.mouse.move(140, 120);
    await overlay.mouse.up();
    await expect(overlay.locator('.overlay-surface')).toHaveAttribute('data-annotation-count', '1');

    await overlay.keyboard.press('t');
    await overlay.mouse.click(200, 150);
    const editor = overlay.getByTestId('inline-text-editor');
    await expect(editor).toBeVisible();

    await overlay.keyboard.type('VARTN');
    await overlay.keyboard.press('ArrowLeft');
    await overlay.keyboard.press('Delete');
    await overlay.keyboard.type('X');
    await expect(editor).toHaveValue('VARTX');
    await expect(overlay.locator('.overlay-surface')).toHaveAttribute('data-tool', 'text');
    await expect(overlay.locator('.overlay-surface')).toHaveAttribute('data-annotation-count', '1');

    await overlay.keyboard.press('Escape');
    await expect(editor).toHaveCount(0);
    await expect(overlay.locator('.overlay-surface')).toHaveAttribute('data-annotation-count', '1');
    await expect(overlay.locator('.overlay-surface')).toHaveClass(/editing/);
    await expect(toolbar.getByTestId('input-mode-status')).toHaveText('Input: annotazioni');

    await overlay.keyboard.press('Escape');
    await expect(overlay.locator('.overlay-surface')).not.toHaveClass(/editing/);
    await expect(toolbar.getByTestId('input-mode-status')).toHaveText('Input: applicazione');
  } finally {
    await context.close();
  }
});

test('deactivating annotation mode or switching tool from toolbar commits valid inline text and discards empty drafts immediately', async ({
  browser,
}) => {
  const { context, toolbar, overlay } = await openLivePair(browser, { width: 600, height: 420 });
  try {
    await toolbar.getByRole('button', { name: 'Testo (T)', exact: true }).click();
    await expect(overlay.locator('.overlay-surface')).toHaveAttribute('data-tool', 'text');
    await expect(overlay.locator('.overlay-surface')).toHaveClass(/editing/);
    await overlay.mouse.click(120, 100);
    const editor = overlay.getByTestId('inline-text-editor');
    await expect(editor).toBeVisible();
    await overlay.keyboard.type('Testo salvato al cambio strumento');

    await toolbar.getByRole('button', { name: 'Rettangolo (R)', exact: true }).click();
    await expect(overlay.locator('.overlay-surface')).toHaveClass(/editing/);
    await expect(editor).toHaveCount(0);
    await expect(overlay.locator('.overlay-surface')).toHaveAttribute('data-tool', 'rectangle');
    await expect(overlay.locator('.overlay-surface')).toHaveAttribute('data-annotation-count', '1');

    await toolbar.getByRole('button', { name: 'Testo (T)', exact: true }).click();
    await expect(overlay.locator('.overlay-surface')).toHaveAttribute('data-tool', 'text');
    await expect(overlay.locator('.overlay-surface')).toHaveClass(/editing/);
    await overlay.mouse.click(120, 200);
    await expect(editor).toBeVisible();
    await overlay.keyboard.type('   ');

    await toolbar.getByRole('button', { name: 'Torna all’applicazione (Esc)', exact: true }).click();
    await expect(editor).toHaveCount(0);
    await expect(overlay.locator('.overlay-surface')).not.toHaveClass(/editing/);
    await expect(overlay.locator('.overlay-surface')).toHaveAttribute('data-annotation-count', '1');

    await toolbar.getByRole('button', { name: 'Testo (T)', exact: true }).click();
    await expect(overlay.locator('.overlay-surface')).toHaveAttribute('data-tool', 'text');
    await expect(overlay.locator('.overlay-surface')).toHaveClass(/editing/);
    await overlay.mouse.click(120, 220);
    await expect(editor).toBeVisible();
    await overlay.keyboard.type('Salvato in uscita');

    await toolbar.getByRole('button', { name: 'Torna all’applicazione (Esc)', exact: true }).click();
    await expect(editor).toHaveCount(0);
    await expect(overlay.locator('.overlay-surface')).not.toHaveClass(/editing/);
    await expect(overlay.locator('.overlay-surface')).toHaveAttribute('data-annotation-count', '2');
  } finally {
    await context.close();
  }
});

test('selection mode supports moving, resizing, double-click inline re-editing, cancelling re-edit, nudging, and deleting text annotations', async ({
  browser,
}) => {
  const { context, toolbar, overlay } = await openLivePair(browser, { width: 600, height: 420 });
  try {
    await toolbar.getByRole('button', { name: 'Testo (T)', exact: true }).click();
    await expect(overlay.locator('.overlay-surface')).toHaveAttribute('data-tool', 'text');
    await expect(overlay.locator('.overlay-surface')).toHaveClass(/editing/);
    await overlay.mouse.click(100, 100);
    const editor = overlay.getByTestId('inline-text-editor');
    await expect(editor).toBeVisible();
    await overlay.keyboard.type('Nota iniziale di prova');
    await overlay.keyboard.press('Control+Enter');
    await expect(overlay.locator('.overlay-surface')).toHaveAttribute('data-annotation-count', '1');

    await overlay.keyboard.press('v');
    await overlay.mouse.click(130, 115);
    const box = overlay.getByTestId('selection-box');
    await expect(box).toBeVisible();
    await expect(overlay.locator('[data-handle]')).toHaveCount(8);

    const beforeMove = await box.boundingBox();
    await overlay.mouse.move(beforeMove!.x + 20, beforeMove!.y + 15);
    await overlay.mouse.down();
    await overlay.mouse.move(beforeMove!.x + 60, beforeMove!.y + 45);
    await overlay.mouse.up();
    const afterMove = await box.boundingBox();
    expect(Math.round(afterMove!.x - beforeMove!.x)).toBe(40);
    expect(Math.round(afterMove!.y - beforeMove!.y)).toBe(30);

    const eHandle = overlay.locator('[data-handle="e"]');
    const eBox = await eHandle.boundingBox();
    await overlay.mouse.move(eBox!.x + eBox!.width / 2, eBox!.y + eBox!.height / 2);
    await overlay.mouse.down();
    await overlay.mouse.move(eBox!.x - 60, eBox!.y + eBox!.height / 2);
    await overlay.mouse.up();
    const afterResize = await box.boundingBox();
    expect(afterResize!.width).toBeLessThan(afterMove!.width);

    const beforeNudge = await box.boundingBox();
    await overlay.keyboard.press('ArrowRight');
    const after1px = await box.boundingBox();
    expect(Math.round(after1px!.x - beforeNudge!.x)).toBe(1);

    await overlay.keyboard.press('Shift+ArrowDown');
    const after10px = await box.boundingBox();
    expect(Math.round(after10px!.y - after1px!.y)).toBe(10);

    await overlay.mouse.dblclick(after10px!.x + 20, after10px!.y + 15);
    await expect(editor).toBeVisible();
    await expect(editor).toHaveValue('Nota iniziale di prova');
    await overlay.keyboard.type(' bozza annullata');
    await overlay.keyboard.press('Escape');
    await expect(editor).toHaveCount(0);
    await expect(overlay.locator('.overlay-surface')).toHaveClass(/editing/);

    await overlay.mouse.dblclick(after10px!.x + 20, after10px!.y + 15);
    await expect(editor).toBeVisible();
    await expect(editor).toHaveValue('Nota iniziale di prova');
    await overlay.keyboard.press('Control+a');
    await overlay.keyboard.type('Nota aggiornata');
    await overlay.keyboard.press('Control+Enter');
    await expect(editor).toHaveCount(0);
    await expect(overlay.locator('.overlay-surface')).toHaveAttribute('data-annotation-count', '1');

    const updatedBox = await box.boundingBox();
    await overlay.mouse.dblclick(updatedBox!.x + 20, updatedBox!.y + 15);
    await expect(editor).toBeVisible();
    await expect(editor).toHaveValue('Nota aggiornata');
    await overlay.keyboard.press('Control+a');
    await overlay.keyboard.press('Backspace');
    await overlay.keyboard.press('Control+Enter');
    await expect(editor).toHaveCount(0);
    await expect(overlay.locator('.overlay-surface')).toHaveAttribute('data-annotation-count', '0');

    await overlay.keyboard.press('t');
    await overlay.mouse.click(120, 120);
    await overlay.keyboard.type('Da eliminare');
    await overlay.keyboard.press('Control+Enter');
    await overlay.keyboard.press('v');
    await overlay.mouse.click(140, 135);
    await expect(box).toBeVisible();
    await overlay.keyboard.press('Delete');
    await expect(overlay.locator('.overlay-surface')).toHaveAttribute('data-annotation-count', '0');
  } finally {
    await context.close();
  }
});

test('places clamped numbered badges via toolbar or N shortcut without auto-selection, and supports move, nudge, and delete without resize handles', async ({
  browser,
}) => {
  const { context, toolbar, overlay } = await openLivePair(browser, { width: 500, height: 400 });
  try {
    const badgeButton = toolbar.getByRole('button', { name: 'Badge (N)', exact: true });
    await expect(badgeButton).toBeVisible();

    await badgeButton.click();
    await expect(badgeButton).toHaveAttribute('aria-pressed', 'true');
    await expect(overlay.locator('.overlay-surface')).toHaveAttribute('data-tool', 'badge');

    await overlay.mouse.click(2, 3);
    await expect(overlay.locator('.overlay-surface')).toHaveAttribute('data-annotation-count', '1');
    await expect(overlay.locator('.overlay-surface')).toHaveAttribute('data-tool', 'badge');
    await expect(overlay.getByTestId('selection-box')).toHaveCount(0);
    await expect(overlay.locator('[data-handle]')).toHaveCount(0);
    expect(await countRedPixels(overlay, { x: 0, y: 0, width: 40, height: 40 })).toBeGreaterThan(100);

    await overlay.mouse.click(498, 398);
    await expect(overlay.locator('.overlay-surface')).toHaveAttribute('data-annotation-count', '2');

    await overlay.keyboard.press('v');
    await expect(toolbar.getByRole('button', { name: 'Selezione (V)', exact: true })).toHaveAttribute(
      'aria-pressed',
      'true',
    );
    await overlay.mouse.click(12, 12);
    const box = overlay.getByTestId('selection-box');
    await expect(box).toBeVisible();
    await expect(overlay.locator('[data-handle]')).toHaveCount(0);

    const firstBox = await box.boundingBox();
    expect(firstBox).not.toBeNull();
    expect(Math.round(firstBox!.x)).toBe(0);
    expect(Math.round(firstBox!.y)).toBe(0);

    await overlay.mouse.move(firstBox!.x + firstBox!.width / 2, firstBox!.y + firstBox!.height / 2);
    await overlay.mouse.down();
    await overlay.mouse.move(firstBox!.x + firstBox!.width / 2 + 50, firstBox!.y + firstBox!.height / 2 + 30);
    await overlay.mouse.up();
    const afterMove = await box.boundingBox();
    expect(Math.round(afterMove!.x - firstBox!.x)).toBe(50);
    expect(Math.round(afterMove!.y - firstBox!.y)).toBe(30);

    await overlay.keyboard.press('ArrowRight');
    const after1px = await box.boundingBox();
    expect(Math.round(after1px!.x - afterMove!.x)).toBe(1);

    await overlay.keyboard.press('Shift+ArrowDown');
    const after10px = await box.boundingBox();
    expect(Math.round(after10px!.y - after1px!.y)).toBe(10);

    await overlay.keyboard.press('Delete');
    await expect(overlay.locator('.overlay-surface')).toHaveAttribute('data-annotation-count', '1');
    await expect(box).toHaveCount(0);

    await overlay.mouse.click(488, 388);
    const secondBox = await box.boundingBox();
    expect(secondBox).not.toBeNull();
    expect(Math.round(secondBox!.x + secondBox!.width)).toBeLessThanOrEqual(500);
    expect(Math.round(secondBox!.y + secondBox!.height)).toBeLessThanOrEqual(400);

    await overlay.keyboard.press('Backspace');
    await expect(overlay.locator('.overlay-surface')).toHaveAttribute('data-annotation-count', '0');

    await toolbar.keyboard.press('n');
    await expect(badgeButton).toHaveAttribute('aria-pressed', 'true');
    await expect(overlay.locator('.overlay-surface')).toHaveAttribute('data-tool', 'badge');

    await overlay.keyboard.press('r');
    await expect(toolbar.getByRole('button', { name: 'Rettangolo (R)', exact: true })).toHaveAttribute(
      'aria-pressed',
      'true',
    );
    await overlay.keyboard.press('n');
    await expect(badgeButton).toHaveAttribute('aria-pressed', 'true');
    await expect(overlay.locator('.overlay-surface')).toHaveAttribute('data-tool', 'badge');
  } finally {
    await context.close();
  }
});

async function selectToolbarTool(toolbar: Page, overlay: Page, label: string, toolId: string) {
  await toolbar.getByRole('button', { name: label, exact: true }).click();
  await expect(overlay.locator('.overlay-surface')).toHaveClass(/editing/);
  await expect(overlay.locator('.overlay-surface')).toHaveAttribute('data-tool', toolId);
}

test('numbered badges increment max + 1 without renumbering on delete, restart at 1 after clear all, and support validated inline editing', async ({
  browser,
}) => {
  const { context, toolbar, overlay } = await openLivePair(browser, { width: 500, height: 400 });
  try {
    await selectToolbarTool(toolbar, overlay, 'Badge (N)', 'badge');
    await overlay.mouse.click(100, 100);
    await overlay.mouse.click(220, 100);
    await overlay.mouse.click(340, 100);
    await expect(overlay.locator('.overlay-surface')).toHaveAttribute('data-annotation-count', '3');

    await overlay.keyboard.press('v');
    await expect(overlay.locator('.overlay-surface')).toHaveAttribute('data-tool', 'select');
    const editor = overlay.getByTestId('badge-number-editor');
    const input = editor.getByRole('textbox', { name: 'Numero badge' });

    await overlay.mouse.dblclick(100, 100);
    await expect(input).toBeVisible();
    await expect(input).toHaveValue('1');
    await overlay.keyboard.press('Escape');
    await expect(editor).toHaveCount(0);
    await expect(overlay.locator('.overlay-surface')).toHaveClass(/editing/);
    await expect(toolbar.getByTestId('input-mode-status')).toHaveText('Input: annotazioni');

    await overlay.mouse.dblclick(220, 100);
    await expect(input).toHaveValue('2');
    await overlay.keyboard.press('Escape');
    await overlay.mouse.click(220, 100);
    await overlay.keyboard.press('Delete');
    await expect(overlay.locator('.overlay-surface')).toHaveAttribute('data-annotation-count', '2');

    await overlay.mouse.dblclick(100, 100);
    await expect(input).toHaveValue('1');
    await overlay.keyboard.press('Escape');
    await overlay.mouse.dblclick(340, 100);
    await expect(input).toHaveValue('3');
    await overlay.keyboard.press('Escape');

    await overlay.keyboard.press('n');
    await expect(overlay.locator('.overlay-surface')).toHaveAttribute('data-tool', 'badge');
    await overlay.mouse.click(220, 220);
    await expect(overlay.locator('.overlay-surface')).toHaveAttribute('data-annotation-count', '3');

    await overlay.keyboard.press('v');
    await expect(overlay.locator('.overlay-surface')).toHaveAttribute('data-tool', 'select');
    await overlay.mouse.dblclick(220, 220);
    await expect(input).toHaveValue('4');

    await input.fill('');
    await input.press('v');
    await input.press('r');
    await input.press('n');
    await input.press('ArrowLeft');
    await input.press('Backspace');
    await input.press('Delete');
    await expect(overlay.locator('.overlay-surface')).toHaveAttribute('data-tool', 'select');
    await expect(overlay.locator('.overlay-surface')).toHaveAttribute('data-annotation-count', '3');

    await input.fill('0');
    await input.press('Enter');
    await expect(editor.getByRole('alert')).toBeVisible();
    await expect(input).toHaveAttribute('aria-invalid', 'true');
    await expect(editor).toBeVisible();

    await input.press('Escape');
    await expect(editor).toHaveCount(0);
    await expect(overlay.locator('.overlay-surface')).toHaveClass(/editing/);
    await overlay.mouse.dblclick(220, 220);
    await expect(input).toHaveValue('4');

    await input.fill('12');
    await input.press('Enter');
    await expect(editor).toHaveCount(0);
    await overlay.mouse.dblclick(220, 220);
    await expect(input).toHaveValue('12');

    await input.fill('25');
    await overlay.mouse.click(450, 350);
    await expect(editor).toHaveCount(0);
    await overlay.mouse.dblclick(220, 220);
    await expect(input).toHaveValue('25');
    await input.press('Escape');

    await toolbar.getByRole('button', { name: 'Cancella tutte', exact: true }).click();
    await expect(overlay.locator('.overlay-surface')).toHaveAttribute('data-annotation-count', '0');

    await selectToolbarTool(toolbar, overlay, 'Badge (N)', 'badge');
    await overlay.mouse.click(150, 150);
    await overlay.keyboard.press('v');
    await expect(overlay.locator('.overlay-surface')).toHaveAttribute('data-tool', 'select');
    await overlay.mouse.dblclick(150, 150);
    await expect(input).toHaveValue('1');
  } finally {
    await context.close();
  }
});

test('exiting annotation mode or switching tool from toolbar commits valid badge edit or reverts invalid edit immediately', async ({
  browser,
}) => {
  const { context, toolbar, overlay } = await openLivePair(browser, { width: 500, height: 400 });
  try {
    await selectToolbarTool(toolbar, overlay, 'Badge (N)', 'badge');
    await overlay.mouse.click(150, 150);

    const editor = overlay.getByTestId('badge-number-editor');
    const input = editor.getByRole('textbox', { name: 'Numero badge' });

    await selectToolbarTool(toolbar, overlay, 'Selezione (V)', 'select');
    await overlay.mouse.dblclick(150, 150);
    await expect(input).toHaveValue('1');
    await input.fill('9');

    await toolbar.getByRole('button', { name: 'Torna all’applicazione (Esc)', exact: true }).click();
    await expect(editor).toHaveCount(0);
    await expect(toolbar.getByTestId('input-mode-status')).toHaveText('Input: applicazione');

    await selectToolbarTool(toolbar, overlay, 'Selezione (V)', 'select');
    await overlay.mouse.dblclick(150, 150);
    await expect(input).toHaveValue('9');
    await input.fill('0');

    await toolbar.getByRole('button', { name: 'Torna all’applicazione (Esc)', exact: true }).click();
    await expect(editor).toHaveCount(0);

    await selectToolbarTool(toolbar, overlay, 'Selezione (V)', 'select');
    await overlay.mouse.dblclick(150, 150);
    await expect(input).toHaveValue('9');
    await input.fill('15');

    await selectToolbarTool(toolbar, overlay, 'Rettangolo (R)', 'rectangle');
    await expect(editor).toHaveCount(0);

    await selectToolbarTool(toolbar, overlay, 'Selezione (V)', 'select');
    await overlay.mouse.dblclick(150, 150);
    await expect(input).toHaveValue('15');
    await input.fill('abc');

    await selectToolbarTool(toolbar, overlay, 'Badge (N)', 'badge');
    await expect(editor).toHaveCount(0);

    await selectToolbarTool(toolbar, overlay, 'Selezione (V)', 'select');
    await overlay.mouse.dblclick(150, 150);
    await expect(input).toHaveValue('15');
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

test('Ctrl+Z, Ctrl+Y, and Ctrl+D do not alter scene history or duplicate during active drag or inline text and badge editing', async ({
  browser,
}) => {
  const { context, toolbar, overlay } = await openLivePair(browser, { width: 520, height: 400 });
  try {
    await selectToolbarTool(toolbar, overlay, 'Rettangolo (R)', 'rectangle');
    await overlay.mouse.move(40, 40);
    await overlay.mouse.down();
    await overlay.mouse.move(140, 110);
    await overlay.mouse.up();

    await overlay.keyboard.press('t');
    await overlay.mouse.click(200, 60);
    const textEditor = overlay.getByTestId('inline-text-editor');
    await expect(textEditor).toBeVisible();
    await overlay.keyboard.type('Testo isolato');
    await overlay.keyboard.press('Control+Enter');

    await overlay.keyboard.press('n');
    await overlay.mouse.click(220, 200);
    await expect(overlay.locator('.overlay-surface')).toHaveAttribute('data-annotation-count', '3');

    await overlay.keyboard.press('v');
    await overlay.mouse.click(40, 75);
    const box = overlay.getByTestId('selection-box');
    await expect(box).toBeVisible();

    await overlay.mouse.move(40, 75);
    await overlay.mouse.down();
    await overlay.mouse.move(80, 105);
    await overlay.keyboard.press('Control+z');
    await overlay.keyboard.press('Control+y');
    await overlay.keyboard.press('Control+Shift+Z');
    await overlay.keyboard.press('Control+d');
    await expect(overlay.locator('.overlay-surface')).toHaveAttribute('data-annotation-count', '3');
    await overlay.mouse.up();
    await expect(overlay.locator('.overlay-surface')).toHaveAttribute('data-annotation-count', '3');

    await overlay.mouse.dblclick(220, 75);
    await expect(textEditor).toBeVisible();
    await overlay.keyboard.type(' extra');
    await overlay.keyboard.press('Control+z');
    await overlay.keyboard.press('Control+y');
    await overlay.keyboard.press('Control+d');
    await expect(textEditor).toBeVisible();
    await expect(overlay.locator('.overlay-surface')).toHaveAttribute('data-annotation-count', '3');
    await overlay.keyboard.press('Escape');
    await expect(textEditor).toHaveCount(0);

    const badgeEditor = overlay.getByTestId('badge-number-editor');
    const badgeInput = badgeEditor.getByRole('textbox', { name: 'Numero badge' });
    await overlay.mouse.dblclick(220, 200);
    await expect(badgeInput).toBeVisible();
    await badgeInput.press('Control+z');
    await badgeInput.press('Control+y');
    await badgeInput.press('Control+Shift+Z');
    await badgeInput.press('Control+d');
    await expect(badgeEditor).toBeVisible();
    await expect(overlay.locator('.overlay-surface')).toHaveAttribute('data-annotation-count', '3');
    await badgeInput.press('Escape');
    await expect(badgeEditor).toHaveCount(0);
  } finally {
    await context.close();
  }
});
