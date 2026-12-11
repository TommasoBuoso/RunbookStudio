import { describe, expect, test } from 'bun:test';
import { proportionalStyle } from './style';
import {
  computeTextBoxRect,
  createInitialTextDraft,
  normalizeTextDraft,
  textMetrics,
  wrapTextLines,
} from './text';

const fixedMeasure = (charWidth: number) => (text: string) => text.length * charWidth;

describe('image editor inline text layout and validation', () => {
  test('wraps paragraphs on explicit newlines, word boundaries, and overlong words', () => {
    const measure = fixedMeasure(10);
    expect(wrapTextLines('ciao mondo', 200, measure)).toEqual(['ciao mondo']);
    expect(wrapTextLines('prima\nseconda\n', 200, measure)).toEqual(['prima', 'seconda', '']);
    expect(wrapTextLines('uno due tre quattro', 70, measure)).toEqual(['uno due', 'tre', 'quattro']);
    expect(wrapTextLines('abcdefghij', 40, measure)).toEqual(['abcd', 'efgh', 'ij']);
  });

  test('auto-expands horizontally and vertically while typing without fixed width, clamping to image bounds', () => {
    const bounds = { width: 200, height: 100 };
    const style = proportionalStyle(bounds.width, bounds.height);
    const measure = fixedMeasure(8);

    const shortRect = computeTextBoxRect({
      anchor: { x: 20, y: 15 },
      text: 'Hi',
      fixedWidth: null,
      bounds,
      style,
      measure,
    });
    const longerRect = computeTextBoxRect({
      anchor: { x: 20, y: 15 },
      text: 'Testo leggermente lungo',
      fixedWidth: null,
      bounds,
      style,
      measure,
    });
    const multilineRect = computeTextBoxRect({
      anchor: { x: 20, y: 15 },
      text: 'Riga 1\nRiga 2\nRiga 3',
      fixedWidth: null,
      bounds,
      style,
      measure,
    });

    expect(longerRect.width).toBeGreaterThan(shortRect.width);
    expect(longerRect.x + longerRect.width).toBeLessThanOrEqual(bounds.width);
    expect(multilineRect.height).toBeGreaterThan(shortRect.height);
    expect(multilineRect.y + multilineRect.height).toBeLessThanOrEqual(bounds.height);
  });

  test('respects dragged fixed wrap width and expands height as wrapped lines grow', () => {
    const bounds = { width: 400, height: 200 };
    const style = proportionalStyle(bounds.width, bounds.height);
    const measure = fixedMeasure(8);

    const oneLine = computeTextBoxRect({
      anchor: { x: 30, y: 20 },
      text: 'Uno',
      fixedWidth: 90,
      bounds,
      style,
      measure,
    });
    const wrapped = computeTextBoxRect({
      anchor: { x: 30, y: 20 },
      text: 'Parola uno due tre quattro cinque sei',
      fixedWidth: 90,
      bounds,
      style,
      measure,
    });

    expect(oneLine.width).toBe(90);
    expect(wrapped.width).toBe(90);
    expect(wrapped.height).toBeGreaterThan(oneLine.height);
    expect(wrapped.y + wrapped.height).toBeLessThanOrEqual(bounds.height);
  });

  test('creates click draft with auto width and drag draft with fixed wrap width clamped to bounds', () => {
    const bounds = { width: 300, height: 150 };
    const style = proportionalStyle(bounds.width, bounds.height);
    const metrics = textMetrics(style);

    const clickDraft = createInitialTextDraft({ x: 290, y: 140 }, null, bounds, style);
    expect(clickDraft.fixedWidth).toBeNull();
    expect(clickDraft.rect.width).toBe(metrics.minWidth);
    expect(clickDraft.rect.height).toBe(metrics.minHeight);
    expect(clickDraft.rect.x + clickDraft.rect.width).toBeLessThanOrEqual(bounds.width);
    expect(clickDraft.rect.y + clickDraft.rect.height).toBeLessThanOrEqual(bounds.height);

    const dragDraft = createInitialTextDraft({ x: 40, y: 20 }, { x: 180, y: 70 }, bounds, style);
    expect(dragDraft.fixedWidth).toBe(140);
    expect(dragDraft.rect).toEqual({ x: 40, y: 20, width: 140, height: 50 });
  });

  test('discards empty or whitespace-only drafts and preserves valid multiline text up to 4096 chars', () => {
    expect(normalizeTextDraft('')).toBeNull();
    expect(normalizeTextDraft('   \n\t  ')).toBeNull();
    expect(normalizeTextDraft('Riga 1\r\nRiga 2')).toBe('Riga 1\nRiga 2');
    expect(normalizeTextDraft('a'.repeat(5000))?.length).toBe(4096);
  });
});
