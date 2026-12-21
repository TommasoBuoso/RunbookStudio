import { expect } from '@playwright/test';
import { execFile } from 'node:child_process';
import { existsSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { promisify } from 'node:util';
import { fileURLToPath } from 'node:url';

export async function runPublisherExample(name: string): Promise<string> {
  const configuredTarget = process.env.CARGO_TARGET_DIR?.trim();
  const targetDir = configuredTarget
    ? resolve(configuredTarget)
    : resolve(dirname(fileURLToPath(import.meta.url)), '../..', 'target');
  const extension = process.platform === 'win32' ? '.exe' : '';
  const binary = resolve(targetDir, 'debug', 'examples', `${name}${extension}`);
  if (!existsSync(binary)) {
    throw new Error(
      `Prebuilt publisher example "${name}" not found at "${binary}". Build examples first with: cargo build --locked -p runbook-publisher --examples`,
    );
  }
  const { stdout } = await promisify(execFile)(binary, [], { timeout: 90000 });
  return stdout;
}

export type Page = import('@playwright/test').Page;

export async function expectPublished(page: Page) {
  await expect(page.getByText('Versione pubblicata: ogni modifica crea una bozza.', { exact: true })).toBeVisible();
  await expect(page.getByRole('alert')).toHaveCount(0);
}

export async function publicationCalls(page: Page) {
  return page.evaluate(() => (window as any).__TAURI_INTERNALS__.invoke('test_publication_calls'));
}

export function metadataDisclosure(page: Page) {
  return page.locator('details').filter({ has: page.locator('summary', { hasText: /^Contenuti e metadati$/ }) });
}

export async function openMetadata(page: Page) {
  const disclosure = metadataDisclosure(page);
  if (await disclosure.getAttribute('open') === null) await disclosure.locator('summary').click();
  await expect(disclosure).toHaveAttribute('open', '');
  return disclosure;
}

export async function moveCaret(editor: import('@playwright/test').Locator, key: string) {
  await editor.press(key);
  await editor.evaluate(() => new Promise<void>(resolve => requestAnimationFrame(() => resolve())));
}

export function topInSurface(locator: import('@playwright/test').Locator) {
  return locator.evaluate(el => el.getBoundingClientRect().top - el.closest('.writing-surface')!.getBoundingClientRect().top);
}

export async function insert(page: Page, action: string, index = 0, after = false) {
  const articles = page.locator(`.writing-surface article[data-block-index="${index}"]`);
  let editor = articles.getByRole('textbox', { name: `Azione testuale ${index + 1}`, exact: true });
  if (after) editor = page.locator(`.writing-surface article[data-block-index="${index + 1}"]`).getByRole('textbox', { name: `Azione testuale ${index + 2}`, exact: true });
  if (after && await articles.locator('.tiptap').count()) {
    editor = articles.getByRole('textbox', { name: `Azione testuale ${index + 1}`, exact: true });
    await moveCaret(editor, 'ControlOrMeta+End');
    await editor.press('Enter');
  } else if (await editor.evaluate(element => element.closest('article')?.getAttribute('data-draft')) === 'false') {
    if (await editor.innerText()) {
      await editor.click();
      await moveCaret(editor, 'ControlOrMeta+Home');
      await editor.press('Enter');
      await moveCaret(editor, 'ControlOrMeta+Home');
    } else await editor.fill('');
  }
  await editor.pressSequentially(`/${action}`);
  await page.getByRole('listbox', { name: 'Inserisci contenuto', exact: true }).getByRole('option').first().click();
}

export async function separateText(page: Page, text: string) {
  const editor = page.getByRole('textbox', { name: 'Azione testuale 1', exact: true });
  await moveCaret(editor, 'ControlOrMeta+End');
  await editor.press('Enter');
  await editor.pressSequentially(text);
  await moveCaret(editor, 'Home');
  await editor.press('Enter');
  await moveCaret(editor, 'ArrowUp');
  await editor.pressSequentially('/command');
  await editor.press('Enter');
  await blockAction(page, 'Elimina blocco 2');
}

export async function selectBlock(page: Page, index: number) {
  const block = page.getByRole('group', { name: `Blocco ${index}`, exact: true });
  const control = block.locator('.tiptap, button.media-trigger, input, textarea, select, button.choice-add-empty').first();
  await control.focus();
  return block;
}

export async function blockAction(page: Page, name: string) {
  const index = Number(name.match(/\d+/)![0]);
  await selectBlock(page, index);
  await page.getByRole('button', { name, exact: true }).click();
}

export async function mediaField(page: Page, name: string) {
  await selectBlock(page, Number(name.match(/\d+/)![0]));
  return page.getByLabel(name, { exact: true });
}

export async function errorPath(page: Page, type: string) {
  const field = page.getByLabel('Percorso di errore — tipo destinazione', { exact: true });
  if (!await field.isVisible()) {
    const editor = page.locator('.writing-surface .tiptap').last();
    await editor.press('ControlOrMeta+End');
    if (await editor.innerText()) await editor.press('Enter');
    await editor.pressSequentially('/error');
    await editor.press('Enter');
  }
  await field.selectOption(type);
}

export async function preparePublication(page: Page, title: string) {
  await page.evaluate(() => (window as any).__TAURI_INTERNALS__.invoke('test_readiness', { blockers: [] }));
  await page.getByRole('button', { name: 'Scegli archivio' }).click();
  await page.getByRole('button', { name: 'Nuova guida', exact: true }).click();
  await openMetadata(page);
  await page.getByLabel('Titolo guida', { exact: true }).fill(title);
  await page.getByLabel('Autori (separati da virgola)').fill('mario');
  await page.getByLabel('Responsabile manutenzione').fill('collega');
  await page.getByLabel('Titolo passaggio', { exact: true }).fill('Controlla');
  await page.getByLabel('Azione testuale 1', { exact: true }).fill('Apri la console');
  await expect(page.getByRole('button', { name: 'Elenco progetti', exact: true })).toBeEnabled();
}

export async function publishable(page: Page) {
  await preparePublication(page, 'Revisioni');
  await page.getByRole('button', { name: 'Pubblica', exact: true }).click();
  await expectPublished(page);
}

export async function dragCanvas(page: Page, canvas: ReturnType<Page['locator']>, imgW: number, imgH: number, x1: number, y1: number, x2: number, y2: number) {
  const box = (await canvas.boundingBox())!;
  const sx = box.x + (x1 / imgW) * box.width;
  const sy = box.y + (y1 / imgH) * box.height;
  const ex = box.x + (x2 / imgW) * box.width;
  const ey = box.y + (y2 / imgH) * box.height;
  await page.mouse.move(sx, sy);
  await page.mouse.down();
  await page.mouse.move(ex, ey, { steps: 6 });
  await page.mouse.up();
}

export async function setupLongTable(page: Page) {
  await page.getByRole('button', { name: 'Scegli archivio', exact: true }).click();
  await page.getByRole('button', { name: 'Nuova guida', exact: true }).click();
  const editor = page.getByRole('textbox', { name: 'Azione testuale 1', exact: true });
  await editor.click();
  await editor.pressSequentially('/table');
  await editor.press('Enter');
  await expect(editor.getByRole('table')).toHaveCount(1);

  const block = page.getByRole('group', { name: 'Blocco 1', exact: true });
  const tools = block.getByRole('group', { name: 'Formattazione Azione testuale 1', exact: true });
  await editor.getByRole('cell').first().click();
  await expect(tools).toBeVisible();

  const addRow = tools.getByRole('button', { name: 'Aggiungi riga', exact: true });
  for (let i = 0; i < 24; i += 1) {
    await addRow.click();
  }
  await expect(editor.getByRole('row')).toHaveCount(26);
  return { editor, tools, addRow };
}

export async function setupProjectsMock(page: Page) {
  let nativeSequence = 0;
  let nativeDirty = false;
  await page.exposeFunction('__nativeSetProjectDirty', (args: { sequence: number; dirty: boolean }) => {
    if (args.sequence > nativeSequence) {
      nativeSequence = args.sequence;
      nativeDirty = args.dirty;
    }
  });
  await page.exposeFunction('__nativeCanClose', () => !nativeDirty);
  await page.addInitScript(() => {
    (globalThis as any).isTauri = true;
    (globalThis as any).__TEST_AUTOSAVE_MS__ = 30;
    const stored = JSON.parse(sessionStorage.getItem('mock-projects') || '{"projects":[],"opened":"","recovery":null}');
    const projects = new Map<string, any>(stored.projects);
    let opened = stored.opened;
    let archiveSelected = !!stored.archiveSelected;
    let recovery: any = stored.recovery;
    let conflict = false;
    const persist = () => sessionStorage.setItem('mock-projects', JSON.stringify({ projects: [...projects], opened, recovery, archiveSelected }));
    let fail = false;
    let holdSave = false;
    let releaseSave: (() => void) | undefined;
    let cancel = false;
    let legacy = false;
    let legacyPaths = false;
    let captureOutcome = 'success';
    let recording: any = JSON.parse(sessionStorage.getItem('mock-recording') || '{"phase":"idle","elapsed_ms":0,"path":null,"error":null}');
    let recordingTarget: any = JSON.parse(sessionStorage.getItem('mock-recording-target') || 'null');
    let recordingOutcome = 'success';
    let holdStop = false;
    let releaseStop: (() => void) | undefined;
    const persistRecording = () => {
      sessionStorage.setItem('mock-recording', JSON.stringify(recording));
      sessionStorage.setItem('mock-recording-target', JSON.stringify(recordingTarget));
    };
    let imageSource = 'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNk+A8AAQUBAScY42YAAAAASUVORK5CYII=';
    const editedImageSource = 'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==';
    const dataUriToBuffer = (uri: string) => {
      const b64 = uri.slice(uri.indexOf(',') + 1);
      const binary = atob(b64);
      const bytes = new Uint8Array(binary.length);
      for (let i = 0; i < binary.length; i++) bytes[i] = binary.charCodeAt(i);
      return bytes.buffer;
    };
    let holdPreview = false;
    let releasePreview: (() => void) | undefined;
    let holdPreviewImage = false;
    let releasePreviewImageWaiters: (() => void)[] = [];
    const previewImageErrors = new Map<string, string>();
    let previewImageCalls: { path: string; edit: any }[] = [];
    let holdPreviewVideo = false;
    let releasePreviewVideoWaiters: (() => void)[] = [];
    const previewVideoErrors = new Map<string, string>();
    let previewVideoCalls: { block: any }[] = [];
    let videoSequence = 0;
    let openTimerElapsed = false;
    let openTimer: ReturnType<typeof setTimeout> | undefined;
    let previewFiredBeforeDebounce: boolean | null = null;
    const armOpenDebounceCheck = () => {
      clearTimeout(openTimer);
      openTimerElapsed = false;
      previewFiredBeforeDebounce = null;
      openTimer = setTimeout(() => { openTimerElapsed = true; }, 40);
    };
    let pauseImageImport = false;
    let failImageImport = false;
    let releaseImageImport: (() => void) | undefined;
    let imageSequence = 0;
    let imageLayer: number[] = [];
    let imageObjects: any[] = [];
    let failVideoTrim = false;
    let failVideoSource = false;
    const statuses = new Map<string, any>();
    const publicationInvocations: { command: string; args: any }[] = [];
    let previewCalls = 0;
    const readinessInvocations: any[] = [];
    let publishBlockers: string[] = JSON.parse(sessionStorage.getItem('mock-readiness') || '[]');
    let failPublication = false;
    let pausePublication = false;
    let releasePublication: (() => void) | undefined;
    let cleanupWarning: string | null = null;
    const emptyStatus = () => ({ published: false, previous_versions: false, error: null, path: null, withdrawn: null });
    let withdrawalBlocked = false;
    let destinationAvailable = true;
    let pauseStatus = !!sessionStorage.getItem('mock-pause-status');
    let pauseGuides = !!sessionStorage.getItem('mock-pause-guides');
    const pendingStatus: { projectId: string; resolve: (value: any) => void; reject: (reason: any) => void }[] = [];
    const pendingGuides: { projectId: string; resolve: (value: any) => void; reject: (reason: any) => void }[] = [];
    (window as any).__TAURI_INTERNALS__ = {
      invoke: async (command: string, args: any, options: any) => {
        if (command === 'test_publication_calls') return structuredClone(publicationInvocations);
        if (command === 'test_preview_calls') return previewCalls;
        if (['publish_project', 'withdraw_project', 'cleanup_project_publications', 'publish_sample', 'cleanup_sample'].includes(command)) publicationInvocations.push({ command, args: structuredClone(args) });
        if (command === 'set_project_dirty') return (window as any).__nativeSetProjectDirty(args);
        if (command === 'test_can_close') return !['recording', 'paused', 'finalizing'].includes(recording.phase) && await (window as any).__nativeCanClose();
        if (command === 'recording_status') return structuredClone(recording);
        if (command === 'test_recording') { recordingOutcome = args.outcome || 'success'; holdStop = !!args.hold; return; }
        if (command === 'test_release_recording') { releaseStop?.(); return; }
        if (command === 'test_recording_source') { sessionStorage.setItem('mock-video-source', args.source); return; }
        if (command === 'start_recording') {
          if (['recording', 'paused', 'finalizing'].includes(recording.phase)) throw new Error('Registrazione già attiva');
          const p = projects.get(opened);
          if (!args.target || p.id !== args.target.projectId || p.revision !== args.target.revision) throw new Error('Destinazione modificata');
          recordingTarget = { ...args.target, snapshot: structuredClone(p) };
          recording = { phase: 'recording', elapsed_ms: 500, path: 'C:\\Recupero\\sessione-1\\registrazione.mp4', error: null, linked: true };
          persistRecording(); return;
        }
        if (command === 'pause_recording' || command === 'resume_recording') { recording.phase = command === 'pause_recording' ? 'paused' : 'recording'; persistRecording(); return; }
        if (command === 'stop_recording') {
          recording.phase = 'finalizing'; persistRecording();
          if (holdStop) await new Promise<void>(resolve => releaseStop = resolve);
          if (recordingOutcome !== 'success') {
            recording.phase = 'failed'; recording.error = 'Associazione non completata: destinazione modificata. File conservato: C:\\Recupero\\sessione-1\\registrazione.mp4'; persistRecording();
            throw new Error(recording.error);
          }
          if (args?.cancel) { recording.phase = 'cancelled'; persistRecording(); return; }
          const p = projects.get(recordingTarget.projectId);
          if (p.revision !== recordingTarget.revision) throw new Error('Destinazione obsoleta');
          p.steps.find((s: any) => s.id === recordingTarget.stepId).blocks.splice(recordingTarget.index, 0,
            { type: 'editedvideo', path: 'risorse/registrata.mp4', original: 'risorse/originale.mp4', alt: '', start_ms: 0, end_ms: 2000 });
          p.revision++; persist();
          recording = { ...recording, phase: 'finished', elapsed_ms: 2000, project: structuredClone(p) }; persistRecording(); return;
        }
        if (command === 'recording_recovery') return recordingTarget && ['failed', 'cancelled'].includes(recording.phase) ? [{ id: 'sessione-1', path: recording.path, target: `${recordingTarget.projectId} · ${recordingTarget.stepId} · revisione ${recordingTarget.revision}`, finalized: true, duration_ms: 2000 }] : [];
        if (command === 'retry_project_recording') { throw new Error('Destinazione originaria modificata; importare il file conservato nel blocco desiderato'); }
        if (command === 'delete_recording_recovery') {
          if (!args.confirmed || args.id !== 'sessione-1') throw new Error('Eliminazione non confermata');
          recordingTarget = null; persistRecording(); return;
        }
        if (command === 'resume_projects') {
          if (sessionStorage.getItem('mock-archive-unavailable')) throw 'Ultimo archivio non disponibile';
          return archiveSelected ? { archive: { root: 'C:\\Archivio', projects: [...projects.values()].map(p => ({ id: p.id, title: p.title, error: null })) }, project: opened ? structuredClone(projects.get(opened)) : null, dirty: !await (window as any).__nativeCanClose() } : null;
        }
        if (command === 'project_recovery') return { available: !!recovery, conflict: !!recovery && conflict };
        if (command === 'leave_recovered_project') { if (!recovery) throw new Error('Nessun recupero'); opened = ''; persist(); return; }
        if (command === 'test_conflict') { conflict = true; return; }
        if (command === 'preserve_local_project') { recovery = structuredClone(args.project); persist(); return; }
        if (command === 'resolve_project_recovery') {
          const selected = args.local ? { ...recovery, revision: projects.get(opened).revision + 1 } : projects.get(opened);
          projects.set(opened, structuredClone(selected)); conflict = false; persist(); return structuredClone(selected);
        }
        if (command === 'choose_archive') {
          if (cancel) { cancel = false; return null; }
          archiveSelected = true; opened = ''; persist();
          return { root: 'C:\\Archivio', projects: [...projects.values()].map(p => ({ id: p.id, title: p.title, error: null })) };
        }
        if (command === 'list_projects') return [...projects.values()].map(p => ({ id: p.id, title: p.title, error: null }));
        if (command === 'create_project') {
          opened = `guida-${projects.size + 1}`;
          const project = { schema_version: 3, id: opened, revision: 1, title: '', tags: [], authors: [], maintainer: '', steps: [{ id: 'primo', title: '', blocks: [{ type: 'text', document: { type: 'doc', content: [] } }], expected: '', alternative: null }] };
          if (legacy) {
            project.schema_version = 1;
            (project.steps[0].blocks[0].document as any).content = [{ type: 'paragraph', content: [
              { type: 'text', text: '<legacy>', marks: [{ type: 'code' }] },
              { type: 'text', text: ' leggibile' },
            ] }];
          }
          if (legacyPaths) {
            (project.steps[0] as any).alternative = 'primo';
            (project.steps[0] as any).blocks = [
              { type: 'stepref', step: 'primo', label: 'Passaggio legacy' },
              { type: 'guideref', guide: 'soccorso', label: 'Guida legacy' },
            ];
          }
          projects.set(opened, structuredClone(project));
          recovery = null;
          persist();
          armOpenDebounceCheck();
          return project;
        }
        if (command === 'open_project') {
          opened = args.id;
          armOpenDebounceCheck();
          return structuredClone(projects.get(opened));
        }
        if (command === 'project_video_source') {
          if (failVideoSource) throw new Error('Riapplicare il taglio video');
          return sessionStorage.getItem('mock-video-source');
        }
        if (command === 'test_video_source_failure') { failVideoSource = args.fail; return; }
        if (command === 'project_video_info') return { duration_ms: 2000, width: 640, height: 360, has_audio: false };
        if (command === 'import_project_video') {
          if (!(args instanceof Uint8Array) || options.headers['x-project-id'] !== opened) throw new Error('Corpo binario o progetto video non valido');
          if (String.fromCharCode(...args.slice(4, 8)) !== 'ftyp') throw new Error('Video MP4 non valido');
          sessionStorage.setItem('mock-video-source', `data:video/mp4;base64,${btoa(Array.from(args, byte => String.fromCharCode(byte)).join(''))}`);
          const p = projects.get(opened);
          if (p.revision !== Number(options.headers['x-project-revision'])) throw new Error('Destinazione modificata');
          const blocks = p.steps.find((s: any) => s.id === options.headers['x-step-id']).blocks;
          blocks.splice(Number(options.headers['x-block-index']), 0, { type: 'editedvideo', path: `risorse/video-${++videoSequence}.mp4`, original: 'risorse/originale.mp4', alt: '', start_ms: 0, end_ms: 2000 });
          p.revision++; persist();
          return structuredClone(p);
        }
        if (command === 'test_video_trim_failure') { failVideoTrim = args.fail; return; }
        if (command === 'trim_project_video') {
          if (failVideoTrim) throw new Error('Taglio non completato; originale e selezione precedente conservati');
          const p = projects.get(opened);
          if (args.projectId !== opened || args.revision !== p.revision) throw new Error('Destinazione modificata');
          const block = p.steps.find((s: any) => s.id === args.stepId).blocks[args.index];
          Object.assign(block, { path: 'risorse/tagliato.mp4', start_ms: args.startMs, end_ms: args.endMs });
          failVideoSource = false;
          p.revision++; persist();
          return structuredClone(p);
        }
        if (command === 'project_image_source') return imageSource;
        if (command === 'project_preview_image') {
          if (args.projectId !== opened) throw new Error('Progetto immagine non più aperto');
          previewImageCalls.push({ path: args.path, edit: args.edit ?? null });
          if (holdPreviewImage) await new Promise<void>(resolve => releasePreviewImageWaiters.push(resolve));
          const forcedError = previewImageErrors.get(args.path);
          if (forcedError) throw new Error(forcedError);
          return dataUriToBuffer(args.edit ? editedImageSource : imageSource);
        }
        if (command === 'project_preview_video') {
          if (args.projectId !== opened) throw new Error('Progetto video non più aperto');
          previewVideoCalls.push({ block: structuredClone(args.block) });
          if (holdPreviewVideo) await new Promise<void>(resolve => releasePreviewVideoWaiters.push(resolve));
          const forcedError = previewVideoErrors.get(args.block?.path);
          if (forcedError) throw new Error(forcedError);
          const storedVideo = sessionStorage.getItem('mock-video-source');
          if (storedVideo) return dataUriToBuffer(storedVideo);
          return new Uint8Array([0, 0, 0, 16, 102, 116, 121, 112, 105, 115, 111, 109, 0, 0, 0, 0, 0, 0, 0, 8, 109, 111, 111, 118, 0, 0, 0, 8, 109, 100, 97, 116]).buffer;
        }
        if (command === 'test_hold_preview_video') { holdPreviewVideo = args.hold; return; }
        if (command === 'test_release_preview_video') {
          holdPreviewVideo = false;
          const waiters = releasePreviewVideoWaiters;
          releasePreviewVideoWaiters = [];
          for (const resolve of waiters) resolve();
          return;
        }
        if (command === 'test_preview_video_error') {
          if (args.error) previewVideoErrors.set(args.path, args.error);
          else previewVideoErrors.delete(args.path);
          return;
        }
        if (command === 'test_preview_video_calls') return structuredClone(previewVideoCalls);
        if (command === 'test_hold_preview') { holdPreview = args.hold; return; }
        if (command === 'test_release_preview') { holdPreview = false; releasePreview?.(); releasePreview = undefined; return; }
        if (command === 'test_hold_preview_image') { holdPreviewImage = args.hold; return; }
        if (command === 'test_release_preview_image') {
          holdPreviewImage = false;
          const waiters = releasePreviewImageWaiters;
          releasePreviewImageWaiters = [];
          for (const resolve of waiters) resolve();
          return;
        }
        if (command === 'test_preview_image_error') {
          if (args.error) previewImageErrors.set(args.path, args.error);
          else previewImageErrors.delete(args.path);
          return;
        }
        if (command === 'test_preview_image_calls') return structuredClone(previewImageCalls);
        if (command === 'test_preview_fired_before_debounce') return previewFiredBeforeDebounce;
        if (command === 'test_image_source') { imageSource = args.source; return; }
        if (command === 'test_image_layer') return imageLayer;
        if (command === 'test_image_objects') return imageObjects;
        if (command === 'test_image_import') { pauseImageImport = args.pause; failImageImport = args.fail; return; }
        if (command === 'test_release_image_import') { pauseImageImport = false; releaseImageImport?.(); return; }
        if (command === 'import_project_image' || command === 'create_project_annotation_layer') {
          if (command === 'create_project_annotation_layer') {
            if (args.projectId !== opened) throw new Error('Progetto immagine non più aperto');
            imageObjects = structuredClone(args.objects);
            args = new Uint8Array(args.bytes);
          } else if (!(args instanceof Uint8Array) || options.headers['x-project-id'] !== opened) throw new Error('Corpo binario o identità progetto non validi');
          if (args[0] !== 137 || args[1] !== 80) throw new Error('Formato immagine non supportato: usare PNG');
          if (pauseImageImport) await new Promise<void>(resolve => releaseImageImport = resolve);
          if (failImageImport) throw new Error('Scrittura livello non completata');
          imageLayer = Array.from(args);
          return `risorse/importata-${++imageSequence}.png`;
        }
        if (command === 'test_capture_outcome') { captureOutcome = args.outcome; return; }
        if (command === 'identify_monitors') return;
        if (command === 'select_recording_area') return captureOutcome === 'cancel' ? null : { x: 150, y: 120, width: args.screenshot ? 453 : 452, height: args.screenshot ? 303 : 302 };
        if (command === 'capture_project_image') {
          if (captureOutcome === 'failure') throw new Error('No screenshot available within 5 seconds');
          if (captureOutcome === 'stale') throw new Error('Destinazione cattura modificata. Cattura conservata, importabile da file: C:\\Recupero\\cattura.png');
          const p = projects.get(opened);
          if (args.projectId !== opened || args.revision !== p.revision) throw new Error('Destinazione obsoleta');
          const blocks = p.steps.find((step: any) => step.id === args.stepId).blocks;
          const image = { type: 'image', path: `risorse/cattura-${args.monitorId}-${args.area ? 'area' : 'monitor'}.png`, alt: args.replace ? blocks[args.index].alt : '' };
          blocks.splice(args.index, args.replace ? 1 : 0, image);
          p.revision++;
          persist();
          return structuredClone(p);
        }
        if (command === 'preview_project') {
          previewCalls++;
          if (previewFiredBeforeDebounce === null) {
            previewFiredBeforeDebounce = !openTimerElapsed;
          }
          if (holdPreview) await new Promise<void>(resolve => releasePreview = resolve);
          const escape = (text: string) => text.replaceAll('&', '&amp;').replaceAll('<', '&lt;').replaceAll('>', '&gt;').replaceAll('"', '&quot;');
          const renderInline = (content: any[] = []): string => content.map((node: any) => escape(node.text || '')).join('');
          const renderDocNodes = (content: any[] = [], blockIndex: number, prefix = ''): string => content.map((node: any, index: number) => {
            const path = prefix ? `${prefix}.${index}` : `${index}`;
            const attrs = ` data-block-index="${blockIndex}" data-node-path="${path}"`;
            if (node.type === 'paragraph') return `<p${attrs} style="white-space:pre-wrap">${renderInline(node.content)}</p>`;
            if (node.type === 'heading') {
              const tag = node.attrs?.level === 2 ? 'h2' : 'h3';
              return `<${tag}${attrs}>${renderInline(node.content)}</${tag}>`;
            }
            if (node.type === 'bulletList') return `<ul${attrs}>${renderDocNodes(node.content, blockIndex, path)}</ul>`;
            if (node.type === 'orderedList') return `<ol start="${node.attrs?.start ?? 1}"${attrs}>${renderDocNodes(node.content, blockIndex, path)}</ol>`;
            if (node.type === 'listItem') return `<li${attrs}>${renderDocNodes(node.content, blockIndex, path)}</li>`;
            if (node.type === 'table') return `<table${attrs}><tbody>${renderDocNodes(node.content, blockIndex, path)}</tbody></table>`;
            if (node.type === 'tableRow') return `<tr${attrs}>${renderDocNodes(node.content, blockIndex, path)}</tr>`;
            if (node.type === 'tableCell') return `<td${attrs}>${renderDocNodes(node.content, blockIndex, path)}</td>`;
            if (node.type === 'tableHeader') return `<th${attrs}>${renderDocNodes(node.content, blockIndex, path)}</th>`;
            return '';
          }).join('');
          return `<!doctype html><html lang="it"><head><meta charset="utf-8"><meta http-equiv="Content-Security-Policy" content="default-src 'none'; img-src blob:; media-src blob:; style-src 'unsafe-inline'; base-uri 'none'; form-action 'none'"><style>body{margin:0}</style></head><body><h1>${escape(args.project.title)}</h1><main>${args.project.steps.map((s: any, stepIndex: number) => `<section id="${s.id}"><h2>${escape(s.title)}</h2>${s.blocks.map((b: any, blockIndex: number) => b.type === 'text' ? renderDocNodes(b.document?.content, blockIndex) : (b.type === 'image' || b.type === 'editedimage') ? `<figure data-preview-media="image" data-step-index="${stepIndex}" data-block-index="${blockIndex}" data-media-path="${escape(b.path)}" data-media-alt="${escape(b.alt)}" data-media-state="loading"><div class="preview-media-slot" role="status">Caricamento immagine…</div><figcaption>${escape(b.alt)} — apri per ingrandire</figcaption></figure>` : (b.type === 'video' || b.type === 'editedvideo') ? `<figure data-preview-media="video" data-step-index="${stepIndex}" data-block-index="${blockIndex}" data-media-path="${escape(b.path)}" data-media-alt="${escape(b.alt)}" data-media-state="loading"><div class="preview-media-slot" role="status">Caricamento video…</div><figcaption>${escape(b.alt)}</figcaption></figure>` : b.type === 'command' ? `<div data-block-index="${blockIndex}"><p>${escape(b.label)}</p><pre>${escape(b.text)}</pre></div>` : b.type === 'warning' ? `<aside data-block-index="${blockIndex}" role="note" aria-label="Avviso">${escape(b.text)}</aside>` : b.type === 'choice' ? `<aside data-block-index="${blockIndex}" aria-label="Scelta condizionale"><h3>Scelta condizionale</h3></aside>` : b.type === 'errorpath' ? `<span data-block-index="${blockIndex}" role="alert">In caso di errore: percorso alternativo</span>` : '').join('')}</section>`).join('')}</main></body></html>`;
        }
        if (command === 'test_destination_withdrawn') { destinationAvailable = false; return; }
        if (command === 'test_pause_background') {
          if ('status' in args) {
            pauseStatus = !!args.status;
            if (pauseStatus) sessionStorage.setItem('mock-pause-status', '1');
            else sessionStorage.removeItem('mock-pause-status');
          }
          if ('guides' in args) {
            pauseGuides = !!args.guides;
            if (pauseGuides) sessionStorage.setItem('mock-pause-guides', '1');
            else sessionStorage.removeItem('mock-pause-guides');
          }
          return;
        }
        if (command === 'test_pending_background') {
          return {
            status: pendingStatus.map(item => item.projectId),
            guides: pendingGuides.map(item => item.projectId),
          };
        }
        if (command === 'test_release_status') {
          const index = args?.index ?? 0;
          const entry = pendingStatus.splice(index, 1)[0];
          if (!entry) throw new Error(`No pending status request at ${index}`);
          if (args?.error) entry.reject(new Error(args.error));
          else entry.resolve(structuredClone(args?.status ?? statuses.get(entry.projectId) ?? emptyStatus()));
          return;
        }
        if (command === 'test_release_guides') {
          const index = args?.index ?? 0;
          const entry = pendingGuides.splice(index, 1)[0];
          if (!entry) throw new Error(`No pending guides request at ${index}`);
          if (args?.error) entry.reject(new Error(args.error));
          else entry.resolve(structuredClone(args?.guides ?? (destinationAvailable ? [{ id: 'soccorso', title: 'Soccorso pubblicato' }] : [])));
          return;
        }
        if (command === 'guide_options') {
          if (pauseGuides) return new Promise((resolve, reject) => pendingGuides.push({ projectId: opened, resolve, reject }));
          return destinationAvailable ? [{ id: 'soccorso', title: 'Soccorso pubblicato' }] : [];
        }
        if (command === 'project_publication_status') {
          if (pauseStatus) return new Promise((resolve, reject) => pendingStatus.push({ projectId: opened, resolve, reject }));
          return structuredClone(statuses.get(opened) || emptyStatus());
        }
        if (command === 'test_readiness') { publishBlockers = args.blockers; sessionStorage.setItem('mock-readiness', JSON.stringify(publishBlockers)); return; }
        if (command === 'test_publication') { failPublication = args.fail; pausePublication = args.pause; return; }
        if (command === 'test_cleanup_warning') { cleanupWarning = args.warning ?? null; return; }
        if (command === 'test_release_publication') { releasePublication?.(); return; }
        if (command === 'publish_project') {
          const p = projects.get(opened);
          if (pausePublication) await new Promise<void>(resolve => releasePublication = resolve);
          if (publishBlockers.length) throw new Error(publishBlockers.join('\n'));
          if (failPublication) throw new Error('Destinazione non scrivibile');
          const previous = statuses.get(opened);
          const hasPrevious = previous?.withdrawn !== null && previous?.withdrawn !== undefined;
          const status = {
            published: true,
            previous_versions: Boolean(previous?.previous_versions || hasPrevious),
            withdrawn: false,
            error: null,
            path: 'C:\\Archivio\\pubblicato\\catalogo\\index.html',
            ...(cleanupWarning ? { cleanup_warning: cleanupWarning } : {}),
          };
          statuses.set(opened, status);
          return { project: structuredClone(p), status, warnings: [] };
        }
        if (command === 'test_withdrawal_blocked') { withdrawalBlocked = args.blocked; return; }
        if (command === 'withdraw_project') {
          if (withdrawalBlocked) throw new Error('Riferimenti entranti: altra-guida');
          if (pausePublication) await new Promise<void>(resolve => releasePublication = resolve);
          const status = { ...statuses.get(opened), withdrawn: true, published: false, error: null };
          statuses.set(opened, status);
          return structuredClone(status);
        }
        if (command === 'cleanup_project_publications') {
          const previous = statuses.get(opened);
          if (previous) statuses.set(opened, { ...previous, previous_versions: false });
          return;
        }
        if (command === 'test_damage_catalog') { statuses.set(opened, { ...statuses.get(opened), published: false, path: null, error: 'Pubblicazione non disponibile: catalogo non valido' }); return; }
        if (command === 'test_hold_save') { holdSave = true; releaseSave = null; return; }
        if (command === 'test_save_held') { return Boolean(releaseSave); }
        if (command === 'test_release_save') { holdSave = false; const release = releaseSave; releaseSave = null; release?.(); return; }
        if (command === 'save_project') {
          await new Promise(resolve => setTimeout(resolve, 100));
          if (holdSave) await new Promise<void>(resolve => releaseSave = resolve);
          if (conflict) { recovery = structuredClone(args.project); persist(); throw new Error('Conflitto: nessuna sovrascrittura'); }
          if (fail) { recovery = structuredClone(args.project); persist(); throw new Error('Disco non scrivibile'); }
          const current = projects.get(opened);
          if (args.project.revision !== current.revision || args.project.schema_version !== current.schema_version) throw new Error('Revisione/schema obsoleti');
          const saved = { ...structuredClone(args.project), schema_version: 3, revision: args.project.revision + 1 };
          projects.set(opened, saved);
          recovery = null;
          persist();
          const prev = statuses.get(opened);
          statuses.set(opened, { ...emptyStatus(), withdrawn: prev?.withdrawn ?? null, previous_versions: prev?.previous_versions ?? false });
          const transported = (value: any): any => Array.isArray(value) ? value.map(transported)
            : value && typeof value === 'object' ? Object.fromEntries(Object.entries(value).reverse().map(([key, item]) => [key, transported(item)])) : value;
          return transported(saved);
        }
        if (command === 'test_fail') { fail = args.fail; return; }
        if (command === 'test_cancel') { cancel = true; return; }
        if (command === 'test_legacy') { legacy = true; return; }
        if (command === 'test_legacy_paths') { legacyPaths = true; return; }
        if (command === 'list_monitors') return [
          { id: '1', name: 'Left', x: -1920, y: -1080, width: 1920, height: 1080, scale_factor: 1.5 },
          { id: '2', name: 'Right', x: 0, y: 0, width: 2560, height: 1440, scale_factor: 2 },
        ];
        throw new Error(`Unexpected IPC: ${command}`);
      },
    };
  });
  await page.goto('/');
}
