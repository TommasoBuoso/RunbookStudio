import type { ImageArrowDirection, ImageObject, ImagePoint, ImageRect } from '../projects';
import type { Point, Size, ViewportState } from './geometry';

export type ArrowEndpoint = 'from' | 'to';

export const LEGACY_ARROW_DIRECTIONS: Record<ImageArrowDirection, readonly [number, number, number, number]> = {
  up: [0.5, 1, 0.5, 0],
  down: [0.5, 0, 0.5, 1],
  left: [1, 0.5, 0, 0.5],
  right: [0, 0.5, 1, 0.5],
  'up-left': [1, 1, 0, 0],
  'up-right': [0, 1, 1, 0],
  'down-left': [1, 0, 0, 1],
  'down-right': [0, 0, 1, 1],
};

const SNAP_DIRS: readonly (readonly [number, number])[] = [
  [1, 0],
  [Math.SQRT1_2, Math.SQRT1_2],
  [0, 1],
  [-Math.SQRT1_2, Math.SQRT1_2],
  [-1, 0],
  [-Math.SQRT1_2, -Math.SQRT1_2],
  [0, -1],
  [Math.SQRT1_2, -Math.SQRT1_2],
];

export function isFreePointArrow(obj: ImageObject): boolean {
  return obj.kind === 'arrow' && obj.from != null && obj.to != null;
}

export function isLegacyArrow(obj: ImageObject): boolean {
  return obj.kind === 'arrow' && obj.from == null && obj.to == null;
}

export function clampPoint(point: Point, bounds: Size): ImagePoint {
  const maxW = Math.max(0, Math.floor(bounds.width));
  const maxH = Math.max(0, Math.floor(bounds.height));
  return {
    x: Math.min(maxW, Math.max(0, Math.round(point.x))),
    y: Math.min(maxH, Math.max(0, Math.round(point.y))),
  };
}

export function arrowBounds(from: Point, to: Point, bounds: Size): ImageRect {
  const maxW = Math.max(1, Math.floor(bounds.width));
  const maxH = Math.max(1, Math.floor(bounds.height));
  const p1 = clampPoint(from, bounds);
  const p2 = clampPoint(to, bounds);
  const left = Math.min(p1.x, p2.x);
  const top = Math.min(p1.y, p2.y);
  const right = Math.max(p1.x, p2.x);
  const bottom = Math.max(p1.y, p2.y);
  const width = Math.min(maxW, Math.max(1, right - left));
  const height = Math.min(maxH, Math.max(1, bottom - top));
  const x = Math.min(maxW - width, left);
  const y = Math.min(maxH - height, top);
  return { x, y, width, height };
}

export function snapPoint45(anchor: Point, target: Point, bounds?: Size): ImagePoint {
  const ax = bounds ? clampPoint(anchor, bounds).x : Math.round(anchor.x);
  const ay = bounds ? clampPoint(anchor, bounds).y : Math.round(anchor.y);
  const dx = target.x - ax;
  const dy = target.y - ay;
  const dist = Math.hypot(dx, dy);
  if (dist === 0) return { x: ax, y: ay };

  const octant = ((Math.round(Math.atan2(dy, dx) / (Math.PI / 4)) % 8) + 8) % 8;
  const [ux, uy] = SNAP_DIRS[octant];

  let maxT = dist;
  if (bounds) {
    const maxW = Math.max(0, Math.floor(bounds.width));
    const maxH = Math.max(0, Math.floor(bounds.height));
    if (ux > 0) maxT = Math.min(maxT, (maxW - ax) / ux);
    else if (ux < 0) maxT = Math.min(maxT, -ax / ux);
    if (uy > 0) maxT = Math.min(maxT, (maxH - ay) / uy);
    else if (uy < 0) maxT = Math.min(maxT, -ay / uy);
    maxT = Math.max(0, maxT);
  }

  if (ux !== 0 && uy !== 0) {
    let step = Math.round(maxT * Math.SQRT1_2);
    const sx = ux > 0 ? 1 : -1;
    const sy = uy > 0 ? 1 : -1;
    if (bounds) {
      const maxW = Math.max(0, Math.floor(bounds.width));
      const maxH = Math.max(0, Math.floor(bounds.height));
      const limitX = sx > 0 ? maxW - ax : ax;
      const limitY = sy > 0 ? maxH - ay : ay;
      step = Math.min(step, Math.max(0, Math.min(limitX, limitY)));
    }
    return { x: ax + sx * step, y: ay + sy * step };
  }

  const raw = { x: Math.round(ax + ux * maxT), y: Math.round(ay + uy * maxT) };
  return bounds ? clampPoint(raw, bounds) : raw;
}

export function legacyArrowEndpoints(obj: ImageObject, bounds?: Size): { from: ImagePoint; to: ImagePoint } {
  const [sx, sy, ex, ey] = LEGACY_ARROW_DIRECTIONS[obj.direction ?? 'down-right'];
  const rawFrom = { x: Math.round(obj.x + sx * obj.width), y: Math.round(obj.y + sy * obj.height) };
  const rawTo = { x: Math.round(obj.x + ex * obj.width), y: Math.round(obj.y + ey * obj.height) };
  return bounds
    ? { from: clampPoint(rawFrom, bounds), to: clampPoint(rawTo, bounds) }
    : { from: rawFrom, to: rawTo };
}

