// @ts-ignore Bun's test runner is development-only; no browser dependency.
import { expect, test } from 'bun:test';
import { Annotations, physicalPoint } from './annotations';

test('annotations accept physical monitor coordinates and survive returning to interaction', () => {
  const annotations = new Annotations();
  annotations.setInput(true);
  annotations.add('rectangle', { x: 300, y: 150 }, { x: 60, y: 30 });
  annotations.setInput(false);
  expect(annotations.items).toEqual([{ id: 1, kind: 'rectangle', from: { x: 300, y: 150 }, to: { x: 60, y: 30 }, text: '' }]);
  expect(() => annotations.add('arrow', { x: 0, y: 0 }, { x: 5, y: 5 })).toThrow();
});

test('live arrows and literal text can be individually deleted or cleared without retaining stale marks', () => {
  const annotations = new Annotations();
  annotations.setInput(true);
  annotations.add('arrow', { x: 10, y: 20 }, { x: 90, y: 80 });
  annotations.add('text', { x: 40, y: 50 }, { x: 40, y: 50 }, '<script>not HTML</script>');
  annotations.delete(1);
  expect(annotations.items.map(item => item.text)).toEqual(['<script>not HTML</script>']);
  annotations.clear();
  expect(annotations.items).toEqual([]);
});

test('CSS input maps to monitor physical pixels at mixed DPI, without desktop offsets', () => {
  expect(physicalPoint({ x: 120, y: 80 }, 1.5)).toEqual({ x: 180, y: 120 });
  expect(() => physicalPoint({ x: 10, y: 20 }, 0)).toThrow();
  expect(() => physicalPoint({ x: Number.NaN, y: 20 }, 1.5)).toThrow();
});
