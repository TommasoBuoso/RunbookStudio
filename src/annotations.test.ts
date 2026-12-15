import { expect, test } from 'bun:test';
import {
  createLiveRectangle,
  isLiveAnnotationTool,
  moveLiveObject,
  overlayViewport,
  physicalBounds,
  physicalPoint,
  resizeLiveObject,
  resolveLiveShortcut,
} from './annotations';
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
