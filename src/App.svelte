<script lang="ts">
  import { invoke } from '@tauri-apps/api/core';

  let busy = $state(false);
  let published = $state('');
  let error = $state('');

  async function publishSample() {
    busy = true;
    published = '';
    error = '';
    try {
      published = await invoke<string>('publish_sample');
    } catch (cause) {
      error = String(cause);
    } finally {
      busy = false;
    }
  }
</script>

<main>
  <h1>RunbookStudio</h1>
  <h2>Pubblicazione campione · ticket #2</h2>
  <p>Pubblica una fixture verificata in una nuova cartella locale. Nessun editor, nessuna operazione su sistemi aziendali.</p>
  <p>Autore, verificatore e responsabile della manutenzione sono attribuzioni dichiarative di esempio, non attestazioni di prove hardware.</p>
  <button disabled={busy} onclick={publishSample}>
    {busy ? 'Pubblicazione in corso…' : 'Pubblica guida campione'}
  </button>
  {#if error}
    <p role="alert">Pubblicazione non riuscita: {error}</p>
  {/if}
  {#if published}
    <div role="status">
      <p>Pubblicazione completata e verificata localmente. Apri questo file nel browser:</p>
      <pre>{published}</pre>
      <p>Copia l’intera cartella per trasferirla. Successo locale non significa sincronizzazione OneDrive completata.</p>
    </div>
  {/if}
  <p>Ogni clic conserva una nuova copia, senza sovrascritture o pulizia automatica.</p>
</main>

<style>
  :global(body) { font-family: system-ui, sans-serif; margin: 0; color: #172b4d; background: #f4f6f9; }
  main { max-width: 52rem; padding: 2rem; margin: auto; }
  button { font: inherit; padding: .8rem 1.2rem; cursor: pointer; }
  pre { white-space: pre-wrap; overflow-wrap: anywhere; user-select: text; background: white; padding: 1rem; }
  [role='alert'] { color: #a00000; }
</style>
