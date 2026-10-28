<script lang="ts">
  import { onMount } from 'svelte';
  import { invoke } from '@tauri-apps/api/core';
  import { listen } from '@tauri-apps/api/event';
  import { Annotations, physicalPoint } from './annotations';
  import type { Annotation, AnnotationKind, Point } from './annotations';

  const annotations = new Annotations();
  let items = $state<Annotation[]>([]);
  let enabled = $state(false);
  let tool = $state<AnnotationKind | 'delete'>('rectangle');
  let text = $state('');
  let start = $state<Point | null>(null);
  let end = $state<Point | null>(null);
  let error = $state('');
  let scale = $state(window.devicePixelRatio);
  const refresh = () => { items = [...annotations.items]; };
  const point = (event: PointerEvent) => physicalPoint({ x: event.clientX, y: event.clientY }, window.devicePixelRatio);

  async function returnToApplication() {
    try { await invoke('set_annotation_input', { enabled: false }); }
    catch (cause) { error = String(cause); }
  }

  function down(event: PointerEvent) {
    if (!enabled || event.button !== 0) return;
    error = '';
    scale = window.devicePixelRatio;
    const target = event.target as Element;
    if (tool === 'delete') {
      const id = target.closest('[data-annotation-id]')?.getAttribute('data-annotation-id');
      if (id) { annotations.delete(Number(id)); refresh(); }
      return;
    }
    start = point(event);
    end = start;
    (event.currentTarget as SVGSVGElement).setPointerCapture(event.pointerId);
  }

  function up(event: PointerEvent) {
    if (!start || !enabled || tool === 'delete') return;
    const finish = point(event);
    try {
      annotations.add(tool, start, finish, text);
      refresh();
    } catch (cause) { error = String(cause); }
    start = end = null;
  }

  onMount(() => {
    let disposed = false;
    const stops: (() => void)[] = [];
    async function subscribe() {
      let ready = true;
      for (const pending of [
        listen<boolean>('annotation-input', event => {
          enabled = event.payload;
          annotations.setInput(enabled);
          start = end = null;
        }),
        listen<[string, string | null]>('annotation-action', event => {
          const [action, value] = event.payload;
          if (action === 'clear') { annotations.clear(); refresh(); }
          else if (['rectangle', 'arrow', 'text', 'delete'].includes(action)) {
            tool = action as typeof tool;
            text = value ?? '';
            start = end = null;
          }
        }),
      ]) {
        try {
          const stop = await pending;
          if (disposed) stop(); else stops.push(stop);
        } catch (cause) { ready = false; error = String(cause); }
      }
      if (ready && !disposed) {
        try { await invoke('annotation_overlay_ready'); }
        catch (cause) { error = String(cause); }
      }
    }
    void subscribe();
    return () => { disposed = true; stops.forEach(stop => stop()); };
  });
</script>

<svelte:window onkeydown={event => {
  if (event.key === 'Escape') { event.preventDefault(); void returnToApplication(); }
}} />

<!-- The native window alone handles click-through; a transparent DOM background is not sufficient. -->
<svg class="overlay-surface" class:editing={enabled} aria-label="Annotazioni sul monitor; Esc torna all’applicazione" role="img"
  width="100%" height="100%" onpointerdown={down} onpointermove={event => { if (start) end = point(event); }}
  onpointerup={up} onpointercancel={() => { start = end = null; }}>
  <defs><marker id="arrowhead" markerWidth="10" markerHeight="8" refX="9" refY="4" orient="auto"><path d="M0,0 L10,4 L0,8 Z" fill="#ff3030" /></marker></defs>
  <g transform={`scale(${1 / scale})`} fill="none" stroke="#ff3030" stroke-width={3 * scale}>
    {#each items as item (item.id)}
      <g data-annotation-id={item.id} style:pointer-events={tool === 'delete' ? 'all' : 'none'}>
        {#if item.kind === 'rectangle'}
          <rect x={Math.min(item.from.x, item.to.x)} y={Math.min(item.from.y, item.to.y)} width={Math.abs(item.to.x - item.from.x)} height={Math.abs(item.to.y - item.from.y)} />
        {:else if item.kind === 'arrow'}
          <line x1={item.from.x} y1={item.from.y} x2={item.to.x} y2={item.to.y} marker-end="url(#arrowhead)" />
        {:else}
          <text x={item.from.x} y={item.from.y} font-size={24 * scale} fill="#ff3030" stroke="none" dominant-baseline="hanging">{item.text}</text>
        {/if}
      </g>
    {/each}
    {#if start && end && tool === 'rectangle'}
      <rect x={Math.min(start.x, end.x)} y={Math.min(start.y, end.y)} width={Math.abs(end.x - start.x)} height={Math.abs(end.y - start.y)} stroke-dasharray="8 4" />
    {:else if start && end && tool === 'arrow'}
      <line x1={start.x} y1={start.y} x2={end.x} y2={end.y} marker-end="url(#arrowhead)" />
    {/if}
  </g>
</svg>
{#if error}<p role="alert">{error} — Esc per tornare all’applicazione.</p>{/if}

<style>
  :global(html:has(.overlay-surface)), :global(body:has(.overlay-surface)), :global(#app:has(.overlay-surface)) { margin: 0; width: 100%; height: 100%; background: transparent !important; overflow: hidden; }
  svg { position: fixed; inset: 0; touch-action: none; }
  .editing { cursor: crosshair; }
  p { position: fixed; left: 1rem; bottom: 1rem; background: white; color: #a00000; padding: .5rem; font: 16px system-ui; }
</style>
