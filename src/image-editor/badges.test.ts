import { describe, expect, test } from 'bun:test';
import type { ImageObject } from '../projects';
import { badgeRectAt, hitTestBadge, isValidBadgeNumber, nextBadgeNumber, parseBadgeNumber } from './badges';

describe('badge numbering and validation', () => {
  test('computes next badge number as max + 1 without renumbering after deletions', () => {
    expect(nextBadgeNumber([])).toBe(1);
    const nonBadges: ImageObject[] = [
      { id: 'r1', kind: 'rectangle', x: 0, y: 0, width: 20, height: 20 },
      { id: 't1', kind: 'text', text: 'Nota', x: 10, y: 10, width: 40, height: 20 },
    ];
    expect(nextBadgeNumber(nonBadges)).toBe(1);

    const threeBadges: ImageObject[] = [
      ...nonBadges,
      { id: 'b1', kind: 'badge', number: 1, x: 10, y: 10, width: 24, height: 24 },
      { id: 'b2', kind: 'badge', number: 2, x: 50, y: 10, width: 24, height: 24 },
      { id: 'b3', kind: 'badge', number: 3, x: 90, y: 10, width: 24, height: 24 },
    ];
    expect(nextBadgeNumber(threeBadges)).toBe(4);

    const afterDeletingMiddle = threeBadges.filter(o => o.id !== 'b2');
    expect(afterDeletingMiddle.filter(o => o.kind === 'badge').map(o => o.number)).toEqual([1, 3]);
    expect(nextBadgeNumber(afterDeletingMiddle)).toBe(4);

    const afterDeletingHighest = threeBadges.filter(o => o.id !== 'b3');
    expect(nextBadgeNumber(afterDeletingHighest)).toBe(3);

    const customHigh: ImageObject[] = [
      { id: 'b10', kind: 'badge', number: 10, x: 10, y: 10, width: 24, height: 24 },
    ];
    expect(nextBadgeNumber(customHigh)).toBe(11);
  });

  test('validates and parses only positive integers > 0 for badge numbers', () => {
    expect(isValidBadgeNumber(1)).toBe(true);
    expect(isValidBadgeNumber(42)).toBe(true);
    expect(isValidBadgeNumber(0)).toBe(false);
    expect(isValidBadgeNumber(-3)).toBe(false);
    expect(isValidBadgeNumber(1.5)).toBe(false);
    expect(isValidBadgeNumber(Number.NaN)).toBe(false);
    expect(isValidBadgeNumber(undefined)).toBe(false);
    expect(isValidBadgeNumber(4294967296)).toBe(false);

    expect(parseBadgeNumber('1')).toBe(1);
    expect(parseBadgeNumber(' 27 ')).toBe(27);
    expect(parseBadgeNumber('0')).toBeNull();
    expect(parseBadgeNumber('-1')).toBeNull();
    expect(parseBadgeNumber('2.5')).toBeNull();
    expect(parseBadgeNumber('1e2')).toBeNull();
    expect(parseBadgeNumber('abc')).toBeNull();
    expect(parseBadgeNumber('')).toBeNull();
    expect(parseBadgeNumber('   ')).toBeNull();
    expect(parseBadgeNumber('4294967296')).toBeNull();
  });

  test('places badge centered at pointer, scaled to resolution, and clamped within image bounds', () => {
    const centered = badgeRectAt({ x: 200, y: 150 }, { width: 800, height: 600 });
    expect(centered.width).toBe(centered.height);
    expect(centered.width).toBeGreaterThanOrEqual(24);
    expect(centered.x + centered.width / 2).toBeCloseTo(200, 0);
    expect(centered.y + centered.height / 2).toBeCloseTo(150, 0);

    const topLeft = badgeRectAt({ x: 2, y: 3 }, { width: 800, height: 600 });
    expect(topLeft.x).toBe(0);
    expect(topLeft.y).toBe(0);

    const bottomRight = badgeRectAt({ x: 799, y: 599 }, { width: 800, height: 600 });
    expect(bottomRight.x + bottomRight.width).toBe(800);
    expect(bottomRight.y + bottomRight.height).toBe(600);

    const tiny = badgeRectAt({ x: 5, y: 5 }, { width: 10, height: 8 });
    expect(tiny.width).toBe(8);
    expect(tiny.height).toBe(8);
    expect(tiny.x + tiny.width).toBeLessThanOrEqual(10);
    expect(tiny.y + tiny.height).toBeLessThanOrEqual(8);
  });

  test('hit-tests badges using circular geometry', () => {
    const badge = { x: 100, y: 100, width: 40, height: 40 };
    expect(hitTestBadge({ x: 120, y: 120 }, badge)).toBe(true);
    expect(hitTestBadge({ x: 140, y: 120 }, badge)).toBe(true);
    expect(hitTestBadge({ x: 101, y: 101 }, badge)).toBe(false);
    expect(hitTestBadge({ x: 145, y: 120 }, badge, 6)).toBe(true);
    expect(hitTestBadge({ x: 150, y: 120 }, badge, 6)).toBe(false);
  });
});
