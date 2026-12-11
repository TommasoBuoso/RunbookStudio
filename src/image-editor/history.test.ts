import { describe, expect, test } from 'bun:test';
import type { ImageEdit, ImageObject } from '../projects';
import {
  canRedo,
  canUndo,
  commitHistory,
  createHistory,
  duplicateSelection,
  editsEqual,
  redoHistory,
  sanitizeSelection,
  undoHistory,
} from './history';

const emptyEdit = (): ImageEdit => ({
  version: 1,
  objects: [],
  layer: null,
  crop: null,
  masks: [],
});

const rectObj = (id: string, x = 10, y = 20, width = 60, height = 40): ImageObject => ({
  id,
  kind: 'rectangle',
  x,
  y,
  width,
  height,
});

describe('image editor history stack', () => {
  test('commits atomic snapshots, supports undo/redo, clears future on new commit, and skips no-op commits', () => {
    const initial = emptyEdit();
    let history = createHistory(initial);
    expect(canUndo(history)).toBe(false);
    expect(canRedo(history)).toBe(false);

    const noop = commitHistory(history, emptyEdit());
    expect(noop).toBe(history);
    expect(canUndo(noop)).toBe(false);

    const step1: ImageEdit = { ...emptyEdit(), objects: [rectObj('r1', 10, 20, 50, 30)] };
    history = commitHistory(history, step1);
    expect(canUndo(history)).toBe(true);
    expect(canRedo(history)).toBe(false);
    expect(history.present.objects).toEqual([rectObj('r1', 10, 20, 50, 30)]);

    const step2: ImageEdit = {
      ...emptyEdit(),
      objects: [rectObj('r1', 40, 50, 50, 30)],
      crop: { x: 5, y: 5, width: 300, height: 150 },
      masks: [{ x: 100, y: 80, width: 40, height: 20 }],
    };
    history = commitHistory(history, step2);
    expect(history.past).toHaveLength(2);

    const undone1 = undoHistory(history);
    expect(canUndo(undone1)).toBe(true);
    expect(canRedo(undone1)).toBe(true);
    expect(undone1.present).toEqual(step1);

    const noopAfterUndo = commitHistory(undone1, structuredClone(step1));
    expect(noopAfterUndo).toBe(undone1);
    expect(canRedo(noopAfterUndo)).toBe(true);

    const redone = redoHistory(undone1);
    expect(redone.present).toEqual(step2);
    expect(canRedo(redone)).toBe(false);

    const undone2 = undoHistory(undone1);
    expect(undone2.present).toEqual(initial);
    expect(canUndo(undone2)).toBe(false);
    expect(canRedo(undone2)).toBe(true);
    expect(undoHistory(undone2)).toBe(undone2);

    const branchEdit: ImageEdit = { ...emptyEdit(), masks: [{ x: 1, y: 2, width: 30, height: 20 }] };
    const branched = commitHistory(undone1, branchEdit);
    expect(canRedo(branched)).toBe(false);
    expect(branched.future).toHaveLength(0);
    expect(branched.present).toEqual(branchEdit);
  });

  test('isolates snapshots from external mutations and enforces history limit', () => {
    const base = emptyEdit();
    let history = createHistory(base, 2);
    base.objects.push(rectObj('mutated'));
    expect(history.present.objects).toEqual([]);

    history = commitHistory(history, { ...emptyEdit(), objects: [rectObj('r1')] });
    history = commitHistory(history, { ...emptyEdit(), objects: [rectObj('r1'), rectObj('r2')] });
    history = commitHistory(history, { ...emptyEdit(), objects: [rectObj('r1'), rectObj('r2'), rectObj('r3')] });
    expect(history.past).toHaveLength(2);
    expect(undoHistory(undoHistory(history)).present.objects.map(o => o.id)).toEqual(['r1']);
  });

  test('compares edits independent of property order and sanitizes orphan selections', () => {
    const a: ImageEdit = {
      version: 1,
      objects: [{ id: 'a1', kind: 'arrow', from: { x: 10, y: 20 }, to: { x: 80, y: 60 }, x: 10, y: 20, width: 70, height: 40 }],
      layer: null,
      crop: { x: 0, y: 0, width: 200, height: 100 },
      masks: [{ x: 10, y: 10, width: 20, height: 20 }],
    };
    const b: ImageEdit = {
      masks: [{ height: 20, width: 20, y: 10, x: 10 }],
      crop: { height: 100, width: 200, y: 0, x: 0 },
      layer: 'ignored.png',
      objects: [{ height: 40, width: 70, y: 20, x: 10, to: { y: 60, x: 80 }, from: { y: 20, x: 10 }, kind: 'arrow', id: 'a1' }],
      version: 1,
    };
    expect(editsEqual(a, b)).toBe(true);

    expect(sanitizeSelection(null, a)).toBeNull();
    expect(sanitizeSelection({ type: 'object', id: 'a1' }, a)).toEqual({ type: 'object', id: 'a1' });
    expect(sanitizeSelection({ type: 'object', id: 'missing' }, a)).toBeNull();
    expect(sanitizeSelection({ type: 'mask', index: 0 }, a)).toEqual({ type: 'mask', index: 0 });
    expect(sanitizeSelection({ type: 'mask', index: 1 }, a)).toBeNull();
    expect(sanitizeSelection({ type: 'mask', index: -1 }, a)).toBeNull();
  });
});

