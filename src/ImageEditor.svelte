<script lang="ts">
  import { invoke } from '@tauri-apps/api/core';
  import { onDestroy, onMount, untrack } from 'svelte';
  import type { ImageArrowDirection, ImageBlock, ImageEdit, ImageObject, ImageRect } from './projects';
  let { block, projectId, onapply, oncancel, onbusy }: {
    block: ImageBlock; projectId: string;
    onapply: (value: ImageBlock) => void; oncancel: () => void; onbusy: (value: boolean) => void;
  } = $props();
  const input = untrack(() => ({ block: structuredClone($state.snapshot(block)), projectId }));
  let edit = $state<ImageEdit>(input.block.type === 'editedimage' ? input.block.edit : { version: 1, objects: [], layer: null, crop: null, masks: [] });
  let selected = $state('');
  const object = $derived(edit.objects.find(o => o.id === selected));
  let source = $state('');
  let width = $state(0), height = $state(0);
  let canvas: HTMLCanvasElement;
  let dialog: HTMLDialogElement;
  let error = $state('');
  let processing = $state(false);
  let alive = true;
  onDestroy(() => { alive = false; });
  onMount(() => {
    dialog.showModal();
    void invoke<string>('project_image_source', { projectId: input.projectId, path: input.block.path }).then(value => { if (alive) source = value; }).catch(cause => { if (alive) error = String(cause); });
  });
  function rect(): ImageRect { return { x: 0, y: 0, width: Math.min(100, width), height: Math.min(50, height) }; }
  function add(kind: ImageObject['kind']) {
    const item: ImageObject = { id: `oggetto-${crypto.randomUUID()}`, kind, ...rect(), ...(kind === 'text' ? { text: 'Testo' } : {}) };
    edit.objects.push(item); selected = item.id;
  }
  const directions: Record<ImageArrowDirection, [number, number, number, number]> = {
    up: [.5, 1, .5, 0], down: [.5, 0, .5, 1], left: [1, .5, 0, .5], right: [0, .5, 1, .5],
    'up-left': [1, 1, 0, 0], 'up-right': [0, 1, 1, 0], 'down-left': [1, 0, 0, 1], 'down-right': [0, 0, 1, 1],
  };
  function draw(target: HTMLCanvasElement, objects: ImageObject[]) {
    target.width = width; target.height = height;
    const ctx = target.getContext('2d')!;
    ctx.strokeStyle = '#e02020'; ctx.fillStyle = '#e02020'; ctx.lineWidth = 3;
    ctx.font = '20px sans-serif'; ctx.textBaseline = 'top';
    for (const o of objects) {
      ctx.save(); ctx.beginPath(); ctx.rect(o.x,o.y,o.width,o.height); ctx.clip();
      if (o.kind === 'text') ctx.fillText(o.text || '', o.x, o.y);
      else if (o.kind === 'rectangle') ctx.strokeRect(o.x+1.5,o.y+1.5,Math.max(0,o.width-3),Math.max(0,o.height-3));
      else {
        const [sx, sy, ex, ey] = directions[o.direction ?? 'down-right'];
        const mx = Math.min(1.5, o.width/2), my = Math.min(1.5, o.height/2);
        const startX = o.x+mx+sx*(o.width-2*mx), startY = o.y+my+sy*(o.height-2*my);
        const x = o.x+mx+ex*(o.width-2*mx), y = o.y+my+ey*(o.height-2*my);
        const angle = Math.atan2(y-startY, x-startX);
        ctx.beginPath(); ctx.moveTo(startX,startY); ctx.lineTo(x,y);
        ctx.moveTo(x-12*Math.cos(angle-.5),y-12*Math.sin(angle-.5)); ctx.lineTo(x,y); ctx.lineTo(x-12*Math.cos(angle+.5),y-12*Math.sin(angle+.5)); ctx.stroke();
      }
      ctx.restore();
    }
  }
  $effect(() => { const objects = $state.snapshot(edit.objects); if (canvas && width && height) draw(canvas, objects); });
  function position(event: MouseEvent) {
    if (!object || processing) return;
    const bounds = canvas.getBoundingClientRect();
    object.x = Math.min(width-object.width, Math.max(0, Math.floor((event.clientX-bounds.left)*width/bounds.width)));
    object.y = Math.min(height-object.height, Math.max(0, Math.floor((event.clientY-bounds.top)*height/bounds.height)));
  }
  async function apply() {
    processing = true; onbusy(true); error = '';
    const value = structuredClone($state.snapshot(edit));
    try {
      const rects = [...value.objects, ...value.masks, ...(value.crop ? [value.crop] : [])];
      if (rects.some(r => ![r.x,r.y,r.width,r.height].every(Number.isSafeInteger) || r.x<0 || r.y<0 || r.width<=0 || r.height<=0 || r.x+r.width>width || r.y+r.height>height) || value.objects.some(o => o.kind === 'text' && !o.text?.trim())) throw new Error('Coordinate intere entro l’originale e testo non vuoto richiesti');
      value.layer = null;
      if (value.objects.length) {
        const raster = document.createElement('canvas'); draw(raster, value.objects);
        const blob = await new Promise<Blob>((resolve, reject) => raster.toBlob(blob => blob ? resolve(blob) : reject(new Error('Raster annotazioni non disponibile')), 'image/png'));
        const bytes = new Uint8Array(await blob.arrayBuffer());
        value.layer = await invoke<string>('create_project_annotation_layer', { projectId: input.projectId, objects: value.objects, bytes: Array.from(bytes) });
      }
      // Only this immutable object snapshot may be associated with this completed raster.
      if (alive) { onbusy(false); onapply({ type: 'editedimage', path: input.block.path, alt: input.block.alt, edit: value }); }
    } catch (cause) { if (alive) error = String(cause); }
    finally { processing = false; onbusy(false); }
  }
