<script lang="ts">
  import { onMount } from 'svelte';
  import { invoke } from '@tauri-apps/api/core';
  import { listen } from '@tauri-apps/api/event';
  import Recording from './Recording.svelte';
  import {
    resolveLiveShortcut,
    type LiveAnnotationAction,
    type LiveAnnotationStateSync,
    type LiveAnnotationTool,
  } from './annotations';

  type ToolSpec = { id: LiveAnnotationTool; label: string; shortcut: string };

  const TOOLS: readonly ToolSpec[] = [
    { id: 'select', label: 'Selezione', shortcut: 'V' },
    { id: 'arrow', label: 'Freccia', shortcut: 'A' },
    { id: 'rectangle', label: 'Rettangolo', shortcut: 'R' },
    { id: 'text', label: 'Testo', shortcut: 'T' },
    { id: 'badge', label: 'Badge', shortcut: 'N' },
  ];

  let enabled = $state(false);
  let tool = $state<LiveAnnotationTool>('rectangle');
  let canUndo = $state(false);
  let canRedo = $state(false);
  let hasAnnotations = $state(false);
  let busy = $state(false);
  let error = $state('');

  async function setInput(value: boolean) {
    busy = true;
    error = '';
    try {
      await invoke('set_annotation_input', { enabled: value });
      enabled = value;
    } catch (cause) {
      error = String(cause);
    } finally {
      busy = false;
    }
  }

  async function selectTool(value: LiveAnnotationTool) {
    busy = true;
    error = '';
    try {
      await invoke('annotation_action', { action: value });
      tool = value;
      await invoke('set_annotation_input', { enabled: true });
      enabled = true;
    } catch (cause) {
      error = String(cause);
    } finally {
      busy = false;
    }
  }

  async function runAction(value: Exclude<LiveAnnotationAction, LiveAnnotationTool>) {
    busy = true;
    error = '';
    try {
      await invoke('annotation_action', { action: value });
    } catch (cause) {
      error = String(cause);
    } finally {
      busy = false;
    }
  }

  function handleKeyDown(event: KeyboardEvent) {
    const activeTag = (document.activeElement as HTMLElement | null)?.tagName ?? null;
    const action = resolveLiveShortcut(
      { key: event.key, ctrlKey: event.ctrlKey, metaKey: event.metaKey, shiftKey: event.shiftKey },
      activeTag,
    );
    if (!action) return;
    if (action.type === 'escape') {
      event.preventDefault();
      void setInput(false);
    } else if (action.type === 'undo') {
      event.preventDefault();
      if (!busy && canUndo) void runAction('undo');
    } else if (action.type === 'redo') {
      event.preventDefault();
      if (!busy && canRedo) void runAction('redo');
    } else if (action.type === 'tool') {
      event.preventDefault();
      void selectTool(action.tool);
    }
  }

  onMount(() => {
    let disposed = false;
    const stops: (() => void)[] = [];
    async function subscribe() {
      for (const pending of [
        listen<boolean>('annotation-input', event => {
          enabled = event.payload;
        }),
        listen<LiveAnnotationStateSync>('annotation-state', event => {
          tool = event.payload.tool;
          canUndo = event.payload.canUndo;
          canRedo = event.payload.canRedo;
          hasAnnotations = event.payload.hasAnnotations;
        }),
      ]) {
        try {
          const stop = await pending;
          if (disposed) stop();
          else stops.push(stop);
        } catch (cause) {
          error = String(cause);
        }
      }
    }
    void subscribe();
    return () => {
      disposed = true;
      stops.forEach(stop => stop());
    };
  });
</script>

<svelte:window onkeydown={handleKeyDown} />

<main>
  <Recording compact />

  <div class="annotation-bar" role="toolbar" aria-label="Annotazioni in diretta">
    <button
      type="button"
      class="mode-toggle"
      disabled={busy}
      aria-pressed={enabled}
      onclick={() => setInput(!enabled)}
    >
      {enabled ? 'Torna all’applicazione (Esc)' : 'Attiva annotazioni'}
    </button>

    <div class="tool-group" role="group" aria-label="Strumenti annotazione in diretta">
      {#each TOOLS as item (item.id)}
        <button
          type="button"
          disabled={busy}
          aria-pressed={enabled && tool === item.id}
          onclick={() => selectTool(item.id)}
        >
          {item.label} ({item.shortcut})
        </button>
      {/each}
    </div>

    <div class="action-group" role="group" aria-label="Azioni annotazioni in diretta">
      <button
        type="button"
        title="Annulla (Ctrl+Z)"
        disabled={busy || !canUndo}
        onclick={() => runAction('undo')}
      >
        Annulla
      </button>
      <button
        type="button"
        title="Ripeti (Ctrl+Y / Ctrl+Shift+Z)"
        disabled={busy || !canRedo}
        onclick={() => runAction('redo')}
      >
        Ripeti
      </button>
      <button
        type="button"
        disabled={busy || !hasAnnotations}
        onclick={() => runAction('clear')}
      >
        Cancella tutte
      </button>
    </div>

    <span class="input-pill" class:active={enabled} data-testid="input-mode-status">
      {enabled ? 'Input: annotazioni' : 'Input: applicazione'}
    </span>
  </div>

  {#if error}<p role="alert">{error}</p>{/if}
</main>

<style>
  main {
    padding: var(--space-2) var(--space-3);
    min-height: 100vh;
    box-sizing: border-box;
    background: var(--page);
    font: var(--control-compact-size)/1.4 system-ui, sans-serif;
    color: var(--text);
    display: flex;
    flex-direction: column;
    gap: var(--space-2);
  }
  .annotation-bar {
    display: flex;
    flex-wrap: wrap;
    align-items: center;
    gap: var(--space-2);
    padding-top: var(--space-2);
    border-top: 1px solid var(--border);
  }
  .tool-group,
  .action-group {
    display: flex;
    flex-wrap: wrap;
    align-items: center;
    gap: var(--space-1);
  }
  button {
    padding: var(--control-compact-pad);
    white-space: nowrap;
  }
  button[aria-pressed='true'] {
    background: #e02020;
    border-color: #b81818;
    color: #ffffff;
    font-weight: 600;
  }
  button.mode-toggle[aria-pressed='true'] {
    background: #172b4d;
    border-color: #10203a;
  }
  button:disabled {
    opacity: 0.5;
    cursor: not-allowed;
  }
  .input-pill {
    margin-left: auto;
    padding: 0.2rem var(--space-2);
    border-radius: var(--radius);
    font-size: 0.78rem;
    font-weight: 600;
    background: rgba(128, 136, 152, 0.16);
    white-space: nowrap;
  }
  .input-pill.active {
    background: rgba(224, 32, 32, 0.14);
    color: #b81818;
  }
  [role='alert'] {
    color: var(--error);
    margin: 0;
    overflow-wrap: anywhere;
  }
</style>
