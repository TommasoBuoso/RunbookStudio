export type AnnotationStyle = {
  strokeColor: string;
  haloColor: string;
  textColor: string;
  labelBackground: string;
  shadowColor: string;
  strokeWidth: number;
  haloWidth: number;
  shadowBlur: number;
  cornerRadius: number;
  arrowHeadLength: number;
  fontSize: number;
  textPadding: number;
  badgeRadius: number;
};

export function proportionalStyle(width: number, height: number): AnnotationStyle {
  const reference = Math.max(1, width, height);
  const strokeWidth = Math.max(2, Math.min(18, Math.round(reference * 0.0032)));
  const haloWidth = Math.max(1, Math.round(strokeWidth * 0.45));
  const cornerRadius = Math.max(2, Math.round(strokeWidth * 1.5));
  const arrowHeadLength = Math.max(10, Math.round(strokeWidth * 3.6));
  const fontSize = Math.max(14, Math.min(96, Math.round(reference * 0.018)));
  const textPadding = Math.max(3, Math.round(fontSize * 0.25));
  const badgeRadius = Math.max(12, Math.min(48, Math.round(reference * 0.016)));
  const shadowBlur = Math.max(2, Math.round(strokeWidth * 0.8));
  return {
    strokeColor: '#e02020',
    haloColor: '#ffffff',
    textColor: '#1a1a1a',
    labelBackground: '#ffffff',
    shadowColor: 'rgba(0, 0, 0, 0.28)',
    strokeWidth,
    haloWidth,
    shadowBlur,
    cornerRadius,
    arrowHeadLength,
    fontSize,
    textPadding,
    badgeRadius,
  };
}
