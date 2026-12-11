import { describe, expect, test } from 'bun:test';
import type { ImageObject, ImageRect } from '../projects';
import {
  centerViewportAtScale,
  clampRect,
  fitViewport,
  hitTestHandle,
  hitTestScene,
  imageToViewport,
  moveRect,
  panViewport,
  rectFromDrag,
  resizeRect,
  viewportToImage,
  zoomViewportAt,
} from './geometry';

describe('image editor rect geometry', () => {
  test('clamps out-of-bounds and fractional rectangles to integer bounds within the original image', () => {
    expect(clampRect({ x: -12.4, y: 185.7, width: 60.2, height: 40.9 }, { width: 400, height: 200 }))
      .toEqual({ x: 0, y: 159, width: 60, height: 41 });
    expect(clampRect({ x: 390, y: 195, width: 500, height: 300 }, { width: 400, height: 200 }))
      .toEqual({ x: 0, y: 0, width: 400, height: 200 });
    expect(clampRect({ x: 50, y: 50, width: 0, height: -5 }, { width: 400, height: 200 }))
      .toEqual({ x: 50, y: 50, width: 1, height: 1 });
  });

  test('moves a rectangle by delta without changing size or leaving image bounds', () => {
    const base = { x: 100, y: 50, width: 80, height: 40 };
    expect(moveRect(base, 25, -10, { width: 400, height: 200 }))
      .toEqual({ x: 125, y: 40, width: 80, height: 40 });
    expect(moveRect(base, 500, 500, { width: 400, height: 200 }))
      .toEqual({ x: 320, y: 160, width: 80, height: 40 });
    expect(moveRect(base, -500, -500, { width: 400, height: 200 }))
      .toEqual({ x: 0, y: 0, width: 80, height: 40 });
  });

  test('resizes a rectangle from corner and edge handles while clamping to image bounds', () => {
    const base = { x: 100, y: 50, width: 80, height: 40 };
    expect(resizeRect(base, 'se', 30, 20, { width: 400, height: 200 }))
      .toEqual({ x: 100, y: 50, width: 110, height: 60 });
    expect(resizeRect(base, 'nw', -20, -10, { width: 400, height: 200 }))
      .toEqual({ x: 80, y: 40, width: 100, height: 50 });
    expect(resizeRect(base, 'w', -150, 0, { width: 400, height: 200 }))
      .toEqual({ x: 0, y: 50, width: 180, height: 40 });
    expect(resizeRect(base, 'e', -200, 0, { width: 400, height: 200 }))
      .toEqual({ x: 100, y: 50, width: 1, height: 40 });
    expect(resizeRect(base, 'n', 0, 200, { width: 400, height: 200 }))
      .toEqual({ x: 100, y: 89, width: 80, height: 1 });
  });

  test('creates a clamped rectangle from drag points in any direction and ignores tiny clicks', () => {
    expect(rectFromDrag({ x: 120, y: 90 }, { x: 40, y: 30 }, { width: 400, height: 200 }))
      .toEqual({ x: 40, y: 30, width: 80, height: 60 });
    expect(rectFromDrag({ x: -20, y: 150 }, { x: 450, y: 260 }, { width: 400, height: 200 }))
      .toEqual({ x: 0, y: 150, width: 400, height: 50 });
    expect(rectFromDrag({ x: 50, y: 50 }, { x: 51, y: 51 }, { width: 400, height: 200 }))
      .toBeNull();
  });
});

describe('image editor viewport and hit-testing', () => {
  test('fits and centers image inside container with padding and supports 100% centering', () => {
    const fitted = fitViewport({ width: 400, height: 200 }, { width: 840, height: 640 }, 20);
    expect(fitted.scale).toBeCloseTo(2, 6);
    expect(fitted.offsetX).toBeCloseTo(20, 6);
    expect(fitted.offsetY).toBeCloseTo(120, 6);

    const actual = centerViewportAtScale({ width: 400, height: 200 }, { width: 840, height: 640 }, 1);
    expect(actual).toEqual({ scale: 1, offsetX: 220, offsetY: 220 });
  });

  test('zooming around an anchor keeps the image point under the cursor stationary and pan shifts offsets', () => {
    const start = { scale: 1, offsetX: 100, offsetY: 50 };
    const anchor = { x: 250, y: 150 };
    const before = viewportToImage(anchor, start);
    expect(before).toEqual({ x: 150, y: 100 });

    const zoomed = zoomViewportAt(start, 2, anchor.x, anchor.y);
    expect(zoomed.scale).toBe(2);
    const after = viewportToImage(anchor, zoomed);
    expect(after.x).toBeCloseTo(before.x, 6);
    expect(after.y).toBeCloseTo(before.y, 6);
    expect(imageToViewport(after, zoomed)).toEqual(anchor);

    const panned = panViewport(zoomed, 30, -20);
    expect(panned).toEqual({ scale: 2, offsetX: zoomed.offsetX + 30, offsetY: zoomed.offsetY - 20 });
  });

  test('hit-tests resize handles in screen pixels and scene items in top-down z-order', () => {
    const viewport = { scale: 2, offsetX: 100, offsetY: 50 };
    const rect: ImageRect = { x: 10, y: 20, width: 40, height: 30 };
    expect(hitTestHandle({ x: 120, y: 90 }, rect, viewport, 8)).toBe('nw');
    expect(hitTestHandle({ x: 200, y: 150 }, rect, viewport, 8)).toBe('se');
    expect(hitTestHandle({ x: 160, y: 120 }, rect, viewport, 8)).toBeNull();

    const objects: ImageObject[] = [
      { id: 'obj-1', kind: 'rectangle', x: 10, y: 10, width: 80, height: 80 },
      { id: 'obj-2', kind: 'rectangle', x: 30, y: 30, width: 60, height: 60 },
    ];
    const masks: ImageRect[] = [{ x: 40, y: 40, width: 30, height: 30 }];

    expect(hitTestScene({ x: 50, y: 50 }, objects, masks, 6)).toEqual({ type: 'mask', index: 0 });
    expect(hitTestScene({ x: 32, y: 32 }, objects, masks, 6)).toEqual({ type: 'object', id: 'obj-2' });
    expect(hitTestScene({ x: 12, y: 12 }, objects, masks, 6)).toEqual({ type: 'object', id: 'obj-1' });
    expect(hitTestScene({ x: 22, y: 50 }, objects, masks, 4)).toBeNull();
    expect(hitTestScene({ x: 200, y: 200 }, objects, masks, 6)).toBeNull();

    const withArrow: ImageObject[] = [
      ...objects,
      { id: 'arr-1', kind: 'arrow', from: { x: 100, y: 10 }, to: { x: 200, y: 110 }, x: 100, y: 10, width: 100, height: 100 },
    ];
    expect(hitTestScene({ x: 150, y: 60 }, withArrow, masks, 6)).toEqual({ type: 'object', id: 'arr-1' });
    expect(hitTestScene({ x: 190, y: 20 }, withArrow, masks, 6)).toBeNull();
  });
});
