<script lang="ts">
  import { invoke } from '@tauri-apps/api/core';
  import Recording from './Recording.svelte';
  import Projects from './Projects.svelte';
  import Overlay from './Overlay.svelte';
  import Toolbar from './Toolbar.svelte';
  import AreaSelection from './AreaSelection.svelte';
  import './theme.css';

  const view = new URLSearchParams(location.search).get('view');

  let dark = $state(false);
  try { dark = localStorage.getItem('runbook-theme') === 'dark'; } catch { /* Storage may be disabled. */ }
  $effect(() => {
    document.documentElement.dataset.theme = dark ? 'dark' : 'light';
  });
  function toggleTheme() {
    dark = !dark;
    try { localStorage.setItem('runbook-theme', dark ? 'dark' : 'light'); } catch { /* The toggle still works without storage. */ }
  }

  let busy = $state(false);
  let published = $state('');
  let error = $state('');
  let cleanupPending = $state(false);
  let cleanupStatus = $state('');

  async function publishSample() {
    busy = true;
    published = '';
    error = '';
    cleanupPending = false;
    cleanupStatus = '';
    try {
      published = await invoke<string>('publish_sample');
      cleanupPending = true;
    } catch (cause) {
      error = String(cause);
    } finally {
      busy = false;
    }
  }

  async function cleanup(confirmed: boolean) {
    busy = true;
    cleanupStatus = '';
    try {
      await invoke('cleanup_sample', { confirmed });
      cleanupPending = false;
      cleanupStatus = confirmed
        ? 'Pulizia completata. Le pubblicazioni correnti sono conservate.'
        : 'Versioni precedenti conservate fuori dal catalogo operativo.';
    } catch (cause) {
      cleanupStatus = `Pulizia non completata (anche parziale): ${String(cause)}. La pulizia non elimina la pubblicazione corrente. Puoi riprovare.`;
    } finally {
      busy = false;
    }
  }
</script>

{#snippet themeButton()}
  <button class="theme-toggle" type="button" aria-pressed={dark} onclick={toggleTheme}>Modalità scura</button>
{/snippet}

{#if view === 'area-selection'}
  <AreaSelection />
{:else if view === 'overlay'}
  <Overlay />
{:else if view === 'toolbar'}
  <Toolbar />
{:else if view === 'monitor-number'}
  <div class="monitor-number" aria-label="Numero del monitor">{new URLSearchParams(location.search).get('number')}</div>
{:else if view === 'sample'}
<div class="application">
<main>
  {@render themeButton()}
  <h1>RunbookStudio</h1>
  <Recording />
  <h2>Ripubblicazione sicura · ticket #4</h2>
  <p>Pubblica o aggiorna due fixture verificate nello stesso catalogo locale, ricercabile per titolo e tag. Nessun editor, nessuna operazione su sistemi aziendali.</p>
  <p>Autore, verificatore e responsabile della manutenzione sono attribuzioni dichiarative di esempio, non attestazioni di prove hardware.</p>
  <button disabled={busy} onclick={publishSample}>
    {busy ? 'Pubblicazione in corso…' : 'Pubblica catalogo campione'}
  </button>
  {#if error}
    <p role="alert">Pubblicazione non riuscita: {error}</p>
  {/if}
  {#if published}
    <div role="status">
      <p>Pubblicazione completata e verificata localmente. Apri questo file nel browser:</p>
      <pre>{published}</pre>
      <p>Copia l’intera cartella catalogo per trasferirla: i collegamenti tra guide ne richiedono la struttura completa. Successo locale non significa sincronizzazione OneDrive completata.</p>
    </div>
  {/if}
  {#if cleanupPending}
    <section aria-labelledby="cleanup-title">
      <h2 id="cleanup-title">Eliminare le precedenti pubblicazioni delle due guide?</h2>
      <p>La nuova pubblicazione è stata verificata localmente. Senza conferma non viene eliminata alcuna versione precedente.</p>
      <p>Attenzione: OneDrive può propagare le cancellazioni prima dei nuovi file sugli altri PC, riducendo le possibilità di recupero. OneDrive non è un backup; il successo locale non garantisce disponibilità remota.</p>
      <button disabled={busy} onclick={() => cleanup(false)}>Conserva versioni precedenti</button>
      <button disabled={busy} onclick={() => cleanup(true)}>Confermo: elimina versioni precedenti</button>
    </section>
  {/if}
  {#if cleanupStatus}
    <p role="status">{cleanupStatus}</p>
  {/if}
  <p>Ogni pubblicazione conserva una nuova copia con allegati propri. Nessuna pulizia automatica; chiudere questa finestra conserva le precedenti versioni.</p>
</main>
</div>
{:else}
  <div class="application">
    <main class="authoring">
      {@render themeButton()}
      <h1>RunbookStudio</h1>
      <Projects theme={dark ? 'dark' : 'light'} />
      <details><summary>Registratore video</summary><Recording /></details>
      <p><a href="?view=sample">Strumenti del catalogo campione</a></p>
    </main>
  </div>
{/if}

<style>
  :global(body) { font-family: system-ui, sans-serif; margin: 0; color: var(--text); }
  .application { min-height: 100vh; background: var(--page); }
  .theme-toggle { float: right; }
  .monitor-number { height: 100vh; display: grid; place-items: center; background: #172b4d; color: white; font-size: 96px; font-weight: 700; box-shadow: inset 0 0 0 4px white; }
  main { max-width: 52rem; padding: 2rem; margin: auto; }
  .authoring { max-width: 100rem; padding: 1rem; }
  button { font: inherit; padding: .8rem 1.2rem; cursor: pointer; }
  pre { white-space: pre-wrap; overflow-wrap: anywhere; user-select: text; background: var(--surface); padding: 1rem; }
  [role='alert'] { color: var(--error); }
</style>
