<script lang="ts">
  import { onMount, tick } from 'svelte';
  import { invoke } from '@tauri-apps/api/core';
  import { listen } from '@tauri-apps/api/event';
  import type { ImageObject, ImageRect } from './projects';
  import {
    canRedoLive,
    canUndoLive,
    clearLiveHistory,
    commitLiveHistory,
    createLiveArrow,
    createLiveBadge,
    createLiveHistory,
    createLiveRectangle,
    duplicateLiveObject,
    isLiveAnnotationTool,
    liveObjects,
    moveLiveArrowEndpoint,
    moveLiveObject,
    overlayViewport,
    physicalBounds,
    physicalPoint,
    redoLiveHistory,
    resizeLiveObject,
    resolveLiveShortcut,
    sanitizeLiveSelection,
    undoLiveHistory,
    type LiveAnnotationStateSync,
    type LiveAnnotationTool,
    type LiveHistoryState,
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
    clampRect,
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
  import { proportionalStyle } from './image-editor/style';
  import {
    MAX_TEXT_LENGTH,
    computeTextBoxRect,
    createInitialTextDraft,
    normalizeTextDraft,
    textMetrics,
  } from './image-editor/text';

  type InlineTextState = {
    editingId: string | null;
    anchor: Point;
    rect: ImageRect;
    fixedWidth: number | null;
    minHeight: number;
    text: string;
  };

  type DragState =
    | { mode: 'draw-rectangle'; pointerId: number; startPhys: Point }
    | { mode: 'draw-arrow'; pointerId: number; startPhys: Point }
    | { mode: 'draw-text'; pointerId: number; startPhys: Point }
    | { mode: 'move'; pointerId: number; objectId: string; startPhys: Point; origItem: ImageObject }
    | { mode: 'resize'; pointerId: number; objectId: string; handle: HandleId; startPhys: Point; origItem: ImageObject }
    | { mode: 'drag-arrow-endpoint'; pointerId: number; objectId: string; endpoint: ArrowEndpoint; origItem: ImageObject };

  const IMPLEMENTED_TOOLS = new Set<LiveAnnotationTool>(['select', 'arrow', 'rectangle', 'text', 'badge']);

  let history = $state.raw<LiveHistoryState>(createLiveHistory());
  let objects = $state<ImageObject[]>([]);
  let enabled = $state(false);
  let tool = $state<LiveAnnotationTool>('rectangle');
  let selectionId = $state<string | null>(null);
  let draftRect = $state<ImageRect | null>(null);
  let draftArrow = $state<{ from: Point; to: Point } | null>(null);
  let drag = $state<DragState | null>(null);
  let inlineText = $state<InlineTextState | null>(null);
  let textEditor = $state<HTMLTextAreaElement | undefined>(undefined);
  let measureCtx: CanvasRenderingContext2D | null = null;
  let editingBadge = $state<{ id: string; value: string; error: string } | null>(null);
  let badgeInput = $state<HTMLInputElement | undefined>(undefined);
  let error = $state('');
  let scale = $state(window.devicePixelRatio || 1);
  let surfaceSize = $state<Size>(physicalBounds(window.innerWidth, window.innerHeight, window.devicePixelRatio || 1));
  let surface = $state<HTMLDivElement | undefined>(undefined);
  let canvas = $state<HTMLCanvasElement | undefined>(undefined);
  let nextId = 1;

  let viewport = $derived(overlayViewport(scale));
  let style = $derived(proportionalStyle(surfaceSize.width, surfaceSize.height));
  let currentTextMetrics = $derived(textMetrics(style));
  let selectedItem = $derived(selectionId ? objects.find(item => item.id === selectionId) ?? null : null);
  let showSelection = $derived(enabled && tool === 'select' && selectedItem !== null && inlineText === null);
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
      canUndo: canUndoLive(history),
      canRedo: canRedoLive(history),
      hasAnnotations: objects.length > 0,
    };
    try {
      await invoke('annotation_state_sync', { state });
    } catch (cause) {
      error = String(cause);
    }
  }

  function commitObjects(next: ImageObject[]) {
    const updated = commitLiveHistory(history, $state.snapshot(next));
    if (updated === history) {
      objects = liveObjects(history);
      return;
    }
    history = updated;
    objects = liveObjects(updated);
    void syncState();
  }

  function applyHistory(next: LiveHistoryState) {
    if (next === history) return;
    history = next;
    objects = liveObjects(next);
    selectionId = enabled && tool === 'select' ? sanitizeLiveSelection(selectionId, objects) : null;
    void syncState();
  }

  function performUndo() {
    applyHistory(undoLiveHistory(history));
  }

  function performRedo() {
    applyHistory(redoLiveHistory(history));
  }

  function clearAll() {
    inlineText = null;
    cancelBadgeEdit();
    cancelDrag();
    const updated = clearLiveHistory(history);
    if (updated === history) return;
    history = updated;
    objects = liveObjects(updated);
    selectionId = null;
    void syncState();
  }

  async function returnToApplication() {
    commitInlineText();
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
      commitObjects(objects.map(item => (item.id === target.id ? { ...target, number: parsed } : item)));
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

  function measureInlineText(text: string): number {
    if (!measureCtx) {
      measureCtx = document.createElement('canvas').getContext('2d');
    }
    if (!measureCtx) return text.length * style.fontSize * 0.6;
    measureCtx.font = currentTextMetrics.font;
    return measureCtx.measureText(text).width;
  }

  async function openInlineText(state: InlineTextState) {
    inlineText = state;
    selectionId = null;
    await tick();
    if (textEditor) {
      textEditor.focus();
      const len = textEditor.value.length;
      textEditor.setSelectionRange(len, len);
    }
  }

  function handleInlineTextInput(event: Event) {
    if (!inlineText) return;
    const value = (event.currentTarget as HTMLTextAreaElement).value.slice(0, MAX_TEXT_LENGTH);
    inlineText.text = value;
    inlineText.rect = computeTextBoxRect({
      anchor: inlineText.anchor,
      text: value,
      fixedWidth: inlineText.fixedWidth,
      minHeight: inlineText.minHeight,
      bounds: surfaceSize,
      style,
      measure: measureInlineText,
    });
  }

  function commitInlineText() {
    if (!inlineText) return;
    const current = inlineText;
    inlineText = null;
    const normalized = normalizeTextDraft(current.text);
    if (!normalized) {
      if (current.editingId) {
        selectionId = null;
        commitObjects(objects.filter(item => item.id !== current.editingId));
      }
      return;
    }
    const finalRect = clampRect(current.rect, surfaceSize);
    if (current.editingId) {
      const existing = objects.find(item => item.id === current.editingId);
      if (existing) {
        selectionId = enabled && tool === 'select' ? existing.id : null;
        commitObjects(
          objects.map(item => (item.id === existing.id ? { ...existing, text: normalized, ...finalRect } : item)),
        );
      }
    } else {
      const created: ImageObject = {
        id: `live-${nextId++}`,
        kind: 'text',
        text: normalized,
        ...finalRect,
      };
      selectionId = null;
      commitObjects([...objects, created]);
    }
  }

  function cancelInlineText() {
    if (!inlineText) return;
    const editingId = inlineText.editingId;
    inlineText = null;
    selectionId = enabled && tool === 'select' && editingId ? editingId : null;
  }

  function handleInlineTextKeyDown(event: KeyboardEvent) {
    event.stopPropagation();
    const mod = event.ctrlKey || event.metaKey;
    if (mod && event.key === 'Enter') {
      event.preventDefault();
      commitInlineText();
      return;
    }
    if (event.key === 'Escape') {
      event.preventDefault();
      cancelInlineText();
    }
  }

  function setActiveTool(next: LiveAnnotationTool, notify = true) {
    if (!IMPLEMENTED_TOOLS.has(next)) return;
    commitInlineText();
    commitBadgeEdit(true);
    cancelDrag();
    tool = next;
    if (next !== 'select') selectionId = null;
    if (notify) void syncState();
  }

  function deleteSelected() {
    if (!selectionId) return;
    const targetId = selectionId;
    selectionId = null;
    commitObjects(objects.filter(item => item.id !== targetId));
  }

  function duplicateSelected() {
    if (tool !== 'select' || !selectionId) return;
    const duplicated = duplicateLiveObject(
      $state.snapshot(objects),
      selectionId,
      surfaceSize,
      () => `live-${nextId++}`,
    );
    if (!duplicated) return;
    selectionId = duplicated.selectionId;
    commitObjects(duplicated.objects);
  }

  function handlePointerDown(event: PointerEvent) {
    if (!enabled || event.button !== 0 || !surface) return;
    if (inlineText) {
      if (textEditor && textEditor.contains(event.target as Node)) return;
      commitInlineText();
      return;
    }
    if ((event.target as HTMLElement | null)?.closest('.badge-editor')) return;
    if (editingBadge) commitBadgeEdit(true);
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
    } else if (tool === 'text') {
      selectionId = null;
      drag = { mode: 'draw-text', pointerId: event.pointerId, startPhys: pt };
      draftRect = null;
      surface.setPointerCapture(event.pointerId);
    } else if (tool === 'badge') {
      selectionId = null;
      commitObjects([...objects, createLiveBadge(`live-${nextId++}`, pt, surfaceSize, objects)]);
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
    } else if (drag.mode === 'draw-text') {
      draftRect = rectFromDrag(drag.startPhys, pt, surfaceSize, 6);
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
        selectionId = null;
        commitObjects([...objects, created]);
      }
    } else if (drag.mode === 'draw-arrow') {
      const pt = physPoint(event);
      const created = createLiveArrow(`live-${nextId++}`, drag.startPhys, pt, surfaceSize, event.shiftKey);
      if (created) {
        selectionId = null;
        commitObjects([...objects, created]);
      }
    } else if (drag.mode === 'draw-text') {
      const startPhys = drag.startPhys;
      const dragged = draftRect;
      drag = null;
      draftRect = null;
      draftArrow = null;
      const pt = physPoint(event);
      const initial = createInitialTextDraft(startPhys, dragged ? pt : null, surfaceSize, style);
      void openInlineText({
        editingId: null,
        anchor: { x: initial.rect.x, y: initial.rect.y },
        rect: initial.rect,
        fixedWidth: initial.fixedWidth,
        minHeight: initial.minHeight,
        text: '',
      });
      return;
    } else if (drag.mode === 'move' || drag.mode === 'resize' || drag.mode === 'drag-arrow-endpoint') {
      commitObjects(objects);
    }
    drag = null;
    draftRect = null;
    draftArrow = null;
  }

  function handleDoubleClick(event: MouseEvent) {
    if (!enabled || tool !== 'select' || inlineText || !surface) return;
    if (textEditor && textEditor.contains(event.target as Node)) return;
    if ((event.target as HTMLElement | null)?.closest('.badge-editor')) return;
    updateMetrics();
    const rect = surface.getBoundingClientRect();
    const pt = physicalPoint({ x: event.clientX - rect.left, y: event.clientY - rect.top }, scale);
    const tolerance = Math.max(8 * scale, 6);
    const hit = hitTestScene(pt, objects, [], tolerance);
    if (!hit || hit.type !== 'object') return;
    const item = objects.find(entry => entry.id === hit.id);
    if (!item) return;
    if (item.kind === 'text') {
      event.preventDefault();
      void openInlineText({
        editingId: item.id,
        anchor: { x: item.x, y: item.y },
        rect: { x: item.x, y: item.y, width: item.width, height: item.height },
        fixedWidth: null,
        minHeight: currentTextMetrics.minHeight,
        text: item.text ?? '',
      });
    } else if (item.kind === 'badge' && hitTestBadge(pt, item, tolerance)) {
      event.preventDefault();
      void startBadgeEdit(item);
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
      if (inlineText) {
        cancelInlineText();
      } else if (editingBadge) {
        cancelBadgeEdit();
      } else if (drag) {
        cancelDrag();
      } else {
        void returnToApplication();
      }
      return;
    }

    if (!enabled || inlineText || editingBadge || drag) return;

    if (action.type === 'tool') {
      if (IMPLEMENTED_TOOLS.has(action.tool)) {
        event.preventDefault();
        setActiveTool(action.tool, true);
      }
    } else if (action.type === 'undo') {
      event.preventDefault();
      performUndo();
    } else if (action.type === 'redo') {
      event.preventDefault();
      performRedo();
    } else if (action.type === 'duplicate') {
      if (tool === 'select' && selectionId) {
        event.preventDefault();
        duplicateSelected();
      }
    } else if (action.type === 'delete') {
      if (selectionId) {
        event.preventDefault();
        deleteSelected();
      }
    } else if (action.type === 'nudge') {
      if (selectedItem) {
        event.preventDefault();
        const moved = moveLiveObject(selectedItem, action.dx, action.dy, surfaceSize);
        commitObjects(objects.map(item => (item.id === selectedItem.id ? moved : item)));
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
    const hiddenId = inlineText?.editingId ?? null;
    const visible = hiddenId ? objects.filter(item => item.id !== hiddenId) : objects;
    const previewArrow = draftArrow
      ? createLiveArrow('__draft__', draftArrow.from, draftArrow.to, surfaceSize, false, 1)
      : null;
    const renderList: ImageObject[] =
      draftRect && drag?.mode === 'draw-rectangle'
        ? [...visible, { id: '__draft__', kind: 'rectangle', ...draftRect }]
        : previewArrow
          ? [...visible, previewArrow]
          : visible;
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
          const next = event.payload;
          if (!next) {
            commitInlineText();
            commitBadgeEdit(true);
            enabled = false;
            selectionId = null;
            cancelDrag();
          } else {
            enabled = true;
          }
        }),
        listen<string>('annotation-action', event => {
          const action = event.payload;
          if (action === 'clear') {
            clearAll();
          } else if (action === 'undo') {
            inlineText = null;
            cancelBadgeEdit();
            cancelDrag();
            performUndo();
          } else if (action === 'redo') {
            inlineText = null;
            cancelBadgeEdit();
            cancelDrag();
            performRedo();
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
  class:text-tool={enabled && tool === 'text'}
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

  {#if draftRect && drag?.mode === 'draw-text'}
    {@const box = screenBox(draftRect)}
    <div
      class="draft-text"
      style:left={`${box.left}px`}
      style:top={`${box.top}px`}
      style:width={`${box.width}px`}
      style:height={`${box.height}px`}
    ></div>
  {/if}

  {#if inlineText}
    {@const textBox = screenBox(inlineText.rect)}
    {@const scaledBorder = Math.max(1, currentTextMetrics.border * viewport.scale)}
    {@const scaledPadX = Math.max(1, (currentTextMetrics.padX - currentTextMetrics.border) * viewport.scale)}
    {@const scaledPadY = Math.max(1, (currentTextMetrics.padY - currentTextMetrics.border) * viewport.scale)}
    {@const scaledRadius = Math.min(style.cornerRadius, inlineText.rect.width / 4, inlineText.rect.height / 4) * viewport.scale}
    <textarea
      bind:this={textEditor}
      class="inline-text-editor"
      data-testid="inline-text-editor"
      aria-label="Testo annotazione"
      maxlength={MAX_TEXT_LENGTH}
      value={inlineText.text}
      style:left={`${textBox.left}px`}
      style:top={`${textBox.top}px`}
      style:width={`${textBox.width}px`}
      style:height={`${textBox.height}px`}
      style:background={style.labelBackground}
      style:color={style.textColor}
      style:border={`${scaledBorder}px solid ${style.strokeColor}`}
      style:border-radius={`${scaledRadius}px`}
      style:font-size={`${style.fontSize * viewport.scale}px`}
      style:line-height={`${currentTextMetrics.lineHeight * viewport.scale}px`}
      style:padding={`${scaledPadY}px ${scaledPadX}px`}
      oninput={handleInlineTextInput}
      onkeydown={handleInlineTextKeyDown}
      onblur={() => commitInlineText()}
    ></textarea>
  {/if}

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
  .overlay-surface.editing.text-tool {
    cursor: text;
  }
  .draft-text {
    position: absolute;
    background: rgba(255, 255, 255, 0.92);
    border: 2px solid #e02020;
    border-radius: 4px;
    box-sizing: border-box;
    pointer-events: none;
  }
  .inline-text-editor {
    position: absolute;
    margin: 0;
    box-sizing: border-box;
    font-family: sans-serif;
    font-weight: 600;
    resize: none;
    overflow: hidden;
    outline: none;
    white-space: pre-wrap;
    word-break: break-word;
    user-select: text;
    z-index: 4;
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