export function arrowEndpoints(obj: ImageObject, bounds?: Size): { from: ImagePoint; to: ImagePoint } {
  if (obj.from && obj.to) {
    return bounds
      ? { from: clampPoint(obj.from, bounds), to: clampPoint(obj.to, bounds) }
      : { from: { ...obj.from }, to: { ...obj.to } };
  }
  return legacyArrowEndpoints(obj, bounds);
}

export function convertLegacyArrow(obj: ImageObject, bounds: Size): ImageObject {
  const { from, to } = arrowEndpoints(obj, bounds);
  return {
    id: obj.id,
    kind: 'arrow',
    from,
    to,
    ...arrowBounds(from, to, bounds),
  };
}

export function createFreePointArrow(
  id: string,
  from: Point,
  to: Point,
  bounds: Size,
  minLength = 4,
): ImageObject | null {
  const p1 = clampPoint(from, bounds);
  const p2 = clampPoint(to, bounds);
  if (Math.hypot(p2.x - p1.x, p2.y - p1.y) < minLength) return null;
  return {
    id,
    kind: 'arrow',
    from: p1,
    to: p2,
    ...arrowBounds(p1, p2, bounds),
  };
}

export function moveArrow(obj: ImageObject, dx: number, dy: number, bounds: Size): ImageObject {
  const maxW = Math.max(0, Math.floor(bounds.width));
  const maxH = Math.max(0, Math.floor(bounds.height));
  const { from, to } = arrowEndpoints(obj, bounds);
  const minX = Math.min(from.x, to.x);
  const maxX = Math.max(from.x, to.x);
  const minY = Math.min(from.y, to.y);
  const maxY = Math.max(from.y, to.y);
  const clampedDx = Math.round(Math.min(maxW - maxX, Math.max(-minX, dx)));
  const clampedDy = Math.round(Math.min(maxH - maxY, Math.max(-minY, dy)));
  const nextFrom = { x: from.x + clampedDx, y: from.y + clampedDy };
  const nextTo = { x: to.x + clampedDx, y: to.y + clampedDy };
  return {
    id: obj.id,
    kind: 'arrow',
    from: nextFrom,
    to: nextTo,
    ...arrowBounds(nextFrom, nextTo, bounds),
  };
}

export function moveArrowEndpoint(
  obj: ImageObject,
  endpoint: ArrowEndpoint,
  target: Point,
  bounds: Size,
  shiftKey = false,
): ImageObject {
  const { from, to } = arrowEndpoints(obj, bounds);
  const anchor = endpoint === 'from' ? to : from;
  const candidate = shiftKey ? snapPoint45(anchor, target, bounds) : clampPoint(target, bounds);
  if (candidate.x === anchor.x && candidate.y === anchor.y) {
    return {
      id: obj.id,
      kind: 'arrow',
      from,
      to,
      ...arrowBounds(from, to, bounds),
    };
  }
  const nextFrom = endpoint === 'from' ? candidate : from;
  const nextTo = endpoint === 'to' ? candidate : to;
  return {
    id: obj.id,
    kind: 'arrow',
    from: nextFrom,
    to: nextTo,
    ...arrowBounds(nextFrom, nextTo, bounds),
  };
}

export function pointToSegmentDistance(point: Point, a: Point, b: Point): number {
  const dx = b.x - a.x;
  const dy = b.y - a.y;
  const lenSq = dx * dx + dy * dy;
  if (lenSq === 0) return Math.hypot(point.x - a.x, point.y - a.y);
  const t = Math.min(1, Math.max(0, ((point.x - a.x) * dx + (point.y - a.y) * dy) / lenSq));
  return Math.hypot(point.x - (a.x + t * dx), point.y - (a.y + t * dy));
}

export function hitTestArrow(pointInImage: Point, obj: ImageObject, toleranceImagePx = 8): boolean {
  const { from, to } = arrowEndpoints(obj);
  return pointToSegmentDistance(pointInImage, from, to) <= toleranceImagePx;
}

export function hitTestArrowHandle(
  pointInViewport: Point,
  obj: ImageObject,
  viewport: ViewportState,
  radiusPx = 10,
): ArrowEndpoint | null {
  const { from, to } = arrowEndpoints(obj);
  const vpFrom = { x: viewport.offsetX + from.x * viewport.scale, y: viewport.offsetY + from.y * viewport.scale };
  const vpTo = { x: viewport.offsetX + to.x * viewport.scale, y: viewport.offsetY + to.y * viewport.scale };
  const dFrom = Math.hypot(pointInViewport.x - vpFrom.x, pointInViewport.y - vpFrom.y);
  const dTo = Math.hypot(pointInViewport.x - vpTo.x, pointInViewport.y - vpTo.y);
  if (dFrom <= radiusPx && dFrom <= dTo) return 'from';
  if (dTo <= radiusPx) return 'to';
  return null;
}
