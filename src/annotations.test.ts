import { expect, test } from 'bun:test';
import {
  canRedoLive,
  canUndoLive,
  clearLiveHistory,
  commitLiveHistory,
  createLiveArrow,
  createLiveBadge,
  createLiveHistory,
  createLiveRectangle,
  duplicateLiveObject,
  isLiveAnnotationTool,
  liveObjects,
  moveLiveArrowEndpoint,
  moveLiveObject,
  overlayViewport,
  physicalBounds,
  physicalPoint,
  redoLiveHistory,
  resizeLiveObject,
  resolveLiveShortcut,
  sanitizeLiveSelection,
  undoLiveHistory,
} from './annotations';
import type { ImageObject } from './projects';
import { imageToViewport, viewportToImage } from './image-editor/geometry';

test('CSS input maps to capture surface physical pixels at mixed DPI', () => {
  expect(physicalPoint({ x: 120, y: 80 }, 1.5)).toEqual({ x: 180, y: 120 });
  expect(physicalBounds(800, 450, 1.5)).toEqual({ width: 1200, height: 675 });
  expect(() => physicalPoint({ x: 10, y: 20 }, 0)).toThrow();
  expect(() => physicalPoint({ x: Number.NaN, y: 20 }, 1.5)).toThrow();
  expect(() => physicalBounds(800, 450, -1)).toThrow();
});

test('overlay viewport converts bidirectionally between CSS and physical coordinates', () => {
  const viewport = overlayViewport(1.5);
  expect(viewportToImage({ x: 100, y: 50 }, viewport)).toEqual({ x: 150, y: 75 });
  expect(imageToViewport({ x: 150, y: 75 }, viewport)).toEqual({ x: 100, y: 50 });
  expect(() => overlayViewport(0)).toThrow();
});

test('creates, moves, and resizes live rectangles clamped within surface bounds', () => {
  const bounds = { width: 400, height: 300 };
  expect(createLiveRectangle('rect-1', { x: 10, y: 10 }, { x: 11, y: 11 }, bounds)).toBeNull();
  const rect = createLiveRectangle('rect-1', { x: 350, y: 250 }, { x: 450, y: 350 }, bounds);
  expect(rect).toEqual({ id: 'rect-1', kind: 'rectangle', x: 350, y: 250, width: 50, height: 50 });

  const moved = moveLiveObject(rect!, -400, 20, bounds);
  expect(moved).toEqual({ id: 'rect-1', kind: 'rectangle', x: 0, y: 250, width: 50, height: 50 });

  const resized = resizeLiveObject(moved, 'se', 80, 100, bounds);
  expect(resized).toEqual({ id: 'rect-1', kind: 'rectangle', x: 0, y: 250, width: 130, height: 50 });
});

test('creates, snaps at 45°, moves, and adjusts endpoints of live arrows clamped within surface bounds', () => {
  const bounds = { width: 400, height: 300 };
  expect(createLiveArrow('arrow-0', { x: 20, y: 20 }, { x: 22, y: 21 }, bounds)).toBeNull();

  const freeArrow = createLiveArrow('arrow-1', { x: 50, y: 60 }, { x: 450, y: 350 }, bounds);
  expect(freeArrow).toEqual({
    id: 'arrow-1',
    kind: 'arrow',
    from: { x: 50, y: 60 },
    to: { x: 400, y: 300 },
    x: 50,
    y: 60,
    width: 350,
    height: 240,
  });

  const snappedHorizontal = createLiveArrow('arrow-2', { x: 100, y: 100 }, { x: 220, y: 118 }, bounds, true);
  expect(snappedHorizontal?.from).toEqual({ x: 100, y: 100 });
  expect(snappedHorizontal?.to).toEqual({ x: 221, y: 100 });

  const snappedDiagonal = createLiveArrow('arrow-3', { x: 100, y: 100 }, { x: 195, y: 185 }, bounds, true);
  expect(snappedDiagonal!.to!.x - snappedDiagonal!.from!.x).toBe(snappedDiagonal!.to!.y - snappedDiagonal!.from!.y);

  const moved = moveLiveObject(snappedHorizontal!, 250, -150, bounds);
  expect(moved.from).toEqual({ x: 279, y: 0 });
  expect(moved.to).toEqual({ x: 400, y: 0 });

  const draggedTip = moveLiveArrowEndpoint(moved, 'to', { x: 285, y: 120 }, bounds, true);
  expect(draggedTip.from).toEqual({ x: 279, y: 0 });
  expect(draggedTip.to).toEqual({ x: 279, y: 120 });

  const draggedTail = moveLiveArrowEndpoint(draggedTip, 'from', { x: -50, y: 500 }, bounds, false);
  expect(draggedTail.from).toEqual({ x: 0, y: 300 });
  expect(draggedTail.to).toEqual({ x: 279, y: 120 });
});