</script>

<dialog bind:this={dialog} aria-label="Modifica immagine" oncancel={event => { event.preventDefault(); if (!processing) oncancel(); }}>
<section aria-label="Oggetti immagine">
  <p>Modifiche non salvate finché non premi Applica immagine. Annulla scarta soltanto queste modifiche.</p>
  <p>Per livelli precedenti non associati agli oggetti, premi Applica immagine per rigenerarli esplicitamente.</p>
  <p>Coordinate in pixel dell’originale; ritaglio e oscuramento non spostano gli oggetti. Stile fisso rosso, testo 20px. Il progetto conserva gli originali sensibili: condividere il progetto li espone.</p>
  {#if error}<p role="alert">{error}</p>{/if}
  <fieldset disabled={processing || !width}>
    <legend>Annotazioni, ritaglio e oscuramenti pieni</legend>
    <div class="surface">
      {#if source}<img src={source} alt="Originale privato per modifica" onload={event => { const image = event.currentTarget as HTMLImageElement; width = image.naturalWidth; height = image.naturalHeight; }} onerror={() => error = 'Originale non decodificabile dal browser'} />{/if}
      <canvas bind:this={canvas} onclick={position} tabindex="0" role="button" aria-label="Posiziona oggetto selezionato; frecce per spostare di un pixel" onkeydown={event => {
        if (!object || processing || !['ArrowLeft','ArrowRight','ArrowUp','ArrowDown'].includes(event.key)) return;
        event.preventDefault();
        object.x = Math.max(0, Math.min(width-object.width, object.x + (event.key === 'ArrowRight' ? 1 : event.key === 'ArrowLeft' ? -1 : 0)));
        object.y = Math.max(0, Math.min(height-object.height, object.y + (event.key === 'ArrowDown' ? 1 : event.key === 'ArrowUp' ? -1 : 0)));
      }}></canvas>
      {#each edit.masks as mask}<div class="mask" style:left={`${mask.x/width*100}%`} style:top={`${mask.y/height*100}%`} style:width={`${mask.width/width*100}%`} style:height={`${mask.height/height*100}%`}></div>{/each}
    </div>
    <p>{width} × {height} pixel originali. Anteprima composta aggiornata dopo Applica immagine.</p>
    <button onclick={() => add('arrow')}>Aggiungi freccia</button>
    <button onclick={() => add('rectangle')}>Aggiungi rettangolo</button>
    <button onclick={() => add('text')}>Aggiungi testo</button>
    <ol>{#each edit.objects as item, index (item.id)}<li>
      <button aria-label={`Seleziona oggetto ${index+1}`} aria-pressed={selected === item.id} onclick={() => selected = item.id}>{item.kind}: {item.text || item.id}</button>
      <button aria-label={`Elimina oggetto ${index+1}`} onclick={() => { edit.objects.splice(index,1); }}>Elimina oggetto</button>
    </li>{/each}</ol>
    {#if object}
      <h5>Oggetto selezionato</h5>
      {@render coordinates(object, 'oggetto')}
      {#if object.kind === 'arrow'}
        <label>Direzione freccia <select value={object.direction ?? 'down-right'} onchange={event => { if (object) object.direction = event.currentTarget.value as ImageArrowDirection; }}>
          <option value="up">Su ↑</option><option value="down">Giù ↓</option>
          <option value="left">Sinistra ←</option><option value="right">Destra →</option>
          <option value="up-left">Su a sinistra ↖</option><option value="up-right">Su a destra ↗</option>
          <option value="down-left">Giù a sinistra ↙</option><option value="down-right">Giù a destra ↘</option>
        </select></label>
      {/if}
      {#if object.kind === 'text'}<label>Testo oggetto <input bind:value={object.text} maxlength="4096" /></label>{/if}
    {/if}
    <button onclick={() => edit.crop = { x:0,y:0,width,height }}>Ritaglia</button>
    {#if edit.crop}{@render coordinates(edit.crop, 'ritaglio')}<button onclick={() => edit.crop = null}>Rimuovi ritaglio</button>{/if}
    <button onclick={() => edit.masks.push(rect())}>Aggiungi oscuramento</button>
    {#each edit.masks as mask, index}
      {@render coordinates(mask, `oscuramento ${index+1}`)}
      <button aria-label={`Elimina oscuramento ${index+1}`} onclick={() => edit.masks.splice(index,1)}>Elimina oscuramento</button>
    {/each}
    <button onclick={apply}>Applica immagine</button>
  </fieldset>
  <button disabled={processing} onclick={oncancel}>Annulla modifica immagine</button>
  {#if processing}<p role="status">Composizione annotazioni…</p>{/if}
</section>
</dialog>
{#snippet coordinates(rect: ImageRect, label: string)}
  <div class="coordinates">
    <label>X {label} <input type="number" min="0" max={width-rect.width} step="1" bind:value={rect.x} /></label>
    <label>Y {label} <input type="number" min="0" max={height-rect.height} step="1" bind:value={rect.y} /></label>
    <label>Larghezza {label} <input type="number" min="1" max={width-rect.x} step="1" bind:value={rect.width} /></label>
    <label>Altezza {label} <input type="number" min="1" max={height-rect.y} step="1" bind:value={rect.height} /></label>
  </div>
{/snippet}
<style>
  dialog { width: min(90vw, 50rem); max-height: 85vh; overflow: auto; }
  .surface { position: relative; width: 100%; }
  .surface img { display: block; width: 100%; }
  canvas { position: absolute; inset: 0; width: 100%; height: 100%; }
  .mask { position: absolute; background: black; pointer-events: none; }
  .coordinates { display: grid; grid-template-columns: repeat(2,minmax(0,1fr)); gap: .5rem; }
  label { display: grid; margin: .4rem 0; }
  input { width: 100%; min-width: 0; box-sizing: border-box; }
  button { margin: .2rem; }
</style>
