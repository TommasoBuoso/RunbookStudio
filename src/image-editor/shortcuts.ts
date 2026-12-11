export type EditorTool = 'select' | 'arrow' | 'rectangle' | 'text' | 'badge' | 'crop' | 'mask';

export type ShortcutAction =
  | { type: 'tool'; tool: EditorTool }
  | { type: 'escape' }
  | { type: 'delete' }
  | { type: 'apply' }
  | { type: 'undo' }
  | { type: 'redo' }
  | { type: 'duplicate' }
  | { type: 'nudge'; dx: number; dy: number }
  | { type: 'zoom'; mode: 'in' | 'out' | 'fit' | 'actual' };

export type KeyInput = {
  key: string;
  ctrlKey: boolean;
  metaKey: boolean;
  shiftKey: boolean;
};

const EDITABLE_TAGS = new Set(['INPUT', 'TEXTAREA', 'SELECT']);

export function resolveShortcut(input: KeyInput, activeTag: string | null): ShortcutAction | null {
  const mod = input.ctrlKey || input.metaKey;
  if (mod && input.key === 'Enter') return { type: 'apply' };
  if (input.key === 'Escape') return { type: 'escape' };
  if (activeTag && EDITABLE_TAGS.has(activeTag.toUpperCase())) return null;
  const lower = input.key.toLowerCase();
  if (mod) {
    if (lower === 'z') return input.shiftKey ? { type: 'redo' } : { type: 'undo' };
    if (lower === 'y' && !input.shiftKey) return { type: 'redo' };
    if (lower === 'd' && !input.shiftKey) return { type: 'duplicate' };
    return null;
  }
  if (lower === 'v') return { type: 'tool', tool: 'select' };
  if (lower === 'a') return { type: 'tool', tool: 'arrow' };
  if (lower === 'r') return { type: 'tool', tool: 'rectangle' };
  if (lower === 't') return { type: 'tool', tool: 'text' };
  if (lower === 'c') return { type: 'tool', tool: 'crop' };
  if (lower === 'm') return { type: 'tool', tool: 'mask' };
  if (lower === 'n') return { type: 'tool', tool: 'badge' };
  if (input.key === 'Delete' || input.key === 'Backspace') return { type: 'delete' };
  if (input.key === '+' || input.key === '=') return { type: 'zoom', mode: 'in' };
  if (input.key === '-') return { type: 'zoom', mode: 'out' };
  if (input.key === '0') return { type: 'zoom', mode: 'fit' };
  if (input.key === '1') return { type: 'zoom', mode: 'actual' };

  const step = input.shiftKey ? 10 : 1;
  if (input.key === 'ArrowLeft') return { type: 'nudge', dx: -step, dy: 0 };
  if (input.key === 'ArrowRight') return { type: 'nudge', dx: step, dy: 0 };
  if (input.key === 'ArrowUp') return { type: 'nudge', dx: 0, dy: -step };
  if (input.key === 'ArrowDown') return { type: 'nudge', dx: 0, dy: step };
  return null;
}
