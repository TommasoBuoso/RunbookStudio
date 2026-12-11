<script lang="ts">
  import { invoke } from '@tauri-apps/api/core';
  import { onDestroy, onMount, tick, untrack } from 'svelte';
  import type { ImageBlock, ImageEdit, ImageObject, ImageRect } from './projects';
  import { badgeRectAt, hitTestBadge, isValidBadgeNumber, nextBadgeNumber, parseBadgeNumber } from './image-editor/badges';
  import {
    HANDLE_IDS,
    centerViewportAtScale,
    clampRect,
    fitViewport,
    handlePositions,
    hitTestHandle,
    hitTestRect,
    hitTestScene,
    imageToViewport,
    moveRect,
    panViewport,
    rectFromDrag,
    resizeRect,
    viewportToImage,
    zoomViewportAt,
    type HandleId,
    type Point,
    type Selection,
    type Size,
    type ViewportState,
  } from './image-editor/geometry';
  import {
    arrowEndpoints,
    clampPoint,
    createFreePointArrow,
    hitTestArrowHandle,
    moveArrow,
    moveArrowEndpoint,
    snapPoint45,
    type ArrowEndpoint,
  } from './image-editor/arrows';
  import { drawAnnotations } from './image-editor/render';
  import {
    canRedo,
    canUndo,
    commitHistory,
    createHistory,
    duplicateSelection,
    redoHistory,
    sanitizeSelection,
    undoHistory,
    type HistoryState,
  } from './image-editor/history';
  import { resolveShortcut, type EditorTool } from './image-editor/shortcuts';
  import { proportionalStyle } from './image-editor/style';
  import {
    MAX_TEXT_LENGTH,
    computeTextBoxRect,
    createInitialTextDraft,
    normalizeTextDraft,
    textMetrics,
  } from './image-editor/text';

  let { block, projectId, onapply, oncancel, onbusy }: {
    block: ImageBlock;
    projectId: string;
    onapply: (value: ImageBlock) => void;
    oncancel: () => void;
    onbusy: (value: boolean) => void;
  } = $props();

  const input = untrack(() => ({ block: structuredClone($state.snapshot(block)), projectId }));
  const initialEdit: ImageEdit =
    input.block.type === 'editedimage'
      ? input.block.edit
      : { version: 1, objects: [], layer: null, crop: null, masks: [] };
  let edit = $state<ImageEdit>(structuredClone(initialEdit));
  let history = $state.raw<HistoryState>(createHistory(initialEdit));
  let tool = $state<EditorTool>('select');
  let selection = $state<Selection>(null);
  let source = $state('');
  let width = $state(0);
  let height = $state(0);
  let stageSize = $state<Size>({ width: 0, height: 0 });
  let viewport = $state<ViewportState>({ scale: 1, offsetX: 0, offsetY: 0 });
  let autoFit = $state(true);
  let spaceDown = $state(false);
  let error = $state('');
  let processing = $state(false);
  let draftRect = $state<ImageRect | null>(null);
  let draftKind = $state<'rectangle' | 'text' | 'mask' | null>(null);
  type BadgeEditState = { id: string; value: string; error: string };
  let editingBadge = $state<BadgeEditState | null>(null);
  let badgeInput = $state<HTMLInputElement | undefined>(undefined);
  let draftArrow = $state<{ from: Point; to: Point } | null>(null);

  type InlineTextState = {
    editingId: string | null;
    anchor: Point;
    rect: ImageRect;
    fixedWidth: number | null;
    minHeight: number;
    text: string;
  };

  let inlineText = $state<InlineTextState | null>(null);
  let textEditor = $state<HTMLTextAreaElement | undefined>(undefined);
  let measureCtx: CanvasRenderingContext2D | null = null;

  type DragState =
    | { mode: 'pan'; pointerId: number; startClientX: number; startClientY: number; startViewport: ViewportState }
    | { mode: 'move'; pointerId: number; target: NonNullable<Selection>; startImg: Point; origRect: ImageRect }
    | { mode: 'move-arrow'; pointerId: number; objectId: string; startImg: Point; origObject: ImageObject }
    | { mode: 'drag-arrow-endpoint'; pointerId: number; objectId: string; endpoint: ArrowEndpoint; origObject: ImageObject }
    | { mode: 'resize'; pointerId: number; target: NonNullable<Selection>; handle: HandleId; startImg: Point; origRect: ImageRect }
    | { mode: 'draw'; pointerId: number; kind: 'rectangle' | 'text' | 'mask'; startImg: Point }
    | { mode: 'draw-arrow'; pointerId: number; startImg: Point }
    | { mode: 'move-crop'; pointerId: number; startImg: Point; origRect: ImageRect }
    | { mode: 'resize-crop'; pointerId: number; handle: HandleId; startImg: Point; origRect: ImageRect }
    | { mode: 'draw-crop'; pointerId: number; startImg: Point };

  let drag = $state<DragState | null>(null);
  let canvas = $state<HTMLCanvasElement | undefined>(undefined);
  let dialog: HTMLDialogElement;
  let stage: HTMLDivElement;
  let alive = true;

  const selectedObject = $derived.by<ImageObject | null>(() => {
    const current = selection;
    if (!current || current.type !== 'object') return null;
    return edit.objects.find(item => item.id === current.id) ?? null;
  });

  const selectedArrowEndpoints = $derived.by<{ from: Point; to: Point } | null>(() => {
    if (!selectedObject || selectedObject.kind !== 'arrow' || !width || !height) return null;
    return arrowEndpoints(selectedObject, { width, height });
  });

  const selectedRect = $derived.by<ImageRect | null>(() => {
    const current = selection;
    if (!current) return null;
    if (current.type === 'object') {
      const found = selectedObject;
      if (!found || found.kind === 'arrow') return null;
      return { x: found.x, y: found.y, width: found.width, height: found.height };
    }
    return edit.masks[current.index] ?? null;
  });

  const canResizeSelection = $derived(selectedRect !== null && selectedObject?.kind !== 'badge');
  const undoEnabled = $derived(canUndo(history));
  const redoEnabled = $derived(canRedo(history));

  function recordHistory() {
    history = commitHistory(history, $state.snapshot(edit));
  }

  function applyHistory(next: HistoryState) {
    history = next;
    edit = structuredClone(next.present);
    selection = sanitizeSelection(selection, edit);
  }

  function undo() {
    if (processing || inlineText || editingBadge || drag || !canUndo(history)) return;
    applyHistory(undoHistory(history));
    stage?.focus();
  }

  function redo() {
    if (processing || inlineText || editingBadge || drag || !canRedo(history)) return;
    applyHistory(redoHistory(history));
    stage?.focus();
  }

  function duplicateCurrentSelection() {
    if (processing || inlineText || editingBadge || drag || tool === 'crop' || !selection || !width || !height) return;
    const result = duplicateSelection(
      $state.snapshot(edit),
      selection,
      { width, height },
      kind => `${kind === 'badge' ? 'badge' : 'oggetto'}-${crypto.randomUUID()}`,
    );
    if (!result) return;
    edit = result.edit;
    selection = result.selection;
    recordHistory();
  }

  const zoomPercent = $derived(Math.round(viewport.scale * 100));
  const style = $derived(proportionalStyle(Math.max(1, width), Math.max(1, height)));
  const currentTextMetrics = $derived(textMetrics(style));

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
    selection = null;
    await tick();
    if (textEditor) {
      textEditor.focus();
      const len = textEditor.value.length;
      textEditor.setSelectionRange(len, len);
    }
  }

  function handleInlineTextInput(event: Event) {
    if (!inlineText || !width || !height) return;
    const value = (event.currentTarget as HTMLTextAreaElement).value.slice(0, MAX_TEXT_LENGTH);
    inlineText.text = value;
    inlineText.rect = computeTextBoxRect({
      anchor: inlineText.anchor,
      text: value,
      fixedWidth: inlineText.fixedWidth,
      minHeight: inlineText.minHeight,
      bounds: { width, height },
      style,
      measure: measureInlineText,
    });
  }

  function commitInlineText(refocusStage = true) {
    if (!inlineText) return;
    const current = inlineText;
    inlineText = null;
    const normalized = normalizeTextDraft(current.text);
    if (!normalized) {
      if (current.editingId) {
        const idx = edit.objects.findIndex(item => item.id === current.editingId);
        if (idx >= 0) edit.objects.splice(idx, 1);
      }
      selection = null;
    } else {
      const finalRect = clampRect(current.rect, { width, height });
      if (current.editingId) {
        const existing = edit.objects.find(item => item.id === current.editingId);
        if (existing) {
          existing.text = normalized;
          existing.x = finalRect.x;
          existing.y = finalRect.y;
          existing.width = finalRect.width;
          existing.height = finalRect.height;
          selection = { type: 'object', id: existing.id };
        }
      } else {
        const item: ImageObject = {
          id: `oggetto-${crypto.randomUUID()}`,
          kind: 'text',
          text: normalized,
          ...finalRect,
        };
        edit.objects.push(item);
        selection = { type: 'object', id: item.id };
      }
    }
    recordHistory();
    if (refocusStage) stage?.focus();
  }

  function cancelInlineText() {
    if (!inlineText) return;
    const editingId = inlineText.editingId;
    inlineText = null;
    selection = editingId ? { type: 'object', id: editingId } : null;
    stage?.focus();
  }

  function handleInlineTextKeyDown(event: KeyboardEvent) {
    event.stopPropagation();
    const mod = event.ctrlKey || event.metaKey;
    if (mod && event.key === 'Enter') {
      event.preventDefault();
      commitInlineText(true);
      return;
    }
    if (event.key === 'Escape') {
      event.preventDefault();
      cancelInlineText();
    }
  }

  function stagePointFromEvent(event: PointerEvent | WheelEvent): Point {
    const bounds = stage.getBoundingClientRect();
    return { x: event.clientX - bounds.left, y: event.clientY - bounds.top };
  }

  function screenBox(rect: ImageRect) {
    const topLeft = imageToViewport({ x: rect.x, y: rect.y }, viewport);
    const bottomRight = imageToViewport({ x: rect.x + rect.width, y: rect.y + rect.height }, viewport);
    return {
      left: topLeft.x,
      top: topLeft.y,
      width: Math.max(1, bottomRight.x - topLeft.x),
      height: Math.max(1, bottomRight.y - topLeft.y),
    };
  }

  function screenHandles(rect: ImageRect) {
    const positions = handlePositions(rect);
    return HANDLE_IDS.map(id => {
      const pt = imageToViewport(positions[id], viewport);
      return { id, left: pt.x, top: pt.y };
    });
  }

  function fitToStage() {
    if (!width || !height || !stageSize.width || !stageSize.height) return;
    viewport = fitViewport({ width, height }, stageSize, 24);
    autoFit = true;
  }

  function setActualSize() {
    if (!width || !height || !stageSize.width || !stageSize.height) return;
    autoFit = false;
    viewport = centerViewportAtScale({ width, height }, stageSize, 1);
  }

  function zoomBy(factor: number) {
    if (!stageSize.width || !stageSize.height) return;
    autoFit = false;
    viewport = zoomViewportAt(viewport, factor, stageSize.width / 2, stageSize.height / 2);
  }

  function activateTool(next: EditorTool) {
    if (editingBadge) commitBadgeEdit(true);
    if (inlineText) commitInlineText(false);
    tool = next;
    if (next === 'crop') selection = null;
    stage?.focus();
  }

  function clearDrag() {
    drag = null;
    draftRect = null;
    draftKind = null;
    draftArrow = null;
  }

  async function startBadgeEdit(badge: ImageObject) {
    selection = { type: 'object', id: badge.id };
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
    const target = edit.objects.find(item => item.id === current.id && item.kind === 'badge');
    if (target) {
      target.number = parsed;
      recordHistory();
    }
    editingBadge = null;
    stage?.focus();
    return true;
  }

  function cancelBadgeEdit() {
    editingBadge = null;
    stage?.focus();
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

  function replaceObject(id: string, next: ImageObject) {
    const idx = edit.objects.findIndex(entry => entry.id === id);
    if (idx >= 0) edit.objects[idx] = next;
  }

  function updateTargetRect(target: NonNullable<Selection>, next: ImageRect) {
    if (target.type === 'object') {
      const item = edit.objects.find(entry => entry.id === target.id);
      if (item) {
        item.x = next.x;
        item.y = next.y;
        item.width = next.width;
        item.height = next.height;
      }
    } else if (edit.masks[target.index]) {
      edit.masks[target.index] = next;
    }
  }

  function removeCrop() {
    if (!edit.crop) return;
    edit.crop = null;
    if (tool === 'crop') tool = 'select';
    recordHistory();
    stage?.focus();
  }

  function deleteSelection() {
    const current = selection;
    if (!current) return;
    if (current.type === 'object') {
      const idx = edit.objects.findIndex(item => item.id === current.id);
      if (idx >= 0) edit.objects.splice(idx, 1);
    } else if (current.index >= 0 && current.index < edit.masks.length) {
      edit.masks.splice(current.index, 1);
    }
    selection = null;
    recordHistory();
    stage?.focus();
  }

  function nudgeSelection(dx: number, dy: number) {
    if (!width || !height) return;
    if (tool === 'crop' && edit.crop) {
      edit.crop = moveRect(edit.crop, dx, dy, { width, height });
      recordHistory();
      return;
    }
    if (selectedObject?.kind === 'arrow') {
      replaceObject(selectedObject.id, moveArrow(selectedObject, dx, dy, { width, height }));
      recordHistory();
      return;
    }
    if (!selection || !selectedRect) return;
    updateTargetRect(selection, moveRect(selectedRect, dx, dy, { width, height }));
    recordHistory();
  }

  function handleKeyDown(event: KeyboardEvent) {
    if (processing || inlineText || editingBadge) return;
    const tag = (event.target as HTMLElement | null)?.tagName ?? null;
    if (event.code === 'Space' && (!tag || !['INPUT', 'TEXTAREA', 'SELECT'].includes(tag))) {
      event.preventDefault();
      spaceDown = true;
      return;
    }
    const action = resolveShortcut(event, tag);
    if (!action) return;
    event.preventDefault();
    if (action.type === 'apply') {
      void apply();
    } else if (action.type === 'undo') {
      undo();
    } else if (action.type === 'redo') {
      redo();
    } else if (action.type === 'duplicate') {
      duplicateCurrentSelection();
    } else if (action.type === 'escape') {
      if (drag) {
        if (drag.mode !== 'pan') {
          edit = structuredClone(history.present);
          selection = sanitizeSelection(selection, edit);
        }
        clearDrag();
      } else if (selection) {
        selection = null;
      } else if (tool !== 'select') {
        tool = 'select';
      }
    } else if (action.type === 'tool') {
      activateTool(action.tool);
    } else if (action.type === 'delete') {
      if (tool === 'crop' && edit.crop) {
        edit.crop = null;
        recordHistory();
      } else {
        deleteSelection();
      }
    } else if (action.type === 'nudge') {
      nudgeSelection(action.dx, action.dy);
    } else if (action.type === 'zoom') {
      if (action.mode === 'in') zoomBy(1.25);
      else if (action.mode === 'out') zoomBy(1 / 1.25);
      else if (action.mode === 'fit') fitToStage();
      else setActualSize();
    }
  }

  function handleKeyUp(event: KeyboardEvent) {
    if (event.code === 'Space') spaceDown = false;
  }

  function handleWheel(event: WheelEvent) {
    if (!event.ctrlKey && !event.metaKey) return;
    event.preventDefault();
    autoFit = false;
    const anchor = stagePointFromEvent(event);
    const factor = event.deltaY < 0 ? 1.15 : 1 / 1.15;
    viewport = zoomViewportAt(viewport, factor, anchor.x, anchor.y);
  }

  function handlePointerDown(event: PointerEvent) {
    if (processing || !width || !height) return;
    if ((event.target as HTMLElement | null)?.closest('.badge-editor')) return;
    if (editingBadge) commitBadgeEdit(true);
    if (inlineText) {
      if (textEditor && textEditor.contains(event.target as Node)) return;
      commitInlineText(true);
      return;
    }
    stage.focus();
    const sp = stagePointFromEvent(event);
    const imgPt = viewportToImage(sp, viewport);

    if (event.button === 1 || (spaceDown && event.button === 0)) {
      event.preventDefault();
      stage.setPointerCapture(event.pointerId);
      drag = {
        mode: 'pan',
        pointerId: event.pointerId,
        startClientX: event.clientX,
        startClientY: event.clientY,
        startViewport: { ...viewport },
      };
      return;
    }

    if (event.button !== 0) return;

    if (tool === 'crop') {
      stage.setPointerCapture(event.pointerId);
      const activeCrop = edit.crop ?? { x: 0, y: 0, width, height };
      const handle = hitTestHandle(sp, activeCrop, viewport, 10);
      if (handle) {
        drag = { mode: 'resize-crop', pointerId: event.pointerId, handle, startImg: imgPt, origRect: { ...activeCrop } };
        return;
      }
      if (edit.crop && hitTestRect(imgPt, edit.crop)) {
        drag = { mode: 'move-crop', pointerId: event.pointerId, startImg: imgPt, origRect: { ...edit.crop } };
        return;
      }
      drag = { mode: 'draw-crop', pointerId: event.pointerId, startImg: imgPt };
      return;
    }

    if (selectedObject?.kind === 'arrow') {
      const endpoint = hitTestArrowHandle(sp, selectedObject, viewport, 12);
      if (endpoint) {
        stage.setPointerCapture(event.pointerId);
        drag = {
          mode: 'drag-arrow-endpoint',
          pointerId: event.pointerId,
          objectId: selectedObject.id,
          endpoint,
          origObject: structuredClone($state.snapshot(selectedObject)),
        };
        return;
      }
    }

    if (selection && selectedRect && canResizeSelection) {
      const handle = hitTestHandle(sp, selectedRect, viewport, 10);
      if (handle) {
        stage.setPointerCapture(event.pointerId);
        drag = { mode: 'resize', pointerId: event.pointerId, target: selection, handle, startImg: imgPt, origRect: { ...selectedRect } };
        return;
      }
    }

    const hit = hitTestScene(imgPt, edit.objects, edit.masks, Math.max(8 / viewport.scale, 4));
    if (hit) {
      selection = hit;
      if (hit.type === 'object') {
        const orig = edit.objects.find(item => item.id === hit.id)!;
        stage.setPointerCapture(event.pointerId);
        if (orig.kind === 'arrow') {
          drag = {
            mode: 'move-arrow',
            pointerId: event.pointerId,
            objectId: orig.id,
            startImg: imgPt,
            origObject: structuredClone($state.snapshot(orig)),
          };
        } else {
          drag = {
            mode: 'move',
            pointerId: event.pointerId,
            target: hit,
            startImg: imgPt,
            origRect: { x: orig.x, y: orig.y, width: orig.width, height: orig.height },
          };
        }
        return;
      }
      const orig = edit.masks[hit.index];
      stage.setPointerCapture(event.pointerId);
      drag = {
        mode: 'move',
        pointerId: event.pointerId,
        target: hit,
        startImg: imgPt,
        origRect: { x: orig.x, y: orig.y, width: orig.width, height: orig.height },
      };
      return;
    }

    if (tool === 'select') {
      selection = null;
      return;
    }

    if (tool === 'badge') {
      const rect = badgeRectAt(imgPt, { width, height });
      const item: ImageObject = {
        id: `badge-${crypto.randomUUID()}`,
        kind: 'badge',
        number: nextBadgeNumber(edit.objects),
        ...rect,
      };
      edit.objects.push(item);
      selection = { type: 'object', id: item.id };
      stage.setPointerCapture(event.pointerId);
      drag = {
        mode: 'move',
        pointerId: event.pointerId,
        target: { type: 'object', id: item.id },
        startImg: imgPt,
        origRect: { ...rect },
      };
      return;
    }

    selection = null;
    if (tool === 'arrow') {
      draftArrow = null;
      stage.setPointerCapture(event.pointerId);
      drag = { mode: 'draw-arrow', pointerId: event.pointerId, startImg: clampPoint(imgPt, { width, height }) };
      return;
    }

    draftKind = tool;
    draftRect = null;
    stage.setPointerCapture(event.pointerId);
    drag = { mode: 'draw', pointerId: event.pointerId, kind: tool, startImg: imgPt };
  }

  function handlePointerMove(event: PointerEvent) {
    if (!drag || event.pointerId !== drag.pointerId) return;
    if (drag.mode === 'pan') {
      autoFit = false;
      viewport = panViewport(
        drag.startViewport,
        event.clientX - drag.startClientX,
        event.clientY - drag.startClientY,
      );
      return;
    }

    const sp = stagePointFromEvent(event);
    const imgPt = viewportToImage(sp, viewport);
    const bounds = { width, height };

    if (drag.mode === 'move') {
      updateTargetRect(drag.target, moveRect(drag.origRect, imgPt.x - drag.startImg.x, imgPt.y - drag.startImg.y, bounds));
    } else if (drag.mode === 'move-arrow') {
      const dx = imgPt.x - drag.startImg.x;
      const dy = imgPt.y - drag.startImg.y;
      if (Math.round(dx) === 0 && Math.round(dy) === 0) return;
      replaceObject(drag.objectId, moveArrow(drag.origObject, dx, dy, bounds));
    } else if (drag.mode === 'drag-arrow-endpoint') {
      replaceObject(drag.objectId, moveArrowEndpoint(drag.origObject, drag.endpoint, imgPt, bounds, event.shiftKey));
    } else if (drag.mode === 'resize') {
      updateTargetRect(drag.target, resizeRect(drag.origRect, drag.handle, imgPt.x - drag.startImg.x, imgPt.y - drag.startImg.y, bounds));
    } else if (drag.mode === 'draw') {
      draftRect = rectFromDrag(drag.startImg, imgPt, bounds, drag.kind === 'text' ? 6 : 2);
    } else if (drag.mode === 'draw-arrow') {
      const endImg = event.shiftKey ? snapPoint45(drag.startImg, imgPt, bounds) : clampPoint(imgPt, bounds);
      draftArrow = { from: drag.startImg, to: endImg };
    } else if (drag.mode === 'move-crop') {
      edit.crop = moveRect(drag.origRect, imgPt.x - drag.startImg.x, imgPt.y - drag.startImg.y, bounds);
    } else if (drag.mode === 'resize-crop') {
      edit.crop = resizeRect(drag.origRect, drag.handle, imgPt.x - drag.startImg.x, imgPt.y - drag.startImg.y, bounds);
    } else if (drag.mode === 'draw-crop') {
      const next = rectFromDrag(drag.startImg, imgPt, bounds);
      if (next) edit.crop = next;
    }
  }

  function finishPointer(event: PointerEvent) {
    if (!drag || event.pointerId !== drag.pointerId) return;
    if (stage.hasPointerCapture(event.pointerId)) stage.releasePointerCapture(event.pointerId);
    if (drag.mode === 'draw-arrow' && draftArrow) {
      const created = createFreePointArrow(
        `oggetto-${crypto.randomUUID()}`,
        draftArrow.from,
        draftArrow.to,
        { width, height },
      );
      if (created) {
        edit.objects.push(created);
        selection = { type: 'object', id: created.id };
      }
    } else if (drag.mode === 'draw' && drag.kind === 'text') {
      const startImg = drag.startImg;
      const dragged = draftRect;
      clearDrag();
      if (event.type === 'pointerup') {
        const sp = stagePointFromEvent(event);
        const imgPt = viewportToImage(sp, viewport);
        const initial = createInitialTextDraft(startImg, dragged ? imgPt : null, { width, height }, style);
        void openInlineText({
          editingId: null,
          anchor: { x: initial.rect.x, y: initial.rect.y },
          rect: initial.rect,
          fixedWidth: initial.fixedWidth,
          minHeight: initial.minHeight,
          text: '',
        });
      }
      return;
    } else if (drag.mode === 'draw' && draftRect) {
      const clamped = clampRect(draftRect, { width, height });
      if (drag.kind === 'rectangle') {
        const item: ImageObject = {
          id: `oggetto-${crypto.randomUUID()}`,
          kind: 'rectangle',
          ...clamped,
        };
        edit.objects.push(item);
        selection = { type: 'object', id: item.id };
      } else {
        edit.masks.push(clamped);
        selection = { type: 'mask', index: edit.masks.length - 1 };
      }
    }
    if (drag.mode !== 'pan') recordHistory();
    clearDrag();
  }

  function handleDoubleClick(event: MouseEvent) {
    if (processing || !width || !height || inlineText || tool === 'crop') return;
    if ((event.target as HTMLElement | null)?.closest('.badge-editor')) return;
    if (textEditor && textEditor.contains(event.target as Node)) return;
    const bounds = stage.getBoundingClientRect();
    const imgPt = viewportToImage({ x: event.clientX - bounds.left, y: event.clientY - bounds.top }, viewport);
    const tolerance = Math.max(8 / viewport.scale, 4);
    const hit = hitTestScene(imgPt, edit.objects, edit.masks, tolerance);
    if (!hit || hit.type !== 'object') return;
    const item = edit.objects.find(entry => entry.id === hit.id);
    if (!item) return;
    if (item.kind === 'badge' && hitTestBadge(imgPt, item, tolerance)) {
      event.preventDefault();
      void startBadgeEdit(item);
      return;
    }
    if (item.kind !== 'text') return;
    event.preventDefault();
    void openInlineText({
      editingId: item.id,
      anchor: { x: item.x, y: item.y },
      rect: { x: item.x, y: item.y, width: item.width, height: item.height },
      fixedWidth: null,
      minHeight: currentTextMetrics.minHeight,
      text: item.text ?? '',
    });
  }

  async function apply() {
    if (processing || !width || !height) return;
    if (editingBadge) commitBadgeEdit(true);
    if (inlineText) commitInlineText(false);
    processing = true;
    onbusy(true);
    error = '';
    const value = structuredClone($state.snapshot(edit));
    try {
      const rects = [...value.objects, ...value.masks, ...(value.crop ? [value.crop] : [])];
      const invalidRect = rects.some(
        r =>
          ![r.x, r.y, r.width, r.height].every(Number.isSafeInteger) ||
          r.x < 0 ||
          r.y < 0 ||
          r.width <= 0 ||
          r.height <= 0 ||
          r.x + r.width > width ||
          r.y + r.height > height,
      );
      const invalidText = value.objects.some(o => o.kind === 'text' && !o.text?.trim());
      const invalidBadge = value.objects.some(o => o.kind === 'badge' && !isValidBadgeNumber(o.number));
      const invalidArrow = value.objects.some(o => {
        if (o.from == null && o.to == null) return false;
        if (o.kind !== 'arrow' || !o.from || !o.to || o.direction !== undefined) return true;
        if (![o.from.x, o.from.y, o.to.x, o.to.y].every(Number.isSafeInteger)) return true;
        if (o.from.x < 0 || o.from.y < 0 || o.from.x > width || o.from.y > height) return true;
        if (o.to.x < 0 || o.to.y < 0 || o.to.x > width || o.to.y > height) return true;
        return o.from.x === o.to.x && o.from.y === o.to.y;
      });
      if (invalidRect || invalidText || invalidBadge || invalidArrow) {
        throw new Error('Coordinate intere entro l’originale, testo non vuoto e numeri badge positivi richiesti');
      }
      value.layer = null;
      if (value.objects.length) {
        const raster = document.createElement('canvas');
        raster.width = width;
        raster.height = height;
        drawAnnotations(raster.getContext('2d')!, width, height, value.objects);
        const blob = await new Promise<Blob>((resolve, reject) =>
          raster.toBlob(
            b => (b ? resolve(b) : reject(new Error('Raster annotazioni non disponibile'))),
            'image/png',
          ),
        );
        const bytes = new Uint8Array(await blob.arrayBuffer());
        value.layer = await invoke<string>('create_project_annotation_layer', {
          projectId: input.projectId,
          objects: value.objects,
          bytes: Array.from(bytes),
        });
      }
      if (alive) {
        onbusy(false);
        onapply({ type: 'editedimage', path: input.block.path, alt: input.block.alt, edit: value });
      }
    } catch (cause) {
      if (alive) error = String(cause);
    } finally {
      processing = false;
      onbusy(false);
    }
  }

  $effect(() => {
    const objects = $state.snapshot(edit.objects);
    const hiddenId = inlineText?.editingId ?? null;
    const preview =
      draftArrow && width && height
        ? createFreePointArrow('draft-arrow', draftArrow.from, draftArrow.to, { width, height }, 1)
        : null;
    if (canvas && width && height) {
      canvas.width = width;
      canvas.height = height;
      const visible = hiddenId ? objects.filter(item => item.id !== hiddenId) : objects;
      drawAnnotations(canvas.getContext('2d')!, width, height, preview ? [...visible, preview] : visible);
    }
  });

  $effect(() => {
    if (autoFit && width > 0 && height > 0 && stageSize.width > 0 && stageSize.height > 0) {
      viewport = fitViewport({ width, height }, stageSize, 24);
    }
  });

  onDestroy(() => {
    alive = false;
  });

  onMount(() => {
    dialog.showModal();
    const observer = new ResizeObserver(entries => {
      const entry = entries[0];
      if (!entry) return;
      stageSize = { width: entry.contentRect.width, height: entry.contentRect.height };
    });
    observer.observe(stage);
    const handleBlur = () => {
      spaceDown = false;
    };
    window.addEventListener('blur', handleBlur);
    void invoke<string>('project_image_source', { projectId: input.projectId, path: input.block.path })
      .then(value => {
        if (alive) source = value;
      })
      .catch(cause => {
        if (alive) error = String(cause);
      });
    return () => {
      observer.disconnect();
      window.removeEventListener('blur', handleBlur);
    };
  });
</script>

<dialog
  bind:this={dialog}
  class="image-editor-dialog"
  aria-label="Modifica immagine"
  oncancel={event => {
    event.preventDefault();
  }}
  onkeydown={handleKeyDown}
  onkeyup={handleKeyUp}
>
  <section class="image-editor-workspace" aria-label="Annotazioni immagine">
    <header class="editor-toolbar">
      <div class="toolbar-group" role="toolbar" aria-label="Strumenti immagine">
        <button type="button" disabled={processing || !width} aria-pressed={tool === 'select'} onclick={() => activateTool('select')}>Selezione (V)</button>
        <button type="button" disabled={processing || !width} aria-pressed={tool === 'arrow'} onclick={() => activateTool('arrow')}>Freccia (A)</button>
        <button type="button" disabled={processing || !width} aria-pressed={tool === 'rectangle'} onclick={() => activateTool('rectangle')}>Rettangolo (R)</button>
        <button type="button" disabled={processing || !width} aria-pressed={tool === 'text'} onclick={() => activateTool('text')}>Testo (T)</button>
        <button type="button" disabled={processing || !width} aria-pressed={tool === 'badge'} onclick={() => activateTool('badge')}>Badge (N)</button>
        <button type="button" disabled={processing || !width} aria-pressed={tool === 'crop'} onclick={() => activateTool('crop')}>Ritaglia (C)</button>
        <button type="button" disabled={processing || !width} aria-pressed={tool === 'mask'} onclick={() => activateTool('mask')}>Oscuramento (M)</button>
        {#if edit.crop}
          <button type="button" disabled={processing || !width} onclick={removeCrop}>Rimuovi ritaglio</button>
        {/if}
        {#if selection}
          <button type="button" disabled={processing || !width} onclick={deleteSelection}>Elimina selezione</button>
        {/if}
      </div>

      <div class="toolbar-group" role="group" aria-label="Cronologia immagine">
        <button type="button" disabled={processing || !width || !undoEnabled} onclick={undo}>Annulla (Ctrl+Z)</button>
        <button type="button" disabled={processing || !width || !redoEnabled} onclick={redo}>Ripeti (Ctrl+Y)</button>
      </div>

      <div class="toolbar-group" role="group" aria-label="Zoom immagine">
        <button type="button" disabled={processing || !width} aria-label="Riduci zoom" onclick={() => zoomBy(1 / 1.25)}>-</button>
        <span class="zoom-readout" data-testid="zoom-level">{zoomPercent}%</span>
        <button type="button" disabled={processing || !width} aria-label="Aumenta zoom" onclick={() => zoomBy(1.25)}>+</button>
        <button type="button" disabled={processing || !width} onclick={fitToStage}>Adatta</button>
        <button type="button" disabled={processing || !width} onclick={setActualSize}>100%</button>
      </div>

      <div class="toolbar-group toolbar-actions">
        <button type="button" disabled={processing} onclick={oncancel}>Annulla modifica immagine</button>
        <button type="button" class="primary-action" disabled={processing || !width} onclick={apply}>Applica immagine</button>
      </div>
    </header>

    {#if error}<p class="editor-alert" role="alert">{error}</p>{/if}
    {#if processing}<p class="editor-status" role="status">Composizione annotazioni…</p>{/if}

    <div
      bind:this={stage}
      class="editor-stage"
      class:panning={spaceDown || drag?.mode === 'pan'}
      class:drawing={tool === 'arrow' || tool === 'rectangle' || tool === 'badge' || tool === 'mask' || tool === 'crop'}
      class:text-tool={tool === 'text'}
      tabindex="-1"
      role="application"
      aria-label="Area di modifica immagine"
      onwheel={handleWheel}
      onpointerdown={handlePointerDown}
      onpointermove={handlePointerMove}
      onpointerup={finishPointer}
      onpointercancel={finishPointer}
      ondblclick={handleDoubleClick}
      onauxclick={event => { if (event.button === 1) event.preventDefault(); }}
    >
      {#if source}
        <div
          class="canvas-plane"
          style:width={`${width}px`}
          style:height={`${height}px`}
          style:transform={`translate(${viewport.offsetX}px, ${viewport.offsetY}px) scale(${viewport.scale})`}
        >
          <img
            src={source}
            alt="Originale privato per modifica"
            draggable="false"
            onload={event => {
              const image = event.currentTarget as HTMLImageElement;
              width = image.naturalWidth;
              height = image.naturalHeight;
            }}
            onerror={() => (error = 'Originale non decodificabile dal browser')}
          />
          <canvas bind:this={canvas} class="annotation-canvas"></canvas>
          {#each edit.masks as mask, index (index)}
            <div
              class="mask-rect"
              data-testid={`mask-${index}`}
              style:left={`${mask.x}px`}
              style:top={`${mask.y}px`}
              style:width={`${mask.width}px`}
              style:height={`${mask.height}px`}
            ></div>
          {/each}
          {#if draftRect && draftKind}
            <div
              class={draftKind === 'mask' ? 'draft-mask' : draftKind === 'text' ? 'draft-text' : 'draft-rectangle'}
              style:left={`${draftRect.x}px`}
              style:top={`${draftRect.y}px`}
              style:width={`${draftRect.width}px`}
              style:height={`${draftRect.height}px`}
            ></div>
          {/if}
        </div>
      {/if}

      {#if width > 0 && height > 0 && edit.crop}
        {@const imgBox = screenBox({ x: 0, y: 0, width, height })}
        {@const cropBox = screenBox(edit.crop)}
        <div class="crop-shade" data-testid="crop-shade-top" style:left={`${imgBox.left}px`} style:top={`${imgBox.top}px`} style:width={`${imgBox.width}px`} style:height={`${Math.max(0, cropBox.top - imgBox.top)}px`}></div>
        <div class="crop-shade" data-testid="crop-shade-bottom" style:left={`${imgBox.left}px`} style:top={`${cropBox.top + cropBox.height}px`} style:width={`${imgBox.width}px`} style:height={`${Math.max(0, imgBox.top + imgBox.height - (cropBox.top + cropBox.height))}px`}></div>
        <div class="crop-shade" data-testid="crop-shade-left" style:left={`${imgBox.left}px`} style:top={`${cropBox.top}px`} style:width={`${Math.max(0, cropBox.left - imgBox.left)}px`} style:height={`${cropBox.height}px`}></div>
        <div class="crop-shade" data-testid="crop-shade-right" style:left={`${cropBox.left + cropBox.width}px`} style:top={`${cropBox.top}px`} style:width={`${Math.max(0, imgBox.left + imgBox.width - (cropBox.left + cropBox.width))}px`} style:height={`${cropBox.height}px`}></div>
        <div
          class="crop-frame"
          data-testid="crop-frame"
          style:left={`${cropBox.left}px`}
          style:top={`${cropBox.top}px`}
          style:width={`${cropBox.width}px`}
          style:height={`${cropBox.height}px`}
        ></div>
      {/if}
      {#if width > 0 && height > 0 && tool === 'crop'}
        {@const handleRect = edit.crop ?? { x: 0, y: 0, width, height }}
        {#each screenHandles(handleRect) as handle (handle.id)}
          <div
            class="resize-handle crop-handle"
            data-crop-handle={handle.id}
            style:left={`${handle.left}px`}
            style:top={`${handle.top}px`}
          ></div>
        {/each}
      {/if}

      {#if width > 0 && height > 0 && selectedArrowEndpoints && tool !== 'crop' && !inlineText}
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
      {/if}

      {#if width > 0 && height > 0 && selectedRect && tool !== 'crop' && !inlineText}
        {@const selBox = screenBox(selectedRect)}
        <div
          class="selection-box"
          data-testid="selection-box"
          style:left={`${selBox.left}px`}
          style:top={`${selBox.top}px`}
          style:width={`${selBox.width}px`}
          style:height={`${selBox.height}px`}
        ></div>
        {#if canResizeSelection}
          {#each screenHandles(selectedRect) as handle (handle.id)}
            <div
              class="resize-handle"
              data-handle={handle.id}
              style:left={`${handle.left}px`}
              style:top={`${handle.top}px`}
            ></div>
          {/each}
        {/if}
      {/if}

      {#if width > 0 && height > 0 && editingBadge}
        {@const badge = edit.objects.find(item => item.id === editingBadge?.id)}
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

      {#if width > 0 && height > 0 && inlineText}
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
          onblur={() => commitInlineText(false)}
        ></textarea>
      {/if}
    </div>

    <footer class="editor-footer">
      <span>{width} × {height} px</span>
      <span>Annotazioni: {edit.objects.length} · Oscuramenti: {edit.masks.length}{edit.crop ? ` · Ritaglio: ${edit.crop.width}×${edit.crop.height}` : ''}</span>
      <span>Ctrl+Z/Y: annulla/ripeti · Ctrl+D: duplica · Spazio+trascina: pan · Ctrl+rotellina: zoom · Ctrl+Invio: applica</span>
    </footer>
  </section>
</dialog>

<style>
  .image-editor-dialog {
    width: min(96vw, calc(100vw - 1.5rem));
    height: min(94vh, calc(100vh - 1.5rem));
    max-width: none;
    max-height: none;
    padding: 0;
    border: 1px solid var(--border, #3a3f4b);
    border-radius: 10px;
    overflow: hidden;
    background: var(--surface, #1d2026);
    color: var(--text, #f1f3f5);
  }
  .image-editor-dialog::backdrop {
    background: rgba(10, 12, 16, 0.72);
  }
  .image-editor-workspace {
    display: flex;
    flex-direction: column;
    width: 100%;
    height: 100%;
    min-height: 0;
  }
  .editor-toolbar {
    display: flex;
    flex-wrap: wrap;
    align-items: center;
    justify-content: space-between;
    gap: 0.35rem;
    padding: 0.45rem 0.65rem;
    border-bottom: 1px solid rgba(128, 136, 152, 0.3);
    background: var(--surface, #f5f6f8);
    flex: 0 0 auto;
  }
  .toolbar-group {
    display: flex;
    flex-wrap: wrap;
    align-items: center;
    gap: 0.25rem;
  }
  .editor-toolbar button {
    padding: 0.28rem 0.52rem;
    border-radius: 6px;
    border: 1px solid rgba(128, 136, 152, 0.45);
    cursor: pointer;
    font: inherit;
    font-size: 0.84rem;
    white-space: nowrap;
  }
  .editor-toolbar button[aria-pressed='true'] {
    background: #e02020;
    border-color: #b81818;
    color: #ffffff;
    font-weight: 600;
  }
  .editor-toolbar button.primary-action {
    background: #176599;
    border-color: #124f78;
    color: #ffffff;
    font-weight: 600;
  }
  .editor-toolbar button:disabled {
    opacity: 0.55;
    cursor: not-allowed;
  }
  .zoom-readout {
    min-width: 3.4rem;
    text-align: center;
    font-variant-numeric: tabular-nums;
    font-size: 0.9rem;
  }
  .editor-alert {
    margin: 0;
    padding: 0.45rem 0.75rem;
    background: #7f1d1d;
    color: #ffffff;
    font-size: 0.9rem;
  }
  .editor-status {
    margin: 0;
    padding: 0.4rem 0.75rem;
    background: rgba(23, 101, 153, 0.16);
    font-size: 0.9rem;
  }
  .editor-stage {
    position: relative;
    flex: 1 1 auto;
    min-height: 0;
    overflow: hidden;
    user-select: none;
    touch-action: none;
    background-color: #20242c;
    background-image:
      linear-gradient(45deg, #272c36 25%, transparent 25%),
      linear-gradient(-45deg, #272c36 25%, transparent 25%),
      linear-gradient(45deg, transparent 75%, #272c36 75%),
      linear-gradient(-45deg, transparent 75%, #272c36 75%);
    background-size: 20px 20px;
    background-position: 0 0, 0 10px, 10px -10px, -10px 0;
    outline: none;
  }
  .editor-stage.drawing {
    cursor: crosshair;
  }
  .editor-stage.text-tool {
    cursor: text;
  }
  .editor-stage.panning {
    cursor: grab;
  }
  .canvas-plane {
    position: absolute;
    left: 0;
    top: 0;
    transform-origin: 0 0;
    pointer-events: none;
    box-shadow: 0 8px 32px rgba(0, 0, 0, 0.45);
  }
  .canvas-plane img {
    display: block;
    width: 100%;
    height: 100%;
    pointer-events: none;
  }
  .annotation-canvas {
    position: absolute;
    inset: 0;
    width: 100%;
    height: 100%;
    pointer-events: none;
  }
  .mask-rect,
  .draft-mask {
    position: absolute;
    background: #000000;
    pointer-events: none;
  }
  .draft-rectangle {
    position: absolute;
    border: 3px solid #e02020;
    box-shadow: 0 0 0 1px #ffffff;
    border-radius: 4px;
    box-sizing: border-box;
    pointer-events: none;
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
  .crop-shade {
    position: absolute;
    background: rgba(0, 0, 0, 0.52);
    pointer-events: none;
  }
  .crop-frame {
    position: absolute;
    border: 2px dashed #ffffff;
    box-shadow: 0 0 0 1px rgba(0, 0, 0, 0.7);
    box-sizing: border-box;
    pointer-events: none;
  }
  .selection-box {
    position: absolute;
    border: 1.5px solid #2563eb;
    box-shadow: 0 0 0 1px rgba(255, 255, 255, 0.85);
    box-sizing: border-box;
    pointer-events: none;
  }
  .resize-handle {
    position: absolute;
    width: 10px;
    height: 10px;
    margin-left: -5px;
    margin-top: -5px;
    background: #ffffff;
    border: 2px solid #2563eb;
    border-radius: 2px;
    box-sizing: border-box;
    pointer-events: none;
  }
  .crop-handle {
    border-color: #e02020;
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
    border: 2.5px solid #2563eb;
  }
  .arrow-handle-to {
    background: #e02020;
    border: 2.5px solid #ffffff;
  }
  .editor-footer {
    display: flex;
    flex-wrap: wrap;
    align-items: center;
    justify-content: space-between;
    gap: 0.75rem;
    padding: 0.4rem 0.75rem;
    border-top: 1px solid rgba(128, 136, 152, 0.3);
    background: var(--surface, #f5f6f8);
    font-size: 0.82rem;
    opacity: 0.9;
    flex: 0 0 auto;
  }
</style>