describe('image editor quick duplication', () => {
  const bounds = { width: 400, height: 200 };
  let seq = 0;
  const nextId = (kind: ImageObject['kind']) => `${kind}-dup-${++seq}`;

  test('duplicates rectangle, text, free-point arrow, legacy arrow, badge (max+1), and mask with clamped visible offset', () => {
    seq = 0;
    const base: ImageEdit = {
      version: 1,
      objects: [
        rectObj('r1', 20, 30, 80, 50),
        { id: 't1', kind: 'text', text: 'Nota', x: 50, y: 40, width: 90, height: 32 },
        { id: 'a1', kind: 'arrow', from: { x: 20, y: 20 }, to: { x: 120, y: 80 }, x: 20, y: 20, width: 100, height: 60 },
        { id: 'aleg', kind: 'arrow', direction: 'right', x: 30, y: 40, width: 60, height: 20 },
        { id: 'b1', kind: 'badge', number: 2, x: 100, y: 50, width: 28, height: 28 },
        { id: 'b2', kind: 'badge', number: 5, x: 160, y: 50, width: 28, height: 28 },
      ],
      layer: null,
      crop: null,
      masks: [{ x: 15, y: 25, width: 70, height: 40 }],
    };

    const dupRect = duplicateSelection(base, { type: 'object', id: 'r1' }, bounds, nextId, 16)!;
    expect(dupRect.selection).toEqual({ type: 'object', id: 'rectangle-dup-1' });
    expect(dupRect.edit.objects.at(-1)).toEqual({
      id: 'rectangle-dup-1',
      kind: 'rectangle',
      x: 36,
      y: 46,
      width: 80,
      height: 50,
    });

    const dupText = duplicateSelection(base, { type: 'object', id: 't1' }, bounds, nextId, 16)!;
    expect(dupText.selection).toEqual({ type: 'object', id: 'text-dup-2' });
    expect(dupText.edit.objects.at(-1)).toEqual({
      id: 'text-dup-2',
      kind: 'text',
      text: 'Nota',
      x: 66,
      y: 56,
      width: 90,
      height: 32,
    });

    const dupArrow = duplicateSelection(base, { type: 'object', id: 'a1' }, bounds, nextId, 16)!;
    expect(dupArrow.selection).toEqual({ type: 'object', id: 'arrow-dup-3' });
    expect(dupArrow.edit.objects.at(-1)).toEqual({
      id: 'arrow-dup-3',
      kind: 'arrow',
      from: { x: 36, y: 36 },
      to: { x: 136, y: 96 },
      x: 36,
      y: 36,
      width: 100,
      height: 60,
    });

    const dupLegacy = duplicateSelection(base, { type: 'object', id: 'aleg' }, bounds, nextId, 16)!;
    expect(dupLegacy.selection).toEqual({ type: 'object', id: 'arrow-dup-4' });
    expect(dupLegacy.edit.objects.at(-1)).toEqual({
      id: 'arrow-dup-4',
      kind: 'arrow',
      from: { x: 46, y: 66 },
      to: { x: 106, y: 66 },
      x: 46,
      y: 66,
      width: 60,
      height: 1,
    });

    const dupBadge = duplicateSelection(base, { type: 'object', id: 'b1' }, bounds, nextId, 16)!;
    expect(dupBadge.selection).toEqual({ type: 'object', id: 'badge-dup-5' });
    expect(dupBadge.edit.objects.at(-1)).toEqual({
      id: 'badge-dup-5',
      kind: 'badge',
      number: 6,
      x: 116,
      y: 66,
      width: 28,
      height: 28,
    });

    const dupMask = duplicateSelection(base, { type: 'mask', index: 0 }, bounds, nextId, 16)!;
    expect(dupMask.selection).toEqual({ type: 'mask', index: 1 });
    expect(dupMask.edit.masks[1]).toEqual({ x: 31, y: 41, width: 70, height: 40 });
  });

  test('clamps duplicates within image bounds and falls back to opposite offset at bottom-right edge', () => {
    seq = 0;
    const edgeEdit: ImageEdit = {
      version: 1,
      objects: [
        rectObj('corner', 340, 160, 60, 40),
        { id: 'edge-arrow', kind: 'arrow', from: { x: 320, y: 150 }, to: { x: 400, y: 200 }, x: 320, y: 150, width: 80, height: 50 },
      ],
      layer: null,
      crop: null,
      masks: [{ x: 350, y: 170, width: 50, height: 30 }],
    };

    const dupCorner = duplicateSelection(edgeEdit, { type: 'object', id: 'corner' }, bounds, nextId, 16)!;
    const cornerCopy = dupCorner.edit.objects.at(-1)!;
    expect(cornerCopy.x).toBe(324);
    expect(cornerCopy.y).toBe(144);
    expect(cornerCopy.x + cornerCopy.width).toBeLessThanOrEqual(400);
    expect(cornerCopy.y + cornerCopy.height).toBeLessThanOrEqual(200);

    const dupEdgeArrow = duplicateSelection(edgeEdit, { type: 'object', id: 'edge-arrow' }, bounds, nextId, 16)!;
    const arrowCopy = dupEdgeArrow.edit.objects.at(-1)!;
    expect(arrowCopy.from).toEqual({ x: 304, y: 134 });
    expect(arrowCopy.to).toEqual({ x: 384, y: 184 });

    const dupEdgeMask = duplicateSelection(edgeEdit, { type: 'mask', index: 0 }, bounds, nextId, 16)!;
    expect(dupEdgeMask.edit.masks[1]).toEqual({ x: 334, y: 154, width: 50, height: 30 });

    expect(duplicateSelection(edgeEdit, null, bounds, nextId)).toBeNull();
    expect(duplicateSelection(edgeEdit, { type: 'object', id: 'missing' }, bounds, nextId)).toBeNull();
    expect(duplicateSelection(edgeEdit, { type: 'mask', index: 9 }, bounds, nextId)).toBeNull();
  });
});