test('resolves ShareX live shortcuts without crop, mask, zoom, or apply and isolates text inputs', () => {
  const key = (k: string, opts: { ctrlKey?: boolean; metaKey?: boolean; shiftKey?: boolean } = {}) => ({
    key: k,
    ctrlKey: opts.ctrlKey ?? false,
    metaKey: opts.metaKey ?? false,
    shiftKey: opts.shiftKey ?? false,
  });

  expect(resolveLiveShortcut(key('v'), null)).toEqual({ type: 'tool', tool: 'select' });
  expect(resolveLiveShortcut(key('r'), null)).toEqual({ type: 'tool', tool: 'rectangle' });
  expect(resolveLiveShortcut(key('a'), null)).toEqual({ type: 'tool', tool: 'arrow' });
  expect(resolveLiveShortcut(key('t'), null)).toEqual({ type: 'tool', tool: 'text' });
  expect(resolveLiveShortcut(key('n'), null)).toEqual({ type: 'tool', tool: 'badge' });
  expect(resolveLiveShortcut(key('c'), null)).toBeNull();
  expect(resolveLiveShortcut(key('m'), null)).toBeNull();
  expect(resolveLiveShortcut(key('+'), null)).toBeNull();
  expect(resolveLiveShortcut(key('Enter', { ctrlKey: true }), null)).toBeNull();
  expect(resolveLiveShortcut(key('Delete'), null)).toEqual({ type: 'delete' });
  expect(resolveLiveShortcut(key('Backspace'), null)).toEqual({ type: 'delete' });
  expect(resolveLiveShortcut(key('ArrowRight'), null)).toEqual({ type: 'nudge', dx: 1, dy: 0 });
  expect(resolveLiveShortcut(key('ArrowDown', { shiftKey: true }), null)).toEqual({ type: 'nudge', dx: 0, dy: 10 });
  expect(resolveLiveShortcut(key('Escape'), 'INPUT')).toEqual({ type: 'escape' });
  expect(resolveLiveShortcut(key('r'), 'TEXTAREA')).toBeNull();
  expect(isLiveAnnotationTool('select')).toBe(true);
  expect(isLiveAnnotationTool('crop')).toBe(false);
});

test('creates clamped live badges numbered max + 1 without renumbering on delete and ignores resize', () => {
  const bounds = { width: 800, height: 600 };
  const b1 = createLiveBadge('b1', { x: 2, y: 3 }, bounds, []);
  expect(b1.kind).toBe('badge');
  expect(b1.number).toBe(1);
  expect(b1.x).toBe(0);
  expect(b1.y).toBe(0);
  expect(b1.width).toBe(b1.height);
  expect(b1.width).toBeGreaterThanOrEqual(24);

  const b2 = createLiveBadge('b2', { x: 200, y: 150 }, bounds, [b1]);
  expect(b2.number).toBe(2);

  const b3 = createLiveBadge('b3', { x: 799, y: 599 }, bounds, [b1, b2]);
  expect(b3.number).toBe(3);
  expect(b3.x + b3.width).toBeLessThanOrEqual(bounds.width);
  expect(b3.y + b3.height).toBeLessThanOrEqual(bounds.height);

  const withoutMiddle = [b1, b3];
  const b4 = createLiveBadge('b4', { x: 400, y: 300 }, bounds, withoutMiddle);
  expect(b4.number).toBe(4);
  expect(withoutMiddle.map(item => item.number)).toEqual([1, 3]);

  const afterClear = createLiveBadge('b5', { x: 100, y: 100 }, bounds, []);
  expect(afterClear.number).toBe(1);

  const moved = moveLiveObject(b2, 30, -20, bounds);
  expect(moved.x).toBe(b2.x + 30);
  expect(moved.y).toBe(b2.y - 20);
  expect(moved.number).toBe(2);

  const resized = resizeLiveObject(moved, 'se', 50, 50, bounds);
  expect(resized).toEqual(moved);
});

