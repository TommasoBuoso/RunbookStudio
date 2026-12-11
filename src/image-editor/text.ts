import type { ImageRect } from '../projects';
import { clampRect, rectFromDrag, type Point, type Size } from './geometry';
import type { AnnotationStyle } from './style';

export type MeasureTextFn = (text: string) => number;

export type TextMetricsSpec = {
  border: number;
  padX: number;
  padY: number;
  lineHeight: number;
  minWidth: number;
  minHeight: number;
  font: string;
};

export type TextBoxParams = {
  anchor: Point;
  text: string;
  fixedWidth: number | null;
  minHeight?: number;
  bounds: Size;
  style: AnnotationStyle;
  measure: MeasureTextFn;
};

export type InitialTextDraft = {
  rect: ImageRect;
  fixedWidth: number | null;
  minHeight: number;
};

export const MAX_TEXT_LENGTH = 4096;

export function textMetrics(style: AnnotationStyle): TextMetricsSpec {
  const border = Math.max(1.5, style.strokeWidth * 0.75);
  const padX = Math.round(style.textPadding + border);
  const padY = Math.round(style.textPadding + border);
  const lineHeight = Math.round(style.fontSize * 1.25);
  const minWidth = Math.max(24, Math.round(style.fontSize * 2 + padX * 2));
  const minHeight = Math.max(16, lineHeight + padY * 2);
  const font = `600 ${style.fontSize}px sans-serif`;
  return { border, padX, padY, lineHeight, minWidth, minHeight, font };
}

function breakLongWord(word: string, maxWidth: number, measure: MeasureTextFn): string[] {
  const parts: string[] = [];
  let current = '';
  for (const ch of word) {
    const next = current + ch;
    if (current && measure(next) > maxWidth) {
      parts.push(current);
      current = ch;
    } else {
      current = next;
    }
  }
  if (current) parts.push(current);
  return parts;
}

export function wrapTextLines(text: string, maxContentWidth: number, measure: MeasureTextFn): string[] {
  const paragraphs = text.replace(/\r\n/g, '\n').split('\n');
  if (maxContentWidth <= 0) return paragraphs;
  const result: string[] = [];
  for (const paragraph of paragraphs) {
    if (!paragraph || measure(paragraph) <= maxContentWidth) {
      result.push(paragraph);
      continue;
    }
    const words = paragraph.split(' ');
    let current = '';
    for (const word of words) {
      const candidate = current ? `${current} ${word}` : word;
      if (measure(candidate) <= maxContentWidth) {
        current = candidate;
      } else {
        if (current) {
          result.push(current);
          current = '';
        }
        if (measure(word) <= maxContentWidth) {
          current = word;
        } else {
          const broken = breakLongWord(word, maxContentWidth, measure);
          for (let i = 0; i < broken.length - 1; i++) {
            result.push(broken[i]);
          }
          current = broken[broken.length - 1] ?? '';
        }
      }
    }
    result.push(current);
  }
  return result;
}

export function computeTextBoxRect(params: TextBoxParams): ImageRect {
  const { anchor, text, fixedWidth, bounds, style, measure } = params;
  const metrics = textMetrics(style);
  const maxW = Math.max(1, Math.floor(bounds.width));
  const maxH = Math.max(1, Math.floor(bounds.height));
  const clampedAnchorX = Math.min(maxW - 1, Math.max(0, Math.round(anchor.x)));
  const minH = Math.max(metrics.minHeight, Math.round(params.minHeight ?? metrics.minHeight));

  let boxWidth: number;
  if (fixedWidth !== null) {
    boxWidth = Math.min(maxW, Math.max(metrics.minWidth, Math.round(fixedWidth)));
  } else {
    const maxAvailWidth = Math.min(maxW, Math.max(metrics.minWidth, maxW - clampedAnchorX));
    const explicitLines = text.replace(/\r\n/g, '\n').split('\n');
    let maxLineWidth = 0;
    for (const line of explicitLines) {
      const w = measure(line);
      if (w > maxLineWidth) maxLineWidth = w;
    }
    const desiredWidth = Math.max(metrics.minWidth, Math.ceil(maxLineWidth) + metrics.padX * 2 + 4);
    boxWidth = Math.min(maxAvailWidth, desiredWidth);
  }

  const contentWidth = Math.max(1, boxWidth - metrics.padX * 2);
  const wrappedLines = wrapTextLines(text, contentWidth, measure);
  const neededHeight = wrappedLines.length * metrics.lineHeight + metrics.padY * 2;
  const boxHeight = Math.min(maxH, Math.max(minH, neededHeight));

  return clampRect({ x: anchor.x, y: anchor.y, width: boxWidth, height: boxHeight }, bounds);
}

export function createInitialTextDraft(
  start: Point,
  end: Point | null,
  bounds: Size,
  style: AnnotationStyle,
): InitialTextDraft {
  const metrics = textMetrics(style);
  if (end) {
    const dragged = rectFromDrag(start, end, bounds, 6);
    if (dragged) {
      const fixedWidth = Math.min(Math.max(1, Math.floor(bounds.width)), Math.max(metrics.minWidth, dragged.width));
      const minHeight = Math.min(Math.max(1, Math.floor(bounds.height)), Math.max(metrics.minHeight, dragged.height));
      const rect = clampRect({ x: dragged.x, y: dragged.y, width: fixedWidth, height: minHeight }, bounds);
      return { rect, fixedWidth, minHeight };
    }
  }
  const rect = clampRect({ x: start.x, y: start.y, width: metrics.minWidth, height: metrics.minHeight }, bounds);
  return { rect, fixedWidth: null, minHeight: metrics.minHeight };
}

export function normalizeTextDraft(text: string): string | null {
  const normalized = text.replace(/\r\n/g, '\n');
  if (!normalized.trim()) return null;
  return normalized.slice(0, MAX_TEXT_LENGTH);
}
