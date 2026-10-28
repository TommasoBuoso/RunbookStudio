<script lang="ts">
  import { onMount } from 'svelte';
  import { invoke } from '@tauri-apps/api/core';
  import type { Area } from './area-selection';

  let { compact = false }: { compact?: boolean } = $props();
  type Monitor = { id: string; name: string; x: number; y: number; width: number; height: number; scale_factor: number };
  type Status = { phase: 'idle' | 'recording' | 'paused' | 'failed' | 'finished'; elapsed_ms: number; path: string | null; error: string | null };
  let monitors = $state<Monitor[]>([]);
  let monitorId = $state('');
  let identifying = $state(false);
  let selected = $derived(monitors.find(monitor => monitor.id === monitorId));
  let areaEnabled = $state(false);
  let x = $state(0);
  let y = $state(0);
  let width = $state(640);
  let height = $state(480);
  let microphone = $state(false);
  let status = $state<Status>({ phase: 'idle', elapsed_ms: 0, path: null, error: null });
  let loaded = $state(false);
  let busy = $state(false);
  let error = $state('');
  let pollError = $state('');
  let notice = $state('');
  let startSeconds = $state(0);
  let endSeconds = $state(0);
  let active = $derived(status.phase === 'recording' || status.phase === 'paused');
  const phaseLabel = { idle: 'Pronto', recording: 'Registrazione', paused: 'In pausa', failed: 'Non riuscita', finished: 'Completata' };

  async function refresh() {
    const next = await invoke<Status>('recording_status');
    if (next.phase === 'finished' && (status.phase !== 'finished' || next.path !== status.path)) {
      startSeconds = 0;
      endSeconds = next.elapsed_ms / 1000;
    }
    status = next;
    pollError = '';
    loaded = true;
  }

  async function command(name: string, args?: Record<string, unknown>) {
    busy = true;
    error = notice = '';
    try {
      await invoke(name, args);
      await refresh();
      if (name === 'trim_recording') notice = 'Taglio completato; originale conservato dal registratore.';
    } catch (cause) { error = String(cause); }
    finally { busy = false; }
  }

  async function start() {
    if (!selected) { error = 'Selezionare un monitor disponibile.'; return; }
    if (areaEnabled && (![x, y, width, height].every(Number.isInteger) || x < 0 || y < 0 || width <= 0 || height <= 0 || width % 2 !== 0 || height % 2 !== 0 || x + width > selected.width || y + height > selected.height)) {
      error = 'L’area deve essere all’interno del monitor, con coordinate intere e larghezza e altezza positive e pari (H.264).';
      return;
    }
    await command('start_recording', { monitorId, area: areaEnabled ? { x, y, width, height } : null, microphone });
    identifying = false;
  }

  async function selectArea() {
    if (!selected) return;
    busy = true;
    error = '';
    try {
      if (identifying) {
        await invoke('identify_monitors', { visible: false, monitorIds: monitors.map(monitor => monitor.id) });
        identifying = false;
      }
      const area = await invoke<Area | null>('select_recording_area', { monitorId });
      if (area) { ({ x, y, width, height } = area); areaEnabled = true; }
    } catch (cause) { error = String(cause); }
    finally { busy = false; }
  }

  async function identify() {
    busy = true;
    error = '';
    try {
      await invoke('identify_monitors', { visible: !identifying, monitorIds: monitors.map(monitor => monitor.id) });
      identifying = !identifying;
    } catch (cause) { identifying = false; error = String(cause); }
    finally { busy = false; }
  }

  async function trim() {
    if (!Number.isFinite(startSeconds) || !Number.isFinite(endSeconds) || startSeconds < 0 || endSeconds <= startSeconds || endSeconds * 1000 > status.elapsed_ms) {
      error = 'Indicare inizio e fine validi entro la durata del filmato.';
      return;
    }
    await command('trim_recording', { startMs: Math.round(startSeconds * 1000), endMs: Math.round(endSeconds * 1000) });
  }

  onMount(() => {
    let disposed = false;
    let timer: ReturnType<typeof setTimeout>;
    async function poll() {
      if (!busy) {
        try { await refresh(); }
        catch (cause) { pollError = `Stato registratore non disponibile: ${String(cause)}`; }
      }
      if (!disposed) timer = setTimeout(poll, 500);
    }
    if (!compact) {
      void invoke<Monitor[]>('list_monitors').then(result => {
        if (disposed) return;
        monitors = result;
        monitorId = result[0]?.id ?? '';
        if (result[0]) { width = result[0].width; height = result[0].height; }
      }).catch(cause => { error = `Monitor non disponibili: ${String(cause)}`; });
    }
    void poll();
    return () => { disposed = true; clearTimeout(timer); };
  });
