import type { ImageObject, ImageRect } from '../projects';
import { hitTestArrow } from './arrows';

export type Point = { x: number; y: number };
export type Size = { width: number; height: number };
export type HandleId = 'nw' | 'n' | 'ne' | 'e' | 'se' | 's' | 'sw' | 'w';
export type ViewportState = { scale: number; offsetX: number; offsetY: number };
export type Selection = { type: 'object'; id: string } | { type: 'mask'; index: number } | null;

export function clampRect(rect: ImageRect, bounds: Size): ImageRect {
  const maxW = Math.max(1, Math.floor(bounds.width));
  const maxH = Math.max(1, Math.floor(bounds.height));
  const width = Math.min(maxW, Math.max(1, Math.round(rect.width)));
  const height = Math.min(maxH, Math.max(1, Math.round(rect.height)));
  const x = Math.min(maxW - width, Math.max(0, Math.round(rect.x)));
  const y = Math.min(maxH - height, Math.max(0, Math.round(rect.y)));
  return { x, y, width, height };
}

export function moveRect(rect: ImageRect, dx: number, dy: number, bounds: Size): ImageRect {
  const maxW = Math.max(1, Math.floor(bounds.width));
  const maxH = Math.max(1, Math.floor(bounds.height));
  const width = Math.min(maxW, Math.max(1, Math.round(rect.width)));
  const height = Math.min(maxH, Math.max(1, Math.round(rect.height)));
  const x = Math.min(maxW - width, Math.max(0, Math.round(rect.x + dx)));
  const y = Math.min(maxH - height, Math.max(0, Math.round(rect.y + dy)));
  return { x, y, width, height };
}

export function resizeRect(rect: ImageRect, handle: HandleId, dx: number, dy: number, bounds: Size, minSize = 1): ImageRect {
  const maxW = Math.max(1, Math.floor(bounds.width));
  const maxH = Math.max(1, Math.floor(bounds.height));
  const min = Math.max(1, Math.round(minSize));
  let left = Math.round(rect.x);
  let top = Math.round(rect.y);
  let right = Math.round(rect.x + rect.width);
  let bottom = Math.round(rect.y + rect.height);
  if (handle.includes('w')) left = Math.min(right - min, Math.max(0, Math.round(rect.x + dx)));
  if (handle.includes('e')) right = Math.max(left + min, Math.min(maxW, Math.round(rect.x + rect.width + dx)));
  if (handle.includes('n')) top = Math.min(bottom - min, Math.max(0, Math.round(rect.y + dy)));
  if (handle.includes('s')) bottom = Math.max(top + min, Math.min(maxH, Math.round(rect.y + rect.height + dy)));
  return clampRect({ x: left, y: top, width: right - left, height: bottom - top }, bounds);
}

export function rectFromDrag(start: Point, end: Point, bounds: Size, minDrag = 2): ImageRect | null {
  if (Math.abs(end.x - start.x) < minDrag && Math.abs(end.y - start.y) < minDrag) return null;
  const maxW = Math.max(1, Math.floor(bounds.width));
  const maxH = Math.max(1, Math.floor(bounds.height));
  const x1 = Math.min(maxW, Math.max(0, start.x));
  const y1 = Math.min(maxH, Math.max(0, start.y));
  const x2 = Math.min(maxW, Math.max(0, end.x));
  const y2 = Math.min(maxH, Math.max(0, end.y));
  const left = Math.round(Math.min(x1, x2));
  const top = Math.round(Math.min(y1, y2));
  const right = Math.round(Math.max(x1, x2));
  const bottom = Math.round(Math.max(y1, y2));
  return clampRect({ x: left, y: top, width: Math.max(1, right - left), height: Math.max(1, bottom - top) }, bounds);
}

export const MIN_ZOOM = 0.1;
export const MAX_ZOOM = 16;

export function centerViewportAtScale(image: Size, container: Size, scale: number): ViewportState {
  const clampedScale = Math.min(MAX_ZOOM, Math.max(MIN_ZOOM, scale));
  return {
    scale: clampedScale,
    offsetX: (container.width - image.width * clampedScale) / 2,
    offsetY: (container.height - image.height * clampedScale) / 2,
  };
}

export function fitViewport(image: Size, container: Size, padding = 24): ViewportState {
  if (image.width <= 0 || image.height <= 0 || container.width <= 0 || container.height <= 0) {
    return { scale: 1, offsetX: 0, offsetY: 0 };
  }
  const availW = Math.max(1, container.width - padding * 2);
  const availH = Math.max(1, container.height - padding * 2);
  const scale = Math.min(MAX_ZOOM, Math.max(MIN_ZOOM, Math.min(availW / image.width, availH / image.height)));
  return centerViewportAtScale(image, container, scale);
}

