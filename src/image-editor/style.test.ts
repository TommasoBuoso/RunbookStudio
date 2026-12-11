import { describe, expect, test } from 'bun:test';
import { proportionalStyle } from './style';

describe('proportional annotation style', () => {
  test('uses fixed brand palette and scales stroke, corner radius, arrowhead, and font with image resolution', () => {
    const small = proportionalStyle(400, 200);
    const hd = proportionalStyle(1920, 1080);
    const uhd = proportionalStyle(3840, 2160);

    expect(small.strokeColor).toBe('#e02020');
    expect(small.haloColor).toBe('#ffffff');
    expect(small.textColor).toBe('#1a1a1a');
    expect(small.labelBackground).toBe('#ffffff');

    expect(small.strokeWidth).toBeGreaterThanOrEqual(2);
    expect(hd.strokeWidth).toBeGreaterThan(small.strokeWidth);
    expect(uhd.strokeWidth).toBeGreaterThan(hd.strokeWidth);

    expect(hd.cornerRadius).toBeGreaterThan(small.cornerRadius);
    expect(uhd.cornerRadius).toBeGreaterThan(hd.cornerRadius);

    expect(hd.fontSize).toBeGreaterThan(small.fontSize);
    expect(uhd.fontSize).toBeGreaterThan(hd.fontSize);

    expect(hd.arrowHeadLength).toBeGreaterThan(small.arrowHeadLength);
    expect(uhd.arrowHeadLength).toBeGreaterThan(hd.arrowHeadLength);
  });
});
