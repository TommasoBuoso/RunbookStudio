import type { ImageObject, ImageRect } from '../projects';
import { clampRect, type Point, type Size } from './geometry';
import { proportionalStyle } from './style';

const MAX_BADGE_NUMBER = 0xffffffff;

export function isValidBadgeNumber(value: unknown): value is number {
  return typeof value === 'number' && Number.isSafeInteger(value) && value > 0 && value <= MAX_BADGE_NUMBER;
}

export function parseBadgeNumber(raw: string): number | null {
  const trimmed = raw.trim();
  if (!/^\d+$/.test(trimmed)) return null;
  const parsed = Number(trimmed);
  return isValidBadgeNumber(parsed) ? parsed : null;
}

export function nextBadgeNumber(objects: readonly ImageObject[]): number {
  let max = 0;
  for (const item of objects) {
    if (item.kind === 'badge' && isValidBadgeNumber(item.number) && item.number > max) {
      max = item.number;
    }
  }
  return max + 1;
}

export function badgeRectAt(center: Point, bounds: Size): ImageRect {
  const maxW = Math.max(1, Math.floor(bounds.width));
  const maxH = Math.max(1, Math.floor(bounds.height));
  const style = proportionalStyle(maxW, maxH);
  const diameter = Math.max(1, Math.min(maxW, maxH, style.badgeRadius * 2));
  return clampRect(
    {
      x: Math.round(center.x - diameter / 2),
      y: Math.round(center.y - diameter / 2),
      width: diameter,
      height: diameter,
    },
    bounds,
  );
}

export function hitTestBadge(pointInImage: Point, badge: ImageRect, toleranceImagePx = 0): boolean {
  const cx = badge.x + badge.width / 2;
  const cy = badge.y + badge.height / 2;
  const radius = Math.min(badge.width, badge.height) / 2 + toleranceImagePx;
  return Math.hypot(pointInImage.x - cx, pointInImage.y - cy) <= radius;
}
