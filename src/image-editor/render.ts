import type { ImageObject } from '../projects';
import { LEGACY_ARROW_DIRECTIONS } from './arrows';
import { proportionalStyle, type AnnotationStyle } from './style';
import { textMetrics, wrapTextLines } from './text';

function roundedRectPath(ctx: CanvasRenderingContext2D, x: number, y: number, width: number, height: number, radius: number) {
  const r = Math.max(0, Math.min(radius, width / 2, height / 2));
  ctx.beginPath();
  ctx.moveTo(x + r, y);
  ctx.lineTo(x + width - r, y);
  ctx.quadraticCurveTo(x + width, y, x + width, y + r);
  ctx.lineTo(x + width, y + height - r);
  ctx.quadraticCurveTo(x + width, y + height, x + width - r, y + height);
  ctx.lineTo(x + r, y + height);
  ctx.quadraticCurveTo(x, y + height, x, y + height - r);
  ctx.lineTo(x, y + r);
  ctx.quadraticCurveTo(x, y, x + r, y);
  ctx.closePath();
}

function drawRectangle(ctx: CanvasRenderingContext2D, item: ImageObject, style: AnnotationStyle) {
  const outerStroke = style.strokeWidth + style.haloWidth * 2;
  const inset = Math.min(outerStroke / 2, item.width / 2, item.height / 2);
  const w = Math.max(0, item.width - inset * 2);
  const h = Math.max(0, item.height - inset * 2);
  const radius = Math.min(style.cornerRadius, w / 4, h / 4);

  ctx.save();
  ctx.shadowColor = style.shadowColor;
  ctx.shadowBlur = style.shadowBlur;
  ctx.shadowOffsetX = 0;
  ctx.shadowOffsetY = 1;
  ctx.strokeStyle = style.haloColor;
  ctx.lineWidth = outerStroke;
  ctx.lineJoin = 'round';
  roundedRectPath(ctx, item.x + inset, item.y + inset, w, h, radius);
  ctx.stroke();
  ctx.restore();

  ctx.strokeStyle = style.strokeColor;
  ctx.lineWidth = style.strokeWidth;
  ctx.lineJoin = 'round';
  roundedRectPath(ctx, item.x + inset, item.y + inset, w, h, radius);
  ctx.stroke();
}

function drawArrow(ctx: CanvasRenderingContext2D, item: ImageObject, style: AnnotationStyle) {
  let startX: number;
  let startY: number;
  let endX: number;
  let endY: number;
  if (item.from && item.to) {
    startX = item.from.x;
    startY = item.from.y;
    endX = item.to.x;
    endY = item.to.y;
  } else {
    const [sx, sy, ex, ey] = LEGACY_ARROW_DIRECTIONS[item.direction ?? 'down-right'];
    const margin = style.strokeWidth / 2 + style.haloWidth;
    const mx = Math.min(margin, item.width / 2);
    const my = Math.min(margin, item.height / 2);
    startX = item.x + mx + sx * (item.width - 2 * mx);
    startY = item.y + my + sy * (item.height - 2 * my);
    endX = item.x + mx + ex * (item.width - 2 * mx);
    endY = item.y + my + ey * (item.height - 2 * my);
  }
  const angle = Math.atan2(endY - startY, endX - startX);
  const headLen = Math.min(style.arrowHeadLength, Math.max(6, Math.hypot(endX - startX, endY - startY) * 0.45));

  const strokeArrow = () => {
    ctx.beginPath();
    ctx.moveTo(startX, startY);
    ctx.lineTo(endX, endY);
    ctx.moveTo(endX - headLen * Math.cos(angle - 0.5), endY - headLen * Math.sin(angle - 0.5));
    ctx.lineTo(endX, endY);
    ctx.lineTo(endX - headLen * Math.cos(angle + 0.5), endY - headLen * Math.sin(angle + 0.5));
    ctx.stroke();
  };

  ctx.save();
  ctx.lineCap = 'round';
  ctx.lineJoin = 'round';
  ctx.shadowColor = style.shadowColor;
  ctx.shadowBlur = style.shadowBlur;
  ctx.shadowOffsetX = 0;
  ctx.shadowOffsetY = 1;
  ctx.strokeStyle = style.haloColor;
  ctx.lineWidth = style.strokeWidth + style.haloWidth * 2;
  strokeArrow();
  ctx.restore();

  ctx.lineCap = 'round';
  ctx.lineJoin = 'round';
  ctx.strokeStyle = style.strokeColor;
  ctx.lineWidth = style.strokeWidth;
  strokeArrow();
}

