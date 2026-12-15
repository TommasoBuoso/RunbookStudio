<script lang="ts">
  import { onMount, tick } from 'svelte';
  import { invoke } from '@tauri-apps/api/core';
  import { listen } from '@tauri-apps/api/event';
  import type { ImageObject, ImageRect } from './projects';
  import {
    createLiveBadge,
    createLiveRectangle,
    isLiveAnnotationTool,
    moveLiveObject,
    overlayViewport,
    physicalBounds,
    physicalPoint,
    resizeLiveObject,
    resolveLiveShortcut,
    type LiveAnnotationStateSync,
    type LiveAnnotationTool,
    type Point,
  } from './annotations';
  import {
    HANDLE_IDS,
    handlePositions,
    hitTestHandle,
    hitTestScene,
    imageToViewport,
    rectFromDrag,
    type HandleId,
    type Size,
  } from './image-editor/geometry';
  import { hitTestBadge, parseBadgeNumber } from './image-editor/badges';
  import { drawAnnotations } from './image-editor/render';

  type DragState =
    | { mode: 'draw-rectangle'; pointerId: number; startPhys: Point }
    | { mode: 'move'; pointerId: number; objectId: string; startPhys: Point; origItem: ImageObject }
    | { mode: 'resize'; pointerId: number; objectId: string; handle: HandleId; startPhys: Point; origItem: ImageObject };

  const IMPLEMENTED_TOOLS = new Set<LiveAnnotationTool>(['select', 'rectangle', 'badge']);

  let objects = $state<ImageObject[]>([]);
  let enabled = $state(false);
  let tool = $state<LiveAnnotationTool>('rectangle');
  let selectionId = $state<string | null>(null);
  let draftRect = $state<ImageRect | null>(null);
  let drag = $state<DragState | null>(null);
  let editingBadge = $state<{ id: string; value: string; error: string } | null>(null);
  let badgeInput = $state<HTMLInputElement | undefined>(undefined);
  let error = $state('');
  let scale = $state(window.devicePixelRatio || 1);
  let surfaceSize = $state<Size>(physicalBounds(window.innerWidth, window.innerHeight, window.devicePixelRatio || 1));
  let surface = $state<HTMLDivElement | undefined>(undefined);
  let canvas = $state<HTMLCanvasElement | undefined>(undefined);
  let nextId = 1;

  let viewport = $derived(overlayViewport(scale));
  let selectedItem = $derived(selectionId ? objects.find(item => item.id === selectionId) ?? null : null);
  let showSelection = $derived(enabled && tool === 'select' && selectedItem !== null);

  function updateMetrics() {
    const dpr = window.devicePixelRatio || 1;
    scale = dpr;
    surfaceSize = physicalBounds(window.innerWidth, window.innerHeight, dpr);
  }

  function cssPoint(event: PointerEvent): Point {
    const rect = surface?.getBoundingClientRect();
    return {
      x: event.clientX - (rect?.left ?? 0),
      y: event.clientY - (rect?.top ?? 0),
    };
  }

  function physPoint(event: PointerEvent): Point {
    return physicalPoint(cssPoint(event), scale);
  }

  function screenBox(rect: ImageRect) {
    const tl = imageToViewport({ x: rect.x, y: rect.y }, viewport);
    return {
      left: tl.x,
      top: tl.y,
      width: rect.width * viewport.scale,
      height: rect.height * viewport.scale,
    };
  }

  function screenHandles(rect: ImageRect) {
    const positions = handlePositions(rect);
    return HANDLE_IDS.map(id => {
      const pt = imageToViewport(positions[id], viewport);
      return { id, left: pt.x, top: pt.y };
    });
  }

  async function syncState() {
    const state: LiveAnnotationStateSync = {
      tool,
      canUndo: false,
      canRedo: false,
      hasAnnotations: objects.length > 0,
    };
    try {
      await invoke('annotation_state_sync', { state });
    } catch (cause) {
      error = String(cause);
    }
  }

  async function returnToApplication() {
    commitBadgeEdit(true);
    selectionId = null;
    cancelDrag();
    try {
      await invoke('set_annotation_input', { enabled: false });
    } catch (cause) {
      error = String(cause);
    }
  }

  function replaceObject(id: string, next: ImageObject) {
    objects = objects.map(item => (item.id === id ? next : item));
  }

  async function startBadgeEdit(badge: ImageObject) {
    selectionId = badge.id;
    editingBadge = { id: badge.id, value: String(badge.number ?? 1), error: '' };
    await tick();
    badgeInput?.focus();
    badgeInput?.select();
  }

  function commitBadgeEdit(revertOnInvalid = false): boolean {
    const current = editingBadge;
    if (!current) return true;
    const parsed = parseBadgeNumber(current.value);
    if (parsed === null) {
      if (revertOnInvalid) {
        editingBadge = null;
        return true;
      }
      editingBadge = { ...current, error: 'Inserire un numero intero positivo (> 0)' };
      return false;
    }
    const target = objects.find(item => item.id === current.id && item.kind === 'badge');
    if (target) {
      replaceObject(target.id, { ...target, number: parsed });
    }
    editingBadge = null;
    return true;
  }

  function cancelBadgeEdit() {
    editingBadge = null;
  }

  function handleBadgeInputKeyDown(event: KeyboardEvent) {
    event.stopPropagation();
    if (event.key === 'Enter') {
      event.preventDefault();
      commitBadgeEdit(false);
    } else if (event.key === 'Escape') {
      event.preventDefault();
      cancelBadgeEdit();
    }
  }

  function cancelDrag() {
    if (!drag) {
      draftRect = null;
      return;
    }
    if (drag.mode === 'move' || drag.mode === 'resize') {
      replaceObject(drag.objectId, drag.origItem);
    }
    if (surface?.hasPointerCapture(drag.pointerId)) {
      surface.releasePointerCapture(drag.pointerId);
    }
    drag = null;
    draftRect = null;
  }

  function setActiveTool(next: LiveAnnotationTool, notify = true) {
    if (!IMPLEMENTED_TOOLS.has(next)) return;
    commitBadgeEdit(true);
    cancelDrag();
    tool = next;
    if (next !== 'select') selectionId = null;
    if (notify) void syncState();
  }

  function deleteSelected() {
    if (!selectionId) return;
    objects = objects.filter(item => item.id !== selectionId);
    selectionId = null;
    void syncState();
  }

  function handlePointerDown(event: PointerEvent) {
    if (!enabled || event.button !== 0 || !surface) return;
    if ((event.target as HTMLElement | null)?.closest('.badge-editor')) return;
    if (editingBadge) commitBadgeEdit(true);
    error = '';
    updateMetrics();
    const cssPt = cssPoint(event);
    const pt = physPoint(event);

    if (tool === 'select') {
      if (selectedItem && (selectedItem.kind === 'rectangle' || selectedItem.kind === 'text')) {
        const handle = hitTestHandle(cssPt, selectedItem, viewport, 8);
        if (handle) {
          drag = {
            mode: 'resize',
            pointerId: event.pointerId,
            objectId: selectedItem.id,
            handle,
            startPhys: pt,
            origItem: { ...selectedItem },
          };
          surface.setPointerCapture(event.pointerId);
          return;
        }
      }
      const tolerance = Math.max(8 * scale, 6);
      const hit = hitTestScene(pt, objects, [], tolerance);
      if (hit && hit.type === 'object') {
        const item = objects.find(entry => entry.id === hit.id);
        if (item) {
          selectionId = item.id;
          drag = {
            mode: 'move',
            pointerId: event.pointerId,
            objectId: item.id,
            startPhys: pt,
            origItem: { ...item },
          };
          surface.setPointerCapture(event.pointerId);
          return;
        }
      }
      selectionId = null;
      return;
    }

    if (tool === 'rectangle') {
      selectionId = null;
      drag = { mode: 'draw-rectangle', pointerId: event.pointerId, startPhys: pt };
      draftRect = null;
      surface.setPointerCapture(event.pointerId);
    } else if (tool === 'badge') {
      selectionId = null;
      objects = [...objects, createLiveBadge(`live-${nextId++}`, pt, surfaceSize, objects)];
      void syncState();
    }
  }

  function handlePointerMove(event: PointerEvent) {
    if (!drag || event.pointerId !== drag.pointerId) return;
    const pt = physPoint(event);
    if (drag.mode === 'draw-rectangle') {
      draftRect = rectFromDrag(drag.startPhys, pt, surfaceSize);
    } else if (drag.mode === 'move') {
      const moved = moveLiveObject(
        drag.origItem,
        pt.x - drag.startPhys.x,
        pt.y - drag.startPhys.y,
        surfaceSize,
      );
      replaceObject(drag.objectId, moved);
    } else if (drag.mode === 'resize') {
      const resized = resizeLiveObject(
        drag.origItem,
        drag.handle,
        pt.x - drag.startPhys.x,
        pt.y - drag.startPhys.y,
        surfaceSize,
      );
      replaceObject(drag.objectId, resized);
    }
  }

  function finishPointer(event: PointerEvent) {
    if (!drag || event.pointerId !== drag.pointerId) return;
    if (event.type === 'pointercancel') {
      cancelDrag();
      return;
    }
    if (surface?.hasPointerCapture(event.pointerId)) {
      surface.releasePointerCapture(event.pointerId);
    }
    if (drag.mode === 'draw-rectangle') {
      const pt = physPoint(event);
      const created = createLiveRectangle(`live-${nextId++}`, drag.startPhys, pt, surfaceSize);
      if (created) {
        objects = [...objects, created];
        selectionId = null;
        void syncState();
      }
    }
    drag = null;
    draftRect = null;
  }

  function handleDoubleClick(event: MouseEvent) {
    if (!enabled || tool !== 'select' || !surface) return;
    if ((event.target as HTMLElement | null)?.closest('.badge-editor')) return;
    const rect = surface.getBoundingClientRect();
    const pt = physicalPoint({ x: event.clientX - rect.left, y: event.clientY - rect.top }, scale);
    const tolerance = Math.max(8 * scale, 6);
    const hit = hitTestScene(pt, objects, [], tolerance);
    if (!hit || hit.type !== 'object') return;
    const item = objects.find(entry => entry.id === hit.id);
    if (!item || item.kind !== 'badge' || !hitTestBadge(pt, item, tolerance)) return;
    event.preventDefault();
    void startBadgeEdit(item);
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
      if (editingBadge) {
        cancelBadgeEdit();
      } else if (drag) {
        cancelDrag();
      } else {
        void returnToApplication();
      }
      return;
    }

    if (!enabled) return;

    if (action.type === 'tool') {
      if (IMPLEMENTED_TOOLS.has(action.tool)) {
        event.preventDefault();
        setActiveTool(action.tool, true);
      }
    } else if (action.type === 'delete') {
      if (selectionId) {
        event.preventDefault();
        deleteSelected();
      }
    } else if (action.type === 'nudge') {
      if (selectedItem) {
        event.preventDefault();
        replaceObject(selectedItem.id, moveLiveObject(selectedItem, action.dx, action.dy, surfaceSize));
      }
    }
  }

  $effect(() => {
    const target = canvas;
    if (!target) return;
    const width = surfaceSize.width;
    const height = surfaceSize.height;
    if (target.width !== width) target.width = width;
    if (target.height !== height) target.height = height;
    const ctx = target.getContext('2d');
    if (!ctx) return;
    const renderList: ImageObject[] = draftRect
      ? [...objects, { id: '__draft__', kind: 'rectangle', ...draftRect }]
      : objects;
    drawAnnotations(ctx, width, height, renderList);
  });

  onMount(() => {
    let disposed = false;
    const stops: (() => void)[] = [];
    const onResize = () => updateMetrics();
    window.addEventListener('resize', onResize);

    async function subscribe() {
      let ready = true;
      for (const pending of [
        listen<boolean>('annotation-input', event => {
          enabled = event.payload;
          if (!enabled) {
            commitBadgeEdit(true);
            selectionId = null;
            cancelDrag();
          }
        }),
        listen<string>('annotation-action', event => {
          const action = event.payload;
          if (action === 'clear') {
            cancelBadgeEdit();
            cancelDrag();
            objects = [];
            selectionId = null;
            void syncState();
          } else if (isLiveAnnotationTool(action)) {
            setActiveTool(action, true);
          }
        }),
      ]) {
        try {
          const stop = await pending;
          if (disposed) stop();
          else stops.push(stop);
        } catch (cause) {
          ready = false;
          error = String(cause);
        }
      }
      if (ready && !disposed) {
        try {
          await invoke('annotation_overlay_ready');
          await syncState();
        } catch (cause) {
          error = String(cause);
        }
      }
    }
    void subscribe();
    return () => {
      disposed = true;
      window.removeEventListener('resize', onResize);
      stops.forEach(stop => stop());
    };
  });
