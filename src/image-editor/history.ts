import type { ImageEdit, ImageObject, ImagePoint, ImageRect } from '../projects';
import { arrowEndpoints, moveArrow } from './arrows';
import { nextBadgeNumber } from './badges';
import { moveRect, type Selection, type Size } from './geometry';

export type HistoryState = {
  past: ImageEdit[];
  present: ImageEdit;
  future: ImageEdit[];
  limit: number;
};

export type DuplicateResult = {
  edit: ImageEdit;
  selection: NonNullable<Selection>;
};

const DEFAULT_HISTORY_LIMIT = 100;
const DEFAULT_DUPLICATE_OFFSET = 16;

function cloneEdit(edit: ImageEdit): ImageEdit {
  return structuredClone(edit);
}

function rectsEqual(a: ImageRect | null, b: ImageRect | null): boolean {
  if (a === b) return true;
  if (!a || !b) return false;
  return a.x === b.x && a.y === b.y && a.width === b.width && a.height === b.height;
}

function pointsEqual(a: ImagePoint | undefined, b: ImagePoint | undefined): boolean {
  if (a === b) return true;
  if (!a || !b) return false;
  return a.x === b.x && a.y === b.y;
}

function objectsEqual(a: ImageObject, b: ImageObject): boolean {
  return (
    a.id === b.id &&
    a.kind === b.kind &&
    a.x === b.x &&
    a.y === b.y &&
    a.width === b.width &&
    a.height === b.height &&
    a.direction === b.direction &&
    a.text === b.text &&
    a.number === b.number &&
    pointsEqual(a.from, b.from) &&
    pointsEqual(a.to, b.to)
  );
}

export function editsEqual(a: ImageEdit, b: ImageEdit): boolean {
  if (!rectsEqual(a.crop, b.crop)) return false;
  if (a.masks.length !== b.masks.length) return false;
  for (let i = 0; i < a.masks.length; i++) {
    if (!rectsEqual(a.masks[i], b.masks[i])) return false;
  }
  if (a.objects.length !== b.objects.length) return false;
  for (let i = 0; i < a.objects.length; i++) {
    if (!objectsEqual(a.objects[i], b.objects[i])) return false;
  }
  return true;
}

export function createHistory(initial: ImageEdit, limit = DEFAULT_HISTORY_LIMIT): HistoryState {
  return {
    past: [],
    present: cloneEdit(initial),
    future: [],
    limit: Math.max(1, Math.floor(limit)),
  };
}

export function canUndo(history: HistoryState): boolean {
  return history.past.length > 0;
}

export function canRedo(history: HistoryState): boolean {
  return history.future.length > 0;
}

export function commitHistory(history: HistoryState, next: ImageEdit): HistoryState {
  if (editsEqual(history.present, next)) return history;
  const past = [...history.past, cloneEdit(history.present)];
  if (past.length > history.limit) past.splice(0, past.length - history.limit);
  return {
    past,
    present: cloneEdit(next),
    future: [],
    limit: history.limit,
  };
}

export function undoHistory(history: HistoryState): HistoryState {
  if (!history.past.length) return history;
  const previous = history.past[history.past.length - 1];
  return {
    past: history.past.slice(0, -1),
    present: cloneEdit(previous),
    future: [cloneEdit(history.present), ...history.future],
    limit: history.limit,
  };
}

export function redoHistory(history: HistoryState): HistoryState {
  if (!history.future.length) return history;
  const next = history.future[0];
  return {
    past: [...history.past, cloneEdit(history.present)],
    present: cloneEdit(next),
    future: history.future.slice(1),
    limit: history.limit,
  };
}

export function sanitizeSelection(selection: Selection, edit: ImageEdit): Selection {
  if (!selection) return null;
  if (selection.type === 'object') {
    return edit.objects.some(item => item.id === selection.id) ? selection : null;
  }
  return selection.index >= 0 && selection.index < edit.masks.length ? selection : null;
}

function applyFirstMovedOffset<T>(
  offset: number,
  apply: (dx: number, dy: number) => T,
  hasMoved: (candidate: T) => boolean,
): T {
  const candidates: readonly (readonly [number, number])[] = [
    [offset, offset],
    [-offset, -offset],
    [-offset, offset],
    [offset, -offset],
  ];
  for (const [dx, dy] of candidates) {
    const moved = apply(dx, dy);
    if (hasMoved(moved)) return moved;
  }
  return apply(0, 0);
}

function offsetRectClamped(rect: ImageRect, offset: number, bounds: Size): ImageRect {
  return applyFirstMovedOffset(
    offset,
    (dx, dy) => moveRect(rect, dx, dy, bounds),
    moved => moved.x !== rect.x || moved.y !== rect.y,
  );
}

function offsetArrowClamped(obj: ImageObject, offset: number, bounds: Size): ImageObject {
  const orig = arrowEndpoints(obj, bounds);
  return applyFirstMovedOffset(
    offset,
    (dx, dy) => moveArrow(obj, dx, dy, bounds),
    moved =>
      Boolean(
        moved.from &&
          moved.to &&
          (moved.from.x !== orig.from.x ||
            moved.from.y !== orig.from.y ||
            moved.to.x !== orig.to.x ||
            moved.to.y !== orig.to.y),
      ),
  );
}

export function duplicateSelection(
  edit: ImageEdit,
  selection: Selection,
  bounds: Size,
  createId: (kind: ImageObject['kind']) => string,
  offset = DEFAULT_DUPLICATE_OFFSET,
): DuplicateResult | null {
  if (!selection || bounds.width <= 0 || bounds.height <= 0) return null;
  const nextEdit = cloneEdit(edit);

  if (selection.type === 'mask') {
    const mask = nextEdit.masks[selection.index];
    if (!mask) return null;
    const copy = offsetRectClamped(mask, offset, bounds);
    nextEdit.masks.push(copy);
    return {
      edit: nextEdit,
      selection: { type: 'mask', index: nextEdit.masks.length - 1 },
    };
  }

  const orig = nextEdit.objects.find(item => item.id === selection.id);
  if (!orig) return null;
  const id = createId(orig.kind);

  if (orig.kind === 'arrow') {
    const moved = offsetArrowClamped(orig, offset, bounds);
    const copy: ImageObject = { ...moved, id };
    nextEdit.objects.push(copy);
    return {
      edit: nextEdit,
      selection: { type: 'object', id },
    };
  }

  const movedRect = offsetRectClamped(
    { x: orig.x, y: orig.y, width: orig.width, height: orig.height },
    offset,
    bounds,
  );
  const copy: ImageObject =
    orig.kind === 'badge'
      ? { id, kind: 'badge', number: nextBadgeNumber(nextEdit.objects), ...movedRect }
      : orig.kind === 'text'
        ? { id, kind: 'text', text: orig.text ?? '', ...movedRect }
        : { id, kind: 'rectangle', ...movedRect };

  nextEdit.objects.push(copy);
  return {
    edit: nextEdit,
    selection: { type: 'object', id },
  };
}
