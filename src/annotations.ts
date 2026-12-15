import type { ImageEdit, ImageObject } from './projects';
import {
  clampPoint,
  createFreePointArrow,
  moveArrow,
  moveArrowEndpoint,
  snapPoint45,
  type ArrowEndpoint,
} from './image-editor/arrows';
import { badgeRectAt, nextBadgeNumber } from './image-editor/badges';
import {
  moveRect,
  rectFromDrag,
  resizeRect,
  type HandleId,
  type Point,
  type Size,
  type ViewportState,
} from './image-editor/geometry';
import {
  canRedo,
  canUndo,
  commitHistory,
  createHistory,
  duplicateSelection,
  redoHistory,
  sanitizeSelection,
  undoHistory,
  type HistoryState,
} from './image-editor/history';
import { resolveShortcut, type KeyInput } from './image-editor/shortcuts';

export type { Point };

export type LiveHistoryState = HistoryState;
export type LiveDuplicateResult = {
  objects: ImageObject[];
  selectionId: string;
};

export type LiveAnnotationTool = 'select' | 'arrow' | 'rectangle' | 'text' | 'badge';
export type LiveAnnotationAction = LiveAnnotationTool | 'undo' | 'redo' | 'clear';
export type LiveAnnotationStateSync = {
  tool: LiveAnnotationTool;
  canUndo: boolean;
  canRedo: boolean;
  hasAnnotations: boolean;
};

export type LiveShortcutAction =
  | { type: 'tool'; tool: LiveAnnotationTool }
  | { type: 'escape' }
  | { type: 'delete' }
  | { type: 'undo' }
  | { type: 'redo' }
  | { type: 'duplicate' }
  | { type: 'nudge'; dx: number; dy: number };

const LIVE_TOOLS = new Set<string>(['select', 'arrow', 'rectangle', 'text', 'badge']);

export function isLiveAnnotationTool(value: string): value is LiveAnnotationTool {
  return LIVE_TOOLS.has(value);
}

export function physicalPoint(point: Point, scale: number): Point {
  if (!Number.isFinite(scale) || scale <= 0 || !Number.isFinite(point.x) || !Number.isFinite(point.y)) {
    throw new Error('Coordinate o scala DPI non valide.');
  }
  return { x: Math.round(point.x * scale), y: Math.round(point.y * scale) };
}

export function physicalBounds(cssWidth: number, cssHeight: number, scale: number): Size {
  if (
    !Number.isFinite(scale) ||
    scale <= 0 ||
    !Number.isFinite(cssWidth) ||
    !Number.isFinite(cssHeight) ||
    cssWidth < 0 ||
    cssHeight < 0
  ) {
    throw new Error('Dimensioni superficie o scala DPI non valide.');
  }
  return {
    width: Math.max(1, Math.round(cssWidth * scale)),
    height: Math.max(1, Math.round(cssHeight * scale)),
  };
}

export function overlayViewport(scale: number): ViewportState {
  if (!Number.isFinite(scale) || scale <= 0) {
    throw new Error('Scala DPI non valida.');
  }
  return { scale: 1 / scale, offsetX: 0, offsetY: 0 };
}

export function createLiveRectangle(
  id: string,
  start: Point,
  end: Point,
  bounds: Size,
): ImageObject | null {
  const rect = rectFromDrag(start, end, bounds);
  if (!rect) return null;
  return { id, kind: 'rectangle', ...rect };
}

export function createLiveArrow(
  id: string,
  start: Point,
  end: Point,
  bounds: Size,
  shiftKey = false,
  minLength = 4,
): ImageObject | null {
  const from = clampPoint(start, bounds);
  const to = shiftKey ? snapPoint45(from, end, bounds) : clampPoint(end, bounds);
  return createFreePointArrow(id, from, to, bounds, minLength);
}

export function createLiveBadge(
  id: string,
  center: Point,
  bounds: Size,
  objects: readonly ImageObject[],
): ImageObject {
  const rect = badgeRectAt(center, bounds);
  return { id, kind: 'badge', number: nextBadgeNumber(objects), ...rect };
}

export function moveLiveArrowEndpoint(
  item: ImageObject,
  endpoint: ArrowEndpoint,
  target: Point,
  bounds: Size,
  shiftKey = false,
): ImageObject {
  if (item.kind !== 'arrow') return item;
  return moveArrowEndpoint(item, endpoint, target, bounds, shiftKey);
}

export function moveLiveObject(item: ImageObject, dx: number, dy: number, bounds: Size): ImageObject {
  if (item.kind === 'arrow') {
    return moveArrow(item, dx, dy, bounds);
  }
  return { ...item, ...moveRect(item, dx, dy, bounds) };
}

export function resizeLiveObject(
  item: ImageObject,
  handle: HandleId,
  dx: number,
  dy: number,
  bounds: Size,
): ImageObject {
  if (item.kind !== 'rectangle' && item.kind !== 'text') return item;
  return { ...item, ...resizeRect(item, handle, dx, dy, bounds) };
}

export function resolveLiveShortcut(input: KeyInput, activeTag: string | null): LiveShortcutAction | null {
  const action = resolveShortcut(input, activeTag);
  if (!action) return null;
  if (action.type === 'apply' || action.type === 'zoom') return null;
  if (action.type === 'tool') {
    return isLiveAnnotationTool(action.tool) ? { type: 'tool', tool: action.tool } : null;
  }
  return action;
}

function toLiveEdit(objects: readonly ImageObject[]): ImageEdit {
  return {
    version: 1,
    objects: [...objects],
    layer: null,
    crop: null,
    masks: [],
  };
}

export function createLiveHistory(initial: readonly ImageObject[] = [], limit?: number): LiveHistoryState {
  return createHistory(toLiveEdit(initial), limit);
}

export function canUndoLive(history: LiveHistoryState): boolean {
  return canUndo(history);
}

export function canRedoLive(history: LiveHistoryState): boolean {
  return canRedo(history);
}

export function liveObjects(history: LiveHistoryState): ImageObject[] {
  return history.present.objects;
}

export function commitLiveHistory(
  history: LiveHistoryState,
  nextObjects: readonly ImageObject[],
): LiveHistoryState {
  return commitHistory(history, toLiveEdit(nextObjects));
}

export function clearLiveHistory(history: LiveHistoryState): LiveHistoryState {
  return commitLiveHistory(history, []);
}

export function undoLiveHistory(history: LiveHistoryState): LiveHistoryState {
  return undoHistory(history);
}

export function redoLiveHistory(history: LiveHistoryState): LiveHistoryState {
  return redoHistory(history);
}

export function sanitizeLiveSelection(selectionId: string | null, objects: readonly ImageObject[]): string | null {
  if (!selectionId) return null;
  const sanitized = sanitizeSelection({ type: 'object', id: selectionId }, toLiveEdit(objects));
  return sanitized && sanitized.type === 'object' ? sanitized.id : null;
}

export function duplicateLiveObject(
  objects: readonly ImageObject[],
  selectionId: string | null,
  bounds: Size,
  createId: (kind: ImageObject['kind']) => string,
  offset?: number,
): LiveDuplicateResult | null {
  if (!selectionId) return null;
  const result = duplicateSelection(
    toLiveEdit(objects),
    { type: 'object', id: selectionId },
    bounds,
    createId,
    offset,
  );
  if (!result || result.selection.type !== 'object') return null;
  return {
    objects: result.edit.objects,
    selectionId: result.selection.id,
  };
}
