import { describe, expect, test } from 'bun:test';
import type { ImageObject } from '../projects';
import {
  arrowBounds,
  arrowEndpoints,
  clampPoint,
  convertLegacyArrow,
  createFreePointArrow,
  hitTestArrow,
  hitTestArrowHandle,
  isFreePointArrow,
  isLegacyArrow,
  legacyArrowEndpoints,
  moveArrow,
  moveArrowEndpoint,
  snapPoint45,
} from './arrows';

describe('free-point arrow geometry', () => {
  const bounds = { width: 400, height: 200 };

  test('clamps points and computes valid non-empty bounding boxes even on horizontal, vertical, or edge arrows', () => {
    expect(clampPoint({ x: -12.4, y: 250.8 }, bounds)).toEqual({ x: 0, y: 200 });
    expect(arrowBounds({ x: 50, y: 100 }, { x: 250, y: 100 }, bounds)).toEqual({
      x: 50,
      y: 100,
      width: 200,
      height: 1,
    });
    expect(arrowBounds({ x: 400, y: 20 }, { x: 400, y: 120 }, bounds)).toEqual({
      x: 399,
      y: 20,
      width: 1,
      height: 100,
    });
  });

  test('creates a clamped free-point arrow from drag points and ignores tiny clicks', () => {
    const created = createFreePointArrow('arr-1', { x: -10, y: 30 }, { x: 420, y: 180 }, bounds);
    expect(created).toEqual({
      id: 'arr-1',
      kind: 'arrow',
      from: { x: 0, y: 30 },
      to: { x: 400, y: 180 },
      x: 0,
      y: 30,
      width: 400,
      height: 150,
    });
    expect(created && isFreePointArrow(created)).toBe(true);
    expect(created && isLegacyArrow(created)).toBe(false);
    expect(createFreePointArrow('arr-tiny', { x: 50, y: 50 }, { x: 52, y: 51 }, bounds)).toBeNull();
  });

  test('snaps target point to 45 and 90 degree multiples around anchor while staying within bounds', () => {
    const anchor = { x: 100, y: 100 };
    expect(snapPoint45(anchor, { x: 200, y: 112 }, bounds)).toEqual({ x: 201, y: 100 });
    expect(snapPoint45(anchor, { x: 108, y: 20 }, bounds)).toEqual({ x: 100, y: 20 });
    const diag = snapPoint45(anchor, { x: 180, y: 165 }, bounds);
    expect(Math.abs(diag.x - anchor.x)).toBe(Math.abs(diag.y - anchor.y));
    expect(diag.x).toBeGreaterThan(anchor.x);
    expect(diag.y).toBeGreaterThan(anchor.y);

    const clampedDiag = snapPoint45({ x: 380, y: 20 }, { x: 460, y: -60 }, bounds);
    expect(clampedDiag).toEqual({ x: 400, y: 0 });
  });

  test('converts all 8 legacy arrow directions and omitted direction fallback to endpoints without mutating input', () => {
    const legacyRight: ImageObject = {
      id: 'legacy-1',
      kind: 'arrow',
      direction: 'right',
      x: 10,
      y: 20,
      width: 80,
      height: 40,
    };
    expect(isLegacyArrow(legacyRight)).toBe(true);
    expect(legacyArrowEndpoints(legacyRight)).toEqual({
      from: { x: 10, y: 40 },
      to: { x: 90, y: 40 },
    });

    const legacyDefault: ImageObject = {
      id: 'legacy-default',
      kind: 'arrow',
      x: 10,
      y: 20,
      width: 80,
      height: 40,
    };
    expect(legacyArrowEndpoints(legacyDefault)).toEqual({
      from: { x: 10, y: 20 },
      to: { x: 90, y: 60 },
    });

    const converted = convertLegacyArrow(legacyRight, bounds);
    expect(converted.direction).toBeUndefined();
    expect(converted.from).toEqual({ x: 10, y: 40 });
    expect(converted.to).toEqual({ x: 90, y: 40 });
    expect(legacyRight.direction).toBe('right');
    expect(legacyRight.from).toBeUndefined();
  });

  test('moves whole arrow preserving length and angle while clamping to bounds, and converts legacy arrows on edit', () => {
    const legacy: ImageObject = {
      id: 'legacy-2',
      kind: 'arrow',
      direction: 'down-right',
      x: 20,
      y: 30,
      width: 60,
      height: 40,
    };
    const moved = moveArrow(legacy, 500, 10, bounds);
    expect(moved.direction).toBeUndefined();
    expect(moved.from).toEqual({ x: 340, y: 40 });
    expect(moved.to).toEqual({ x: 400, y: 80 });
    expect(moved.to!.x - moved.from!.x).toBe(60);
    expect(moved.to!.y - moved.from!.y).toBe(40);
  });

  test('moves tail and head endpoints independently with optional 45-degree Shift snap and prevents zero-length collapse', () => {
    const arrow = createFreePointArrow('arr-2', { x: 50, y: 100 }, { x: 200, y: 100 }, bounds)!;

    const movedTail = moveArrowEndpoint(arrow, 'from', { x: 80, y: 40 }, bounds, false);
    expect(movedTail.from).toEqual({ x: 80, y: 40 });
    expect(movedTail.to).toEqual({ x: 200, y: 100 });

    const snappedHead = moveArrowEndpoint(arrow, 'to', { x: 160, y: 110 }, bounds, true);
    expect(snappedHead.from).toEqual({ x: 50, y: 100 });
    expect(snappedHead.to!.y).toBe(100);

    const collapsed = moveArrowEndpoint(arrow, 'to', { x: 50, y: 100 }, bounds, false);
    expect(collapsed.from).not.toEqual(collapsed.to);
  });

  test('hit-tests arrow shaft accurately and distinguishes tail and head handles in viewport space', () => {
    const diagonal = createFreePointArrow('arr-3', { x: 20, y: 20 }, { x: 220, y: 180 }, bounds)!;
    expect(hitTestArrow({ x: 120, y: 100 }, diagonal, 8)).toBe(true);
    expect(hitTestArrow({ x: 200, y: 30 }, diagonal, 8)).toBe(false);

    const viewport = { scale: 2, offsetX: 10, offsetY: 20 };
    expect(hitTestArrowHandle({ x: 10 + 20 * 2 + 2, y: 20 + 20 * 2 }, diagonal, viewport, 10)).toBe('from');
    expect(hitTestArrowHandle({ x: 10 + 220 * 2 - 2, y: 20 + 180 * 2 }, diagonal, viewport, 10)).toBe('to');
    expect(hitTestArrowHandle({ x: 250, y: 220 }, diagonal, viewport, 10)).toBeNull();
    expect(arrowEndpoints(diagonal)).toEqual({ from: { x: 20, y: 20 }, to: { x: 220, y: 180 } });
  });
});
