<script lang="ts">
  import { onMount } from 'svelte';
  import { invoke } from '@tauri-apps/api/core';
  import { listen } from '@tauri-apps/api/event';
  import type { ImageObject, ImageRect } from './projects';
  import {
    createLiveArrow,
    createLiveRectangle,
    isLiveAnnotationTool,
    moveLiveArrowEndpoint,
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
    arrowEndpoints,
    clampPoint,
    hitTestArrowHandle,
    snapPoint45,
    type ArrowEndpoint,
  } from './image-editor/arrows';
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
  import { drawAnnotations } from './image-editor/render';

  type DragState =
    | { mode: 'draw-rectangle'; pointerId: number; startPhys: Point }
    | { mode: 'draw-arrow'; pointerId: number; startPhys: Point }
    | { mode: 'move'; pointerId: number; objectId: string; startPhys: Point; origItem: ImageObject }
    | { mode: 'resize'; pointerId: number; objectId: string; handle: HandleId; startPhys: Point; origItem: ImageObject }
    | { mode: 'drag-arrow-endpoint'; pointerId: number; objectId: string; endpoint: ArrowEndpoint; origItem: ImageObject };

  const IMPLEMENTED_TOOLS = new Set<LiveAnnotationTool>(['select', 'arrow', 'rectangle']);

  let objects = $state<ImageObject[]>([]);
  let enabled = $state(false);
  let tool = $state<LiveAnnotationTool>('rectangle');
  let selectionId = $state<string | null>(null);
  let draftRect = $state<ImageRect | null>(null);
  let draftArrow = $state<{ from: Point; to: Point } | null>(null);
  let drag = $state<DragState | null>(null);
  let error = $state('');
  let scale = $state(window.devicePixelRatio || 1);
  let surfaceSize = $state<Size>(physicalBounds(window.innerWidth, window.innerHeight, window.devicePixelRatio || 1));
  let surface = $state<HTMLDivElement | undefined>(undefined);
  let canvas = $state<HTMLCanvasElement | undefined>(undefined);
  let nextId = 1;

  let viewport = $derived(overlayViewport(scale));
  let selectedItem = $derived(selectionId ? objects.find(item => item.id === selectionId) ?? null : null);
  let showSelection = $derived(enabled && tool === 'select' && selectedItem !== null);
  let selectedArrowEndpoints = $derived.by<{ from: Point; to: Point } | null>(() => {
    if (!showSelection || !selectedItem || selectedItem.kind !== 'arrow') return null;
    return arrowEndpoints(selectedItem, surfaceSize);
  });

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

  function cancelDrag() {
    if (!drag) {
      draftRect = null;
      draftArrow = null;
      return;
    }
    if (drag.mode === 'move' || drag.mode === 'resize' || drag.mode === 'drag-arrow-endpoint') {
      replaceObject(drag.objectId, drag.origItem);
    }
    if (surface?.hasPointerCapture(drag.pointerId)) {
      surface.releasePointerCapture(drag.pointerId);
    }
    drag = null;
    draftRect = null;
    draftArrow = null;
  }

  function setActiveTool(next: LiveAnnotationTool, notify = true) {
    if (!IMPLEMENTED_TOOLS.has(next)) return;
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
    error = '';
    updateMetrics();
    const cssPt = cssPoint(event);
    const pt = physPoint(event);

    if (tool === 'select') {
      if (selectedItem?.kind === 'arrow') {
        const endpoint = hitTestArrowHandle(cssPt, selectedItem, viewport, 12);
        if (endpoint) {
          drag = {
            mode: 'drag-arrow-endpoint',
            pointerId: event.pointerId,
            objectId: selectedItem.id,
            endpoint,
            origItem: structuredClone($state.snapshot(selectedItem)),
          };
          surface.setPointerCapture(event.pointerId);
          return;
        }
      }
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
            origItem: structuredClone($state.snapshot(item)),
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
    } else if (tool === 'arrow') {
      selectionId = null;
      drag = { mode: 'draw-arrow', pointerId: event.pointerId, startPhys: clampPoint(pt, surfaceSize) };
      draftArrow = null;
      surface.setPointerCapture(event.pointerId);
    }
  }

  function handlePointerMove(event: PointerEvent) {
    if (!drag || event.pointerId !== drag.pointerId) return;
    const pt = physPoint(event);
    if (drag.mode === 'draw-rectangle') {
      draftRect = rectFromDrag(drag.startPhys, pt, surfaceSize);
    } else if (drag.mode === 'draw-arrow') {
      const endPhys = event.shiftKey ? snapPoint45(drag.startPhys, pt, surfaceSize) : clampPoint(pt, surfaceSize);
      draftArrow = { from: drag.startPhys, to: endPhys };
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
    } else if (drag.mode === 'drag-arrow-endpoint') {
      const updated = moveLiveArrowEndpoint(
        drag.origItem,
        drag.endpoint,
        pt,
        surfaceSize,
        event.shiftKey,
      );
      replaceObject(drag.objectId, updated);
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
    } else if (drag.mode === 'draw-arrow') {
      const pt = physPoint(event);
      const created = createLiveArrow(`live-${nextId++}`, drag.startPhys, pt, surfaceSize, event.shiftKey);
      if (created) {
        objects = [...objects, created];
        selectionId = null;
        void syncState();
      }
    }
    drag = null;
    draftRect = null;
    draftArrow = null;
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
      if (drag) {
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
    const previewArrow = draftArrow
      ? createLiveArrow('__draft__', draftArrow.from, draftArrow.to, surfaceSize, false, 1)
      : null;
    const renderList: ImageObject[] = draftRect
      ? [...objects, { id: '__draft__', kind: 'rectangle', ...draftRect }]
      : previewArrow
        ? [...objects, previewArrow]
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
            selectionId = null;
            cancelDrag();
          }
        }),
        listen<string>('annotation-action', event => {
          const action = event.payload;
          if (action === 'clear') {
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
>
  <canvas bind:this={canvas} class="annotation-canvas"></canvas>

  {#if showSelection && selectedItem}
    {#if selectedItem.kind === 'arrow' && selectedArrowEndpoints}
      {@const fromPt = imageToViewport(selectedArrowEndpoints.from, viewport)}
      {@const toPt = imageToViewport(selectedArrowEndpoints.to, viewport)}
      <div
        class="arrow-handle arrow-handle-from"
        data-arrow-handle="from"
        style:left={`${fromPt.x}px`}
        style:top={`${fromPt.y}px`}
      ></div>
      <div
        class="arrow-handle arrow-handle-to"
        data-arrow-handle="to"
        style:left={`${toPt.x}px`}
        style:top={`${toPt.y}px`}
      ></div>
    {:else}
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
  .arrow-handle {
    position: absolute;
    width: 12px;
    height: 12px;
    margin-left: -6px;
    margin-top: -6px;
    border-radius: 50%;
    box-sizing: border-box;
    pointer-events: none;
    box-shadow: 0 0 0 1px rgba(0, 0, 0, 0.5);
  }
  .arrow-handle-from {
    background: #ffffff;
    border: 2.5px solid #176599;
  }
  .arrow-handle-to {
    background: #e02020;
    border: 2.5px solid #ffffff;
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
