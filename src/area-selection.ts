import type { Point } from './annotations';

export type Area = { x: number; y: number; width: number; height: number };

export function selectionArea(from: Point, to: Point, viewport: { width: number; height: number }, monitor: { width: number; height: number }, evenDimensions = true): Area | null {
  if (![from.x, from.y, to.x, to.y, viewport.width, viewport.height, monitor.width, monitor.height].every(Number.isFinite) || viewport.width <= 0 || viewport.height <= 0 || monitor.width <= 0 || monitor.height <= 0) return null;
  const x = (value: number) => Math.max(0, Math.min(monitor.width, Math.round(value * monitor.width / viewport.width)));
  const y = (value: number) => Math.max(0, Math.min(monitor.height, Math.round(value * monitor.height / viewport.height)));
  const left = Math.min(x(from.x), x(to.x));
  const top = Math.min(y(from.y), y(to.y));
  // H.264 requires even dimensions; shrink inside the selection by at most one physical pixel.
  const unit = evenDimensions ? 2 : 1;
  const width = Math.floor(Math.abs(x(to.x) - x(from.x)) / unit) * unit;
  const height = Math.floor(Math.abs(y(to.y) - y(from.y)) / unit) * unit;
  return width && height ? { x: left, y: top, width, height } : null;
}
