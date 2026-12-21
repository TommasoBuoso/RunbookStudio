<script lang="ts">
  import Projects from './Projects.svelte';
  import Overlay from './Overlay.svelte';
  import Toolbar from './Toolbar.svelte';
  import AreaSelection from './AreaSelection.svelte';
  import './theme.css';

  const view = new URLSearchParams(location.search).get('view');

  let dark = $state(false);
  try { dark = localStorage.getItem('runbook-theme') === 'dark'; } catch {}
  $effect(() => {
    document.documentElement.dataset.theme = dark ? 'dark' : 'light';
  });
  function toggleTheme() {
    dark = !dark;
    try { localStorage.setItem('runbook-theme', dark ? 'dark' : 'light'); } catch {}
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
      <header class="app-header">
        <h1 class="brand-heading">
          <svg class="brand-mark" viewBox="0 0 64 64" width="32" height="32" aria-hidden="true">
            <path class="bg" d="M6 6 H38 L50 18 V58 H6 Z" stroke="var(--brand-fg)" stroke-width="4" stroke-linejoin="miter" />
            <line class="stroke-fg" x1="14" y1="18" x2="34" y2="18" stroke-width="4" stroke-linecap="square" />
            <line class="stroke-fg" x1="14" y1="26" x2="26" y2="26" stroke-width="4" stroke-linecap="square" />
            <rect class="bg" x="22" y="34" width="36" height="18" stroke="var(--brand-fg)" stroke-width="4" />
            <rect class="fg" x="29" y="41" width="22" height="4" />
          </svg>
          <span>RunbookStudio</span>
        </h1>
        {@render themeButton()}
      </header>
      <Projects theme={dark ? 'dark' : 'light'} />
    </main>
  </div>
{/if}

<style>
  :global(body) { font-family: system-ui, sans-serif; margin: 0; color: var(--text); }
  .application { min-height: 100vh; background: var(--page); }
  .authoring { max-width: 100rem; padding: var(--space-4); margin: auto; }
  .app-header { display: flex; align-items: center; justify-content: space-between; gap: var(--space-3); margin-bottom: var(--space-4); }
  .theme-toggle { width: 2.5rem; height: 2.5rem; padding: 0; font-size: 1.35rem; line-height: 1; flex: none; display: inline-flex; align-items: center; justify-content: center; }
  .monitor-number { height: 100vh; display: grid; place-items: center; background: #172b4d; color: white; font-size: 96px; font-weight: 700; box-shadow: inset 0 0 0 4px white; }
  .brand-heading { display: flex; align-items: center; gap: var(--space-2); margin: 0; font-size: 1.5rem; line-height: 1.2; }
  .brand-mark { width: 1.15em; height: 1.15em; flex: none; --brand-bg: #fff; --brand-fg: #000; }
  .brand-mark .bg { fill: var(--brand-bg); }
  .brand-mark .fg { fill: var(--brand-fg); }
  .brand-mark .stroke-fg { fill: none; stroke: var(--brand-fg); }
  :global(html[data-theme="dark"]) .brand-mark { --brand-bg: #000; --brand-fg: #fff; }
</style>
