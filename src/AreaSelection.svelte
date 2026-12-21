<script lang="ts">
  import { invoke } from '@tauri-apps/api/core';
  import { selectionArea } from './area-selection';
  import type { Area } from './area-selection';
  import type { Point } from './annotations';

  const params = new URLSearchParams(location.search);
  const monitor = { width: Number(params.get('width')), height: Number(params.get('height')) };
  let start = $state<Point | null>(null);
  let end = $state<Point | null>(null);
  let busy = $state(false);
  let error = $state('');
  const point = (event: PointerEvent) => ({ x: event.clientX, y: event.clientY });

  async function finish(area: Area | null) {
    if (busy) return;
    busy = true;
    try { await invoke('finish_area_selection', { area }); }
    catch (cause) { error = String(cause); busy = false; }
  }

  function down(event: PointerEvent) {
    if (busy || event.button !== 0) return;
    start = end = point(event);
    (event.currentTarget as SVGSVGElement).setPointerCapture(event.pointerId);
  }

  function up(event: PointerEvent) {
    if (!start || busy) return;
    const area = selectionArea(start, point(event), { width: window.innerWidth, height: window.innerHeight }, monitor, params.get('screenshot') !== 'true');
    start = end = null;
    if (area) void finish(area);
  }
</script>

<svelte:window onkeydown={event => { if (event.key === 'Escape') { event.preventDefault(); void finish(null); } }} />

<svg class="area-selection" width="100%" height="100%" role="img" aria-label="Trascina per selezionare l’area; Esc annulla"
  onpointerdown={down} onpointermove={event => { if (start) end = point(event); }} onpointerup={up} onpointercancel={() => { start = end = null; }}>
  <defs>
    <mask id="selection-mask">
      <rect width="100%" height="100%" fill="white" />
      {#if start && end}<rect x={Math.min(start.x, end.x)} y={Math.min(start.y, end.y)} width={Math.abs(end.x - start.x)} height={Math.abs(end.y - start.y)} fill="black" />{/if}
    </mask>
  </defs>
  <rect width="100%" height="100%" fill="black" fill-opacity="0.4" mask="url(#selection-mask)" />
  {#if start && end}
    <rect x={Math.min(start.x, end.x)} y={Math.min(start.y, end.y)} width={Math.abs(end.x - start.x)} height={Math.abs(end.y - start.y)} fill="transparent" stroke="white" stroke-width="2" />
  {/if}
</svg>
<div class="instructions">
  <span>Click e trascina per selezionare l’area. Rilascia per confermare. Esc annulla.</span>
  <button disabled={busy} onclick={() => finish(null)}>Annulla</button>
  {#if error}<p role="alert">{error}</p>{/if}
</div>

<style>
  :global(html:has(.area-selection)), :global(body:has(.area-selection)), :global(#app:has(.area-selection)) { margin: 0; width: 100%; height: 100%; background: transparent !important; overflow: hidden; }
  svg { position: fixed; inset: 0; cursor: crosshair; touch-action: none; user-select: none; }
  .instructions {
    position: fixed;
    top: var(--space-4);
    left: 50%;
    transform: translateX(-50%);
    display: flex;
    flex-wrap: wrap;
    align-items: center;
    gap: var(--space-3);
    background: #172b4d;
    color: white;
    padding: var(--space-2) var(--space-4);
    border-radius: var(--radius);
    font: 0.95rem/1.4 system-ui, sans-serif;
  }
  button { font-size: var(--control-compact-size); padding: var(--control-compact-pad); }
  p { margin: 0; flex-basis: 100%; }
</style>