test('resolves live undo, redo, and duplicate shortcuts and isolates them in text inputs', () => {
  const key = (k: string, opts: { ctrlKey?: boolean; metaKey?: boolean; shiftKey?: boolean } = {}) => ({
    key: k,
    ctrlKey: opts.ctrlKey ?? false,
    metaKey: opts.metaKey ?? false,
    shiftKey: opts.shiftKey ?? false,
  });

  expect(resolveLiveShortcut(key('z', { ctrlKey: true }), null)).toEqual({ type: 'undo' });
  expect(resolveLiveShortcut(key('Z', { metaKey: true }), null)).toEqual({ type: 'undo' });
  expect(resolveLiveShortcut(key('y', { ctrlKey: true }), null)).toEqual({ type: 'redo' });
  expect(resolveLiveShortcut(key('z', { ctrlKey: true, shiftKey: true }), null)).toEqual({ type: 'redo' });
  expect(resolveLiveShortcut(key('Z', { metaKey: true, shiftKey: true }), null)).toEqual({ type: 'redo' });
  expect(resolveLiveShortcut(key('d', { ctrlKey: true }), null)).toEqual({ type: 'duplicate' });
  expect(resolveLiveShortcut(key('D', { metaKey: true }), null)).toEqual({ type: 'duplicate' });

  expect(resolveLiveShortcut(key('z', { ctrlKey: true }), 'TEXTAREA')).toBeNull();
  expect(resolveLiveShortcut(key('y', { ctrlKey: true }), 'TEXTAREA')).toBeNull();
  expect(resolveLiveShortcut(key('z', { ctrlKey: true, shiftKey: true }), 'INPUT')).toBeNull();
  expect(resolveLiveShortcut(key('d', { ctrlKey: true }), 'INPUT')).toBeNull();
  expect(resolveLiveShortcut(key('d', { ctrlKey: true }), 'TEXTAREA')).toBeNull();
});

test('records live history steps including clear all, restores badge numbering on undo, and sanitizes selection', () => {
  const bounds = { width: 600, height: 400 };
  let history = createLiveHistory();
  expect(canUndoLive(history)).toBe(false);
  expect(canRedoLive(history)).toBe(false);
  expect(liveObjects(history)).toEqual([]);

  const clearedWhenEmpty = clearLiveHistory(history);
  expect(clearedWhenEmpty).toBe(history);
  expect(canUndoLive(clearedWhenEmpty)).toBe(false);

  const rect = createLiveRectangle('live-1', { x: 20, y: 20 }, { x: 120, y: 90 }, bounds)!;
  history = commitLiveHistory(history, [rect]);
  expect(canUndoLive(history)).toBe(true);
  expect(canRedoLive(history)).toBe(false);

  const sameStep = commitLiveHistory(history, [{ ...rect }]);
  expect(sameStep).toBe(history);

  const b1 = createLiveBadge('live-2', { x: 200, y: 120 }, bounds, liveObjects(history));
  history = commitLiveHistory(history, [...liveObjects(history), b1]);
  const b2 = createLiveBadge('live-3', { x: 280, y: 120 }, bounds, liveObjects(history));
  history = commitLiveHistory(history, [...liveObjects(history), b2]);
  expect(liveObjects(history).map(item => item.id)).toEqual(['live-1', 'live-2', 'live-3']);

  history = clearLiveHistory(history);
  expect(liveObjects(history)).toEqual([]);
  expect(canUndoLive(history)).toBe(true);
  expect(sanitizeLiveSelection('live-3', liveObjects(history))).toBeNull();

  history = undoLiveHistory(history);
  expect(liveObjects(history).map(item => item.id)).toEqual(['live-1', 'live-2', 'live-3']);
  expect(canRedoLive(history)).toBe(true);
  const nextBadgeAfterRestore = createLiveBadge('live-4', { x: 350, y: 120 }, bounds, liveObjects(history));
  expect(nextBadgeAfterRestore.number).toBe(3);
  expect(sanitizeLiveSelection('live-2', liveObjects(history))).toBe('live-2');

  history = undoLiveHistory(history);
  expect(liveObjects(history).map(item => item.id)).toEqual(['live-1', 'live-2']);
  expect(sanitizeLiveSelection('live-3', liveObjects(history))).toBeNull();

  history = redoLiveHistory(history);
  expect(liveObjects(history).map(item => item.id)).toEqual(['live-1', 'live-2', 'live-3']);
  history = redoLiveHistory(history);
  expect(liveObjects(history)).toEqual([]);
  expect(canRedoLive(history)).toBe(false);
});

