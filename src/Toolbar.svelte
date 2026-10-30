<script lang="ts">
  import { onMount } from 'svelte';
  import { invoke } from '@tauri-apps/api/core';
  import { listen } from '@tauri-apps/api/event';
  import Recording from './Recording.svelte';

  let enabled = $state(false);
  let tool = $state('rectangle');
  let text = $state('');
  let busy = $state(false);
  let error = $state('');

  async function input(value: boolean) {
    busy = true;
    error = '';
    try { await invoke('set_annotation_input', { enabled: value }); enabled = value; }
    catch (cause) { error = String(cause); }
    finally { busy = false; }
  }

  async function action(value: string) {
    busy = true;
    error = '';
    try {
      if (value === 'text' && !text.trim()) throw new Error('Scrivere un testo prima di posizionarlo.');
      await invoke('annotation_action', { action: value, text: value === 'text' ? text : null });
      if (value !== 'clear') {
        tool = value;
        await invoke('set_annotation_input', { enabled: true });
        enabled = true;
      }
    } catch (cause) { error = String(cause); }
    finally { busy = false; }
  }

  onMount(() => {
    let disposed = false;
    let stop: (() => void) | undefined;
    void listen<boolean>('annotation-input', event => { enabled = event.payload; })
      .then(unlisten => { if (disposed) unlisten(); else stop = unlisten; })
      .catch(cause => { error = String(cause); });
    return () => { disposed = true; stop?.(); };
  });
</script>

<svelte:window onkeydown={event => {
  if (event.key === 'Escape') { event.preventDefault(); void input(false); }
}} />

<main>
  <Recording compact />
  <div role="group" aria-label="Annotazioni in diretta">
    <button disabled={busy} aria-pressed={enabled} onclick={() => input(!enabled)}>{enabled ? 'Torna all’applicazione (Esc)' : 'Attiva annotazioni'}</button>
    <button disabled={busy} aria-pressed={enabled && tool === 'rectangle'} onclick={() => action('rectangle')}>Rettangolo</button>
    <button disabled={busy} aria-pressed={enabled && tool === 'arrow'} onclick={() => action('arrow')}>Freccia</button>
    <button disabled={busy} aria-pressed={enabled && tool === 'delete'} onclick={() => action('delete')}>Cancella un’annotazione</button>
    <button disabled={busy} onclick={() => action('clear')}>Cancella tutte</button>
  </div>
  <div class="text">
    <label>Testo <input bind:value={text} maxlength="500" placeholder="Testo da posizionare" /></label>
    <button disabled={busy || !text.trim()} aria-pressed={enabled && tool === 'text'} onclick={() => action('text')}>Posiziona testo</button>
  </div>
  <p>{enabled ? 'Disegna con il mouse; cancella facendo clic su un’annotazione. Esc restituisce l’input all’applicazione.' : 'Input all’applicazione. Le annotazioni restano visibili nel filmato.'}</p>
  <p>Per concludere usa «Termina e salva»; la X non arresta la registrazione.</p>
  {#if error}<p role="alert">{error}</p>{/if}
</main>

<style>
  main { padding: .7rem; min-height: 100vh; box-sizing: border-box; background: var(--page); font: 14px system-ui, sans-serif; color: var(--text); }
  [role='group'], .text { display: flex; flex-wrap: wrap; gap: .35rem; margin-top: .5rem; align-items: center; }
  button, input { font: inherit; padding: .35rem .5rem; }
  button { cursor: pointer; }
  button[aria-pressed='true'] { background: #172b4d; color: white; }
  p { margin: .4rem 0; }
  [role='alert'] { color: var(--error); overflow-wrap: anywhere; }
</style>