function drawText(ctx: CanvasRenderingContext2D, item: ImageObject, style: AnnotationStyle) {
  const metrics = textMetrics(style);
  const border = metrics.border;
  const inset = Math.min(border / 2, item.width / 2, item.height / 2);
  const w = Math.max(0, item.width - inset * 2);
  const h = Math.max(0, item.height - inset * 2);
  const radius = Math.min(style.cornerRadius, w / 4, h / 4);

  ctx.fillStyle = style.labelBackground;
  roundedRectPath(ctx, item.x + inset, item.y + inset, w, h, radius);
  ctx.fill();
  ctx.strokeStyle = style.strokeColor;
  ctx.lineWidth = border;
  ctx.stroke();

  ctx.fillStyle = style.textColor;
  ctx.font = metrics.font;
  ctx.textBaseline = 'top';
  const padX = Math.min(metrics.padX, Math.max(2, item.width / 8));
  const padY = Math.min(metrics.padY, Math.max(2, item.height / 8));
  const contentWidth = Math.max(1, item.width - padX * 2);
  const lines = wrapTextLines(item.text || '', contentWidth, text => ctx.measureText(text).width);
  for (let i = 0; i < lines.length; i++) {
    ctx.fillText(lines[i], item.x + padX, item.y + padY + i * metrics.lineHeight);
  }
}

function drawBadge(ctx: CanvasRenderingContext2D, item: ImageObject, style: AnnotationStyle) {
  const cx = item.x + item.width / 2;
  const cy = item.y + item.height / 2;
  const outerRadius = Math.max(1, Math.min(item.width, item.height) / 2);
  const halo = Math.min(style.haloWidth, outerRadius * 0.25);
  const radius = Math.max(1, outerRadius - halo);
  const label = String(item.number ?? 1);

  ctx.save();
  ctx.shadowColor = style.shadowColor;
  ctx.shadowBlur = style.shadowBlur;
  ctx.shadowOffsetX = 0;
  ctx.shadowOffsetY = 1;
  ctx.fillStyle = style.haloColor;
  ctx.beginPath();
  ctx.arc(cx, cy, outerRadius, 0, Math.PI * 2);
  ctx.fill();
  ctx.restore();

  ctx.fillStyle = style.strokeColor;
  ctx.beginPath();
  ctx.arc(cx, cy, radius, 0, Math.PI * 2);
  ctx.fill();

  const scale = label.length <= 1 ? 1.15 : label.length === 2 ? 0.92 : 0.72;
  const fontSize = Math.max(8, Math.round(radius * scale));
  ctx.fillStyle = '#ffffff';
  ctx.font = `700 ${fontSize}px sans-serif`;
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  ctx.fillText(label, cx, cy + fontSize * 0.04, radius * 1.75);
}

export function drawAnnotations(ctx: CanvasRenderingContext2D, width: number, height: number, objects: ImageObject[]) {
  ctx.clearRect(0, 0, width, height);
  const style = proportionalStyle(width, height);
  for (const item of objects) {
    ctx.save();
    if (!(item.kind === 'arrow' && item.from && item.to)) {
      ctx.beginPath();
      ctx.rect(item.x, item.y, item.width, item.height);
      ctx.clip();
    }
    if (item.kind === 'rectangle') drawRectangle(ctx, item, style);
    else if (item.kind === 'text') drawText(ctx, item, style);
    else if (item.kind === 'badge') drawBadge(ctx, item, style);
    else drawArrow(ctx, item, style);
    ctx.restore();
  }
}
