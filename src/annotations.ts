export type Point = { x: number; y: number };
export type AnnotationKind = 'rectangle' | 'arrow' | 'text';
export type Annotation = { id: number; kind: AnnotationKind; from: Point; to: Point; text: string };

export function physicalPoint(point: Point, scale: number): Point {
  if (!Number.isFinite(scale) || scale <= 0 || !Number.isFinite(point.x) || !Number.isFinite(point.y)) {
    throw new Error('Coordinate o scala DPI non valide.');
  }
  return { x: Math.round(point.x * scale), y: Math.round(point.y * scale) };
}

/** Coordinates are physical pixels relative to the selected monitor, not desktop coordinates. */
export class Annotations {
  items: Annotation[] = [];
  input = false;
  private nextId = 1;

  setInput(enabled: boolean) { this.input = enabled; }

  delete(id: number) { this.items = this.items.filter(item => item.id !== id); }
  clear() { this.items = []; }

  add(kind: AnnotationKind, from: Point, to: Point, text = '') {
    if (!this.input) throw new Error('Attivare la modalità annotazione.');
    this.items = [...this.items, { id: this.nextId++, kind, from: { ...from }, to: { ...to }, text }];
  }
}
