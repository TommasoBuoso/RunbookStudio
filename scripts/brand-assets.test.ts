import { describe, expect, test } from 'bun:test';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';

const root = join(import.meta.dir, '..');

function readPngDimensions(bytes: Buffer): { width: number; height: number } {
  const pngSignature = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);
  expect(bytes.subarray(0, 8).equals(pngSignature)).toBe(true);
  return {
    width: bytes.readUInt32BE(16),
    height: bytes.readUInt32BE(20),
  };
}

function readIcoSizes(bytes: Buffer): number[] {
  expect(bytes.readUInt16LE(0)).toBe(0);
  expect(bytes.readUInt16LE(2)).toBe(1);
  const count = bytes.readUInt16LE(4);
  const sizes: number[] = [];
  for (let i = 0; i < count; i += 1) {
    const offset = 6 + i * 16;
    const width = bytes[offset] === 0 ? 256 : bytes[offset];
    const height = bytes[offset + 1] === 0 ? 256 : bytes[offset + 1];
    expect(width).toBe(height);
    const dataSize = bytes.readUInt32LE(offset + 8);
    const dataOffset = bytes.readUInt32LE(offset + 12);
    expect(dataSize).toBeGreaterThan(0);
    expect(dataOffset + dataSize).toBeLessThanOrEqual(bytes.length);
    sizes.push(width);
  }
  return sizes.sort((a, b) => a - b);
}

describe('brand assets', () => {
  test('canonical adaptive SVG favicon exists with P1 geometry and dark mode support', () => {
    const svg = readFileSync(join(root, 'public', 'favicon.svg'), 'utf8');
    expect(svg).toContain('viewBox="0 0 64 64"');
    expect(svg).toContain('prefers-color-scheme: dark');
    expect(svg).toContain('d="M6 6 H38 L50 18 V58 H6 Z"');
    expect(svg).toContain('x="22" y="34" width="36" height="18"');
  });

  test('Tauri PNG icon is high-resolution square PNG', () => {
    const png = readFileSync(join(root, 'src-tauri', 'icons', 'icon.png'));
    const { width, height } = readPngDimensions(png);
    expect(width).toBe(512);
    expect(height).toBe(512);
  });

  test('Tauri ICO icon contains multi-resolution frames for Windows taskbar and shell', () => {
    const ico = readFileSync(join(root, 'src-tauri', 'icons', 'icon.ico'));
    expect(readIcoSizes(ico)).toEqual([16, 24, 32, 48, 64, 128, 256]);
  });
});
