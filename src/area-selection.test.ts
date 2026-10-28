// @ts-ignore Bun's test runner is development-only; no browser dependency.
import { expect, test } from 'bun:test';
import { selectionArea } from './area-selection';

const viewport = { width: 1280, height: 720 };
const monitor = { width: 1920, height: 1080 };

test('drag in either direction maps to physical monitor pixels at 150% DPI', () => {
  const from = { x: 100, y: 80 };
  const to = { x: 400, y: 280 };
  const expected = { x: 150, y: 120, width: 450, height: 300 };
  expect(selectionArea(from, to, viewport, monitor)).toEqual(expected);
  expect(selectionArea(to, from, viewport, monitor)).toEqual(expected);
});

test('pointer capture outside the monitor is clamped to its physical bounds', () => {
  expect(selectionArea({ x: -20, y: -10 }, { x: 1500, y: 800 }, viewport, monitor)).toEqual({ x: 0, y: 0, ...monitor });
});

test('odd physical dimensions shrink to H.264-compatible even dimensions in either drag direction', () => {
  const from = { x: 100, y: 80 };
  const to = { x: 402, y: 282 };
  const expected = { x: 150, y: 120, width: 452, height: 302 };
  expect(selectionArea(from, to, viewport, monitor)).toEqual(expected);
  expect(selectionArea(to, from, viewport, monitor)).toEqual(expected);
  expect(selectionArea({ x: 1277, y: 717 }, { x: 1280, y: 720 }, viewport, monitor)).toEqual({ x: 1916, y: 1076, width: 4, height: 4 });
});

test('clicks, zero-size drags and invalid geometry do not select an area', () => {
  expect(selectionArea({ x: 0, y: 0 }, { x: 1, y: 1 }, monitor, monitor)).toBeNull();
  expect(selectionArea({ x: 10, y: 10 }, { x: 10, y: 20 }, viewport, monitor)).toBeNull();
  expect(selectionArea({ x: 10, y: 10 }, { x: 10, y: 10 }, viewport, monitor)).toBeNull();
  expect(selectionArea({ x: NaN, y: 0 }, { x: 10, y: 20 }, viewport, monitor)).toBeNull();
  expect(selectionArea({ x: 0, y: 0 }, { x: 10, y: 20 }, { width: 0, height: 0 }, monitor)).toBeNull();
});
