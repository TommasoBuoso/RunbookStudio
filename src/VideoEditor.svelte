<script lang="ts">
  import { invoke } from '@tauri-apps/api/core';
  import type { VideoBlock } from './projects';
  let { block, projectId, disabled = false, ontrim }: { block: VideoBlock; projectId: string; disabled?: boolean; ontrim: (start: number, end: number) => void } = $props();
  let source = $state('');
  let duration = $state(0);
  let start = $state(0);
  let end = $state(0);
  let error = $state('');
  let loading = $state(true);
  // Autosave replaces block objects; only a changed media identity/range should reset the controls.
  const mediaPath = $derived(block.path);
  const mediaProject = $derived(projectId);
  const mediaStart = $derived(block.type === 'editedvideo' ? block.start_ms : 0);
  const mediaEnd = $derived(block.type === 'editedvideo' ? block.end_ms : null);
  $effect(() => {
    const path = mediaPath;
    const id = mediaProject;
    const from = mediaStart;
    const to = mediaEnd;
    let current = true;
    loading = true;
    source = ''; duration = 0; start = 0; end = 0;
    void (async () => {
      const info = await invoke<{ duration_ms: number }>('project_video_info', { projectId: id, path });
      if (!current) return;
      duration = info.duration_ms / 1000; start = from / 1000; end = (to ?? info.duration_ms) / 1000;
      const url = await invoke<string>('project_video_source', { projectId: id, path });
      if (current) { source = url; error = ''; }
    })().catch(cause => { if (current) error = String(cause); })
      .finally(() => { if (current) loading = false; });
    return () => { current = false; };
  });
</script>

{#if source}
  <video controls preload="metadata" src={source} aria-label={block.alt || 'Video senza descrizione'} onerror={() => error = 'Riproduzione non disponibile in questo browser o media non decodificabile'}>
    <track kind="captions" />
    {block.alt}
  </video>
{/if}
{#if error}<p role="alert">{error}</p>{/if}
<p>Taglio non distruttivo: tempi riferiti all’originale ({duration} secondi), conservato nel progetto. La pubblicazione include soltanto il video selezionato.</p>
<label>Inizio video (secondi) <input type="number" min="0" max={duration} step="0.001" bind:value={start} /></label>
<label>Fine video (secondi) <input type="number" min="0" max={duration} step="0.001" bind:value={end} /></label>
<p>Intervallo selezionato: {block.type === 'editedvideo' ? `${block.start_ms / 1000}–${block.end_ms / 1000}` : 'intero originale'} secondi</p>
<button disabled={disabled || loading || !Number.isFinite(start) || !Number.isFinite(end) || start < 0 || end <= start || end > duration}
  onclick={() => ontrim(Math.round(start * 1000), Math.round(end * 1000))}>Applica taglio</button>

<style>
  video { width: 100%; max-height: 24rem; }
  label { display: grid; margin: .5rem 0; }
  input, button { font: inherit; padding: .5rem; }
</style>