</script>

<svelte:window onkeydown={handleKeyDown} />

<div
  bind:this={surface}
  class="overlay-surface"
  class:editing={enabled}
  class:selecting={enabled && tool === 'select'}
  data-tool={tool}
  data-annotation-count={objects.length}
  data-selected-id={selectionId ?? ''}
  data-surface-width={surfaceSize.width}
  data-surface-height={surfaceSize.height}
  role="application"
  aria-label="Annotazioni in diretta; Esc torna all’applicazione"
  onpointerdown={handlePointerDown}
  onpointermove={handlePointerMove}
  onpointerup={finishPointer}
  onpointercancel={finishPointer}
  ondblclick={handleDoubleClick}
>
  <canvas bind:this={canvas} class="annotation-canvas"></canvas>

  {#if showSelection && selectedItem}
    {@const box = screenBox(selectedItem)}
    <div
      class="selection-box"
      data-testid="selection-box"
      style:left={`${box.left}px`}
      style:top={`${box.top}px`}
      style:width={`${box.width}px`}
      style:height={`${box.height}px`}
    ></div>
    {#if selectedItem.kind === 'rectangle' || selectedItem.kind === 'text'}
      {#each screenHandles(selectedItem) as handle (handle.id)}
        <div
          class="resize-handle"
          data-handle={handle.id}
          style:left={`${handle.left}px`}
          style:top={`${handle.top}px`}
        ></div>
      {/each}
    {/if}
  {/if}

  {#if enabled && editingBadge}
    {@const badge = objects.find(item => item.id === editingBadge?.id)}
    {#if badge}
      {@const badgeBox = screenBox(badge)}
      <div
        class="badge-editor"
        data-testid="badge-number-editor"
        style:left={`${badgeBox.left + badgeBox.width / 2}px`}
        style:top={`${badgeBox.top + badgeBox.height / 2}px`}
      >
        <input
          bind:this={badgeInput}
          type="text"
          inputmode="numeric"
          aria-label="Numero badge"
          aria-invalid={editingBadge.error ? 'true' : undefined}
          value={editingBadge.value}
          oninput={event => {
            if (editingBadge) {
              editingBadge = { ...editingBadge, value: (event.currentTarget as HTMLInputElement).value, error: '' };
            }
          }}
          onkeydown={handleBadgeInputKeyDown}
          onblur={() => commitBadgeEdit(true)}
        />
        {#if editingBadge.error}
          <span class="badge-editor-error" role="alert">{editingBadge.error}</span>
        {/if}
      </div>
    {/if}
  {/if}
</div>

{#if error}<p role="alert">{error} — Esc per tornare all’applicazione.</p>{/if}

<style>
  :global(html:has(.overlay-surface)),
  :global(body:has(.overlay-surface)),
  :global(#app:has(.overlay-surface)) {
    margin: 0;
    width: 100%;
    height: 100%;
    background: transparent !important;
    overflow: hidden;
  }
  .overlay-surface {
    position: fixed;
    inset: 0;
    touch-action: none;
    background: transparent;
    user-select: none;
  }
  .overlay-surface.editing {
    cursor: crosshair;
  }
  .overlay-surface.editing.selecting {
    cursor: default;
  }
  .annotation-canvas {
    position: absolute;
    inset: 0;
    width: 100%;
    height: 100%;
    display: block;
    pointer-events: none;
  }
  .selection-box {
    position: absolute;
    border: 1.5px dashed #176599;
    box-shadow: 0 0 0 1px rgba(255, 255, 255, 0.85);
    pointer-events: none;
    box-sizing: border-box;
  }
  .resize-handle {
    position: absolute;
    width: 10px;
    height: 10px;
    margin-left: -5px;
    margin-top: -5px;
    background: #ffffff;
    border: 2px solid #176599;
    border-radius: 2px;
    box-sizing: border-box;
    pointer-events: none;
  }
  .badge-editor {
    position: absolute;
    transform: translate(-50%, -50%);
    display: flex;
    flex-direction: column;
    align-items: center;
    gap: 0.25rem;
    z-index: 5;
  }
  .badge-editor input {
    width: 3.4rem;
    padding: 0.2rem 0.35rem;
    text-align: center;
    font: 700 0.95rem/1.2 sans-serif;
    border: 2px solid #e02020;
    border-radius: 999px;
    background: #ffffff;
    color: #1a1a1a;
    box-shadow: 0 2px 10px rgba(0, 0, 0, 0.45);
  }
  .badge-editor-error {
    padding: 0.18rem 0.45rem;
    border-radius: 4px;
    background: #7f1d1d;
    color: #ffffff;
    font-size: 0.78rem;
    white-space: nowrap;
  }
  p[role='alert'] {
    position: fixed;
    left: 1rem;
    bottom: 1rem;
    background: white;
    color: #a00000;
    padding: 0.5rem;
    font: 16px system-ui;
    margin: 0;
  }
</style>
