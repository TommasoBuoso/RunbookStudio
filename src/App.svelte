<script lang="ts">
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
</script>

{#snippet themeButton()}
  <button class="theme-toggle" type="button" aria-label="Modalità scura" title="Cambia tema" aria-pressed={dark} onclick={toggleTheme}>{dark ? '☀' : '☾'}</button>
{/snippet}

{#if view === 'area-selection'}
  <AreaSelection />
{:else if view === 'overlay'}
  <Overlay />
{:else if view === 'toolbar'}
  <Toolbar />
{:else if view === 'monitor-number'}
  <div class="monitor-number" aria-label="Numero del monitor">{new URLSearchParams(location.search).get('number')}</div>
{:else}
  <div class="application">
    <main class="authoring">
      {@render themeButton()}
      <h1>RunbookStudio</h1>
      <Projects theme={dark ? 'dark' : 'light'} />
    </main>
  </div>
{/if}

<style>
  :global(body) { font-family: system-ui, sans-serif; margin: 0; color: var(--text); }
  .application { min-height: 100vh; background: var(--page); }
  .theme-toggle { float: right; width: 2.75rem; height: 2.75rem; padding: 0; font-size: 1.5rem; line-height: 1; }
  .monitor-number { height: 100vh; display: grid; place-items: center; background: #172b4d; color: white; font-size: 96px; font-weight: 700; box-shadow: inset 0 0 0 4px white; }
  main { max-width: 52rem; padding: 2rem; margin: auto; }
  .authoring { max-width: 100rem; padding: 1rem; }
  button { font: inherit; padding: .8rem 1.2rem; cursor: pointer; }
</style>