test('duplicates all live annotation kinds clamped to surface bounds with incremented badge numbers', () => {
  const bounds = { width: 300, height: 200 };
  let seq = 10;
  const createId = () => `live-${seq++}`;

  const rect = createLiveRectangle('r1', { x: 240, y: 150 }, { x: 300, y: 200 }, bounds)!;
  const arrow = createLiveArrow('a1', { x: 40, y: 50 }, { x: 140, y: 90 }, bounds)!;
  const text: ImageObject = { id: 't1', kind: 'text', x: 20, y: 20, width: 100, height: 32, text: 'Etichetta' };
  const badge = createLiveBadge('b1', { x: 295, y: 195 }, bounds, []);
  const initial: ImageObject[] = [rect, arrow, text, badge];

  expect(duplicateLiveObject(initial, null, bounds, createId)).toBeNull();
  expect(duplicateLiveObject(initial, 'missing', bounds, createId)).toBeNull();

  const dupRect = duplicateLiveObject(initial, 'r1', bounds, createId)!;
  const copiedRect = dupRect.objects.find(item => item.id === dupRect.selectionId)!;
  expect(copiedRect.kind).toBe('rectangle');
  expect(copiedRect.x + copiedRect.width).toBeLessThanOrEqual(bounds.width);
  expect(copiedRect.y + copiedRect.height).toBeLessThanOrEqual(bounds.height);
  expect(copiedRect.x !== rect.x || copiedRect.y !== rect.y).toBe(true);

  const dupArrow = duplicateLiveObject(dupRect.objects, 'a1', bounds, createId)!;
  const copiedArrow = dupArrow.objects.find(item => item.id === dupArrow.selectionId)!;
  expect(copiedArrow.kind).toBe('arrow');
  expect(copiedArrow.from).toEqual({ x: 56, y: 66 });
  expect(copiedArrow.to).toEqual({ x: 156, y: 106 });

  const dupText = duplicateLiveObject(dupArrow.objects, 't1', bounds, createId)!;
  const copiedText = dupText.objects.find(item => item.id === dupText.selectionId)!;
  expect(copiedText.kind).toBe('text');
  expect(copiedText.text).toBe('Etichetta');
  expect(copiedText.x).toBe(36);
  expect(copiedText.y).toBe(36);

  const dupBadge = duplicateLiveObject(dupText.objects, 'b1', bounds, createId)!;
  const copiedBadge = dupBadge.objects.find(item => item.id === dupBadge.selectionId)!;
  expect(copiedBadge.kind).toBe('badge');
  expect(copiedBadge.number).toBe(2);
  expect(copiedBadge.x + copiedBadge.width).toBeLessThanOrEqual(bounds.width);
  expect(copiedBadge.y + copiedBadge.height).toBeLessThanOrEqual(bounds.height);
  expect(copiedBadge.x !== badge.x || copiedBadge.y !== badge.y).toBe(true);
});