export function zoomViewportAt(
  viewport: ViewportState,
  factor: number,
  anchorX: number,
  anchorY: number,
  minScale = MIN_ZOOM,
  maxScale = MAX_ZOOM,
): ViewportState {
  const nextScale = Math.min(maxScale, Math.max(minScale, viewport.scale * factor));
  const imgX = (anchorX - viewport.offsetX) / viewport.scale;
  const imgY = (anchorY - viewport.offsetY) / viewport.scale;
  return {
    scale: nextScale,
    offsetX: anchorX - imgX * nextScale,
    offsetY: anchorY - imgY * nextScale,
  };
}

export function panViewport(viewport: ViewportState, dx: number, dy: number): ViewportState {
  return { scale: viewport.scale, offsetX: viewport.offsetX + dx, offsetY: viewport.offsetY + dy };
}

export function viewportToImage(point: Point, viewport: ViewportState): Point {
  return {
    x: (point.x - viewport.offsetX) / viewport.scale,
    y: (point.y - viewport.offsetY) / viewport.scale,
  };
}

export function imageToViewport(point: Point, viewport: ViewportState): Point {
  return {
    x: viewport.offsetX + point.x * viewport.scale,
    y: viewport.offsetY + point.y * viewport.scale,
  };
}

export const HANDLE_IDS: readonly HandleId[] = ['nw', 'n', 'ne', 'e', 'se', 's', 'sw', 'w'];

export function handlePositions(rect: ImageRect): Record<HandleId, Point> {
  const midX = rect.x + rect.width / 2;
  const midY = rect.y + rect.height / 2;
  const right = rect.x + rect.width;
  const bottom = rect.y + rect.height;
  return {
    nw: { x: rect.x, y: rect.y },
    n: { x: midX, y: rect.y },
    ne: { x: right, y: rect.y },
    e: { x: right, y: midY },
    se: { x: right, y: bottom },
    s: { x: midX, y: bottom },
    sw: { x: rect.x, y: bottom },
    w: { x: rect.x, y: midY },
  };
}

export function hitTestHandle(pointInViewport: Point, rect: ImageRect, viewport: ViewportState, radiusPx = 8): HandleId | null {
  const positions = handlePositions(rect);
  let best: HandleId | null = null;
  let bestDist = radiusPx;
  for (const id of HANDLE_IDS) {
    const vp = imageToViewport(positions[id], viewport);
    const dist = Math.hypot(pointInViewport.x - vp.x, pointInViewport.y - vp.y);
    if (dist <= bestDist) {
      bestDist = dist;
      best = id;
    }
  }
  return best;
}

export function hitTestRect(pointInImage: Point, rect: ImageRect, toleranceImagePx = 0): boolean {
  return (
    pointInImage.x >= rect.x - toleranceImagePx &&
    pointInImage.x <= rect.x + rect.width + toleranceImagePx &&
    pointInImage.y >= rect.y - toleranceImagePx &&
    pointInImage.y <= rect.y + rect.height + toleranceImagePx
  );
}

export function hitTestRectBorder(pointInImage: Point, rect: ImageRect, toleranceImagePx = 6): boolean {
  if (!hitTestRect(pointInImage, rect, toleranceImagePx)) return false;
  const innerLeft = rect.x + toleranceImagePx;
  const innerRight = rect.x + rect.width - toleranceImagePx;
  const innerTop = rect.y + toleranceImagePx;
  const innerBottom = rect.y + rect.height - toleranceImagePx;
  if (innerLeft >= innerRight || innerTop >= innerBottom) return true;
  return (
    pointInImage.x <= innerLeft ||
    pointInImage.x >= innerRight ||
    pointInImage.y <= innerTop ||
    pointInImage.y >= innerBottom
  );
}

export function hitTestScene(pointInImage: Point, objects: ImageObject[], masks: ImageRect[], toleranceImagePx = 6): Selection {
  for (let i = masks.length - 1; i >= 0; i--) {
    if (hitTestRect(pointInImage, masks[i], 0)) return { type: 'mask', index: i };
  }
  for (let i = objects.length - 1; i >= 0; i--) {
    const obj = objects[i];
    const hit =
      obj.kind === 'rectangle'
        ? hitTestRectBorder(pointInImage, obj, toleranceImagePx)
        : obj.kind === 'badge'
          ? Math.hypot(pointInImage.x - (obj.x + obj.width / 2), pointInImage.y - (obj.y + obj.height / 2)) <=
            Math.min(obj.width, obj.height) / 2 + toleranceImagePx
        : obj.kind === 'arrow'
          ? hitTestArrow(pointInImage, obj, toleranceImagePx)
          : hitTestRect(pointInImage, obj, toleranceImagePx);
    if (hit) return { type: 'object', id: obj.id };
  }
  return null;
}