</script>

<section aria-label="Registrazione schermo" class:compact>
  {#if !compact}
    <h2>Registrazione Windows / RDP</h2>
    <p>Registra ciò che appare sul monitor, incluse notifiche e finestre sovrapposte. Non aggira protezioni di cattura. Annotazioni incorporate nel video, non modificabili dopo il salvataggio.</p>
    <fieldset disabled={busy || active || !loaded}>
      <legend>Sorgente</legend>
      <label>Monitor
        <select bind:value={monitorId} onchange={() => { const monitor = monitors.find(item => item.id === monitorId); if (monitor) { x = y = 0; width = monitor.width; height = monitor.height; } }}>
          {#each monitors as monitor, index}<option value={monitor.id}>Monitor {index + 1} · {monitor.width}×{monitor.height} · scala {monitor.scale_factor}</option>{/each}
        </select>
      </label>
      <button disabled={!monitors.length} aria-pressed={identifying} onclick={identify}>{identifying ? 'Nascondi numeri' : 'Identifica monitor'}</button>
      {#if identifying}<p role="status">Scegli il monitor con il numero corrispondente. I numeri scompaiono all’avvio della registrazione.</p>{/if}
      {#if selected}<p>Origine desktop fisica: {selected.x}, {selected.y}. Area relativa al monitor, non coordinate CSS.</p>{/if}
      <label><input type="checkbox" bind:checked={areaEnabled} onchange={event => { if (event.currentTarget.checked) void selectArea(); }} /> Registra soltanto un’area</label>
      {#if areaEnabled}
        <button disabled={!selected} onclick={selectArea}>Seleziona area con il mouse</button>
        <p role="status">Area: {width}×{height} px · posizione {x}, {y}</p>
        <details>
          <summary>Regolazione precisa / selezione da tastiera</summary>
          <div class="area">
          <label>X (px fisici)<input type="number" min="0" step="1" bind:value={x} /></label>
          <label>Y (px fisici)<input type="number" min="0" step="1" bind:value={y} /></label>
          <label>Larghezza (px fisici)<input type="number" min="1" step="1" bind:value={width} /></label>
          <label>Altezza (px fisici)<input type="number" min="1" step="1" bind:value={height} /></label>
          </div>
        </details>
      {/if}
      <label><input type="checkbox" bind:checked={microphone} /> Microfono (facoltativo; niente audio di sistema)</label>
      <button disabled={!selected} onclick={start}>Avvia registrazione</button>
    </fieldset>
  {/if}
  <div class="controls">
    <span role="status">{phaseLabel[status.phase]} · {(status.elapsed_ms / 1000).toFixed(1)} s</span>
    {#if status.phase === 'recording'}<button disabled={busy} onclick={() => command('pause_recording')}>Pausa</button>{/if}
    {#if status.phase === 'paused'}<button disabled={busy} onclick={() => command('resume_recording')}>Riprendi</button>{/if}
    {#if active || status.phase === 'failed'}<button disabled={busy} onclick={() => command('stop_recording')}>Termina e salva</button>{/if}
    {#if busy}<span role="status">Operazione in corso…</span>{/if}
  </div>
  {#if error || status.error || pollError}<p role="alert">{error || status.error || pollError}</p>{/if}
  {#if !compact && status.path}
    <p>File gestito dal registratore: <code>{status.path}</code></p>
    {#if status.phase === 'finished'}
      <fieldset disabled={busy}>
        <legend>Taglia soltanto inizio e fine (originale conservato)</legend>
        <label>Inizio da conservare (secondi)<input type="number" min="0" step="0.001" bind:value={startSeconds} /></label>
        <label>Fine da conservare (secondi)<input type="number" min="0" step="0.001" bind:value={endSeconds} /></label>
        <button onclick={trim}>Salva taglio</button>
      </fieldset>
    {/if}
  {/if}
  {#if notice}<p role="status">{notice}</p>{/if}
</section>

<style>
  section { font: 16px system-ui, sans-serif; color: #172b4d; }
  fieldset { margin: 1rem 0; display: grid; gap: .7rem; }
  label { display: flex; gap: .5rem; align-items: center; flex-wrap: wrap; }
  input, select, button { font: inherit; }
  input[type='number'] { width: 8rem; }
  button { padding: .45rem .7rem; cursor: pointer; }
  .area, .controls { display: flex; flex-wrap: wrap; gap: .7rem; align-items: center; }
  [role='alert'] { color: #a00000; overflow-wrap: anywhere; }
  code { overflow-wrap: anywhere; }
  .compact p { margin: .3rem 0; }
</style>
