<script lang="ts">
  import type { Target, GuideOption } from './projects';
  let { target, label, steps, guides, onchange }: {
    target: Target | null | undefined; label: string;
    steps: GuideOption[]; guides: GuideOption[];
    onchange: (target: Target | null) => void;
  } = $props();
  const options = $derived(target?.type === 'guide' ? guides : steps);
</script>

<label>{label} — tipo destinazione
  <select aria-label={`${label} — tipo destinazione`} value={target?.type || ''} onchange={event => {
    const type = event.currentTarget.value as Target['type'] | '';
    onchange(type ? { type, id: '' } : null);
  }}>
    <option value="">Nessuna destinazione</option>
    <option value="step">Passaggio</option>
    <option value="guide">Guida pubblicata</option>
  </select>
</label>
{#if target}
  <label>{label} — destinazione
    <select aria-label={`${label} — destinazione`} value={target.id} onchange={event => onchange({ type: target!.type, id: event.currentTarget.value })}>
      <option value="">Scegli destinazione</option>
      {#if target.id && !options.some(option => option.id === target.id)}
        <option value={target.id}>Destinazione mancante o ritirata: {target.id}</option>
      {/if}
      {#each options as option (option.id)}
        <option value={option.id}>{option.title || option.id}</option>
      {/each}
    </select>
  </label>
  {#if !target.id || !options.some(option => option.id === target.id)}<p role="alert">Destinazione mancante o ritirata. La bozza resta salvabile.</p>{/if}
{/if}

<style>
  label { display: grid; gap: .35rem; margin: .7rem 0; }
  select { font: inherit; padding: .6rem; max-width: 100%; }
  [role='alert'] { color: var(--error); }
</style>
