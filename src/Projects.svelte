<script lang="ts">
  import { invoke, isTauri } from '@tauri-apps/api/core';
  import { onDestroy, onMount, untrack } from 'svelte';
  import type { Area } from './area-selection';
  import { archiveFolderName, type ArchiveView, type Project, type ProjectSummary, type Document, type Block, type ImageEdit, type PublicationStatus, type Target, type GuideOption } from './projects';
  import RichText from './RichText.svelte';
  import type { EditorAction } from './editor-actions';
  import PathTarget from './PathTarget.svelte';
  import ImageEditor from './ImageEditor.svelte';
  import VideoEditor from './VideoEditor.svelte';
  import Recording from './Recording.svelte';
  import { reconcilePreviewBody } from './preview-patch';
  import { scrollPreviewToTarget, type PreviewEditTarget } from './preview-scroll';
  let { theme = 'light' }: { theme?: 'light' | 'dark' } = $props();
  let editingImage = $state<number | null>(null);

  type Content = Pick<Project, 'title' | 'tags' | 'authors' | 'maintainer' | 'steps'>;
  let archive = $state('');
  let projects = $state<ProjectSummary[]>([]);
  let project = $state<Project | null>(null);
  let busy = $state(false);
  let dirty = $state(false);
  let hasLocalEdits = false;
  let saving = $state(false);
  let flushingAction = $state(false);
  let savePromise: Promise<void> | null = null;
  let error = $state('');
  let recovery = $state({ available: false, conflict: false });
  const localKey = 'runbook-project-local';
  const editingBlocked = $derived(busy || recovery.conflict);
  const actionBlocked = $derived(editingBlocked || saving || editingImage !== null);
  let statusMessage = $state('');
  let notice = $state<{ text: string; error: boolean } | null>(null);
  const savePending = $derived(dirty || saving);
  function draftPublication(withdrawn: boolean | null = null, previous_versions = false): PublicationStatus {
    return { published: false, error: null, path: null, withdrawn, previous_versions, cleanup_warning: null };
  }
  let publication = $state<PublicationStatus>(draftPublication());
  let publicationReady = $state(false);
  let publishProblems = $state<string[]>([]);
  let projectSession = 0;
  let guidesSequence = 0;
  let timer: ReturnType<typeof setTimeout>;
  let edit = 0;
  const closeSequenceKey = 'runbook-project-close-sequence';
  let closeSequence = Number(sessionStorage.getItem(closeSequenceKey) || 0);
  let tags = $state('');
  let authors = $state('');
  let selected = $state('');
  const step = $derived(project?.steps.find(s => s.id === selected));
  const draftIds = new Map<string, string>();
  const stepBlocks = $derived.by((): Block[] => {
    if (!step) return [];
    return !step.blocks.some(block => block.type === 'errorpath') && (step.error_path || step.alternative !== null)
      ? [...step.blocks, { type: 'errorpath' }] : step.blocks;
  });
  const editorEntries = $derived.by(() => {
    if (!step) return [];
    const entries: { block: Block; index: number; draft: boolean }[] = [];
    const gap = (index: number) => {
      const key = `${step.id}:${index}`;
      if (!draftIds.has(key)) draftIds.set(key, `testo-${crypto.randomUUID()}`);
      entries.push({ index, draft: true, block: {
        type: 'text', id: draftIds.get(key), document: { type: 'doc', content: [] },
      } });
    };
    const blocks = stepBlocks;
    blocks.forEach((block, index) => {
      if (block.type !== 'text' && blocks[index - 1]?.type !== 'text') gap(index);
      entries.push({ block, index, draft: false });
    });
    if (blocks.at(-1)?.type !== 'text') gap(blocks.length);
    return entries;
  });
  function materializeErrorPath() {
    if (step && stepBlocks.length > step.blocks.length) step.blocks.push({ type: 'errorpath' });
  }

  function deleteBlock(index: number) {
    if (!step || editingBlocked) return;
    materializeErrorPath();
    if (step.blocks[index]?.type === 'errorpath') {
      step.error_path = null;
      step.alternative = null;
    }
    step.blocks.splice(index, 1);
    if (step.blocks.length > 0) queueBlockTarget(Math.min(index, step.blocks.length - 1));
    else queueStepTitleTarget();
    changed();
  }

  function focusBlock(index: number, direction = 1, stored = false) {
    requestAnimationFrame(() => {
      if (index < 0) { document.querySelector<HTMLElement>('.step-title')?.focus(); return; }
      const article = stored ? document.querySelector<HTMLElement>(`.writing-surface article[data-block-index="${index}"][data-draft="false"]`)
        : document.querySelectorAll<HTMLElement>('.writing-surface article')[index];
      if (!article) return;
      const fields = Array.from(article.querySelectorAll<HTMLElement>('.tiptap, input, textarea, button, select'))
        .filter(field => !field.matches(':disabled') && field.offsetParent !== null);
      const field = direction < 0 ? fields[fields.length - 1] : fields[0];
      field?.focus();
    });
  }
  let past = $state<Content[]>([]);
  let future = $state<Content[]>([]);
  let checkpoint: Content;
  let typingGroup = '';
  let typedAt = 0;
  let imageInput: HTMLInputElement;
  let videoInput: HTMLInputElement;
  let videoTarget: ImageTarget | null = null;
  let generation = 0;
  type ImageTarget = { project: string; step: string; index: number; generation: number; edit: number };
  let imageTarget: ImageTarget | null = null;
  let captureDialog: HTMLDialogElement;
  let screenshotTarget: (ImageTarget & { replace: boolean }) | null = null;
  let captureMonitors = $state<{ id: string; width: number; height: number; scale_factor: number }[]>([]);
  let captureMonitorId = $state('');
  let captureRunning = $state(false);
  let captureIdentifying = $state(false);
  let recordingDialog: HTMLDialogElement;
  let recordingTarget = $state<(ImageTarget & { revision: number }) | null>(null);
  let recordingRecoveries = $state<{ id: string; path: string; target: string; finalized: boolean; duration_ms?: number; start?: number; end?: number }[]>([]);
  let recordingRecoveryError = $state('');

  async function refreshRecordings() {
    try { recordingRecoveries = await invoke('recording_recovery'); recordingRecoveryError = ''; }
    catch (cause) { recordingRecoveryError = String(cause); }
  }

  async function deleteRecording(id: string) {
    if (blocked || !window.confirm('Eliminare definitivamente i file di questa registrazione recuperabile? I video già inseriti nelle guide non saranno modificati.')) return;
    busy = true;
    try {
      await invoke('delete_recording_recovery', { id, confirmed: true });
      await refreshRecordings();
    } catch (cause) { recordingRecoveryError = String(cause); }
    finally { busy = false; }
  }

  async function chooseRecording(index: number) {
    const target = captureImageTarget(index);
    if (!target || flushingAction) return;
    flushingAction = true;
    try {
      await flushSave();
      if (dirty || !project || !videoCurrent(target)) return;
      await invoke('set_project_dirty', { dirty: false, sequence: closeSequence });
      recordingTarget = { ...target, revision: project.revision };
      busy = true;
      recordingDialog.showModal();
    } finally { flushingAction = false; }
  }

  function closeRecording() {
    recordingDialog.close();
    recordingTarget = null;
    busy = false;
    void refreshRecordings();
  }

  function recorded(result: Project) {
    const target = recordingTarget;
    if (!target) return;
    try { finishVideo(result, target); }
    catch (cause) { error = String(cause); }
    finally { closeRecording(); }
  }

  async function retryRecording(id: string, range?: { start?: number; end?: number }) {
    if (blocked) return;
    if (range && (!Number.isFinite(range.start) || !Number.isFinite(range.end) || range.start! < 0 || range.end! <= range.start!)) {
      error = 'Indicare inizio e fine validi per il taglio di recupero';
      return;
    }
    busy = true;
    try {
      const association = await invoke<{ project: Project; current: boolean }>('retry_project_recording', { id, startMs: range ? Math.round((range.start ?? 0) * 1000) : null, endMs: range ? Math.round((range.end ?? 0) * 1000) : null });
      const result = association.project;
      if (association.current && project?.id === result.id) {
        const target = { project: project.id, step: selected, index: 0, generation, edit };
        finishVideo(result, target);
      } else error = `Video associato al progetto di origine ${result.id}: aprirlo dall’elenco`;
    } catch (cause) { error = String(cause); }
    finally { busy = false; await refreshRecordings(); }
  }

  async function chooseCapture(index: number, replace = false) {
    const target = captureImageTarget(index);
    if (!target || flushingAction) return;
    if (replace && step?.blocks[index]?.type === 'editedimage' && !window.confirm('Sostituire l’originale? Annotazioni, ritaglio e oscuramenti del blocco saranno rimossi. Annulla potrà ripristinarli; il vecchio originale resta nel progetto.')) return;
    flushingAction = true;
    try {
      await flushSave();
      if (dirty || !project || generation !== target.generation || edit !== target.edit) return;
      busy = true;
      error = '';
      screenshotTarget = { ...target, replace };
      try {
        captureMonitors = await invoke('list_monitors');
        captureMonitorId = captureMonitors[0]?.id || '';
        if (!captureMonitorId) throw new Error('Monitor non disponibili');
        captureDialog.showModal();
      } catch (cause) { error = String(cause); busy = false; screenshotTarget = null; }
    } finally { flushingAction = false; }
  }

  async function closeCapture() {
    try {
      if (captureIdentifying) await invoke('identify_monitors', { visible: false, monitorIds: captureMonitors.map(m => m.id) });
    } catch (cause) { error = String(cause); }
    finally {
      captureIdentifying = false;
      captureDialog.close();
      screenshotTarget = null;
      busy = false;
    }
  }

  async function identifyCapture() {
    try {
      await invoke('identify_monitors', { visible: !captureIdentifying, monitorIds: captureMonitors.map(m => m.id) });
      captureIdentifying = !captureIdentifying;
    } catch (cause) { error = String(cause); }
  }

  async function captureScreenshot(selectArea: boolean) {
    const target = screenshotTarget;
    if (!target || !project) return;
    captureRunning = true;
    try {
      let area: Area | null = null;
      if (captureIdentifying) {
        await invoke('identify_monitors', { visible: false, monitorIds: captureMonitors.map(m => m.id) });
        captureIdentifying = false;
      }
      if (selectArea) {
        area = await invoke<Area | null>('select_recording_area', { monitorId: captureMonitorId, screenshot: true });
        if (!area) return;
      }
      await invoke('set_project_dirty', { dirty: false, sequence: closeSequence });
      const result = await invoke<Project>('capture_project_image', {
        projectId: target.project, revision: project.revision, stepId: target.step,
        index: target.index, replace: target.replace, monitorId: captureMonitorId, area,
      });
      if (project.id !== target.project || generation !== target.generation || edit !== target.edit) {
        throw new Error('Destinazione UI cambiata: cattura conservata nel progetto di origine; riaprirlo');
      }
      selected = target.step;
      const updated = result.steps.find(item => item.id === target.step)?.blocks[target.index];
      if (updated && (updated.type === 'image' || updated.type === 'editedimage')) {
        invalidateInlineImage(updated.path);
      }
      queueBlockTarget(target.index);
      finishMedia(result);
    } catch (cause) { error = String(cause); }
    finally { captureRunning = false; await closeCapture(); }
  }

  function captureImageTarget(index: number): ImageTarget | null {
    return project && step && !editingBlocked ? { project: project.id, step: step.id, index, generation, edit } : null;
  }

  async function editImage(index: number) {
    const target = captureImageTarget(index);
    if (!target || flushingAction) return;
    flushingAction = true;
    try {
      await flushSave();
      if (dirty || !videoCurrent(target) || editingBlocked) return;
      editingImage = index;
      protectClose(true);
    } finally { flushingAction = false; }
  }

  function cancelImageEdit() {
    editingImage = null;
    protectClose(dirty);
  }

  function chooseImage(index: number) {
    imageTarget = captureImageTarget(index);
    imageInput.value = '';
    imageInput.click();
  }

  async function importImage(file: File | undefined, target: ImageTarget | null) {
    if (!file || !target) return;
    const current = () => project?.id === target.project && selected === target.step && generation === target.generation && edit === target.edit && !editingBlocked;
    try {
      if (file.size > 64 * 1024 * 1024) throw new Error('Immagine oltre 64 MiB');
      const bytes = new Uint8Array(await file.arrayBuffer());
      if (!current()) throw new Error('Destinazione modificata: scegliere nuovamente dove inserire l’immagine');
      const path = await invoke<string>('import_project_image', bytes, { headers: { 'x-project-id': target.project } });
      if (!current()) throw new Error('Destinazione modificata: immagine conservata nel progetto ma non inserita');
      invalidateInlineImage(path);
      project!.steps.find(item => item.id === target.step)!.blocks.splice(target.index, 0, { type: 'image', path, alt: '' });
      queueBlockTarget(target.index);
      changed();
    } catch (cause) { error = String(cause); }
  }

  function chooseVideo(index: number) {
    videoTarget = captureImageTarget(index);
    videoInput.value = '';
    videoInput.click();
  }

  function videoCurrent(target: ImageTarget) {
    return project?.id === target.project && selected === target.step && generation === target.generation && edit === target.edit;
  }

  function finishVideo(result: Project, target: ImageTarget) {
    if (result.id !== target.project || !videoCurrent(target)) throw new Error('Destinazione modificata: video conservato nel progetto di origine; riaprirlo o recuperare la bozza');
    queueBlockTarget(target.index);
    finishMedia(result);
    focusBlock(target.index, 1, true);
  }

  function finishMedia(result: Project) {
    project = result;
    busy = false;
    changed();
    clearTimeout(timer);
    dirty = false;
    sessionStorage.removeItem(localKey);
    protectClose(false);
    recovery = { available: false, conflict: false };
  }

  async function importVideo(file: File | undefined, target: ImageTarget | null) {
    if (!file || !target) return;
    try {
      if (file.size > 64 * 1024 * 1024) throw new Error('Video oltre 64 MiB');
      const bytes = new Uint8Array(await file.arrayBuffer());
      if (!videoCurrent(target) || editingBlocked) throw new Error('Destinazione modificata: scegliere nuovamente dove inserire il video');
      await flushSave();
      if (error) return;
      if (!videoCurrent(target) || dirty || saving || editingBlocked) throw new Error('Destinazione modificata o salvataggio incompleto: video esterno conservato');
      busy = true;
      await invoke('set_project_dirty', { dirty: false, sequence: closeSequence });
      const result = await invoke<Project>('import_project_video', bytes, { headers: {
        'x-project-id': target.project, 'x-project-revision': String(project!.revision), 'x-step-id': target.step, 'x-block-index': String(target.index),
      } });
      finishVideo(result, target);
    } catch (cause) { error = String(cause); }
    finally { busy = false; }
  }

  async function trimVideo(index: number, startMs: number, endMs: number) {
    const target = captureImageTarget(index);
    if (!target || flushingAction) return;
    flushingAction = true;
    try {
      await flushSave();
      if (error) return;
      if (!videoCurrent(target) || dirty || saving || editingBlocked) throw new Error('Destinazione modificata: nessun taglio applicato, materiali conservati');
      const block = step!.blocks[index];
      if (block.type !== 'video' && block.type !== 'editedvideo') throw new Error('Video non più disponibile');
      busy = true;
      await invoke('set_project_dirty', { dirty: false, sequence: closeSequence });
      const result = await invoke<Project>('trim_project_video', {
        projectId: target.project, revision: project!.revision, stepId: target.step, index, path: block.path, startMs, endMs,
      });
      finishVideo(result, target);
    } catch (cause) { error = String(cause); }
    finally { flushingAction = false; busy = false; }
  }

  function pasteImage(event: ClipboardEvent, index: number) {
    const file = event.clipboardData?.files[0];
    event.preventDefault();
    if (!file) { error = 'Clipboard senza immagine: copia un file PNG o importa da file'; return; }
    void importImage(file, captureImageTarget(index));
  }
  let showSteps = $state(true);
  let showPreview = $state(true);
  let stepsWidth = $state(20);
  let editorWidth = $state(40);
  let previewWidth = $state(40);
  let workspaceWidth = $state<number | null>(null);
  type Border = 'steps' | 'preview' | 'left' | 'right';
  let resizing = $state(false);
  let drag: { side: Border; x: number; left: number; total: number; scale: number } | null = null;

  function borderSizes(handle: HTMLElement, side: Border) {
    const panels = handle.parentElement!;
    if (side === 'left' || side === 'right') {
      return { side, left: panels.getBoundingClientRect().width, total: window.innerWidth - 16, scale: side === 'left' ? -2 : 2 };
    }
    if (showSteps) stepsWidth = panels.querySelector('nav')!.getBoundingClientRect().width;
    editorWidth = panels.querySelector('.editor')!.getBoundingClientRect().width;
    if (showPreview) previewWidth = panels.querySelector('aside')!.getBoundingClientRect().width;
    const left = side === 'steps' ? stepsWidth : editorWidth;
    const right = side === 'steps' ? editorWidth : previewWidth;
    return { side, left, total: left + right, scale: 1 };
  }

  function resizeBorder(side: Border, left: number, total: number) {
    if (side === 'left' || side === 'right') {
      workspaceWidth = Math.min(total, Math.max(240 + (showSteps ? 160 : 0) + (showPreview ? 160 : 0), left));
      return;
    }
    left = Math.max(side === 'steps' ? 160 : 240, Math.min(left, total - (side === 'steps' ? 240 : 160)));
    if (side === 'steps') { stepsWidth = left; editorWidth = total - left; }
    else { editorWidth = left; previewWidth = total - left; }
  }
  let preview = $state('');
  let inlineImages = $state<Record<string, string>>({});
  const inlineImageRequests = new Map<string, Promise<void>>();
  const previewBlobUrls = new Set<string>();
  const previewFigureBlobUrls = new Map<HTMLElement, string>();
  let previewMediaObserver: IntersectionObserver | null = null;
  let previewRequestedFigures = new WeakSet<HTMLElement>();
  let previewFigureKeys = new WeakMap<HTMLElement, string>();
  let previewLoadGeneration = 0;
  let previewProjectSnapshot: Project | null = null;
  let previewInitializedSession = -1;
  let previewDocumentReady = false;
  let previewLoadedProjectId = '';
  let latestPreviewHtml = '';
  let lightbox = $state<{ url: string; alt: string } | null>(null);
  let lightboxDialog = $state<HTMLDialogElement>();
  function bytesToBlobUrl(payload: ArrayBuffer | Uint8Array, mimeType: string): string | null {
    const bytes = payload instanceof Uint8Array ? payload : payload instanceof ArrayBuffer ? new Uint8Array(payload) : null;
    if (!bytes || bytes.byteLength === 0) return null;
    return URL.createObjectURL(new Blob([bytes as BlobPart], { type: mimeType }));
  }
  function closeLightbox() {
    lightbox = null;
    if (lightboxDialog?.open) lightboxDialog.close();
  }
  function openLightbox(url: string, alt: string) {
    lightbox = { url, alt };
    queueMicrotask(() => {
      if (lightboxDialog && !lightboxDialog.open) lightboxDialog.showModal();
    });
  }
  function disconnectPreviewMediaObserver() {
    previewMediaObserver?.disconnect();
    previewMediaObserver = null;
  }
  function previewMediaKey(projectId: string, block: Block): string | null {
    if (block.type === 'image') return JSON.stringify([projectId, 'image', block.path, null]);
    if (block.type === 'editedimage') return JSON.stringify([projectId, 'image', block.path, block.edit]);
    if (block.type === 'video') return JSON.stringify([projectId, 'video', block.path, null]);
    if (block.type === 'editedvideo') {
      return JSON.stringify([projectId, 'video', block.path, block.original, block.start_ms, block.end_ms, block.binding ?? null]);
    }
    return null;
  }
  function revokePreviewFigureBlobUrl(figure: HTMLElement) {
    const previous = previewFigureBlobUrls.get(figure);
    if (!previous) return;
    previewFigureBlobUrls.delete(figure);
    previewBlobUrls.delete(previous);
    URL.revokeObjectURL(previous);
    if (lightbox?.url === previous) closeLightbox();
  }
  function setPreviewFigureBlobUrl(figure: HTMLElement, url: string) {
    revokePreviewFigureBlobUrl(figure);
    previewBlobUrls.add(url);
    previewFigureBlobUrls.set(figure, url);
  }
  function revokePreviewBlobUrls() {
    for (const url of previewBlobUrls) URL.revokeObjectURL(url);
    previewBlobUrls.clear();
    previewFigureBlobUrls.clear();
    closeLightbox();
  }
  function inlineImageKey(projectId: string, block: Extract<Block, { type: 'image' | 'editedimage' }>) {
    return JSON.stringify([projectId, block.path, block.type === 'editedimage' ? block.edit : null]);
  }
  function clearInlineImages() {
    for (const url of Object.values(inlineImages)) URL.revokeObjectURL(url);
    inlineImages = {};
    inlineImageRequests.clear();
  }
  function resetPreviewFigure(figure: HTMLElement, label: string) {
    revokePreviewFigureBlobUrl(figure);
    previewRequestedFigures.delete(figure);
    previewFigureKeys.delete(figure);
    const doc = figure.ownerDocument;
    const slot = doc.createElement('div');
    slot.className = 'preview-media-slot';
    slot.setAttribute('role', 'status');
    slot.textContent = label;
    const current = figure.querySelector('a, video, .preview-media-error, .preview-media-slot');
    if (current) current.replaceWith(slot);
    else figure.prepend(slot);
    figure.dataset.mediaState = 'loading';
    if (previewMediaObserver) {
      previewMediaObserver.unobserve(figure);
      previewMediaObserver.observe(figure);
    } else {
      requestPreviewFigure(figure, previewLoadGeneration);
    }
  }
  function invalidateInlineImage(path: string, resetPreview = true) {
    const next: Record<string, string> = {};
    for (const [key, url] of Object.entries(inlineImages)) {
      if (JSON.parse(key)[1] === path) URL.revokeObjectURL(url);
      else next[key] = url;
    }
    inlineImages = next;
    for (const key of [...inlineImageRequests.keys()]) {
      if (JSON.parse(key)[1] === path) inlineImageRequests.delete(key);
    }
    if (!resetPreview) return;
    const doc = frame?.contentDocument;
    if (!doc) return;
    for (const figure of doc.querySelectorAll<HTMLElement>('figure[data-preview-media="image"]')) {
      if (figure.dataset.mediaPath === path && previewRequestedFigures.has(figure)) {
        resetPreviewFigure(figure, 'Caricamento immagine…');
      }
    }
  }
  function teardownPreviewMedia() {
    disconnectPreviewMediaObserver();
    previewLoadGeneration++;
    revokePreviewBlobUrls();
  }
  function resetProjectSession() {
    projectSession++;
    publicationReady = false;
    publishProblems = [];
    clearInlineImages();
    previewDocumentReady = false;
    previewLoadedProjectId = '';
    previewProjectSnapshot = null;
    latestPreviewHtml = '';
    preview = '';
    pendingPreviewTarget = null;
    teardownPreviewMedia();
  }
  $effect(() => () => {
    clearInlineImages();
    teardownPreviewMedia();
  });
  $effect(() => {
    const currentProject = project;
    const currentStep = step;
    if (!currentProject || !currentStep) return;
    const projectId = currentProject.id;
    const session = projectSession;
    for (const block of currentStep.blocks) {
      if (block.type !== 'image' && block.type !== 'editedimage') continue;
      const key = inlineImageKey(projectId, block);
      if (inlineImages[key] || inlineImageRequests.has(key)) continue;
      const edit = block.type === 'editedimage' ? $state.snapshot(block.edit) : null;
      const request = invoke<ArrayBuffer>('project_preview_image', { projectId, path: block.path, edit })
        .then(payload => {
          const url = bytesToBlobUrl(payload, 'image/png');
          if (!url) return;
          if (session === projectSession && inlineImageRequests.get(key) === request && project?.id === projectId) {
            const previous = inlineImages[key];
            if (previous) URL.revokeObjectURL(previous);
            inlineImages = { ...inlineImages, [key]: url };
          } else {
            URL.revokeObjectURL(url);
          }
        })
        .catch(() => {})
        .finally(() => {
          if (inlineImageRequests.get(key) === request) inlineImageRequests.delete(key);
        });
      inlineImageRequests.set(key, request);
    }
  });
  let previewError = $state('');
  let guides = $state<GuideOption[]>([]);
  let guideError = $state('');
  const pathProblems = $derived(references().filter(ref => !ref.label.trim() || !ref.target || !ref.target.id ||
    !(ref.target.type === 'step' ? project?.steps : guides)?.some(item => item.id === ref.target!.id)));

  function references() {
    const refs: { source: string; label: string; target: Target | null }[] = [];
    for (const item of project?.steps || []) {
      const source = item.title || item.id;
      for (const [index, block] of item.blocks.entries()) {
        if (block.type === 'choice') {
          if (!block.alternatives.length) refs.push({ source, label: `Scelta ${index + 1}: alternative mancanti`, target: null });
          for (const alternative of block.alternatives) refs.push({ source, ...alternative });
        } else if (block.type === 'stepref') refs.push({ source, label: block.label, target: { type: 'step', id: block.step } });
        else if (block.type === 'guideref') refs.push({ source, label: block.label, target: { type: 'guide', id: block.guide } });
      }
      if (item.error_path) refs.push({ source, label: 'In caso di errore', target: item.error_path });
      if (item.alternative !== null) refs.push({ source, label: 'In caso di errore (legacy)', target: { type: 'step', id: item.alternative } });
    }
    return refs;
  }
  let frame = $state<HTMLIFrameElement>();
  const blocked = $derived(busy || dirty || saving || recovery.conflict || editingImage !== null);

  function content(): Content {
    const { title, tags, authors, maintainer, steps } = $state.snapshot(project!);
    return { title, tags, authors, maintainer, steps };
  }

  function load(value: Project) {
    resetProjectSession();
    generation++;
    draftIds.clear();
    editingImage = null;
    for (const step of value.steps) for (const block of step.blocks) {
      if (block.type === 'text' && !block.id) block.id = `testo-${crypto.randomUUID()}`;
    }
    project = value;
    guides = [];
    guideError = '';
    statusMessage = '';
    publication = draftPublication();
    tags = value.tags.join(', ');
    authors = value.authors.join(', ');
    selected = value.steps[0]?.id || '';
    scrolledPreviewStep = '';
    savedPreviewScroll = 0;
    pendingPreviewTarget = null;
    past = [];
    future = [];
    checkpoint = content();
    typingGroup = '';
    dirty = false;
    hasLocalEdits = false;
    error = '';
  }

  function protectClose(value: boolean) {
    if (!isTauri()) return;
    ++closeSequence;
    try { sessionStorage.setItem(closeSequenceKey, String(closeSequence)); }
    catch { error = 'Sequenza protezione reload non memorizzata: attendere il salvataggio'; }
    void invoke('set_project_dirty', { dirty: value, sequence: closeSequence }).catch(cause => { error = `Protezione chiusura non disponibile: ${cause}`; });
  }

  function changed(record = true, typing = '', next?: Content) {
    if (editingBlocked) return;
    editingImage = null;
    statusMessage = '';
    publishProblems = [];
    publication = draftPublication(publication.withdrawn, publication.previous_versions);
    const now = performance.now();
    if (record) {
      if (!typing || typing !== typingGroup || now - typedAt > 500) {
        past.push(checkpoint);
        if (past.length > 100) past.shift();
      }
      future = [];
    }
    typingGroup = typing;
    typedAt = now;
    checkpoint = next ?? content();
    edit++;
    dirty = true;
    hasLocalEdits = true;
    error = '';
    try { sessionStorage.setItem(localKey, JSON.stringify($state.snapshot(project))); }
    catch { error = 'Cache frontend non disponibile: attendere il salvataggio prima del reload'; }
    protectClose(true);
    clearTimeout(timer);
    timer = setTimeout(save, Number((globalThis as { __TEST_AUTOSAVE_MS__?: number }).__TEST_AUTOSAVE_MS__) || 400);
  }

  function history(redo: boolean) {
    if (!project) return;
    const source = redo ? future : past;
    const target = redo ? past : future;
    const value = source.pop();
    if (!value) return;
    target.push(content());
    Object.assign(project, structuredClone($state.snapshot(value)));
    tags = project.tags.join(', ');
    authors = project.authors.join(', ');
    if (!project.steps.some(s => s.id === selected)) selected = project.steps[0]?.id || '';
    pendingPreviewTarget = null;
    changed(false);
  }

  function addStep() {
    if (!project) return;
    const id = `passaggio-${crypto.randomUUID()}`;
    project.steps.push({ id, title: '', expected: '', alternative: null, blocks: [] });
    selected = id;
    changed();
  }

  function deleteStep(index: number) {
    if (!project) return;
    const involved = references().filter(ref => ref.target?.type === 'step' && ref.target.id === project!.steps[index].id);
    if (involved.length && !window.confirm(`Eliminare il passaggio? Riferimenti coinvolti:\n${involved.map(ref => `${ref.source}: ${ref.label || 'Etichetta mancante'}`).join('\n')}\nI riferimenti resteranno visibili come destinazioni mancanti. Annulla ripristina la stessa identità.`)) return;
    project.steps.splice(index, 1);
    if (!project.steps.some(s => s.id === selected)) selected = project.steps[index]?.id || project.steps[index - 1]?.id || '';
    changed();
  }

  function move<T>(items: T[], index: number, direction: number) {
    if (items === step?.blocks) materializeErrorPath();
    const next = index + direction;
    if (next < 0 || next >= items.length) return;
    [items[index], items[next]] = [items[next], items[index]];
    if (items === step?.blocks) queueBlockTarget(next);
    changed();
  }

  function insertAction(index: number, draft: boolean, action: EditorAction, before: Document, after: Document) {
    if (!step || editingBlocked || flushingAction) return;
    const current = editorEntries.find(entry => entry.index === index && entry.draft === draft)?.block;
    if (current?.type !== 'text') return;
    materializeErrorPath();
    if (draft) draftIds.delete(`${step.id}:${index}`);
    const text = (document: Document): Block => ({ type: 'text', id: `testo-${crypto.randomUUID()}`, document });
    const blocks: Block[] = [];
    if (before.content.length) blocks.push({ ...current, document: before });
    const position = index + blocks.length;
    if (action === 'command') blocks.push({ type: 'command', label: '', text: '' });
    if (action === 'warning') blocks.push({ type: 'warning', text: '' });
    if (action === 'choice') blocks.push({ type: 'choice', alternatives: [{ label: '', target: null }] });
    const hadErrorPath = step.blocks.some(block => block.type === 'errorpath');
    if (action === 'error' && !hadErrorPath) blocks.push({ type: 'errorpath' });
    if (after.content.length) blocks.push(text(after));
    step.blocks.splice(index, draft ? 0 : 1, ...blocks);
    if (['command', 'warning', 'choice'].includes(action) || (action === 'error' && !hadErrorPath)) {
      queueBlockTarget(position);
    } else if (action === 'error') {
      const existingErrorIndex = step.blocks.findIndex(block => block.type === 'errorpath');
      if (existingErrorIndex >= 0) queueBlockTarget(existingErrorIndex);
    }
    changed();
    if (action === 'image') chooseImage(position);
    else if (action === 'capture') void chooseCapture(position);
    else if (action === 'video') chooseVideo(position);
    else if (action === 'record') void chooseRecording(position).catch(cause => error = String(cause));
    else if (action === 'error') {
      requestAnimationFrame(() => document.querySelector<HTMLElement>('[aria-label="Percorso di errore"] select')?.focus());
    } else focusBlock(position, 1, true);
  }

  async function copyCommand(button: HTMLButtonElement) {
    const text = button.parentElement!.querySelector('textarea')!;
    const status = button.parentElement!.querySelector('[role="status"]')!;
    try {
      await navigator.clipboard.writeText(text.value);
      status.textContent = 'Copiato. Nessun comando eseguito.';
    } catch {
      text.focus();
      text.select();
      status.textContent = 'Copia non disponibile: testo selezionato, premi Ctrl+C.';
    }
  }

  function changeText(index: number, document: Document, typing: boolean, draft = false, nodePath?: string) {
    if (!step || editingBlocked) return;
    if (draft) {
      materializeErrorPath();
      const entry = editorEntries.find(entry => entry.index === index && entry.draft);
      const id = entry?.block.type === 'text' ? entry.block.id : `testo-${crypto.randomUUID()}`;
      draftIds.delete(`${step.id}:${index}`);
      step.blocks.splice(index, 0, { type: 'text', id, document });
      queueBlockTarget(index, { nodePath });
      changed(true, typing ? id : '');
      return;
    }
    const block = step.blocks[index];
    if (block?.type !== 'text') return;
    const next = { ...checkpoint, steps: checkpoint.steps.map(item => item.id === step!.id
      ? { ...item, blocks: item.blocks.map((value, position) => position === index && value.type === 'text' ? { ...value, document } : value) }
      : item) };
    block.document = document;
    queueBlockTarget(index, { nodePath });
    changed(true, typing ? block.id : '', next);
  }

  let scrolledPreviewStep = '';
  let savedPreviewScroll = 0;
  let pendingPreviewTarget: PreviewEditTarget | null = null;

  function currentStepIndex(): number {
    return project ? project.steps.findIndex(item => item.id === selected) : -1;
  }

  function queuePreviewTarget(target: PreviewEditTarget | null) {
    pendingPreviewTarget = target;
  }

  function queueStepTitleTarget() {
    const stepIndex = currentStepIndex();
    if (stepIndex < 0 || !selected) return;
    pendingPreviewTarget = { kind: 'step-title', stepId: selected, stepIndex };
  }

  function queueBlockTarget(blockIndex: number, extra?: { nodePath?: string; caption?: boolean }) {
    const stepIndex = currentStepIndex();
    if (stepIndex < 0 || !selected) return;
    pendingPreviewTarget = { kind: 'block', stepId: selected, stepIndex, blockIndex, ...extra };
  }

  function consumePendingPreviewTarget(doc: globalThis.Document, win: Window | null, restoreScroll = false): boolean {
    if (!pendingPreviewTarget) return false;
    const target = pendingPreviewTarget;
    pendingPreviewTarget = null;
    if (restoreScroll && win) win.scrollTo(win.scrollX, savedPreviewScroll);
    scrollPreviewToTarget(doc, target);
    if (win) savedPreviewScroll = win.scrollY;
    if (selected) scrolledPreviewStep = selected;
    return true;
  }

  function applyPreviewTheme() {
    if (frame?.contentDocument) frame.contentDocument.documentElement.dataset.theme = theme;
  }

  function scrollPreviewToStep(stepId: string): boolean {
    const doc = frame?.contentDocument;
    const win = frame?.contentWindow;
    if (!doc || !win || !stepId) return false;
    const target = doc.getElementById(stepId);
    if (!target) return false;
    const rect = target.getBoundingClientRect();
    const top = Math.max(0, rect.top + win.scrollY);
    win.scrollTo(win.scrollX, top);
    savedPreviewScroll = win.scrollY;
    return rect.height > 0;
  }

  type PreviewMediaLoad = {
    figure: HTMLElement;
    expectedKey: string;
    generation: number;
    mimeType: 'image/png' | 'video/mp4';
    invalidMessage: string;
    errorPrefix: string;
    slotSelector: string;
    fetchBytes: () => Promise<ArrayBuffer>;
    createElement: (doc: globalThis.Document, url: string) => HTMLElement;
  };

  async function loadPreviewMedia(params: PreviewMediaLoad) {
    const { figure, expectedKey, generation } = params;
    const isStale = () =>
      generation !== previewLoadGeneration ||
      !figure.isConnected ||
      previewFigureKeys.get(figure) !== expectedKey;
    try {
      const payload = await params.fetchBytes();
      const url = bytesToBlobUrl(payload, params.mimeType);
      if (!url) throw new Error(params.invalidMessage);
      if (isStale()) {
        URL.revokeObjectURL(url);
        return;
      }
      setPreviewFigureBlobUrl(figure, url);
      const element = params.createElement(figure.ownerDocument, url);
      const current = figure.querySelector(params.slotSelector);
      if (current) current.replaceWith(element);
      else figure.prepend(element);
      figure.dataset.mediaState = 'loaded';
    } catch (cause) {
      if (isStale()) return;
      revokePreviewFigureBlobUrl(figure);
      const alert = figure.ownerDocument.createElement('div');
      alert.className = 'preview-media-error';
      alert.setAttribute('role', 'alert');
      alert.textContent = `${params.errorPrefix}: ${String(cause)}`;
      const current = figure.querySelector(params.slotSelector);
      if (current) current.replaceWith(alert);
      else figure.prepend(alert);
      figure.dataset.mediaState = 'error';
    }
  }

  function loadPreviewImage(params: {
    figure: HTMLElement;
    projectId: string;
    path: string;
    edit: ImageEdit | null;
    alt: string;
    expectedKey: string;
    generation: number;
  }) {
    return loadPreviewMedia({
      figure: params.figure,
      expectedKey: params.expectedKey,
      generation: params.generation,
      mimeType: 'image/png',
      invalidMessage: 'Immagine PNG non valida',
      errorPrefix: 'Immagine non disponibile',
      slotSelector: '.preview-media-slot, a, .preview-media-error',
      fetchBytes: () => invoke<ArrayBuffer>('project_preview_image', {
        projectId: params.projectId,
        path: params.path,
        edit: params.edit,
      }),
      createElement: (doc, url) => {
        const link = doc.createElement('a');
        link.href = url;
        const img = doc.createElement('img');
        img.src = url;
        img.alt = params.alt.trim() ? params.alt : '';
        link.append(img);
        return link;
      },
    });
  }

  function loadPreviewVideo(params: {
    figure: HTMLElement;
    projectId: string;
    block: Extract<Block, { type: 'video' | 'editedvideo' }>;
    expectedKey: string;
    generation: number;
  }) {
    return loadPreviewMedia({
      figure: params.figure,
      expectedKey: params.expectedKey,
      generation: params.generation,
      mimeType: 'video/mp4',
      invalidMessage: 'Video MP4 non valido',
      errorPrefix: 'Video non disponibile',
      slotSelector: '.preview-media-slot, video, .preview-media-error',
      fetchBytes: () => invoke<ArrayBuffer>('project_preview_video', {
        projectId: params.projectId,
        block: params.block,
      }),
      createElement: (doc, url) => {
        const video = doc.createElement('video');
        video.controls = true;
        video.preload = 'metadata';
        video.src = url;
        if (params.block.alt.trim()) {
          video.setAttribute('aria-label', params.block.alt);
          video.textContent = params.block.alt;
        }
        return video;
      },
    });
  }

  function requestPreviewFigure(figure: HTMLElement, generation: number) {
    if (previewRequestedFigures.has(figure) || !figure.isConnected) return;
    const snapshot = previewProjectSnapshot;
    if (!snapshot) return;
    const stepIndex = Number(figure.dataset.stepIndex);
    const blockIndex = Number(figure.dataset.blockIndex);
    const block = snapshot.steps[stepIndex]?.blocks[blockIndex];
    if (!block) return;
    const key = previewMediaKey(snapshot.id, block);
    if (!key) return;
    if (figure.dataset.previewMedia === 'image' && (block.type === 'image' || block.type === 'editedimage')) {
      previewRequestedFigures.add(figure);
      previewFigureKeys.set(figure, key);
      const edit = block.type === 'editedimage' ? block.edit : null;
      void loadPreviewImage({ figure, projectId: snapshot.id, path: block.path, edit, alt: block.alt, expectedKey: key, generation });
      return;
    }
    if (figure.dataset.previewMedia === 'video' && (block.type === 'video' || block.type === 'editedvideo')) {
      previewRequestedFigures.add(figure);
      previewFigureKeys.set(figure, key);
      void loadPreviewVideo({ figure, projectId: snapshot.id, block, expectedKey: key, generation });
    }
  }

  function ensurePreviewMediaObserver(doc: globalThis.Document, win: Window | null, generation: number): IntersectionObserver | null {
    if (previewMediaObserver) return previewMediaObserver;
    const Observer = (win as (Window & typeof globalThis) | null)?.IntersectionObserver;
    if (!Observer) return null;
    const observer = new Observer(entries => {
      if (generation !== previewLoadGeneration) {
        observer.disconnect();
        return;
      }
      for (const entry of entries) {
        if (!entry.isIntersecting) continue;
        const figure = entry.target as HTMLElement;
        observer.unobserve(figure);
        requestPreviewFigure(figure, generation);
      }
    }, { root: doc, rootMargin: '200px 0px' });
    previewMediaObserver = observer;
    return observer;
  }

  function observePreviewFigure(
    doc: globalThis.Document,
    win: Window | null,
    figure: HTMLElement,
    key: string | null,
    generation: number,
  ) {
    if (key) previewFigureKeys.set(figure, key);
    const observer = ensurePreviewMediaObserver(doc, win, generation);
    if (observer) observer.observe(figure);
    else requestPreviewFigure(figure, generation);
  }

  function hydratePreviewMedia(doc: globalThis.Document, win: Window, generation: number) {
    const snapshot = previewProjectSnapshot;
    if (!snapshot) return;
    doc.addEventListener('click', event => {
      const target = event.target as HTMLElement | null;
      const link = target?.closest?.('figure[data-preview-media="image"] a[href^="blob:"]') as HTMLAnchorElement | null;
      if (!link) return;
      event.preventDefault();
      const img = link.querySelector('img');
      openLightbox(link.href, img?.alt ?? '');
    });
    const figures = doc.querySelectorAll<HTMLElement>('figure[data-preview-media]');
    for (const figure of figures) {
      const stepIndex = Number(figure.dataset.stepIndex);
      const blockIndex = Number(figure.dataset.blockIndex);
      const block = snapshot.steps[stepIndex]?.blocks[blockIndex];
      const key = block ? previewMediaKey(snapshot.id, block) : null;
      observePreviewFigure(doc, win, figure, key, generation);
    }
  }

  function patchPreviewInPlace(doc: globalThis.Document, win: Window | null, html: string, snapshot: Project) {
    const generation = previewLoadGeneration;
    reconcilePreviewBody(doc, html, snapshot, {
      mediaKey: previewMediaKey,
      getFigureKey: figure => previewFigureKeys.get(figure),
      onReuseFigure: (figure, key, alt) => {
        previewFigureKeys.set(figure, key);
        const url = previewFigureBlobUrls.get(figure);
        if (url && lightbox?.url === url && lightbox.alt !== alt) {
          lightbox = { url, alt };
        }
      },
      onAddFigure: (figure, key) => {
        observePreviewFigure(doc, win, figure, key, generation);
      },
      onRemoveFigure: figure => {
        previewMediaObserver?.unobserve(figure);
        revokePreviewFigureBlobUrl(figure);
        previewRequestedFigures.delete(figure);
        previewFigureKeys.delete(figure);
      },
    });
    applyPreviewTheme();
    if (!consumePendingPreviewTarget(doc, win) && selected && scrolledPreviewStep !== selected && scrollPreviewToStep(selected)) {
      scrolledPreviewStep = selected;
    }
  }

  function onPreviewLoad() {
    if (!preview) return;
    const generation = ++previewLoadGeneration;
    disconnectPreviewMediaObserver();
    revokePreviewBlobUrls();
    previewRequestedFigures = new WeakSet();
    previewFigureKeys = new WeakMap();
    previewDocumentReady = true;
    previewLoadedProjectId = previewProjectSnapshot?.id ?? '';
    applyPreviewTheme();
    const doc = frame?.contentDocument;
    const win = frame?.contentWindow;
    if (win && !(doc && consumePendingPreviewTarget(doc, win, true))) {
      if (selected && scrolledPreviewStep !== selected) {
        if (scrollPreviewToStep(selected)) scrolledPreviewStep = selected;
      } else {
        win.scrollTo(win.scrollX, savedPreviewScroll);
      }
    }
    if (doc && win) hydratePreviewMedia(doc, win, generation);
  }

  let previewSequence = 0;
  let previewRunning = false;
  let pendingPreview: { value: Project; sequence: number } | undefined;
  async function runPreview() {
    if (previewRunning) return;
    previewRunning = true;
    try {
      while (pendingPreview) {
        const { value, sequence } = pendingPreview;
        pendingPreview = undefined;
        try {
          const html = await invoke<string>('preview_project', { project: value });
          if (sequence === previewSequence) {
            previewProjectSnapshot = value;
            latestPreviewHtml = html;
            if (
              showPreview &&
              previewDocumentReady &&
              previewLoadedProjectId === value.id &&
              frame?.contentDocument?.body
            ) {
              patchPreviewInPlace(frame.contentDocument, frame.contentWindow, html, value);
            } else {
              if (scrolledPreviewStep === selected && frame?.contentWindow) {
                savedPreviewScroll = frame.contentWindow.scrollY;
              }
              previewDocumentReady = false;
              preview = html;
            }
            previewError = '';
          }
        } catch (cause) {
          if (sequence === previewSequence) {
            preview = '';
            latestPreviewHtml = '';
            previewDocumentReady = false;
            previewLoadedProjectId = '';
            previewProjectSnapshot = null;
            teardownPreviewMedia();
            previewError = String(cause);
          }
        }
      }
    } finally { previewRunning = false; }
  }
  $effect(() => { theme; frame; applyPreviewTheme(); });
  $effect(() => {
    if (!showPreview) {
      previewDocumentReady = false;
      teardownPreviewMedia();
      if (latestPreviewHtml) preview = latestPreviewHtml;
    }
  });
  $effect(() => {
    const stepId = selected;
    if (!frame || !stepId) return;
    if (stepId !== scrolledPreviewStep && scrollPreviewToStep(stepId)) {
      scrolledPreviewStep = stepId;
    }
  });
  $effect(() => {
    if (!project) {
      ++previewSequence;
      pendingPreview = undefined;
      scrolledPreviewStep = '';
      savedPreviewScroll = 0;
      preview = '';
      latestPreviewHtml = '';
      previewDocumentReady = false;
      previewLoadedProjectId = '';
      previewProjectSnapshot = null;
      previewInitializedSession = -1;
      teardownPreviewMedia();
      return;
    }
    const id = project.id;
    const title = project.title;
    const tags = $state.snapshot(project.tags);
    const authors = $state.snapshot(project.authors);
    const maintainer = project.maintainer;
    const steps = $state.snapshot(project.steps);
    const session = untrack(() => projectSession);
    const value: Project = untrack(() => ({
      ...$state.snapshot(project!),
      id,
      title,
      tags,
      authors,
      maintainer,
      steps,
    }));
    const sequence = ++previewSequence;
    pendingPreview = undefined;
    if (previewInitializedSession !== session) {
      previewInitializedSession = session;
      pendingPreview = { value, sequence };
      void runPreview();
      return () => { ++previewSequence; };
    }
    const refresh = setTimeout(() => {
      pendingPreview = { value, sequence };
      void runPreview();
    }, 80);
    return () => { ++previewSequence; clearTimeout(refresh); };
  });

  async function refreshGuides(session = projectSession, projectId = project?.id) {
    const sequence = ++guidesSequence;
    try {
      const result = await invoke<GuideOption[]>('guide_options');
      if (session !== projectSession || sequence !== guidesSequence || project?.id !== projectId) return;
      guides = result;
      guideError = '';
    } catch (cause) {
      if (session !== projectSession || sequence !== guidesSequence || project?.id !== projectId) return;
      guideError = String(cause);
    }
  }

  function loadProjectContext() {
    if (!project) return;
    const session = projectSession;
    const projectId = project.id;
    const startEdit = edit;
    void (async () => {
      try {
        const status = await invoke<PublicationStatus>('project_publication_status');
        if (session !== projectSession || project?.id !== projectId) return;
        publication = edit === startEdit
          ? status
          : draftPublication(status.withdrawn, status.previous_versions);
        publicationReady = true;
      } catch (cause) {
        if (session !== projectSession || project?.id !== projectId) return;
        error = String(cause);
      }
    })();
    void refreshGuides(session, projectId);
  }

  async function publish() {
    if (!project || actionBlocked) return;
    statusMessage = '';
    if (dirty || savePromise) {
      await flushSave();
      if (dirty || error || !project || editingBlocked) return;
    }
    busy = true;
    error = '';
    publishProblems = [];
    publication.error = null;
    publication.cleanup_warning = null;
    try {
      if (isTauri()) await invoke('set_project_dirty', { dirty: false, sequence: closeSequence });
      const result = await invoke<{ project: Project; status: PublicationStatus }>('publish_project');
      project.revision = result.project.revision;
      project.schema_version = result.project.schema_version;
      publication = result.status;
      if (result.status.published && !result.status.error) {
        statusMessage = 'Guida pubblicata';
      }
    } catch (cause) {
      const message = cause instanceof Error ? cause.message : String(cause);
      error = message;
      publishProblems = message.split('\n').map(line => line.trim()).filter(Boolean);
    }
    finally { busy = false; }
  }

  async function withdraw() {
    if (!project || blocked || !window.confirm('Ritirare questa guida dal catalogo operativo? La destinazione precedente mostrerà un avviso. Sorgenti e tutte le versioni saranno conservati; le copie offline già distribuite non sono revocate.')) return;
    statusMessage = '';
    busy = true;
    error = '';
    try { publication = await invoke<PublicationStatus>('withdraw_project', { confirmed: true }); }
    catch (cause) { error = String(cause); }
    finally { busy = false; }
  }

  async function cleanup() {
    if (!project || actionBlocked || !window.confirm('Eliminare soltanto le versioni precedenti e le relative risorse? Le eliminazioni vengono sincronizzate da OneDrive e possono arrivare sugli altri PC prima delle nuove risorse, riducendo le possibilità di recupero: OneDrive non è un backup. La pubblicazione corrente, le sue risorse e i sorgenti sono protetti.')) return;
    const startEdit = edit;
    statusMessage = '';
    busy = true;
    error = '';
    try {
      await invoke('cleanup_project_publications', { confirmed: true });
      const status = await invoke<PublicationStatus>('project_publication_status');
      publication = (dirty || edit !== startEdit)
        ? draftPublication(status.withdrawn, status.previous_versions)
        : status;
    }
    catch (cause) { error = String(cause); }
    finally { busy = false; }
  }

  async function save() {
    if (savePromise) return savePromise;
    if (!project || !dirty || editingBlocked) return;
    clearTimeout(timer);
    const revision = edit;
    saving = true;
    error = '';
    const run = (async () => {
      try {
        const saved = await invoke<Project>('save_project', { project: $state.snapshot(project) });
        project.revision = saved.revision;
        project.schema_version = saved.schema_version;
        publication = draftPublication(publication.withdrawn, publication.previous_versions);
        if (edit === revision) {
          dirty = false;
          sessionStorage.removeItem(localKey);
          recovery = { available: false, conflict: false };
          protectClose(false);
        }
        error = '';
      } catch (cause) {
        error = String(cause);
        try {
          await invoke('preserve_local_project', { project: $state.snapshot(project) });
          recovery = await invoke('project_recovery');
        } catch (preservation) { error += ` · Recupero non completato: ${preservation}`; }
      } finally {
        saving = false;
        savePromise = null;
        if (dirty && !error) timer = setTimeout(save, Number((globalThis as { __TEST_AUTOSAVE_MS__?: number }).__TEST_AUTOSAVE_MS__) || 400);
      }
    })();
    savePromise = run;
    return run;
  }

  async function flushSave() {
    while (savePromise || (project && dirty && !editingBlocked)) {
      if (savePromise) {
        await savePromise;
        if (error || !project || editingBlocked) return;
      }
      if (project && dirty && !editingBlocked) {
        await save();
        if (error || !project || editingBlocked) return;
      }
    }
  }

  async function chooseArchive(create = false) {
    busy = true;
    error = '';
    try {
      const selected = await invoke<ArchiveView | null>('choose_archive', { create });
      if (selected) { resetProjectSession(); archive = selected.root; projects = selected.projects; project = null; }
    } catch (cause) { error = String(cause); }
    finally { busy = false; }
  }

  async function open(id?: string) {
    busy = true;
    error = '';
    try {
      load(await invoke<Project>(id ? 'open_project' : 'create_project', id ? { id } : {}));
      recovery = await invoke('project_recovery');
      loadProjectContext();
    }
    catch (cause) { error = String(cause); }
    finally { busy = false; }
  }

  async function list() {
    busy = true;
    error = '';
    try { projects = await invoke<ProjectSummary[]>('list_projects'); resetProjectSession(); project = null; }
    catch (cause) { error = String(cause); }
    finally { busy = false; }
  }

  async function resolve(local: boolean) {
    if (!project || busy || saving) return;
    busy = true;
    try {
      if (dirty && hasLocalEdits) await invoke('preserve_local_project', { project: $state.snapshot(project) });
      const value = await invoke<Project>('resolve_project_recovery', { local });
      if (local) {
        resetProjectSession();
        project = value;
        checkpoint = content();
        tags = value.tags.join(', ');
        authors = value.authors.join(', ');
        if (!value.steps.some(s => s.id === selected)) selected = value.steps[0]?.id || '';
        dirty = false;
        hasLocalEdits = false;
        error = '';
        publication = draftPublication(publication.withdrawn, publication.previous_versions);
      } else load(value);
      sessionStorage.removeItem(localKey);
      protectClose(false);
      recovery = await invoke('project_recovery');
      recovery.conflict = false;
      const session = projectSession;
      const projectId = project.id;
      const status = await invoke<PublicationStatus>('project_publication_status');
      if (session === projectSession && project?.id === projectId) {
        publication = status;
        publicationReady = true;
      }
      void refreshGuides(session, projectId);
    } catch (cause) {
      error = String(cause);
      try { recovery = await invoke('project_recovery'); }
      catch { recovery.conflict = true; }
    }
    finally { busy = false; }
  }

  async function leaveRecovered() {
    busy = true;
    try {
      if (dirty && hasLocalEdits) await invoke('preserve_local_project', { project: $state.snapshot(project) });
      await invoke('leave_recovered_project');
      protectClose(false);
      sessionStorage.removeItem(localKey);
      resetProjectSession();
      project = null;
      dirty = false;
      hasLocalEdits = false;
      recovery = { available: false, conflict: false };
      projects = await invoke('list_projects');
      error = '';
    } catch (cause) { error = String(cause); }
    finally { busy = false; }
  }

  onMount(() => {
    if (!isTauri()) return;
    busy = true;
    void refreshRecordings();
    void (async () => {
      try {
        const session = await invoke<{ archive: ArchiveView; project: Project | null; dirty: boolean; sequence: number } | null>('resume_projects');
        if (!session) return;
        closeSequence = Math.max(closeSequence, session.sequence || 0);
        archive = session.archive.root;
        projects = session.archive.projects;
        if (session.project) {
          load(session.project);
          if (session.dirty) {
            const cached = JSON.parse(sessionStorage.getItem(localKey) || 'null') as Project | null;
            if (cached && cached.id === project?.id) {
              load(cached);
              dirty = true;
              hasLocalEdits = true;
              await invoke('preserve_local_project', { project: cached });
            } else dirty = true;
            error = 'Sessione interrotta: scegliere la versione da riaprire; nessun lavoro scartato';
          }
          recovery = await invoke('project_recovery');
          if (session.dirty && !hasLocalEdits) recovery.conflict = true;
          loadProjectContext();
        }
      } catch (cause) { error = String(cause); }
      finally { busy = false; }
    })();
  });

  $effect(() => {
    const failure = error || publication.error;
    const status = statusMessage;
    notice = failure ? { text: `Errore: ${failure}. Il lavoro locale resta conservato.`, error: true }
      : savePending ? { text: 'Salvataggio…', error: false }
      : status ? { text: status, error: false } : null;
    const timeout = setTimeout(() => { notice = null; if (statusMessage === status) statusMessage = ''; }, 5000);
    return () => clearTimeout(timeout);
  });

  onDestroy(() => clearTimeout(timer));
