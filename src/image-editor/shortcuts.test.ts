import { describe, expect, test } from 'bun:test';
import { resolveShortcut } from './shortcuts';

describe('image editor keyboard shortcuts', () => {
  test('maps tool selection, escape, delete, apply, zoom, and nudge shortcuts', () => {
    expect(resolveShortcut({ key: 'v', ctrlKey: false, metaKey: false, shiftKey: false }, null)).toEqual({ type: 'tool', tool: 'select' });
    expect(resolveShortcut({ key: 'a', ctrlKey: false, metaKey: false, shiftKey: false }, null)).toEqual({ type: 'tool', tool: 'arrow' });
    expect(resolveShortcut({ key: 'R', ctrlKey: false, metaKey: false, shiftKey: false }, null)).toEqual({ type: 'tool', tool: 'rectangle' });
    expect(resolveShortcut({ key: 't', ctrlKey: false, metaKey: false, shiftKey: false }, null)).toEqual({ type: 'tool', tool: 'text' });
    expect(resolveShortcut({ key: 'T', ctrlKey: false, metaKey: false, shiftKey: false }, null)).toEqual({ type: 'tool', tool: 'text' });
    expect(resolveShortcut({ key: 'c', ctrlKey: false, metaKey: false, shiftKey: false }, null)).toEqual({ type: 'tool', tool: 'crop' });
    expect(resolveShortcut({ key: 'm', ctrlKey: false, metaKey: false, shiftKey: false }, null)).toEqual({ type: 'tool', tool: 'mask' });
    expect(resolveShortcut({ key: 'n', ctrlKey: false, metaKey: false, shiftKey: false }, null)).toEqual({ type: 'tool', tool: 'badge' });
    expect(resolveShortcut({ key: 'N', ctrlKey: false, metaKey: false, shiftKey: false }, null)).toEqual({ type: 'tool', tool: 'badge' });
    expect(resolveShortcut({ key: 'Escape', ctrlKey: false, metaKey: false, shiftKey: false }, null)).toEqual({ type: 'escape' });
    expect(resolveShortcut({ key: 'Delete', ctrlKey: false, metaKey: false, shiftKey: false }, null)).toEqual({ type: 'delete' });
    expect(resolveShortcut({ key: 'Backspace', ctrlKey: false, metaKey: false, shiftKey: false }, null)).toEqual({ type: 'delete' });
    expect(resolveShortcut({ key: 'Enter', ctrlKey: true, metaKey: false, shiftKey: false }, null)).toEqual({ type: 'apply' });
    expect(resolveShortcut({ key: 'Enter', ctrlKey: false, metaKey: true, shiftKey: false }, null)).toEqual({ type: 'apply' });
    expect(resolveShortcut({ key: 'ArrowRight', ctrlKey: false, metaKey: false, shiftKey: false }, null)).toEqual({ type: 'nudge', dx: 1, dy: 0 });
    expect(resolveShortcut({ key: 'ArrowUp', ctrlKey: false, metaKey: false, shiftKey: true }, null)).toEqual({ type: 'nudge', dx: 0, dy: -10 });
    expect(resolveShortcut({ key: 'z', ctrlKey: true, metaKey: false, shiftKey: false }, null)).toEqual({ type: 'undo' });
    expect(resolveShortcut({ key: 'Z', ctrlKey: false, metaKey: true, shiftKey: false }, null)).toEqual({ type: 'undo' });
    expect(resolveShortcut({ key: 'z', ctrlKey: true, metaKey: false, shiftKey: true }, null)).toEqual({ type: 'redo' });
    expect(resolveShortcut({ key: 'y', ctrlKey: true, metaKey: false, shiftKey: false }, null)).toEqual({ type: 'redo' });
    expect(resolveShortcut({ key: 'Y', ctrlKey: false, metaKey: true, shiftKey: false }, null)).toEqual({ type: 'redo' });
    expect(resolveShortcut({ key: 'd', ctrlKey: true, metaKey: false, shiftKey: false }, null)).toEqual({ type: 'duplicate' });
    expect(resolveShortcut({ key: 'D', ctrlKey: false, metaKey: true, shiftKey: false }, null)).toEqual({ type: 'duplicate' });
  });

  test('ignores single-key and history/duplicate shortcuts while typing inside form inputs but allows Ctrl+Enter and Escape', () => {
    expect(resolveShortcut({ key: 'r', ctrlKey: false, metaKey: false, shiftKey: false }, 'INPUT')).toBeNull();
    expect(resolveShortcut({ key: 't', ctrlKey: false, metaKey: false, shiftKey: false }, 'TEXTAREA')).toBeNull();
    expect(resolveShortcut({ key: 'v', ctrlKey: false, metaKey: false, shiftKey: false }, 'TEXTAREA')).toBeNull();
    expect(resolveShortcut({ key: 'Delete', ctrlKey: false, metaKey: false, shiftKey: false }, 'TEXTAREA')).toBeNull();
    expect(resolveShortcut({ key: 'Backspace', ctrlKey: false, metaKey: false, shiftKey: false }, 'TEXTAREA')).toBeNull();
    expect(resolveShortcut({ key: 'z', ctrlKey: true, metaKey: false, shiftKey: false }, 'TEXTAREA')).toBeNull();
    expect(resolveShortcut({ key: 'y', ctrlKey: true, metaKey: false, shiftKey: false }, 'TEXTAREA')).toBeNull();
    expect(resolveShortcut({ key: 'd', ctrlKey: true, metaKey: false, shiftKey: false }, 'TEXTAREA')).toBeNull();
    expect(resolveShortcut({ key: 'z', ctrlKey: true, metaKey: false, shiftKey: false }, 'INPUT')).toBeNull();
    expect(resolveShortcut({ key: 'y', ctrlKey: true, metaKey: false, shiftKey: false }, 'INPUT')).toBeNull();
    expect(resolveShortcut({ key: 'd', ctrlKey: true, metaKey: false, shiftKey: false }, 'INPUT')).toBeNull();
    expect(resolveShortcut({ key: 'Enter', ctrlKey: true, metaKey: false, shiftKey: false }, 'INPUT')).toEqual({ type: 'apply' });
    expect(resolveShortcut({ key: 'Escape', ctrlKey: false, metaKey: false, shiftKey: false }, 'INPUT')).toEqual({ type: 'escape' });
  });
});