</script>

<svelte:window onbeforeunload={event => { if (blocked) { event.preventDefault(); event.returnValue = ''; } }}
  onkeydown={event => {
    if (!project || editingBlocked || editingImage !== null || event.defaultPrevented || !(event.ctrlKey || event.metaKey) || event.altKey) return;
    if (event.key.toLowerCase() === 'z' || event.key.toLowerCase() === 'y') {
      event.preventDefault();
      history(event.shiftKey || event.key.toLowerCase() === 'y');
    }
  }} />

<section class="projects-root" aria-label="Progetti della guida">
  <div class="archive-bar">
    <button disabled={blocked} onclick={() => chooseArchive()}>Scegli archivio</button>
    {#if !archive}<button disabled={blocked} onclick={() => chooseArchive(true)}>Crea archivio</button>{/if}
    {#if archive}
      <button disabled={blocked} onclick={() => open()}>Nuova guida</button>
      <span class="archive-selected" title={archive}>Archivio selezionato: {archiveFolderName(archive)}</span>
    {/if}
  </div>
  {#if recordingRecoveryError && !recordingRecoveries.length}
    <p role="alert">Recupero registrazioni non disponibile: {recordingRecoveryError}</p>
  {/if}
  {#if recordingRecoveries.length}
  <details class="panel-card" aria-label="Recupero registrazioni">
    <summary>Registrazioni da recuperare ({recordingRecoveries.length})</summary>
    <div class="panel-card-body">
      <div class="button-row">
        <button disabled={busy} onclick={refreshRecordings}>Aggiorna recupero registrazioni</button>
      </div>
      {#if recordingRecoveryError}<p role="alert">Recupero registrazioni non disponibile: {recordingRecoveryError}</p>{/if}
      {#each recordingRecoveries as item (item.id)}
        <p>Dati di recupero registrazione: <code>{item.path}</code> · Destinazione originaria: {item.target}</p>
        <p>{item.finalized ? 'Finalizzata: riprovare l’associazione soltanto alla destinazione originaria invariata, oppure importare questo file nel blocco desiderato.' : 'Finalizzazione non confermata: il filmato potrebbe essere incompleto o assente. Conservare la cartella e destinazione.json; non considerare il file una registrazione riuscita.'}</p>
        <div class="button-row">
          <button disabled={blocked || !item.finalized} onclick={() => retryRecording(item.id)}>Riprova associazione {item.id}</button>
          <button disabled={blocked} onclick={() => deleteRecording(item.id)}>Elimina recupero {item.id}</button>
        </div>
        {#if item.finalized && item.duration_ms}
          <fieldset class="stack-form" disabled={blocked}>
            <legend>Seleziona un taglio prima dell’associazione (massimo 64 MiB)</legend>
            <p>Il filmato integrale resta privato fuori dal progetto in {item.path}; nel progetto viene copiato il solo intervallo scelto.</p>
            <label>Inizio recupero {item.id} (secondi)<input type="number" min="0" step="0.001" bind:value={item.start} /></label>
            <label>Fine recupero {item.id} (secondi)<input type="number" min="0" max={item.duration_ms / 1000} step="0.001" bind:value={item.end} /></label>
            <div class="button-row">
              <button onclick={() => retryRecording(item.id, item)}>Taglia e associa {item.id}</button>
            </div>
          </fieldset>
        {/if}
      {/each}
    </div>
  </details>
  {/if}
  {@render notification()}
  {#if error && project && dirty && !recovery.conflict}
    <div class="button-row">
      <button disabled={saving || busy} onclick={save}>Riprova salvataggio</button>
    </div>
  {/if}
  {#if project}
    {#if recovery.available}
      <section class="panel-card" aria-label="Recupero del progetto">
        <h3>{recovery.conflict ? 'Conflitto — salvataggi sospesi' : 'Versioni recuperabili'}</h3>
        <p>La bozza locale è conservata con le risorse. Nessuna fusione automatica. Riaprire una versione può sostituire il sorgente: entrambe le versioni saranno conservate prima della sostituzione. Le pubblicazioni non cambiano.</p>
        <div class="button-row">
          <button disabled={busy || saving} onclick={() => resolve(true)}>Riapri versione locale</button>
          <button disabled={busy || saving} onclick={() => resolve(false)}>Riapri versione archivio</button>
          <button disabled={busy || saving} onclick={leaveRecovered}>Elenco — conserva recupero</button>
        </div>
      </section>
    {/if}
    <div class="project-header">
      <button disabled={blocked} onclick={list}>Elenco progetti</button>
      <h3>{project.title || 'Nuova guida — bozza'}</h3>
    </div>
    <div class="publication-status">
      {#if !dirty && publication.published}<p>Versione pubblicata: ogni modifica crea una bozza.</p>{/if}
      {#if publication.cleanup_warning}<p class="cleanup-warning warning" role="note" aria-label="Avviso pulizia automatica">Avviso pulizia automatica: {publication.cleanup_warning}. La guida è stata comunque pubblicata.</p>{/if}
    </div>
    <details class="panel-card metadata-panel">
      <summary>Contenuti e metadati</summary>
      <fieldset class="stack-form" disabled={editingBlocked}>
        <label>Titolo guida <input value={project.title} oninput={event => { if (project) project.title = event.currentTarget.value; queuePreviewTarget({ kind: 'guide-title' }); changed(); }} /></label>
        <label>Tag (separati da virgola) <input bind:value={tags} oninput={event => { tags = event.currentTarget.value; if (project) project.tags = tags.split(',').map(t => t.trim()).filter(Boolean); changed(); }} /></label>
        <label>Autori (separati da virgola) <input bind:value={authors} oninput={event => { authors = event.currentTarget.value; if (project) project.authors = authors.split(',').map(a => a.trim()).filter(Boolean); changed(); }} /></label>
        <label>Responsabile manutenzione <input value={project.maintainer} oninput={event => { if (project) project.maintainer = event.currentTarget.value; changed(); }} /></label>
      </fieldset>
      <p><small>Codice guida: {project.id}</small></p>
    </details>
    <div class="editor-toolbar">
      <button disabled={busy} onclick={() => void refreshGuides()}>Aggiorna guide destinazione</button>
      <button disabled={editingBlocked || !past.length} onclick={() => history(false)}>Annulla</button>
      <button disabled={editingBlocked || !future.length} onclick={() => history(true)}>Ripristina</button>
      <button disabled={busy} aria-pressed={showSteps} onclick={() => showSteps = !showSteps}>{showSteps ? 'Nascondi passaggi' : 'Mostra passaggi'}</button>
      <button disabled={busy} aria-pressed={showPreview} onclick={() => showPreview = !showPreview}>{showPreview ? 'Nascondi anteprima' : 'Mostra anteprima'}</button>
      {@render editorHelp()}
    </div>
    {#if guideError}<p role="alert">Catalogo destinazioni non disponibile: {guideError}</p>{/if}
    <div class="panel-area" class:resizing style:width={workspaceWidth === null ? '100%' : `${workspaceWidth}px`}>
    {@render panelBorder('left', 'Ridimensiona bordo esterno sinistro')}
    <div class="panels" class:resizing style:grid-template-columns={`${showSteps ? `minmax(160px, ${stepsWidth}fr) 0px ` : ''}minmax(240px, ${editorWidth}fr)${showPreview ? ` 0px minmax(160px, ${previewWidth}fr)` : ''}`}>
      {#if showSteps}
        <nav class="steps-panel" aria-label="Passaggi">
          <h3>Passaggi</h3>
          <button disabled={editingBlocked} onclick={addStep}>Aggiungi passaggio</button>
          <ol class="steps-list">
            {#each project.steps as item, index (item.id)}
              <li>
                <button class="step-select" disabled={busy} aria-current={selected === item.id ? 'step' : undefined} onclick={() => { generation++; editingImage = null; selected = item.id; }}>Seleziona {index + 1}: {item.title || 'Senza titolo'}</button>
                <span class="step-actions">
                  <button class="compact-button" aria-label={`Sposta passaggio ${index + 1} su`} disabled={editingBlocked || index === 0} onclick={() => project && move(project.steps, index, -1)}>↑</button>
                  <button class="compact-button" aria-label={`Sposta passaggio ${index + 1} giù`} disabled={editingBlocked || index === project.steps.length - 1} onclick={() => project && move(project.steps, index, 1)}>↓</button>
                  <button class="compact-button" aria-label={`Elimina passaggio ${index + 1}`} disabled={editingBlocked} onclick={() => deleteStep(index)}>Elimina</button>
                </span>
              </li>
            {/each}
          </ol>
        </nav>
        {@render panelBorder('steps', 'Ridimensiona passaggi ed editor')}
      {/if}
      <div class="editor" aria-label="Editor guida">
        <fieldset disabled={editingBlocked}>
          {#if !showSteps}<div class="button-row"><button onclick={addStep}>Aggiungi passaggio</button></div>{/if}
          {#if step}
            <section class="writing-surface" aria-label="Passaggio selezionato" onpaste={event => {
              if (!event.clipboardData?.files.length) return;
              const article = (event.target as HTMLElement).closest('article');
              const index = article ? Number(article.dataset.blockIndex) : -1;
              pasteImage(event, Math.min(index + (article?.dataset.draft === 'true' ? 0 : 1), step.blocks.length));
            }}>
            <input class="step-title" aria-label="Titolo passaggio" value={step.title} oninput={event => { if (step) step.title = event.currentTarget.value; queueStepTitleTarget(); changed(); }} />
            {#each editorEntries as { block, index, draft }, position (block.type === 'text' ? block.id : index)}
              <article role="group" class:structured={block.type !== 'text'} class:image-editing={!draft && editingImage === index} class:warning={block.type === 'warning'} class:media={['image', 'editedimage', 'video', 'editedvideo'].includes(block.type)} data-block-index={index} data-draft={draft} aria-label={draft ? `Inserisci prima del blocco ${index + 1}` : `Blocco ${index + 1}`}>
                {#if block.type === 'text'}
                  <RichText document={block.document} label={`Azione testuale ${index + 1}`} disabled={editingBlocked}
                    onchange={(document, typing, nodePath) => changeText(index, document, typing, draft, nodePath)} onhistory={history}
                    oninsert={(action, before, after) => insertAction(index, draft, action, before, after)} onboundary={direction => focusBlock(position + direction, direction)} />
                {:else if block.type === 'image' || block.type === 'editedimage'}
                  {@const source = project ? inlineImages[inlineImageKey(project.id, block)] : ''}
                  <button type="button" class="media-trigger" aria-label={`Controlli immagine ${index + 1}`}>
                    {#if source}<img class="inline-image" src={source} alt={block.alt} />{:else}<span>Immagine PNG {block.alt}</span>{/if}
                  </button>
                  <div class="media-controls">
                    <div class="button-row">
                      <button disabled={flushingAction} onclick={() => editImage(index)}>Modifica immagine {index + 1}</button>
                      <button disabled={flushingAction} onclick={() => chooseCapture(index, true)}>Cattura per immagine {index + 1}</button>
                    </div>
                    {#if editingImage === index}
                      <ImageEditor {block} projectId={project.id} onbusy={value => busy = value} oncancel={cancelImageEdit}
                        onapply={value => { if (step && project) { invalidateInlineImage(value.path, false); step.blocks[index] = value; project.schema_version = 3; editingImage = null; queueBlockTarget(index); changed(); } }} />
                    {/if}
                    <label>Descrizione immagine {index + 1} <input value={block.alt} oninput={event => { block.alt = event.currentTarget.value; queueBlockTarget(index, { caption: true }); changed(true, `image-alt-${selected}-${index}`); }} /></label>
                  </div>
                {:else if block.type === 'video' || block.type === 'editedvideo'}
                  <button type="button" class="media-trigger" aria-label={`Controlli video ${index + 1}`}>
                    <span>Video MP4 {block.alt}</span>
                  </button>
                  <div class="media-controls">
                    <label>Descrizione video {index + 1} <input value={block.alt} oninput={event => { block.alt = event.currentTarget.value; queueBlockTarget(index, { caption: true }); changed(true, `video-alt-${selected}-${index}`); }} /></label>
                    <VideoEditor {block} projectId={project.id} disabled={flushingAction} ontrim={(start, end) => trimVideo(index, start, end)} />
                  </div>
                {:else if block.type === 'command'}
                  <h4>Comando</h4>
                  <label>Etichetta comando {index + 1} <input value={block.label} oninput={event => { block.label = event.currentTarget.value; queueBlockTarget(index); changed(true, `label-${selected}-${index}`); }} /></label>
                  <label>Testo comando {index + 1} <textarea class="command" rows="4" value={block.text} oninput={event => { block.text = event.currentTarget.value; queueBlockTarget(index); changed(true, `command-${selected}-${index}`); }}></textarea></label>
                  <button class="self-start" type="button" onclick={event => copyCommand(event.currentTarget)}>Copia comando</button>
                  <p role="status"></p>
                {:else if block.type === 'warning'}
                  <h4>Avviso</h4>
                  <label>Testo avviso {index + 1} <textarea rows="4" value={block.text} oninput={event => { block.text = event.currentTarget.value; queueBlockTarget(index); changed(true, `warning-${selected}-${index}`); }}></textarea></label>
                {:else if block.type === 'choice'}
                  <h4>Scelta condizionale — decide il lettore</h4>
                  {#each block.alternatives as alternative, position}
                    <div class="choice-alternative" aria-label={`Alternativa ${position + 1}`}>
                      <label>Etichetta alternativa {position + 1} <input value={alternative.label} oninput={event => { alternative.label = event.currentTarget.value; queueBlockTarget(index); changed(true, `choice-${selected}-${index}-${position}`); }} /></label>
                      <PathTarget target={alternative.target} label={`Alternativa ${position + 1}`} steps={project.steps} {guides} onchange={target => { alternative.target = target; queueBlockTarget(index); changed(); }} />
                      <div class="choice-actions">
                        <button class="compact-button" aria-label={`Sposta alternativa ${position + 1} su`} disabled={position === 0} onclick={() => { queueBlockTarget(index); move(block.alternatives, position, -1); }}>↑</button>
                        <button class="compact-button" aria-label={`Sposta alternativa ${position + 1} giù`} disabled={position === block.alternatives.length - 1} onclick={() => { queueBlockTarget(index); move(block.alternatives, position, 1); }}>↓</button>
                        <button class="compact-button" aria-label={`Elimina alternativa ${position + 1}`} onclick={() => { block.alternatives.splice(position, 1); queueBlockTarget(index); changed(); }}>Elimina alternativa</button>
                      </div>
                    </div>
                  {/each}
                  <button class="self-start" class:choice-add-empty={block.alternatives.length === 0} onclick={() => { block.alternatives.push({ label: '', target: null }); queueBlockTarget(index); changed(); }}>Aggiungi alternativa</button>
                {:else if block.type === 'errorpath'}
                  <h4>Percorso di errore</h4>
                  <PathTarget target={step.error_path} label="Percorso di errore" steps={project.steps} {guides} onchange={target => { materializeErrorPath(); step.error_path = target; queueBlockTarget(index); changed(); }} />
                  {#if step.alternative !== null}
                    <p>Percorso di errore legacy conservato. Modificarlo lo converte nel nuovo percorso distinto.</p>
                    <PathTarget target={{ type: 'step', id: step.alternative }} label="Percorso legacy" steps={project.steps} {guides} onchange={target => {
                      if (step.error_path && !window.confirm('Sostituire il percorso di errore corrente con quello legacy modificato?')) return;
                      materializeErrorPath(); step.error_path = target; step.alternative = null; queueBlockTarget(index); changed();
                    }} />
                  {/if}
                {:else if block.type === 'stepref' || block.type === 'guideref'}
                  <h4>Riferimento legacy — conservato ed esplicito</h4>
                  <label>Etichetta riferimento {index + 1} <input value={block.label} oninput={event => { block.label = event.currentTarget.value; queueBlockTarget(index); changed(); }} /></label>
                  <PathTarget target={block.type === 'stepref' ? { type: 'step', id: block.step } : { type: 'guide', id: block.guide }} label={`Riferimento ${index + 1}`} steps={project.steps} {guides} onchange={target => {
                    step.blocks[index] = { type: 'choice', alternatives: [{ label: block.label, target }] }; queueBlockTarget(index); changed();
                  }} />
                {/if}
                {#if !draft}
                <div class="block-controls">
                  <button class="compact-button" aria-label={`Sposta blocco ${index + 1} su`} disabled={index === 0} onclick={() => move(step.blocks, index, -1)}>↑</button>
                  <button class="compact-button" aria-label={`Sposta blocco ${index + 1} giù`} disabled={index === stepBlocks.length - 1} onclick={() => move(step.blocks, index, 1)}>↓</button>
                  <button class="compact-button" aria-label={`Elimina blocco ${index + 1}`} onclick={() => deleteBlock(index)}>Elimina</button>
                </div>
                {/if}
              </article>
            {/each}
            </section>
          {:else}
            <p>Nessun passaggio. Aggiungi un passaggio per iniziare.</p>
          {/if}
        </fieldset>
      </div>
      {#if showPreview}
        {@render panelBorder('preview', 'Ridimensiona editor e anteprima')}
        <aside class="preview-panel" aria-label="Anteprima">
          <h3>Anteprima</h3>
          {#if previewError}<p role="alert">Anteprima non disponibile: {previewError}</p>{/if}
          <iframe title="Anteprima guida" sandbox="allow-same-origin" srcdoc={preview} bind:this={frame} onload={onPreviewLoad}></iframe>
        </aside>
      {/if}
    </div>
    {@render panelBorder('right', 'Ridimensiona bordo esterno destro')}
    </div>
    <div class="button-row" aria-label="Azioni pubblicazione">
      <button disabled={actionBlocked || !publicationReady || (dirty && !!error)} onclick={publish}>Pubblica</button>
      <button disabled={blocked || publication.withdrawn !== false} onclick={withdraw}>Ritira guida</button>
      <button disabled={actionBlocked || !publication.previous_versions} onclick={cleanup}>Pulisci versioni precedenti</button>
    </div>
    {#if publishProblems.length}
      <section class="panel-card" aria-label="Problemi di pubblicazione">
        <h3>Problemi di pubblicazione — bozza salvabile</h3>
        <ul>{#each publishProblems as problem}<li>{problem}</li>{/each}</ul>
      </section>
    {/if}
    {#if pathProblems.length}
      <section class="panel-card" aria-label="Problemi dei percorsi">
        <h3>Percorsi da completare — bozza salvabile</h3>
        <ul>{#each pathProblems as ref}<li>{ref.source}: {ref.label || 'Etichetta mancante'} — etichetta o destinazione mancante/ritirata {ref.target?.id || ''}</li>{/each}</ul>
      </section>
    {/if}
  {:else if archive}
    <div class="project-list-header">
      <h3>Progetti</h3>
      <button disabled={busy} onclick={list}>Aggiorna elenco</button>
    </div>
    {#if projects.length === 0}<p>Nessun progetto. Scegli Nuova guida.</p>{/if}
    <ul class="project-list">
      {#each projects as item (item.id)}
        <li><button disabled={busy || (!!item.error && !item.recovery)} onclick={() => open(item.id)}>{item.recovery ? 'Recupera bozza: ' : ''}{item.title || 'Guida senza titolo'}</button>
          {#if item.error}<p role="alert">{item.error} — sorgente conservato, nessuna modifica.</p>{/if}
        </li>
      {/each}
    </ul>
  {/if}
</section>

{#snippet panelBorder(side: Border, label: string)}
  <button class="panel-border" class:outer-left={side === 'left'} class:outer-right={side === 'right'} aria-label={label} disabled={busy}
    onpointerdown={event => {
      if (event.button !== 0) return;
      event.preventDefault();
      drag = { ...borderSizes(event.currentTarget, side), x: event.clientX };
      resizing = true;
      event.currentTarget.setPointerCapture(event.pointerId);
    }}
    onpointermove={event => {
      if (drag) resizeBorder(drag.side, drag.left + (event.clientX - drag.x) * drag.scale, drag.total);
    }}
    onpointerup={event => event.currentTarget.releasePointerCapture(event.pointerId)}
    onlostpointercapture={() => { drag = null; resizing = false; }}
    onpointercancel={() => { drag = null; resizing = false; }}
    onkeydown={event => {
      if (event.key !== 'ArrowLeft' && event.key !== 'ArrowRight') return;
      event.preventDefault();
      const sizes = borderSizes(event.currentTarget, side);
      resizeBorder(side, sizes.left + (event.key === 'ArrowLeft' ? -20 : 20) * sizes.scale, sizes.total);
    }}
  ></button>
{/snippet}

{#snippet editorHelp()}
  <details class="editor-help">
    <summary aria-label="Guida editor">?</summary>
    <div>
      <p>/ a inizio riga vuota: cerca contenuti; ↑/↓ e Invio: scegli; Esc: chiudi.</p>
      <p>Ctrl/Cmd+B: grassetto; Ctrl/Cmd+I: corsivo; Ctrl/Cmd+K: link (vuoto per rimuovere); Ctrl/Cmd+Z: annulla; Ctrl/Cmd+Shift+Z: ripristina. Ctrl/Cmd+Shift+7/8: elenchi. I controlli delle tabelle appaiono selezionando una cella.</p>
      <p>Ctrl/Cmd+V: incolla un’immagine PNG dopo l’elemento corrente. Seleziona un elemento per modificarlo.</p>
      <p>PNG statico: massimo 64 MiB compressi/decodificati, 16384 pixel per lato. JPEG, SVG e PNG animati non supportati.</p>
      <p>MP4 H.264, audio AAC opzionale, decodificabile da Windows; copia normalizzata per Edge offline. Massimo 64 MiB per file codificato, nessun limite di durata.</p>
    </div>
  </details>
{/snippet}

{#snippet notification()}
  {#if notice}
    <p class="notification" role={notice.error ? 'alert' : 'status'}>{notice.text}</p>
  {/if}
{/snippet}

<dialog class="modal-dialog" bind:this={recordingDialog} aria-label="Registra video nel passaggio" oncancel={event => event.preventDefault()}>
  {#if recordingTarget}
    <p>Destinazione: {recordingTarget.project} · {recordingTarget.step} · posizione {recordingTarget.index + 1}. Termina e salva inserisce automaticamente il video qui. Gli originali restano conservati.</p>
    <Recording target={{ projectId: recordingTarget.project, revision: recordingTarget.revision, stepId: recordingTarget.step, index: recordingTarget.index }} oncomplete={recorded} onclose={closeRecording} />
  {/if}
</dialog>
<dialog class="modal-dialog" bind:this={captureDialog} aria-label="Cattura immagine" oncancel={event => { event.preventDefault(); if (!captureRunning) void closeCapture(); }}>
  <h3>Cattura immagine</h3>
  <p>Acquisisce il monitor o un’area in pixel fisici, senza editor e numeri dei monitor. Include eventuali dati sensibili visibili.</p>
  <fieldset class="stack-form" disabled={captureRunning}>
    <label>Monitor <select aria-label="Monitor" bind:value={captureMonitorId}>
      {#each captureMonitors as monitor, index}<option value={monitor.id}>Monitor {index + 1} · {monitor.width}×{monitor.height} · scala {monitor.scale_factor}</option>{/each}
    </select></label>
    <div class="button-row">
      <button aria-pressed={captureIdentifying} onclick={identifyCapture}>{captureIdentifying ? 'Nascondi numeri' : 'Identifica monitor'}</button>
      <button onclick={() => captureScreenshot(false)}>Cattura monitor</button>
      <button onclick={() => captureScreenshot(true)}>Seleziona e cattura area</button>
      <button onclick={closeCapture}>Annulla cattura</button>
    </div>
  </fieldset>
  {#if captureRunning}<p role="status">Cattura in corso… Esc annulla la selezione area.</p>{/if}
</dialog>
<dialog class="preview-lightbox" aria-label="Immagine ingrandita" bind:this={lightboxDialog} onclose={() => { lightbox = null; }}>
  {#if lightbox}
    <div class="preview-lightbox-header">
      <span>{lightbox.alt || 'Immagine ingrandita'}</span>
      <button type="button" onclick={closeLightbox}>Chiudi</button>
    </div>
    <img src={lightbox.url} alt={lightbox.alt} />
  {/if}
</dialog>
<input type="file" accept="video/mp4,.mp4" hidden bind:this={videoInput} onchange={event => { void importVideo(event.currentTarget.files?.[0], videoTarget); videoTarget = null; }} />
<input type="file" accept="image/png,.png" hidden bind:this={imageInput} onchange={event => { void importImage(event.currentTarget.files?.[0], imageTarget); imageTarget = null; }} />

<style>
  .projects-root {
    display: flex;
    flex-direction: column;
    gap: var(--space-3);
    padding-bottom: var(--space-6);
  }
  .archive-bar,
  .button-row,
  .editor-toolbar,
  .project-header,
  .project-list-header {
    display: flex;
    flex-wrap: wrap;
    align-items: center;
    gap: var(--space-2);
  }
  .project-header h3,
  .project-list-header h3,
  .steps-panel h3,
  .preview-panel h3,
  .panel-card h3 {
    margin: 0;
  }
  .panel-card {
    border: 1px solid var(--border);
    border-radius: var(--radius);
    background: var(--surface);
    padding: var(--space-3);
    display: flex;
    flex-direction: column;
    gap: var(--space-2);
  }
  .panel-card > summary {
    cursor: pointer;
    font-weight: 600;
  }
  .panel-card-body,
  .stack-form {
    display: flex;
    flex-direction: column;
    gap: var(--space-3);
  }
  .metadata-panel > fieldset {
    margin-top: var(--space-3);
  }
  .metadata-panel > p {
    margin: var(--space-2) 0 0;
  }
  .panel-card p { margin: 0; }
  .panel-card ul { margin: 0; padding-left: var(--space-5); display: flex; flex-direction: column; gap: var(--space-1); }
  .publication-status { min-height: 1.5rem; }
  .publication-status p { margin: 0; line-height: 1.5; }
  .publication-status .cleanup-warning { margin-top: var(--space-2); padding: var(--space-2) var(--space-3); border-radius: var(--radius); }
  .modal-dialog {
    max-width: min(44rem, calc(100vw - var(--space-6)));
  }
  .modal-dialog h3 { margin: 0 0 var(--space-2); }
  .modal-dialog p { margin: 0 0 var(--space-3); }
  .preview-lightbox { max-width: 92vw; max-height: 90vh; padding: var(--space-4); background: var(--surface); color: var(--text); }
  .preview-lightbox-header { display: flex; align-items: center; justify-content: space-between; gap: var(--space-4); margin-bottom: var(--space-3); }
  .preview-lightbox img { display: block; max-width: 88vw; max-height: 78vh; object-fit: contain; }
  .notification {
    position: fixed;
    bottom: var(--space-4);
    right: var(--space-4);
    z-index: 1;
    max-width: min(32rem, calc(100vw - var(--space-6)));
    max-height: 50vh;
    overflow-y: auto;
    white-space: pre-line;
    padding: var(--space-3) var(--space-4);
    border: 1px solid currentColor;
    border-radius: var(--radius);
    background: var(--surface);
    color: var(--text);
    box-shadow: var(--shadow);
  }
  .panel-area { position: relative; left: 50%; transform: translateX(-50%); max-width: calc(100vw - 16px); }
  .panels { display: grid; overflow-x: auto; }
  .panels > :not(.panel-border) {
    min-width: 0;
    max-height: 75vh;
    overflow: auto;
    border: 1px solid var(--border);
    border-radius: var(--radius);
    padding: var(--space-3);
    background: var(--surface);
  }
  .panel-border { width: 8px; margin: 0 -4px; padding: 0; border: 0; border-radius: 0; background: transparent; cursor: col-resize; touch-action: none; z-index: 1; }
  .outer-left, .outer-right { position: absolute; top: 0; bottom: 0; }
  .outer-left { left: 0; }
  .outer-right { right: 0; }
  .panel-border:hover:not(:disabled), .panel-border:focus-visible { background: var(--accent); }
  .resizing { cursor: col-resize; user-select: none; }
  .resizing iframe { pointer-events: none; }
  fieldset { border: 0; padding: 0; margin: 0; min-width: 0; }
  label { display: grid; gap: var(--space-1); margin: 0; }
  input, textarea, select { min-width: 0; width: 100%; }
  textarea { resize: vertical; }
  button { overflow-wrap: anywhere; }
  .compact-button { font-size: var(--control-compact-size); padding: var(--control-compact-pad); border-radius: var(--radius); }
  .self-start { align-self: flex-start; }
  .steps-panel { display: flex; flex-direction: column; gap: var(--space-3); }
  .steps-panel > button { align-self: flex-start; }
  .steps-list { list-style: none; padding: 0; margin: 0; display: flex; flex-direction: column; gap: var(--space-2); }
  .steps-list li { display: flex; align-items: center; gap: var(--space-1); }
  .step-select { flex: 1 1 auto; min-width: 0; text-align: left; }
  .step-actions { display: inline-flex; align-items: center; gap: var(--space-1); flex: none; }
  [aria-current='step'] { font-weight: 700; border: 2px solid var(--accent); }
  .project-list { list-style: none; padding: 0; margin: 0; display: flex; flex-direction: column; gap: var(--space-2); }
  .project-list li { display: flex; flex-direction: column; align-items: flex-start; gap: var(--space-1); }
  .project-list p { margin: 0; }
  .preview-panel { display: flex; flex-direction: column; gap: var(--space-2); }
  article { position: relative; border: 0; padding: 0; }
  .writing-surface {
    position: relative;
    display: flex;
    flex-direction: column;
    gap: var(--space-3);
    background: var(--surface);
    padding: var(--space-4);
    border: 1px solid var(--border);
    border-radius: var(--radius);
  }
  .writing-surface article.structured {
    padding: var(--space-3);
    border: 1px solid var(--border);
    border-radius: var(--radius);
    background: var(--surface);
    display: flex;
    flex-direction: column;
    gap: var(--space-2);
  }
  .writing-surface article.structured h4 { margin: 0; font-size: 0.95rem; }
  .writing-surface article.structured p { margin: 0; }
  .choice-alternative {
    display: flex;
    flex-direction: column;
    gap: var(--space-2);
    padding: var(--space-2);
    border: 1px solid var(--border);
    border-radius: var(--radius);
  }
  .choice-actions { display: flex; flex-wrap: wrap; align-items: center; gap: var(--space-1); }
  .step-title {
    width: 100%;
    border: 0;
    border-bottom: 1px solid var(--border);
    border-radius: 0;
    padding: var(--space-1) 0 var(--space-2);
    font-size: 1.4rem;
    font-weight: 700;
  }
  .editor-help { margin-left: auto; position: relative; z-index: 10; }
  .editor-help summary {
    list-style: none;
    cursor: pointer;
    padding: var(--control-pad);
    min-width: 2.35rem;
    line-height: 1.35;
    box-sizing: border-box;
    display: inline-flex;
    align-items: center;
    justify-content: center;
    border: 1px solid var(--border-strong);
    border-radius: var(--radius);
    background: var(--surface);
    font-weight: 700;
  }
  .editor-help summary::-webkit-details-marker { display: none; }
  .editor-help div {
    position: absolute;
    top: calc(100% + var(--space-1));
    right: 0;
    background: var(--surface);
    padding: var(--space-3);
    border: 1px solid var(--border-strong);
    border-radius: var(--radius);
    box-shadow: var(--shadow);
    width: min(24rem, 70vw);
    display: flex;
    flex-direction: column;
    gap: var(--space-2);
  }
  .editor-help p { margin: 0; }
  .editor { position: relative; display: flex; flex-direction: column; gap: var(--space-3); }
  .inline-image { display: block; max-width: 100%; max-height: 28rem; object-fit: contain; }
  .media-trigger { display: block; width: 100%; margin: 0; padding: 0; border: 0; border-radius: 0; background: transparent; color: inherit; text-align: left; cursor: pointer; }
  .media-trigger span { display: block; font-weight: 700; }
  .media-trigger:focus-visible { outline: 2px solid var(--accent); }
  .block-controls, .media-controls { display: none; }
  .block-controls {
    position: absolute;
    bottom: 100%;
    right: 0;
    z-index: 7;
    padding: var(--space-1);
    gap: var(--space-1);
    background: var(--surface);
    border: 1px solid var(--border-strong);
    border-radius: var(--radius);
    box-shadow: var(--shadow-sm);
  }
  .media-controls {
    position: absolute;
    top: 100%;
    left: 0;
    right: 0;
    z-index: 6;
    flex-direction: column;
    gap: var(--space-2);
    background: var(--surface);
    border: 1px solid var(--border-strong);
    border-radius: var(--radius);
    padding: var(--space-3);
    box-shadow: var(--shadow);
  }
  .writing-surface article:not(:focus-within):not(.image-editing) :is(button:not(.media-trigger):not(.choice-add-empty), [role='status']) { display: none; }
  article:focus-within > .block-controls { display: flex; align-items: center; }
  article:focus-within > .media-controls, article.image-editing > .media-controls, .media-controls:has(:global([role='alert'])) { display: flex; }
  .writing-surface article.media { background: var(--muted); min-height: 2.5rem; }
  .writing-surface article.warning, .warning { border: 2px solid #805000; border-left-width: 0.45rem; background: var(--warning-bg); color: var(--warning-text); }
  .command { font-family: monospace; white-space: pre-wrap; }
  iframe { width: 100%; height: 62vh; border: 0; background: var(--surface); }
  [role='status'] { font-weight: 700; }
  [role='alert'] { color: var(--error); }
  small { overflow-wrap: anywhere; }
</style>
