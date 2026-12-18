import { expect, test } from '@playwright/test';
import { videoPixels } from '../media';
import { execFile } from 'node:child_process';
import { existsSync } from 'node:fs';
import { rm, readFile } from 'node:fs/promises';
import { basename, dirname, resolve } from 'node:path';
import { promisify } from 'node:util';
import { fileURLToPath, pathToFileURL } from 'node:url';

async function runPublisherExample(name: string): Promise<string> {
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

type Page = import('@playwright/test').Page;

async function expectPublished(page: Page) {
  await expect(page.getByText('Versione pubblicata: ogni modifica crea una bozza.', { exact: true })).toBeVisible();
  await expect(page.getByRole('alert')).toHaveCount(0);
}

async function publicationCalls(page: Page) {
  return page.evaluate(() => (window as any).__TAURI_INTERNALS__.invoke('test_publication_calls'));
}

function metadataDisclosure(page: Page) {
  return page.locator('details').filter({ has: page.locator('summary', { hasText: /^Contenuti e metadati$/ }) });
}

async function openMetadata(page: Page) {
  const disclosure = metadataDisclosure(page);
  if (await disclosure.getAttribute('open') === null) await disclosure.locator('summary').click();
  await expect(disclosure).toHaveAttribute('open', '');
  return disclosure;
}

async function moveCaret(editor: import('@playwright/test').Locator, key: string) {
  await editor.press(key);
  await editor.evaluate(() => new Promise<void>(resolve => requestAnimationFrame(() => resolve())));
}

function topInSurface(locator: import('@playwright/test').Locator) {
  return locator.evaluate(el => el.getBoundingClientRect().top - el.closest('.writing-surface')!.getBoundingClientRect().top);
}

async function insert(page: Page, action: string, index = 0, after = false) {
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

async function separateText(page: Page, text: string) {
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

async function selectBlock(page: Page, index: number) {
  const block = page.getByRole('group', { name: `Blocco ${index}`, exact: true });
  const control = block.locator('.tiptap, button.media-trigger, input, textarea, select, button.choice-add-empty').first();
  await control.focus();
  return block;
}

async function blockAction(page: Page, name: string) {
  const index = Number(name.match(/\d+/)![0]);
  await selectBlock(page, index);
  await page.getByRole('button', { name, exact: true }).click();
}

async function mediaField(page: Page, name: string) {
  await selectBlock(page, Number(name.match(/\d+/)![0]));
  return page.getByLabel(name, { exact: true });
}

async function errorPath(page: Page, type: string) {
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

test.beforeEach(async ({ page }) => {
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
          await new Promise(resolve => setTimeout(resolve, 150));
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
});

test('removed sample route opens normal projects without demo actions or IPC', async ({ page }) => {
  await page.goto('/?view=sample');
  await expect(page.getByRole('heading', { name: 'RunbookStudio', exact: true })).toBeVisible();
  await expect(page.getByRole('button', { name: /campione|sample/i })).toHaveCount(0);
  await page.getByRole('button', { name: 'Scegli archivio', exact: true }).click();
  await page.getByRole('button', { name: 'Nuova guida', exact: true }).click();
  await expect(page.getByLabel('Editor guida', { exact: true })).toBeVisible();
  expect(await publicationCalls(page)).toEqual([]);
});

test('dark mode covers the app and editor, persists and switches back', async ({ page }) => {
  const toggle = page.getByRole('button', { name: 'Modalità scura', exact: true });
  await expect(toggle).toHaveAttribute('aria-pressed', 'false');
  await expect(toggle).toHaveText('☾');
  await toggle.click();
  await expect(toggle).toHaveText('☀');
  await expect(page.locator('.application')).toHaveCSS('background-color', 'rgb(0, 0, 0)');
  await expect(page.locator('body')).toHaveCSS('color', 'rgb(255, 255, 255)');
  await page.reload();
  await expect(toggle).toHaveAttribute('aria-pressed', 'true');
  await page.getByRole('button', { name: 'Scegli archivio', exact: true }).click();
  await page.getByRole('button', { name: 'Nuova guida', exact: true }).click();
  await expect(page.locator('.writing-surface')).toHaveCSS('background-color', 'rgb(0, 0, 0)');
  await openMetadata(page);
  await expect(page.getByLabel('Titolo guida', { exact: true })).toHaveCSS('color', 'rgb(255, 255, 255)');
  const preview = page.frameLocator('iframe[title="Anteprima guida"]');
  await expect(preview.locator('html')).toHaveAttribute('data-theme', 'dark');
  await toggle.click();
  await expect(toggle).toHaveText('☾');
  await expect(preview.locator('html')).toHaveAttribute('data-theme', 'light');
  await expect(page.locator('.writing-surface')).toHaveCSS('background-color', 'rgb(255, 255, 255)');
  await page.reload();
  await expect(toggle).toHaveAttribute('aria-pressed', 'false');
});

test('dark mode works when preference storage is unavailable', async ({ page }) => {
  await page.addInitScript(() => {
    Object.defineProperty(window, 'localStorage', { get() { throw new Error('Storage disabled'); } });
  });
  await page.reload();
  const toggle = page.getByRole('button', { name: 'Modalità scura', exact: true });
  await toggle.click();
  await expect(toggle).toHaveAttribute('aria-pressed', 'true');
  await expect(page.locator('.application')).toHaveCSS('background-color', 'rgb(0, 0, 0)');
  await toggle.click();
  await expect(toggle).toHaveAttribute('aria-pressed', 'false');
});

test('startup stays minimal, creates an archive and restores its project list after restart', async ({ page }) => {
  await expect(page.getByRole('heading', { name: 'RunbookStudio', exact: true })).toBeVisible();
  await expect(page.getByRole('heading', { name: 'Archivio delle guide' })).toHaveCount(0);
  await expect(page.getByRole('button', { name: 'Aggiorna recupero registrazioni' })).toHaveCount(0);
  await expect(page.getByRole('button', { name: 'Nuova guida', exact: true })).toHaveCount(0);
  await page.getByRole('button', { name: 'Crea archivio', exact: true }).click();
  await page.getByRole('button', { name: 'Nuova guida', exact: true }).click();
  await openMetadata(page);
  await page.getByLabel('Titolo guida', { exact: true }).fill('Ultimo lavoro');
  await expect(page.getByRole('button', { name: 'Elenco progetti', exact: true })).toBeEnabled();
  await page.evaluate(() => {
    const stored = JSON.parse(sessionStorage.getItem('mock-projects')!);
    stored.opened = '';
    sessionStorage.setItem('mock-projects', JSON.stringify(stored));
  });
  await page.reload();
  await expect(page.getByRole('button', { name: 'Ultimo lavoro', exact: true })).toBeVisible();
  await expect(page.getByLabel('Titolo guida', { exact: true })).toHaveCount(0);
  await expect(page.getByRole('button', { name: 'Crea archivio', exact: true })).toHaveCount(0);
});

test('guide metadata starts collapsed above the editor and remains usable with undo', async ({ page }) => {
  await page.getByRole('button', { name: 'Scegli archivio', exact: true }).click();
  await page.getByRole('button', { name: 'Nuova guida', exact: true }).click();
  const disclosure = metadataDisclosure(page);
  const refresh = page.getByRole('button', { name: 'Aggiorna guide destinazione', exact: true });
  await expect(disclosure).not.toHaveAttribute('open', '');
  await expect(page.getByLabel('Titolo guida', { exact: true })).not.toBeVisible();
  expect(await disclosure.evaluate(element => {
    const editor = document.querySelector('.editor')!;
    const refresh = [...document.querySelectorAll('button')].find(button => button.textContent === 'Aggiorna guide destinazione')!;
    return !editor.contains(element) && !!(element.compareDocumentPosition(refresh) & Node.DOCUMENT_POSITION_FOLLOWING);
  })).toBe(true);
  await openMetadata(page);
  await page.getByLabel('Titolo guida', { exact: true }).fill('Metadati');
  await page.getByLabel('Tag (separati da virgola)', { exact: true }).fill('uno, due');
  await page.getByLabel('Autori (separati da virgola)', { exact: true }).fill('mario, anna');
  await page.getByLabel('Responsabile manutenzione', { exact: true }).fill('anna');
  await expect(page.getByLabel('Titolo guida', { exact: true })).toHaveValue('Metadati');
  await expect(page.getByLabel('Tag (separati da virgola)', { exact: true })).toHaveValue('uno, due');
  await expect(page.getByLabel('Autori (separati da virgola)', { exact: true })).toHaveValue('mario, anna');
  await expect(page.getByLabel('Responsabile manutenzione', { exact: true })).toHaveValue('anna');
  await page.getByRole('button', { name: 'Annulla', exact: true }).click();
  await expect(page.getByLabel('Responsabile manutenzione', { exact: true })).toHaveValue('');
  await disclosure.locator('summary').click();
  await expect(page.getByLabel('Titolo guida', { exact: true })).not.toBeVisible();
  await expect(refresh).toBeVisible();
  await page.getByRole('textbox', { name: 'Azione testuale 1', exact: true }).fill('Editor ancora utilizzabile');
  await expect(page.getByRole('textbox', { name: 'Azione testuale 1', exact: true })).toHaveText('Editor ancora utilizzabile');
});

test('panel borders resize adjacent panels without width sliders or content changes', async ({ page }) => {
  await page.getByRole('button', { name: 'Scegli archivio', exact: true }).click();
  await page.getByRole('button', { name: 'Nuova guida', exact: true }).click();
  await expect(page.getByRole('slider')).toHaveCount(0);
  await expect(page.getByText(/^Larghezza (passaggi|editor|anteprima)$/)).toHaveCount(0);
  const width = (selector: string) => page.locator(`.panels > ${selector}`).evaluate(element => element.getBoundingClientRect().width);
  const drag = async (name: string, delta: number) => {
    const border = page.getByRole('button', { name, exact: true });
    await border.scrollIntoViewIfNeeded();
    const box = (await border.boundingBox())!;
    await page.mouse.move(box.x + box.width / 2, box.y + 20);
    await page.mouse.down();
    await page.mouse.move(box.x + box.width / 2 + delta, box.y + 20, { steps: 5 });
    await page.mouse.up();
  };
  const steps = await width('nav');
  const editor = await width('.editor');
  const preview = await width('aside');
  await drag('Ridimensiona passaggi ed editor', 70);
  await expect.poll(() => width('nav')).toBeCloseTo(steps + 70, 0);
  expect(await width('.editor')).toBeCloseTo(editor - 70, 0);
  expect(await width('aside')).toBeCloseTo(preview, 0);
  await drag('Ridimensiona editor e anteprima', -40);
  await expect.poll(() => width('aside')).toBeCloseTo(preview + 40, 0);
  expect(await width('nav')).toBeCloseTo(steps + 70, 0);
  expect(await width('.editor')).toBeCloseTo(editor - 110, 0);
  await drag('Ridimensiona passaggi ed editor', -1500);
  await expect.poll(() => width('nav')).toBeCloseTo(160, 0);
  await drag('Ridimensiona editor e anteprima', 1500);
  await expect.poll(() => width('aside')).toBeCloseTo(160, 0);
  await drag('Ridimensiona editor e anteprima', -1500);
  await expect.poll(() => width('.editor')).toBeCloseTo(240, 0);
  await page.getByRole('button', { name: 'Nascondi passaggi', exact: true }).click();
  await expect(page.getByRole('button', { name: 'Ridimensiona passaggi ed editor', exact: true })).toHaveCount(0);
  const expanded = await width('.editor');
  await drag('Ridimensiona editor e anteprima', 40);
  await expect.poll(() => width('.editor')).toBeCloseTo(expanded + 40, 0);
  await page.getByRole('button', { name: 'Mostra passaggi', exact: true }).click();
  await page.getByRole('button', { name: 'Nascondi anteprima', exact: true }).click();
  await expect(page.getByRole('button', { name: 'Ridimensiona editor e anteprima', exact: true })).toHaveCount(0);
  const withoutPreview = await width('nav');
  await drag('Ridimensiona passaggi ed editor', 30);
  await expect.poll(() => width('nav')).toBeCloseTo(withoutPreview + 30, 0);
  await page.getByRole('button', { name: 'Nascondi passaggi', exact: true }).click();
  await expect(page.locator('.panels > .panel-border')).toHaveCount(0);
  await expect(page.locator('.editor')).toBeVisible();
  expect(await page.evaluate(() => (window as any).__TAURI_INTERNALS__.invoke('test_can_close'))).toBe(true);
});

test('outer borders expand the workspace within the viewport, including with side panels hidden', async ({ page }) => {
  await page.setViewportSize({ width: 2000, height: 1000 });
  await page.getByRole('button', { name: 'Scegli archivio', exact: true }).click();
  await page.getByRole('button', { name: 'Nuova guida', exact: true }).click();
  const area = page.locator('.panel-area');
  const width = () => area.evaluate(element => element.getBoundingClientRect().width);
  const initial = await width();
  for (const [side, delta] of [['sinistro', -40], ['destro', 40]] as const) {
    const border = page.getByRole('button', { name: `Ridimensiona bordo esterno ${side}`, exact: true });
    const box = (await border.boundingBox())!;
    const before = await width();
    await page.mouse.move(box.x + box.width / 2, box.y + 20);
    await page.mouse.down();
    await page.mouse.move(box.x + box.width / 2 + delta, box.y + 20, { steps: 5 });
    await page.mouse.up();
    await expect.poll(width).toBeCloseTo(before + 80, 0);
  }
  const right = page.getByRole('button', { name: 'Ridimensiona bordo esterno destro', exact: true });
  await right.press('ArrowLeft');
  await expect.poll(width).toBeCloseTo(initial + 120, 0);
  await page.getByRole('button', { name: 'Nascondi passaggi', exact: true }).click();
  await page.getByRole('button', { name: 'Nascondi anteprima', exact: true }).click();
  await right.press('ArrowRight');
  await expect.poll(width).toBeCloseTo(initial + 160, 0);
  await page.setViewportSize({ width: 1000, height: 1000 });
  const bounds = (await area.boundingBox())!;
  expect(bounds.x).toBeGreaterThanOrEqual(8);
  expect(bounds.x + bounds.width).toBeLessThanOrEqual(992);
  expect(await page.evaluate(() => (window as any).__TAURI_INTERNALS__.invoke('test_can_close'))).toBe(true);
});

test('blank writing surface hides help and slash inserts at the cursor without losing surrounding text', async ({ page }) => {
  await page.getByRole('button', { name: 'Scegli archivio' }).click();
  await page.getByRole('button', { name: 'Nuova guida', exact: true }).click();
  await openMetadata(page);
  await page.getByLabel('Titolo guida', { exact: true }).fill('Scrittura pulita');
  const editor = page.getByRole('textbox', { name: 'Azione testuale 1', exact: true });
  const menu = page.getByRole('listbox', { name: 'Inserisci contenuto', exact: true });
  const help = page.getByLabel('Guida editor', { exact: true });
  await expect(page.locator('.writing-surface .tiptap')).toHaveCount(1);
  await expect(editor).toBeEmpty();
  await expect(page.getByLabel('Titolo passaggio', { exact: true })).toBeVisible();
  await expect(page.getByText('Titolo passaggio', { exact: true })).toHaveCount(0);
  await expect(page.getByRole('button', { name: 'Grassetto', exact: true })).toHaveCount(0);
  await expect(page.getByRole('button', { name: /^Elimina blocco/ })).not.toBeVisible();
  await expect(page.getByLabel('Risultato atteso', { exact: true })).toHaveCount(0);
  await expect(page.getByLabel('Percorso di errore — tipo destinazione', { exact: true })).toHaveCount(0);
  await expect(page.getByText(/PNG statico: massimo/)).not.toBeVisible();
  await help.click();
  await expect(page.getByText(/PNG statico: massimo/)).toBeVisible();
  await expect(page.getByText(/Ctrl\/Cmd\+B:/)).toBeVisible();
  await help.click();
  await expect(page.getByText(/PNG statico: massimo/)).not.toBeVisible();
  await editor.fill('Percorso /letterale');
  await expect(menu).toHaveCount(0);
  await editor.fill('');
  await editor.pressSequentially('/vid');
  await expect(menu.getByRole('option')).toHaveText(['Video', 'Registra video']);
  await editor.press('ArrowDown');
  await expect(menu.getByRole('option', { name: 'Registra video', exact: true })).toHaveAttribute('aria-selected', 'true');
  await editor.press('Escape');
  await expect(menu).toHaveCount(0);
  await expect(editor).toHaveText('/vid');
  await editor.fill('Prima\n\nDopo');
  await editor.locator('p').nth(1).click();
  await editor.pressSequentially('/comm');
  await expect(menu.getByRole('option')).toHaveText(['Comando']);
  await editor.press('Enter');
  await page.getByLabel('Etichetta comando 2', { exact: true }).fill('Console');
  await page.getByLabel('Testo comando 2', { exact: true }).fill('echo sicuro');
  await expect(editor).toHaveText('Prima');
  await expect(page.getByRole('textbox', { name: 'Azione testuale 3', exact: true })).toHaveText('Dopo');
  await expect(page.getByRole('button', { name: 'Elenco progetti', exact: true })).toBeEnabled();
  await page.getByRole('button', { name: 'Elenco progetti', exact: true }).click();
  await page.getByRole('button', { name: 'Scrittura pulita', exact: true }).click();
  await expect(editor).toHaveText('Prima');
  await expect(page.getByLabel('Testo comando 2', { exact: true })).toHaveValue('echo sicuro');
  await expect(page.getByRole('textbox', { name: 'Azione testuale 3', exact: true })).toHaveText('Dopo');
  await page.getByRole('button', { name: 'Aggiungi passaggio', exact: true }).click();
  await page.getByRole('textbox', { name: 'Azione testuale 1', exact: true }).fill('Testo da una superficie vuota');
  await insert(page, 'command', 0, true);
  await blockAction(page, 'Sposta blocco 2 su');
  await expect(page.getByLabel('Testo comando 1', { exact: true })).toBeVisible();
  await expect(page.getByRole('textbox', { name: 'Azione testuale 2', exact: true })).toContainText('Testo da una superficie vuota');
  await expect(page.getByRole('alert')).toHaveCount(0);
});

test('error path moves, persists, deletes and supports undo like other blocks', async ({ page }) => {
  await page.getByRole('button', { name: 'Scegli archivio' }).click();
  await page.getByRole('button', { name: 'Nuova guida', exact: true }).click();
  await openMetadata(page);
  await page.getByLabel('Titolo guida', { exact: true }).fill('Percorso modificabile');
  await page.getByRole('textbox', { name: 'Azione testuale 1', exact: true }).fill('Prima del percorso');
  await errorPath(page, 'step');
  const destination = page.getByLabel('Percorso di errore — destinazione', { exact: true });
  await destination.selectOption({ index: 1 });
  const target = await destination.inputValue();
  await blockAction(page, 'Sposta blocco 2 su');
  await expect(page.getByRole('group', { name: 'Blocco 1', exact: true }).getByRole('heading', { name: 'Percorso di errore', exact: true })).toBeVisible();
  await expect(page.getByRole('textbox', { name: 'Azione testuale 2', exact: true })).toHaveText('Prima del percorso');
  await page.getByRole('button', { name: 'Elenco progetti', exact: true }).click();
  await page.getByRole('button', { name: 'Percorso modificabile', exact: true }).click();
  await expect(destination).toHaveValue(target);
  await blockAction(page, 'Sposta blocco 1 giù');
  await blockAction(page, 'Elimina blocco 2');
  await expect(destination).toHaveCount(0);
  await page.getByRole('button', { name: 'Annulla', exact: true }).click();
  await expect(destination).toHaveValue(target);
  await page.getByRole('button', { name: 'Ripristina', exact: true }).click();
  await expect(destination).toHaveCount(0);
  await page.getByRole('button', { name: 'Elenco progetti', exact: true }).click();
  await page.getByRole('button', { name: 'Percorso modificabile', exact: true }).click();
  await expect(destination).toHaveCount(0);
});

test('capture slash waits for active autosave and opens capture immediately after', async ({ page }) => {
  await page.getByRole('button', { name: 'Scegli archivio' }).click();
  await page.getByRole('button', { name: 'Nuova guida', exact: true }).click();
  await page.evaluate(() => (window as any).__TAURI_INTERNALS__.invoke('test_hold_save'));
  const editor = page.getByRole('textbox', { name: 'Azione testuale 1', exact: true });
  await editor.pressSequentially('/capture');
  const option = page.getByRole('listbox', { name: 'Inserisci contenuto', exact: true }).getByRole('option', { name: 'Cattura schermata', exact: true });
  await expect(option).toBeEnabled();
  await expect.poll(() => page.evaluate(() => (window as any).__TAURI_INTERNALS__.invoke('test_save_held'))).toBe(true);
  await editor.press('Enter');
  await expect(page.getByRole('dialog', { name: 'Cattura immagine', exact: true })).not.toBeVisible();
  await page.evaluate(() => (window as any).__TAURI_INTERNALS__.invoke('test_release_save'));
  await expect(page.getByRole('dialog', { name: 'Cattura immagine', exact: true })).toBeVisible();
  await page.getByRole('dialog', { name: 'Cattura immagine', exact: true }).press('Escape');
});

test('video trim waits for active autosave and applies immediately after', async ({ page }) => {
  await page.getByRole('button', { name: 'Scegli archivio' }).click();
  await page.getByRole('button', { name: 'Nuova guida', exact: true }).click();
  const chooser = page.waitForEvent('filechooser');
  await insert(page, 'video', 0, false);
  await (await chooser).setFiles('fixtures/sample/risorse/esempio.mp4');
  const description = await mediaField(page, 'Descrizione video 1');
  const apply = page.getByRole('button', { name: 'Applica taglio', exact: true });
  await expect(apply).toBeEnabled();
  await page.getByLabel('Inizio video (secondi)', { exact: true }).fill('0.3');
  await page.getByLabel('Fine video (secondi)', { exact: true }).fill('0.8');
  await page.evaluate(() => (window as any).__TAURI_INTERNALS__.invoke('test_hold_save'));
  await description.fill('Demo taglio in coda');
  await expect.poll(() => page.evaluate(() => (window as any).__TAURI_INTERNALS__.invoke('test_save_held'))).toBe(true);
  await expect(apply).toBeEnabled();
  await apply.click();
  await expect(page.getByText('Intervallo selezionato: 0.3–0.8 secondi', { exact: true })).toHaveCount(0);
  await page.evaluate(() => (window as any).__TAURI_INTERNALS__.invoke('test_release_save'));
  await expect(page.getByText('Intervallo selezionato: 0.3–0.8 secondi', { exact: true })).toBeVisible();
});

test('slash headings keep h2/h3 semantics and optional fields do not leak to another step', async ({ page }) => {
  await page.getByRole('button', { name: 'Scegli archivio' }).click();
  await page.getByRole('button', { name: 'Nuova guida', exact: true }).click();
  const editor = page.getByRole('textbox', { name: 'Azione testuale 1', exact: true });
  await editor.pressSequentially('/title');
  await editor.press('Enter');
  await editor.pressSequentially('Titolo interno');
  await expect(editor.locator('h2')).toHaveText('Titolo interno');
  await editor.press('Enter');
  await editor.pressSequentially('/subtitle');
  await editor.press('Enter');
  await editor.pressSequentially('Dettaglio');
  await expect(editor.locator('h3')).toHaveText('Dettaglio');
  await editor.press('Enter');
  await editor.pressSequentially('/');
  const menu = page.getByRole('listbox', { name: 'Inserisci contenuto', exact: true });
  await expect(menu).toBeVisible();
  await expect(menu.getByRole('option', { name: 'Risultato atteso', exact: true })).toHaveCount(0);
  await editor.press('Escape');
  await editor.press('Backspace');
  await expect(page.getByLabel('Risultato atteso', { exact: true })).toHaveCount(0);
  await errorPath(page, 'guide');
  await expect(page.getByLabel('Percorso di errore — destinazione', { exact: true })).toBeVisible();
  await page.getByRole('button', { name: 'Aggiungi passaggio', exact: true }).click();
  await expect(page.getByLabel('Risultato atteso', { exact: true })).toHaveCount(0);
  await expect(page.getByLabel('Percorso di errore — tipo destinazione', { exact: true })).toHaveCount(0);
  await expect(page.locator('.writing-surface .tiptap')).toHaveCount(1);
});

test('clean editor keeps publication actions after panels without a verification dialog', async ({ page }) => {
  await page.getByRole('button', { name: 'Scegli archivio', exact: true }).click();
  await page.getByRole('button', { name: 'Nuova guida', exact: true }).click();
  const publish = page.getByRole('button', { name: 'Pubblica', exact: true });
  const withdraw = page.getByRole('button', { name: 'Ritira guida', exact: true });
  const cleanup = page.getByRole('button', { name: 'Pulisci versioni precedenti', exact: true });
  await expect(page.getByText('Salvato', { exact: true })).toHaveCount(0);
  await expect(page.getByRole('status')).toHaveCount(0);
  await expect(page.getByLabel('Verificatore', { exact: true })).toHaveCount(0);
  await expect(page.getByRole('dialog', { name: 'Verifica e pubblicazione', exact: true })).toHaveCount(0);
  await expect(page.getByRole('heading', { name: 'Anteprima', exact: true })).toBeVisible();
  await expect(publish).toBeEnabled();
  await expect(withdraw).toBeDisabled();
  await expect(cleanup).toBeDisabled();
  await expect(page.getByText('Registratore video', { exact: true })).toHaveCount(0);
  await expect(page.getByRole('link', { name: 'Strumenti del catalogo campione' })).toHaveCount(0);
  await expect(page.getByText('Gli originali del progetto possono contenere dati sensibili.', { exact: false })).toHaveCount(0);
  for (const action of [publish, withdraw, cleanup]) {
    expect(await action.evaluate(element => {
      const panels = document.querySelector('.panels')!;
      return !panels.contains(element) && !!(panels.compareDocumentPosition(element) & Node.DOCUMENT_POSITION_FOLLOWING);
    })).toBe(true);
  }
  await openMetadata(page);
  await page.getByLabel('Titolo guida', { exact: true }).fill('Bozza');
  await expect(publish).toBeEnabled();
  await expect(withdraw).toBeDisabled();
  await expect(cleanup).toBeDisabled();
  await expect(page.getByRole('status').filter({ hasText: 'Salvataggio' })).toBeVisible();
  await expect(page.getByRole('button', { name: 'Elenco progetti', exact: true })).toBeEnabled();
  await expect(page.getByText('Salvato', { exact: true })).toHaveCount(0);
});

test('saving toast expires after five seconds without unblocking an unfinished save', async ({ page }) => {
  await page.clock.install();
  await page.getByRole('button', { name: 'Scegli archivio', exact: true }).click();
  await page.getByRole('button', { name: 'Nuova guida', exact: true }).click();
  await page.evaluate(() => (window as any).__TAURI_INTERNALS__.invoke('test_hold_save'));
  await openMetadata(page);
  await page.getByLabel('Titolo guida', { exact: true }).fill('Salvataggio sospeso');
  const toast = page.getByRole('status').filter({ hasText: 'Salvataggio' });
  await expect(toast).toBeVisible();
  await page.clock.fastForward(4000);
  await expect(toast).toBeVisible();
  await page.clock.fastForward(1000);
  await expect(toast).toHaveCount(0);
  await expect(page.getByLabel('Titolo guida', { exact: true })).toHaveValue('Salvataggio sospeso');
  for (const name of ['Elenco progetti', 'Pubblica', 'Pulisci versioni precedenti']) {
    await expect(page.getByRole('button', { name, exact: true })).toBeDisabled();
  }
  await page.evaluate(() => (window as any).__TAURI_INTERNALS__.invoke('test_release_save'));
  await expect(page.getByRole('button', { name: 'Elenco progetti', exact: true })).toBeEnabled();
  await expect(page.getByText('Salvato', { exact: true })).toHaveCount(0);
});

test('unavailable last archive offers selection and creation without opening a picker', async ({ page }) => {
  await page.evaluate(() => sessionStorage.setItem('mock-archive-unavailable', 'true'));
  await page.reload();
  await expect(page.getByRole('alert')).toContainText('Errore: Ultimo archivio non disponibile');
  await expect(page.getByRole('button', { name: 'Scegli archivio' })).toBeEnabled();
  await expect(page.getByRole('button', { name: 'Crea archivio' })).toBeEnabled();
});

test('capture returns to chosen insertion point, replaces chosen image and supports undo and reopen', async ({ page }) => {
  await page.getByRole('button', { name: 'Scegli archivio' }).click();
  await page.getByRole('button', { name: 'Nuova guida', exact: true }).click();
  await openMetadata(page);
  await page.getByLabel('Titolo guida', { exact: true }).fill('Catture');
  await page.getByRole('button', { name: 'Aggiungi passaggio', exact: true }).click();
  await page.getByRole('textbox', { name: 'Azione testuale 1', exact: true }).fill('Prima');
  await insert(page, 'capture', 0, true);
  const dialog = page.getByRole('dialog', { name: 'Cattura immagine' });
  await expect(dialog).toBeVisible();
  await dialog.getByLabel('Monitor', { exact: true }).selectOption('2');
  await dialog.getByRole('button', { name: 'Cattura monitor', exact: true }).click();
  await expect(await mediaField(page, 'Descrizione immagine 2')).toBeVisible();
  await page.getByLabel('Descrizione immagine 2').fill('Schermata');
  await blockAction(page, 'Cattura per immagine 2');
  await dialog.getByRole('button', { name: 'Seleziona e cattura area', exact: true }).click();
  await expect(dialog).not.toBeVisible();
  await expect(page.getByLabel('Descrizione immagine 2')).toHaveValue('Schermata');
  await expect(page.locator('.writing-surface article[data-draft="false"]')).toHaveCount(2);
  await page.getByRole('button', { name: 'Annulla', exact: true }).click();
  await expect(page.getByLabel('Descrizione immagine 2')).toHaveValue('Schermata');
  await expect(page.getByRole('button', { name: 'Elenco progetti', exact: true })).toBeEnabled();
  await page.getByRole('button', { name: 'Elenco progetti', exact: true }).click();
  await page.getByRole('button', { name: 'Catture', exact: true }).click();
  await expect(page.getByLabel('Descrizione immagine 2')).toHaveCount(0);
  await page.getByRole('button', { name: 'Seleziona 2: Senza titolo', exact: true }).click();
  await expect(page.getByLabel('Descrizione immagine 2')).toHaveValue('Schermata');
  await expect(page.frameLocator('iframe[title="Anteprima guida"]').getByRole('img', { name: 'Schermata' })).toBeVisible();
});

for (const outcome of ['cancel', 'failure', 'stale']) test(`screenshot ${outcome} leaves no incomplete block and restores editor`, async ({ page }) => {
  await page.getByRole('button', { name: 'Scegli archivio' }).click();
  await page.getByRole('button', { name: 'Nuova guida', exact: true }).click();
  await page.evaluate(outcome => (window as any).__TAURI_INTERNALS__.invoke('test_capture_outcome', { outcome }), outcome);
  await insert(page, 'capture', 0, false);
  if (outcome === 'cancel') {
    await page.getByRole('dialog', { name: 'Cattura immagine' }).press('Escape');
    await expect(page.getByLabel('Titolo guida', { exact: true })).toBeEnabled();
    await insert(page, 'capture', 0, false);
  }
  await page.getByRole('button', { name: 'Seleziona e cattura area', exact: true }).click();
  await expect(page.getByRole('dialog', { name: 'Cattura immagine' })).not.toBeVisible();
  await expect(page.getByLabel('Titolo guida', { exact: true })).toBeEnabled();
  await expect(page.locator('.writing-surface .tiptap')).toHaveCount(1);
  await expect(page.getByLabel('Descrizione immagine 1')).toHaveCount(0);
  if (outcome !== 'cancel') await expect(page.getByRole('alert').filter({ hasText: outcome === 'stale' ? 'Cattura conservata' : 'No screenshot available' })).toBeVisible();
});

for (const local of [true, false]) test(`conflict suspends writes and reopens explicit ${local ? 'local' : 'archive'} version`, async ({ page }) => {
  await page.getByRole('button', { name: 'Scegli archivio' }).click();
  await page.getByRole('button', { name: 'Nuova guida', exact: true }).click();
  await page.evaluate(() => (window as any).__TAURI_INTERNALS__.invoke('test_conflict'));
  await openMetadata(page);
  await page.getByLabel('Titolo guida', { exact: true }).fill('Locale recuperabile');
  await expect(page.getByRole('alert')).toContainText('Conflitto');
  await expect(page.getByLabel('Titolo guida', { exact: true })).toBeDisabled();
  await expect(page.getByRole('button', { name: 'Pubblica', exact: true })).toBeDisabled();
  await expect(page.getByRole('button', { name: 'Pulisci versioni precedenti', exact: true })).toBeDisabled();
  await expect(page.getByRole('button', { name: 'Riprova salvataggio', exact: true })).toHaveCount(0);
  await page.getByRole('button', { name: local ? 'Riapri versione locale' : 'Riapri versione archivio', exact: true }).click();
  await expect(page.getByLabel('Titolo guida', { exact: true })).toHaveValue(local ? 'Locale recuperabile' : '');
  await expect(page.getByRole('button', { name: 'Elenco progetti', exact: true })).toBeEnabled();
  await expect(page.getByLabel('Titolo guida', { exact: true })).toBeEnabled();
  await expect.poll(() => page.evaluate(() => (window as any).__TAURI_INTERNALS__.invoke('test_can_close'))).toBe(true);
  if (local) {
    await page.getByRole('button', { name: 'Annulla', exact: true }).click();
    await expect(page.getByLabel('Titolo guida', { exact: true })).toHaveValue('');
  }
});

test('leave a conflict without discarding local recovery and reopen it from the list', async ({ page }) => {
  await page.getByRole('button', { name: 'Scegli archivio' }).click();
  await page.getByRole('button', { name: 'Nuova guida', exact: true }).click();
  await page.evaluate(() => (window as any).__TAURI_INTERNALS__.invoke('test_conflict'));
  await openMetadata(page);
  await page.getByLabel('Titolo guida', { exact: true }).fill('Bozza da conservare');
  await expect(page.getByRole('alert')).toContainText('Conflitto');
  await page.getByRole('button', { name: 'Elenco — conserva recupero', exact: true }).click();
  await expect(page.getByLabel('Titolo guida', { exact: true })).toHaveCount(0);
  await expect.poll(() => page.evaluate(() => (window as any).__TAURI_INTERNALS__.invoke('test_can_close'))).toBe(true);
  await page.getByRole('button', { name: 'Guida senza titolo', exact: true }).click();
  await page.getByRole('button', { name: 'Riapri versione locale', exact: true }).click();
  await expect(page.getByLabel('Titolo guida', { exact: true })).toHaveValue('Bozza da conservare');
});

for (const cached of [true, false]) test(`reload with native dirty restores ${cached ? 'cached' : 'durable'} local work instead of deadlocking`, async ({ page }) => {
  await page.getByRole('button', { name: 'Scegli archivio' }).click();
  await page.getByRole('button', { name: 'Nuova guida', exact: true }).click();
  await page.evaluate(() => (window as any).__TAURI_INTERNALS__.invoke('test_fail', { fail: true }));
  await openMetadata(page);
  await page.getByLabel('Titolo guida', { exact: true }).fill('Non perdere al reload');
  await expect(page.getByRole('alert')).toContainText('Disco non scrivibile');
  if (!cached) await page.evaluate(() => sessionStorage.removeItem('runbook-project-local'));
  page.once('dialog', dialog => dialog.accept());
  await page.reload();
  if (cached) await expect(page.getByLabel('Titolo guida', { exact: true })).toHaveValue('Non perdere al reload');
  await page.getByRole('button', { name: 'Riapri versione locale', exact: true }).click();
  await expect(page.getByLabel('Titolo guida', { exact: true })).toHaveValue('Non perdere al reload');
  await expect(page.getByRole('button', { name: 'Elenco progetti', exact: true })).toBeEnabled();
});

test('command and warning controls insert between content, edit, reorder, undo and reopen safely', async ({ page }) => {
  await page.getByRole('button', { name: 'Scegli archivio' }).click();
  await page.getByRole('button', { name: 'Nuova guida', exact: true }).click();
  await openMetadata(page);
  await page.getByLabel('Titolo guida', { exact: true }).fill('Blocchi operativi');
  await page.getByRole('textbox', { name: 'Azione testuale 1', exact: true }).fill('Prima');
  await insert(page, 'command', 0, true);
  await page.getByLabel('Etichetta comando 2', { exact: true }).fill('Console <script>');
  const literal = 'echo "<script>alert(1)</script>" && exit\nseconda riga';
  await page.getByLabel('Testo comando 2', { exact: true }).fill(literal);
  await insert(page, 'warning', 0, true);
  await page.getByLabel('Testo avviso 2', { exact: true }).fill('<img src=x onerror=alert(1)> & rischio');
  await expect(page.getByRole('group', { name: 'Blocco 2', exact: true }).getByRole('heading', { name: 'Avviso', exact: true })).toBeVisible();
  await blockAction(page, 'Sposta blocco 3 su');
  await expect(page.getByLabel('Testo comando 2', { exact: true })).toHaveValue(literal);
  await page.getByRole('button', { name: 'Annulla', exact: true }).click();
  await expect(page.getByLabel('Testo comando 3', { exact: true })).toHaveValue(literal);
  await page.getByRole('button', { name: 'Ripristina', exact: true }).click();
  await blockAction(page, 'Elimina blocco 3');
  await expect(page.getByLabel('Testo avviso 3', { exact: true })).toHaveCount(0);
  await page.getByRole('button', { name: 'Annulla', exact: true }).click();
  await expect(page.getByLabel('Testo avviso 3', { exact: true })).toHaveValue('<img src=x onerror=alert(1)> & rischio');
  await page.evaluate(() => Object.defineProperty(navigator, 'clipboard', { configurable: true, value: { writeText: async () => { throw new Error('offline'); } } }));
  await selectBlock(page, 2);
  await page.getByRole('group', { name: 'Blocco 2', exact: true }).getByRole('button', { name: 'Copia comando', exact: true }).click();
  await expect(page.getByRole('status').filter({ hasText: 'premi Ctrl+C' })).toBeVisible();
  expect(await page.getByLabel('Testo comando 2', { exact: true }).evaluate((element: HTMLTextAreaElement) => element.value.slice(element.selectionStart, element.selectionEnd))).toBe(literal);
  const preview = page.frameLocator('iframe[title="Anteprima guida"]');
  await expect(preview.getByRole('note', { name: 'Avviso', exact: true })).toContainText('<img src=x onerror=alert(1)> & rischio');
  await expect(preview.locator('pre')).toHaveText(literal);
  await expect(preview.locator('script, img')).toHaveCount(0);
  await expect(page.getByRole('button', { name: 'Elenco progetti', exact: true })).toBeEnabled();
  await page.getByRole('button', { name: 'Elenco progetti', exact: true }).click();
  await page.getByRole('button', { name: 'Blocchi operativi', exact: true }).click();
  await expect(page.getByLabel('Testo comando 2', { exact: true })).toHaveValue(literal);
  await expect(page.getByLabel('Testo avviso 3', { exact: true })).toHaveValue('<img src=x onerror=alert(1)> & rischio');
  await blockAction(page, 'Elimina blocco 2');
  await expect(page.getByLabel('Testo comando 2', { exact: true })).toHaveCount(0);
  await page.getByRole('button', { name: 'Annulla', exact: true }).click();
  await expect(page.getByLabel('Testo comando 2', { exact: true })).toHaveValue(literal);
});

test('published command copies offline in Edge and falls back to literal selection', async ({ page, context }) => {
  const stdout = await runPublisherExample('publish_sample');
  const catalog = stdout.trim();
  const temporary = dirname(dirname(catalog));
  expect(basename(temporary)).toMatch(/^runbook-sample-/);
  try {
    await context.setOffline(true);
    await page.addInitScript(() => Object.defineProperty(navigator, 'clipboard', { configurable: true, value: {
      writeText: async (text: string) => {
        if ((window as any).__denyCopy) throw new Error('Clipboard denied');
        (window as any).__copied = text;
      },
    } }));
    await page.goto(pathToFileURL(resolve(dirname(catalog), 'guides/offline-sample/index.html')).href);
    const themeToggle = page.getByRole('button', { name: 'Modalità scura', exact: true });
    await expect(themeToggle).toHaveText('☾');
    for (const width of [1280, 375]) {
      await page.setViewportSize({ width, height: 800 });
      const heading = await page.locator('h1').boundingBox();
      const toggle = await themeToggle.boundingBox();
      expect(heading).not.toBeNull();
      expect(toggle).not.toBeNull();
      expect(Math.abs(heading!.y - toggle!.y)).toBeLessThan(1);
      expect(toggle!.x).toBeGreaterThanOrEqual(heading!.x + heading!.width - 56);
      expect(toggle!.x + toggle!.width).toBeLessThanOrEqual(width);
    }
    await themeToggle.click();
    await expect(themeToggle).toHaveText('☀');
    await expect(page.locator('body')).toHaveCSS('background-color', 'rgb(0, 0, 0)');
    await expect(page.locator('body')).toHaveCSS('color', 'rgb(255, 255, 255)');
    await page.reload();
    await expect(themeToggle).toHaveAttribute('aria-pressed', 'true');
    await themeToggle.click();
    await expect(page.locator('body')).toHaveCSS('background-color', 'rgb(255, 255, 255)');
    const copy = page.getByRole('button', { name: 'Copia comando', exact: true });
    await copy.click();
    await expect(page.getByRole('status')).toHaveText('Copiato. Nessun comando eseguito.');
    expect(await page.evaluate(() => (window as any).__copied)).toBe('echo Esempio offline');
    await page.evaluate(() => (window as any).__denyCopy = true);
    await copy.click();
    await expect(page.getByRole('status')).toContainText('premi Ctrl+C');
    expect(await page.evaluate(() => window.getSelection()?.toString())).toBe('echo Esempio offline');
  } finally {
    await page.goto('about:blank');
    await rm(temporary, { recursive: true, force: true });
  }
});

test('published catalog toggles dark mode offline, persists, and shares theme with guides', async ({ page, context }) => {
  const stdout = await runPublisherExample('publish_sample');
  const catalog = stdout.trim();
  const temporary = dirname(dirname(catalog));
  expect(basename(temporary)).toMatch(/^runbook-sample-/);
  try {
    await context.setOffline(true);
    const catalogUrl = pathToFileURL(catalog).href;
    await page.goto(catalogUrl);
    const themeToggle = page.getByRole('button', { name: 'Modalità scura', exact: true });
    await expect(themeToggle).toHaveText('☾');
    await expect(themeToggle).toHaveAttribute('aria-pressed', 'false');
    for (const width of [1280, 375]) {
      await page.setViewportSize({ width, height: 800 });
      const heading = await page.locator('h1').boundingBox();
      const toggle = await themeToggle.boundingBox();
      expect(heading).not.toBeNull();
      expect(toggle).not.toBeNull();
      expect(Math.abs(heading!.y - toggle!.y)).toBeLessThan(1);
      expect(toggle!.x).toBeGreaterThanOrEqual(heading!.x + heading!.width - 56);
      expect(toggle!.x + toggle!.width).toBeLessThanOrEqual(width);
    }
    await themeToggle.click();
    await expect(themeToggle).toHaveText('☀');
    await expect(themeToggle).toHaveAttribute('aria-pressed', 'true');
    await expect(page.locator('body')).toHaveCSS('background-color', 'rgb(0, 0, 0)');
    await expect(page.locator('body')).toHaveCSS('color', 'rgb(255, 255, 255)');
    await expect(page.locator('#search')).toHaveCSS('background-color', 'rgb(0, 0, 0)');
    await expect(page.locator('#search')).toHaveCSS('color', 'rgb(255, 255, 255)');

    await page.reload();
    await expect(themeToggle).toHaveAttribute('aria-pressed', 'true');
    await expect(page.locator('body')).toHaveCSS('background-color', 'rgb(0, 0, 0)');

    await page.locator('#guides a').first().click();
    await expect(page.locator('h1')).not.toHaveText('Catalogo');
    const guideToggle = page.getByRole('button', { name: 'Modalità scura', exact: true });
    await expect(guideToggle).toHaveAttribute('aria-pressed', 'true');
    await expect(page.locator('body')).toHaveCSS('background-color', 'rgb(0, 0, 0)');

    await guideToggle.click();
    await expect(guideToggle).toHaveAttribute('aria-pressed', 'false');
    await page.goto(catalogUrl);
    await expect(themeToggle).toHaveAttribute('aria-pressed', 'false');
    await expect(page.locator('body')).toHaveCSS('background-color', 'rgb(255, 255, 255)');
  } finally {
    await page.goto('about:blank');
    await rm(temporary, { recursive: true, force: true });
  }
});

test('author imported and trimmed publication plays actual local MP4 offline in Edge', async ({ page, context }) => {
  test.slow();
  const stdout = await runPublisherExample('video_sample');
  const { html, root } = JSON.parse(stdout);
  expect(basename(root)).toMatch(/^runbook-video-/);
  try {
    await context.setOffline(true);
    await page.goto(pathToFileURL(html).href);
    const video = page.locator('video[aria-label="Dimostrazione tagliata"]');
    await expect(video).toBeVisible();
    await expect.poll(() => video.evaluate((node: HTMLVideoElement) => node.readyState)).toBeGreaterThanOrEqual(2);
    const duration = await video.evaluate((node: HTMLVideoElement) => node.duration);
    expect(duration).toBeGreaterThan(0.9); expect(duration).toBeLessThan(1.1);
    await video.evaluate((node: HTMLVideoElement) => { node.muted = true; return node.play(); });
    await expect.poll(() => video.evaluate((node: HTMLVideoElement) => node.currentTime)).toBeGreaterThan(0);
    await expect.poll(() => video.evaluate((node: HTMLVideoElement) => (node as any).webkitAudioDecodedByteCount)).toBeGreaterThan(0);
    const src = await video.evaluate((node: HTMLVideoElement) => node.currentSrc);
    expect(src).toMatch(/^file:.*\.mp4$/);
    const exported = await readFile(new URL(src));
    const pixel = await videoPixels(page, exported, 1, 1, 0.5);
    expect(pixel[1]).toBeGreaterThan(220); expect(pixel[0]).toBeLessThan(35); expect(pixel[2]).toBeLessThan(35);
    const frequency = await page.evaluate(async bytes => {
      const context = new AudioContext();
      try {
        const audio = await context.decodeAudioData(new Uint8Array(bytes).buffer);
        const samples = audio.getChannelData(0);
        const start = Math.floor(audio.sampleRate * 0.2), end = Math.floor(audio.sampleRate * 0.8);
        let crossings = 0;
        for (let i = start + 1; i < end; i++) if (samples[i - 1] <= 0 && samples[i] > 0) crossings++;
        return crossings * audio.sampleRate / (end - start);
      } finally { await context.close(); }
    }, [...exported]);
    expect(frequency).toBeGreaterThan(860); expect(frequency).toBeLessThan(900);
  } finally {
    await page.goto('about:blank');
    await rm(root, { recursive: true, force: true });
  }
});

test('published choices and distinct error paths are explicit offline reader links in Edge', async ({ page, context }) => {
  const stdout = await runPublisherExample('publish_sample');
  const catalog = stdout.trim();
  const temporary = dirname(dirname(catalog));
  expect(basename(temporary)).toMatch(/^runbook-sample-/);
  try {
    await context.setOffline(true);
    const caller = pathToFileURL(resolve(dirname(catalog), 'guides/choice-sample/index.html')).href;
    await page.goto(caller);
    await expect(page.getByRole('heading', { name: 'Scelta condizionale', exact: true })).toBeVisible();
    await expect(page.getByRole('link', { name: 'Se serve aiuto', exact: true })).toBeVisible();
    await page.getByRole('link', { name: 'Se pronto', exact: true }).click();
    await expect(page).toHaveURL(/#fine$/);
    await expect(page.getByRole('heading', { name: 'Fine', exact: true })).toBeInViewport();
    await page.getByRole('link', { name: 'In caso di errore: percorso alternativo', exact: true }).click();
    await expect(page.getByRole('heading', { name: 'Consultare una guida offline', exact: true })).toBeVisible();
    await page.goto(caller);
    await page.getByRole('link', { name: 'Se serve aiuto', exact: true }).click();
    await expect(page.getByRole('heading', { name: 'Consultare una guida offline', exact: true })).toBeVisible();
  } finally {
    await page.goto('about:blank');
    await rm(temporary, { recursive: true, force: true });
  }
});

test('pasted table presentation is normalized and merged cells cannot poison saved work', async ({ page }) => {
  await page.getByRole('button', { name: 'Scegli archivio' }).click();
  await page.getByRole('button', { name: 'Nuova guida', exact: true }).click();
  await openMetadata(page);
  await page.getByLabel('Titolo guida', { exact: true }).fill('Tabella incollata');
  const editor = page.getByRole('textbox', { name: 'Azione testuale 1', exact: true });
  await editor.fill('Lavoro valido');
  await editor.press('ControlOrMeta+End');
  const paste = async (html: string) => editor.evaluate((element, html) => {
    const clipboardData = new DataTransfer();
    clipboardData.setData('text/html', html);
    element.dispatchEvent(new ClipboardEvent('paste', { clipboardData, bubbles: true, cancelable: true }));
  }, html);
  await paste('<table><tr><td style="text-align:center; width:120px" colwidth="120">Hello</td><td>World</td></tr></table>');
  await expect(editor.locator('td').first()).toHaveText('Hello');
  await expect(page.getByRole('button', { name: 'Elenco progetti', exact: true })).toBeEnabled();
  await page.getByRole('button', { name: 'Elenco progetti', exact: true }).click();
  await page.getByRole('button', { name: 'Tabella incollata', exact: true }).click();
  await expect(editor.locator('td').first()).toHaveText('Hello');
  const attributes = await editor.locator('td').first().evaluate(element => ({ align: element.style.textAlign, colwidth: element.getAttribute('colwidth') }));
  expect(attributes).toEqual({ align: '', colwidth: null });
  await editor.press('ControlOrMeta+End');
  for (const html of [
    '<table><tr><td colspan="2">Merged poison</td></tr><tr><td>A</td><td>B</td></tr></table>',
    '<table><tr><td rowspan="2">Merged poison</td><td>A</td></tr><tr><td>B</td></tr></table>',
  ]) {
    await paste(html);
    await expect(page.getByRole('alert')).toContainText('celle unite');
    await expect(editor).not.toContainText('Merged poison');
  }
  await expect(editor).toContainText('Lavoro valido');
  await openMetadata(page);
  await page.getByLabel('Titolo guida', { exact: true }).fill('Tabella preservata');
  await expect(page.getByRole('button', { name: 'Elenco progetti', exact: true })).toBeEnabled();
  await page.getByRole('button', { name: 'Elenco progetti', exact: true }).click();
  await page.getByRole('button', { name: 'Tabella preservata', exact: true }).click();
  await expect(editor.locator('td').first()).toHaveText('Hello');
  await expect(editor).not.toContainText('Merged poison');
});

test('tables pasted in lists or cells cannot poison unrelated saved edits', async ({ page }) => {
  await page.getByRole('button', { name: 'Scegli archivio' }).click();
  await page.getByRole('button', { name: 'Nuova guida', exact: true }).click();
  await openMetadata(page);
  await page.getByLabel('Titolo guida', { exact: true }).fill('Confine tabelle');
  const editor = page.getByRole('textbox', { name: 'Azione testuale 1', exact: true });
  await editor.fill('Lavoro valido');
  await editor.press('ControlOrMeta+End');
  await editor.press('ControlOrMeta+Shift+8');
  const paste = async (html: string) => editor.evaluate((element, html) => {
    const data = new DataTransfer();
    data.setData('text/html', html);
    element.dispatchEvent(new ClipboardEvent('paste', { clipboardData: data, bubbles: true, cancelable: true }));
  }, html);
  await paste('<table><tr><td>Poison</td></tr></table>');
  await expect(page.getByRole('alert')).toContainText('non supportata');
  await expect(editor.locator('table')).toHaveCount(0);
  await expect(editor).toContainText('Lavoro valido');
  await editor.press('ControlOrMeta+Shift+8');
  await paste('<ul><li>Nested<table><tr><td>Poison</td></tr></table></li></ul>');
  await expect(editor.locator('li table')).toHaveCount(0);
  await paste('<table><tr><td>Outer<table><tr><td>Poison</td></tr></table></td></tr></table>');
  await expect(editor.locator('table table')).toHaveCount(0);
  await openMetadata(page);
  await page.getByLabel('Titolo guida', { exact: true }).fill('Confine preservato');
  await expect(page.getByRole('button', { name: 'Elenco progetti', exact: true })).toBeEnabled();
  await page.getByRole('button', { name: 'Elenco progetti', exact: true }).click();
  await page.getByRole('button', { name: 'Confine preservato', exact: true }).click();
  await expect(editor).toContainText('Lavoro valido');
  await expect(editor).not.toContainText('Poison');
});

test('visual rich text preserves formatting through autosave, undo and reopen', async ({ page }) => {
  await page.getByRole('button', { name: 'Scegli archivio' }).click();
  await page.getByRole('button', { name: 'Nuova guida', exact: true }).click();
  await openMetadata(page);
  await page.getByLabel('Titolo guida', { exact: true }).fill('Testo formattato');
  const editor = page.getByRole('textbox', { name: 'Azione testuale 1', exact: true });
  await editor.fill('Controllo');
  await editor.press('ControlOrMeta+a');
  await editor.press('ControlOrMeta+b');
  await expect(editor.locator('strong')).toHaveText('Controllo');
  await expect(page.getByRole('button', { name: 'Elenco progetti', exact: true })).toBeEnabled();
  await page.getByRole('button', { name: 'Annulla', exact: true }).click();
  await expect(editor.locator('strong')).toHaveCount(0);
  await page.getByRole('button', { name: 'Ripristina', exact: true }).click();
  await expect(editor.locator('strong')).toHaveText('Controllo');
  await expect(page.getByRole('button', { name: 'Elenco progetti', exact: true })).toBeEnabled();
  await page.getByRole('button', { name: 'Elenco progetti', exact: true }).click();
  await page.getByRole('button', { name: 'Testo formattato', exact: true }).click();
  await expect(editor.locator('strong')).toHaveText('Controllo');
});

test('legacy paragraph and inline code remain readable and editable without losing marks', async ({ page }) => {
  await page.evaluate(() => (window as any).__TAURI_INTERNALS__.invoke('test_legacy'));
  await page.getByRole('button', { name: 'Scegli archivio' }).click();
  await page.getByRole('button', { name: 'Nuova guida', exact: true }).click();
  const editor = page.getByRole('textbox', { name: 'Azione testuale 1', exact: true });
  await expect(editor.locator('code')).toHaveText('<legacy>');
  await editor.press('ControlOrMeta+End');
  await editor.pressSequentially(' dopo');
  await openMetadata(page);
  await page.getByLabel('Titolo guida', { exact: true }).fill('Compatibilità');
  await expect(page.getByRole('button', { name: 'Elenco progetti', exact: true })).toBeEnabled();
  await page.getByRole('button', { name: 'Elenco progetti', exact: true }).click();
  await page.getByRole('button', { name: 'Compatibilità', exact: true }).click();
  await expect(editor).toHaveText('<legacy> leggibile dopo');
  await expect(editor.locator('code')).toHaveText('<legacy>');
});

test('autosave of marked text does not move the typing caret', async ({ page }) => {
  await page.getByRole('button', { name: 'Scegli archivio' }).click();
  await page.getByRole('button', { name: 'Nuova guida', exact: true }).click();
  const editor = page.getByRole('textbox', { name: 'Azione testuale 1', exact: true });
  await editor.fill('Controllo');
  await editor.press('ControlOrMeta+a');
  await editor.press('ControlOrMeta+b');
  await expect(page.getByRole('button', { name: 'Elenco progetti', exact: true })).toBeEnabled();
  await editor.press('Home');
  await editor.press('ArrowRight');
  await editor.pressSequentially('A');
  await expect(page.getByRole('button', { name: 'Elenco progetti', exact: true })).toBeEnabled();
  await editor.pressSequentially('B');
  await expect(editor.locator('strong')).toHaveText('CABontrollo');
});

test('accessible subheadings, lists, links and editable simple table survive reopening', async ({ page }) => {
  await page.getByRole('button', { name: 'Scegli archivio' }).click();
  await page.getByRole('button', { name: 'Nuova guida', exact: true }).click();
  await openMetadata(page);
  await page.getByLabel('Titolo guida', { exact: true }).fill('Tutti i formati');
  const editor = page.getByRole('textbox', { name: 'Azione testuale 1', exact: true });
  const block = page.getByRole('group', { name: 'Blocco 1', exact: true });
  await editor.fill('Formato');
  await editor.press('ControlOrMeta+a');
  await editor.press('ControlOrMeta+b');
  await editor.press('ControlOrMeta+i');
  await expect(editor.locator('strong em, em strong')).toHaveText('Formato');
  for (const [key, selector] of [['ControlOrMeta+Alt+2', 'h2'], ['ControlOrMeta+Alt+3', 'h3'], ['ControlOrMeta+Alt+0', 'p'], ['ControlOrMeta+Shift+8', 'ul'], ['ControlOrMeta+Shift+7', 'ol']]) {
    await editor.press(key);
    await expect(editor.locator(selector)).toContainText('Formato');
  }
  await expect(block.getByRole('button', { name: 'Inserisci tabella', exact: true })).toHaveCount(0);
  page.once('dialog', dialog => dialog.accept('javascript:alert(1)'));
  await editor.press('ControlOrMeta+k');
  await expect(block.getByRole('alert')).toContainText('Usare un link completo');
  await expect(editor.locator('a')).toHaveCount(0);
  page.once('dialog', dialog => dialog.accept('https://example.com/manuale'));
  await editor.press('ControlOrMeta+k');
  await expect(editor.getByRole('link', { name: 'Formato' })).toHaveAttribute('href', 'https://example.com/manuale');
  const caretMoved = page.evaluate(() => new Promise<void>(resolve => {
    const changed = () => {
      const selection = getSelection();
      if (selection?.isCollapsed && selection.anchorNode?.textContent === 'Formato' && selection.anchorOffset === 7) {
        document.removeEventListener('selectionchange', changed);
        resolve();
      }
    };
    document.addEventListener('selectionchange', changed);
  }));
  await editor.press('ControlOrMeta+End');
  await caretMoved;
  await editor.press('Enter');
  await expect(editor.locator('ol li')).toHaveCount(2);
  await editor.press('ControlOrMeta+Shift+7');
  await editor.pressSequentially('/table');
  await editor.press('Enter');
  await expect(editor.getByRole('table')).toHaveCount(1);
  await editor.getByRole('columnheader').first().click();
  await page.keyboard.type('Nome');
  await editor.getByRole('cell').last().click();
  await block.getByRole('button', { name: 'Aggiungi riga', exact: true }).click();
  await block.getByRole('button', { name: 'Aggiungi colonna', exact: true }).click();
  await expect(editor.getByRole('row')).toHaveCount(3);
  await block.getByRole('button', { name: 'Elimina colonna', exact: true }).click();
  await block.getByRole('button', { name: 'Elimina riga', exact: true }).click();
  await expect(editor.getByRole('row')).toHaveCount(2);
  await expect(editor.getByRole('cell')).toHaveCount(2);
  const trailingParagraph = editor.locator(':scope > p').last();
  await expect(editor.locator(':scope > p:last-child')).toHaveCount(1);
  await trailingParagraph.click();
  await page.keyboard.type('Testo dopo la tabella');
  await expect(trailingParagraph).toHaveText('Testo dopo la tabella');
  await expect(page.getByRole('button', { name: 'Elenco progetti', exact: true })).toBeEnabled();
  await page.getByRole('button', { name: 'Elenco progetti', exact: true }).click();
  await page.getByRole('button', { name: 'Tutti i formati', exact: true }).click();
  await expect(editor.getByRole('table')).toHaveCount(1);
  await expect(editor.getByRole('columnheader').first()).toHaveText('Nome');
  await expect(editor.locator(':scope > p:last-child')).toHaveText('Testo dopo la tabella');
  await expect(editor.locator('ol strong em, ol em strong')).toHaveText('Formato');
  await expect(editor.getByRole('link', { name: 'Formato' })).toHaveAttribute('href', 'https://example.com/manuale');
  await editor.getByRole('cell').first().click();
  await block.getByRole('button', { name: 'Elimina tabella', exact: true }).click();
  await expect(editor.getByRole('table')).toHaveCount(0);
  await page.getByRole('button', { name: 'Annulla', exact: true }).click();
  await expect(editor.getByRole('table')).toHaveCount(1);
});

test('rich text typing groups undo and formatting after publication creates an unverified draft', async ({ page }) => {
  await publishable(page);
  await page.evaluate(() => (window as any).__TAURI_INTERNALS__.invoke('test_readiness', { blockers: ['Contenuto incompleto'] }));
  const editor = page.getByRole('textbox', { name: 'Azione testuale 1', exact: true });
  await editor.press('ControlOrMeta+a');
  await editor.press('ControlOrMeta+b');
  await expect(editor.locator('strong')).toHaveText('Apri la console');
  await expect(page.getByText('Bozza — anche incompleta, non verificata.', { exact: true })).toHaveCount(0);
  await expect(page.getByRole('button', { name: 'Elenco progetti', exact: true })).toBeEnabled();
  await editor.press('ControlOrMeta+z');
  await expect(editor.locator('strong')).toHaveCount(0);
  await editor.press('ControlOrMeta+Shift+z');
  await expect(editor.locator('strong')).toHaveText('Apri la console');
  await expect(page.getByRole('button', { name: 'Elenco progetti', exact: true })).toBeEnabled();
  await editor.press('ControlOrMeta+End');
  await editor.pressSequentially(' abcdefghijklmnopqrstuvwxyz');
  await editor.press('ControlOrMeta+z');
  await expect(editor).toHaveText('Apri la console');
  await expect(page.getByRole('button', { name: 'Elenco progetti', exact: true })).toBeEnabled();
  await expect(page.getByRole('alert')).toHaveCount(0);
  await page.getByRole('button', { name: 'Pubblica', exact: true }).click();
  await expect(page.getByRole('alert')).toContainText('Contenuto incompleto');
});

test('choose archive, create, autosave metadata and text, reopen with stable identity', async ({ page }) => {
  await expect(page.getByRole('button', { name: 'Nuova guida', exact: true })).toHaveCount(0);
  await page.getByRole('button', { name: 'Scegli archivio' }).click();
  await expect(page.getByText('C:\\Archivio', { exact: true })).toBeVisible();
  await page.getByRole('button', { name: 'Nuova guida', exact: true }).click();
  await openMetadata(page);
  await page.getByLabel('Titolo guida', { exact: true }).fill('Guida <script>alert(1)</script>');
  await page.getByLabel('Tag (separati da virgola)').fill('assistenza, ripristino');
  await page.getByLabel('Autori (separati da virgola)').fill('mario, anna');
  await page.getByLabel('Responsabile manutenzione').fill('anna');
  await page.getByLabel('Titolo passaggio', { exact: true }).fill('Controlla');
  await page.getByLabel('Azione testuale 1', { exact: true }).fill('Apri la console\nNon eseguire comandi.');
  await expect(page.getByRole('status').filter({ hasText: 'Salvataggio' })).toBeVisible();
  await expect(page.getByRole('button', { name: 'Elenco progetti', exact: true })).toBeEnabled();
  await page.getByRole('button', { name: 'Elenco progetti', exact: true }).click();
  await page.getByRole('button', { name: 'Guida <script>alert(1)</script>', exact: true }).click();
  await expect(page.getByLabel('Titolo guida', { exact: true })).toHaveValue('Guida <script>alert(1)</script>');
  await expect(page.getByLabel('Tag (separati da virgola)')).toHaveValue('assistenza, ripristino');
  await expect(page.getByLabel('Autori (separati da virgola)')).toHaveValue('mario, anna');
  await expect(page.getByLabel('Responsabile manutenzione')).toHaveValue('anna');
  await expect(page.getByLabel('Titolo passaggio', { exact: true })).toHaveValue('Controlla');
  await expect(page.getByLabel('Azione testuale 1', { exact: true }).locator('p')).toHaveText(['Apri la console', 'Non eseguire comandi.']);
  await expect(page.getByText('ID: guida-1 · Passaggio: primo', { exact: true })).toHaveCount(0);
  await expect(page.getByText('Sorgenti in progetti/ · Pubblicazioni in pubblicato/. Il salvataggio non pubblica.', { exact: true })).toHaveCount(0);
});

test('reload preserves native close protection when a subsequent save fails', async ({ page }) => {
  await page.getByRole('button', { name: 'Scegli archivio' }).click();
  await page.getByRole('button', { name: 'Nuova guida', exact: true }).click();
  await openMetadata(page);
  await page.getByLabel('Titolo guida', { exact: true }).fill('Prima del reload');
  await expect(page.getByRole('button', { name: 'Elenco progetti', exact: true })).toBeEnabled();
  await expect.poll(() => page.evaluate(() => (window as any).__TAURI_INTERNALS__.invoke('test_can_close'))).toBe(true);

  await page.reload();
  await page.getByRole('button', { name: 'Scegli archivio' }).click();
  await page.getByRole('button', { name: 'Nuova guida', exact: true }).click();
  await page.evaluate(() => (window as any).__TAURI_INTERNALS__.invoke('test_fail', { fail: true }));
  await openMetadata(page);
  await page.getByLabel('Titolo guida', { exact: true }).fill('Dopo il reload: non perdere');
  await expect(page.getByRole('alert')).toContainText('Disco non scrivibile');
  await expect(page.getByLabel('Titolo guida', { exact: true })).toHaveValue('Dopo il reload: non perdere');
  await expect.poll(() => page.evaluate(() => (window as any).__TAURI_INTERNALS__.invoke('test_can_close'))).toBe(false);
});

test('save failure toast expires but retry retains local input and saves; cancelled picker leaves work', async ({ page }) => {
  await page.clock.install();
  await page.getByRole('button', { name: 'Scegli archivio' }).click();
  await page.getByRole('button', { name: 'Nuova guida', exact: true }).click();
  await page.evaluate(() => (window as any).__TAURI_INTERNALS__.invoke('test_fail', { fail: true }));
  await openMetadata(page);
  await page.getByLabel('Titolo guida', { exact: true }).fill('Lavoro da conservare');
  await expect(page.getByRole('alert')).toContainText('Disco non scrivibile');
  await expect(page.getByRole('button', { name: 'Elenco progetti', exact: true })).toBeDisabled();
  await expect(page.getByRole('button', { name: 'Scegli archivio' })).toBeDisabled();
  await expect(page.getByLabel('Titolo guida', { exact: true })).toHaveValue('Lavoro da conservare');
  await page.clock.fastForward(5000);
  await expect(page.getByRole('alert')).toHaveCount(0);
  await expect(page.getByRole('button', { name: 'Riprova salvataggio', exact: true })).toBeVisible();
  await expect(page.getByRole('button', { name: 'Elenco progetti', exact: true })).toBeDisabled();
  await expect(page.getByRole('button', { name: 'Pubblica', exact: true })).toBeDisabled();
  await expect(page.getByRole('button', { name: 'Pulisci versioni precedenti', exact: true })).toBeDisabled();
  await page.evaluate(() => (window as any).__TAURI_INTERNALS__.invoke('test_fail', { fail: false }));
  await page.getByRole('button', { name: 'Riprova salvataggio' }).click();
  await expect(page.getByRole('button', { name: 'Elenco progetti', exact: true })).toBeEnabled();
  await page.evaluate(() => (window as any).__TAURI_INTERNALS__.invoke('test_cancel'));
  await page.getByRole('button', { name: 'Scegli archivio' }).click();
  await expect(page.getByLabel('Titolo guida', { exact: true })).toHaveValue('Lavoro da conservare');
});


test('compose steps and between-content text, reorder, undo metadata, reopen and navigate preview', async ({ page }) => {
  await page.getByRole('button', { name: 'Scegli archivio' }).click();
  await page.getByRole('button', { name: 'Nuova guida', exact: true }).click();
  await openMetadata(page);
  await page.getByLabel('Titolo guida', { exact: true }).fill('Guida organizzata');
  await page.getByLabel('Titolo passaggio', { exact: true }).fill('Primo');
  await page.getByLabel('Azione testuale 1', { exact: true }).fill('Prima');
  await separateText(page, 'Ultima');
  await separateText(page, 'In mezzo');
  await blockAction(page, 'Sposta blocco 2 su');
  await expect(page.getByLabel('Azione testuale 1', { exact: true })).toHaveText('In mezzo');
  await blockAction(page, 'Elimina blocco 3');
  await page.getByRole('button', { name: 'Annulla', exact: true }).click();
  await expect(page.getByLabel('Azione testuale 3', { exact: true })).toHaveText('Ultima');
  await page.getByRole('button', { name: 'Ripristina', exact: true }).click();
  await expect(page.getByLabel('Azione testuale 3', { exact: true })).toHaveCount(0);
  await page.getByRole('button', { name: 'Aggiungi passaggio', exact: true }).click();
  await page.getByLabel('Titolo passaggio', { exact: true }).fill('Secondo');
  await page.getByRole('button', { name: 'Sposta passaggio 2 su', exact: true }).click();
  await page.getByLabel('Responsabile manutenzione').fill('anna');
  await page.getByRole('button', { name: 'Annulla', exact: true }).click();
  await expect(page.getByLabel('Responsabile manutenzione')).toHaveValue('');
  await page.getByRole('button', { name: 'Ripristina', exact: true }).click();
  await expect(page.getByLabel('Responsabile manutenzione')).toHaveValue('anna');
  await expect(page.frameLocator('iframe[title="Anteprima guida"]').getByRole('heading', { name: 'Secondo', exact: true })).toBeVisible();
  await expect(page.frameLocator('iframe[title="Anteprima guida"]').getByText('Risultato atteso:', { exact: false })).toHaveCount(0);
  await expect(page.getByRole('button', { name: 'Elenco progetti', exact: true })).toBeEnabled();
  await page.getByRole('button', { name: 'Elenco progetti', exact: true }).click();
  await page.getByRole('button', { name: 'Guida organizzata', exact: true }).click();
  const steps = page.getByRole('navigation', { name: 'Passaggi', exact: true });
  await expect(steps.getByRole('button', { name: /^Seleziona/ })).toHaveText(['Seleziona 1: Secondo', 'Seleziona 2: Primo']);
  await steps.getByRole('button', { name: 'Seleziona 2: Primo', exact: true }).click();
  await expect(page.getByLabel('Azione testuale 1', { exact: true })).toHaveText('In mezzo');
  await expect(page.getByLabel('Azione testuale 2', { exact: true })).toHaveText('Prima');
  await page.getByRole('button', { name: 'Elimina passaggio 2', exact: true }).click();
  await page.getByRole('button', { name: 'Annulla', exact: true }).click();
  await expect(steps.getByRole('button', { name: /^Seleziona/ })).toHaveCount(2);
});

test('undo after autosave keeps current server metadata; redo persists after reopening', async ({ page }) => {
  await page.evaluate(() => (window as any).__TAURI_INTERNALS__.invoke('test_legacy'));
  await page.getByRole('button', { name: 'Scegli archivio' }).click();
  await page.getByRole('button', { name: 'Nuova guida', exact: true }).click();
  await openMetadata(page);
  await page.getByLabel('Titolo guida', { exact: true }).fill('Prima');
  await expect(page.getByRole('button', { name: 'Elenco progetti', exact: true })).toBeEnabled();
  await openMetadata(page);
  await page.getByLabel('Titolo guida', { exact: true }).fill('Dopo');
  await expect(page.getByRole('button', { name: 'Elenco progetti', exact: true })).toBeEnabled();
  await page.getByRole('button', { name: 'Annulla', exact: true }).click();
  await expect(page.getByLabel('Titolo guida', { exact: true })).toHaveValue('Prima');
  await expect(page.getByRole('button', { name: 'Elenco progetti', exact: true })).toBeEnabled();
  await expect(page.getByRole('alert')).toHaveCount(0);
  await expect(page.getByText('Versione pubblicata: ogni modifica crea una bozza.', { exact: true })).toHaveCount(0);
  await page.getByRole('button', { name: 'Ripristina', exact: true }).click();
  await expect(page.getByLabel('Titolo guida', { exact: true })).toHaveValue('Dopo');
  await expect(page.getByRole('button', { name: 'Elenco progetti', exact: true })).toBeEnabled();
  await page.getByRole('button', { name: 'Elenco progetti', exact: true }).click();
  await page.getByRole('button', { name: 'Dopo', exact: true }).click();
  await expect(page.getByLabel('Titolo guida', { exact: true })).toHaveValue('Dopo');
});

test('resize all panels, toggle independently, and selected step actually scrolls in preview', async ({ page }) => {
  await page.getByRole('button', { name: 'Scegli archivio' }).click();
  await page.getByRole('button', { name: 'Nuova guida', exact: true }).click();
  await page.getByLabel('Titolo passaggio', { exact: true }).fill('Lungo');
  await page.getByLabel('Azione testuale 1', { exact: true }).fill(Array(100).fill('Una riga lunga della guida').join('\n'));
  await page.getByRole('button', { name: 'Aggiungi passaggio', exact: true }).click();
  await page.getByLabel('Titolo passaggio', { exact: true }).fill('Destinazione');
  const destination = page.frameLocator('iframe[title="Anteprima guida"]').getByRole('heading', { name: 'Destinazione', exact: true });
  await expect(destination).toBeInViewport();
  await expect.poll(() => page.locator('iframe').evaluate((f: HTMLIFrameElement) => f.contentWindow!.scrollY)).toBeGreaterThan(1000);
  await page.getByRole('button', { name: 'Seleziona 1: Lungo', exact: true }).click();
  await expect(page.frameLocator('iframe[title="Anteprima guida"]').getByRole('heading', { name: 'Lungo', exact: true })).toBeInViewport();
  await expect.poll(() => page.locator('iframe').evaluate((f: HTMLIFrameElement) => f.contentWindow!.scrollY)).toBeLessThan(100);
  for (const [border, key, panel] of [
    ['Ridimensiona passaggi ed editor', 'ArrowRight', page.getByRole('navigation', { name: 'Passaggi', exact: true })],
    ['Ridimensiona passaggi ed editor', 'ArrowLeft', page.getByLabel('Editor guida', { exact: true })],
    ['Ridimensiona editor e anteprima', 'ArrowLeft', page.getByRole('complementary', { name: 'Anteprima', exact: true })],
  ] as const) {
    const before = (await panel.boundingBox())!.width;
    await page.getByRole('button', { name: border, exact: true }).press(key);
    await expect.poll(async () => (await panel.boundingBox())!.width).toBeGreaterThan(before);
  }
  await page.getByRole('button', { name: 'Nascondi passaggi', exact: true }).click();
  await expect(page.getByRole('navigation', { name: 'Passaggi', exact: true })).toHaveCount(0);
  await expect(page.locator('iframe')).toBeVisible();
  await page.getByRole('button', { name: 'Nascondi anteprima', exact: true }).click();
  await expect(page.locator('iframe')).toHaveCount(0);
  await expect(page.getByLabel('Titolo passaggio', { exact: true })).toBeVisible();
  await page.getByRole('button', { name: 'Mostra passaggi', exact: true }).click();
  await expect(page.getByRole('navigation', { name: 'Passaggi', exact: true })).toBeVisible();
  await expect(page.locator('iframe')).toHaveCount(0);
  await page.getByRole('button', { name: 'Mostra anteprima', exact: true }).click();
  await expect(page.locator('iframe')).toBeVisible();
});

test('direct publish autosaves dirty draft, locks editor while publishing, shows errors inline, and retries after reopen', async ({ page }) => {
  await page.clock.install();
  await preparePublication(page, 'Pubblicabile');
  const publishButton = page.getByRole('button', { name: 'Pubblica', exact: true });
  await page.evaluate(() => (window as any).__TAURI_INTERNALS__.invoke('test_readiness', { blockers: ['Dati della guida incompleti'] }));
  await publishButton.click();
  await expect(page.getByRole('alert')).toContainText('Dati della guida incompleti');
  await page.evaluate(() => (window as any).__TAURI_INTERNALS__.invoke('test_readiness', { blockers: [] }));
  await page.evaluate(() => (window as any).__TAURI_INTERNALS__.invoke('test_publication', { fail: true, pause: true }));
  await publishButton.click();
  await expect(page.getByLabel('Titolo guida', { exact: true })).toBeDisabled();
  await expect(page.getByRole('textbox', { name: 'Azione testuale 1', exact: true })).toHaveAttribute('contenteditable', 'false');
  await expect(page.getByRole('button', { name: 'Grassetto', exact: true })).toHaveCount(0);
  await expect(page.getByRole('button', { name: 'Annulla', exact: true })).toBeDisabled();
  await expect(page.getByRole('button', { name: 'Elenco progetti', exact: true })).toBeDisabled();
  await expect(page.getByRole('button', { name: 'Seleziona 1: Controlla', exact: true })).toBeDisabled();
  await expect(page.getByRole('button', { name: 'Ritira guida', exact: true })).toBeDisabled();
  await expect(publishButton).toBeDisabled();
  await expect(page.getByRole('button', { name: 'Pulisci versioni precedenti', exact: true })).toBeDisabled();
  expect((await publicationCalls(page)).at(-1)).toEqual({ command: 'publish_project', args: {} });
  await page.evaluate(() => (window as any).__TAURI_INTERNALS__.invoke('test_release_publication'));
  await expect(page.getByRole('alert')).toContainText('Destinazione non scrivibile');
  await page.clock.fastForward(5000);
  await expect(page.getByRole('alert')).toHaveCount(0);
  await page.getByRole('button', { name: 'Elenco progetti', exact: true }).click();
  await page.getByRole('button', { name: 'Pubblicabile', exact: true }).click();
  await page.evaluate(() => (window as any).__TAURI_INTERNALS__.invoke('test_publication', { fail: false, pause: false }));
  await publishButton.click();
  await expectPublished(page);
  await expect(page.getByRole('status')).toContainText('Guida pubblicata');
  expect((await publicationCalls(page)).at(-1)).toEqual({ command: 'publish_project', args: {} });
  await openMetadata(page);
  await page.getByLabel('Titolo guida', { exact: true }).fill('Bozza successiva');
  await expect(page.getByText('Versione pubblicata: ogni modifica crea una bozza.', { exact: true })).toHaveCount(0);
  await publishButton.click();
  await expectPublished(page);
  await expect(page.getByRole('button', { name: 'Elenco progetti', exact: true })).toBeEnabled();
});

for (const fail of [false, true]) test(`undo after ${fail ? 'failed' : 'successful'} publication keeps authoritative metadata and creates a draft`, async ({ page }) => {
  await preparePublication(page, 'Pubblica e annulla');
  const editor = page.getByRole('textbox', { name: 'Azione testuale 1', exact: true });
  const publishButton = page.getByRole('button', { name: 'Pubblica', exact: true });
  await expect(publishButton).toBeEnabled();
  await page.evaluate(fail => (window as any).__TAURI_INTERNALS__.invoke('test_publication', { fail, pause: false }), fail);
  await publishButton.click();
  if (fail) await expect(page.getByRole('alert')).toContainText('Destinazione non scrivibile');
  else await expectPublished(page);
  await page.getByRole('button', { name: 'Annulla', exact: true }).click();
  await expect(editor).toBeEmpty();
  await expect(page.getByText('Versione pubblicata: ogni modifica crea una bozza.', { exact: true })).toHaveCount(0);
  await expect(page.getByRole('button', { name: 'Elenco progetti', exact: true })).toBeEnabled();
  await expect(page.getByRole('alert')).toHaveCount(0);
  await page.getByRole('button', { name: 'Ripristina', exact: true }).click();
  await expect(editor).toHaveText('Apri la console');
  await expect(page.getByRole('button', { name: 'Elenco progetti', exact: true })).toBeEnabled();
  await expect(page.getByRole('alert')).toHaveCount(0);
  await page.getByRole('button', { name: 'Elenco progetti', exact: true }).click();
  await page.getByRole('button', { name: 'Pubblica e annulla', exact: true }).click();
  await expect(page.getByText('Versione pubblicata: ogni modifica crea una bozza.', { exact: true })).toHaveCount(0);
  await expect(editor).toHaveText('Apri la console');
});

test('manual withdrawal in action bar requires consent, shows errors in editor, survives reopen and allows republication', async ({ page }) => {
  await preparePublication(page, 'Da ritirare');
  const publishButton = page.getByRole('button', { name: 'Pubblica', exact: true });
  const withdraw = page.getByRole('button', { name: 'Ritira guida', exact: true });
  await expect(withdraw).toBeDisabled();
  await publishButton.click();
  await expectPublished(page);
  await expect(withdraw).toBeEnabled();
  page.once('dialog', dialog => dialog.dismiss());
  await withdraw.click();
  expect((await publicationCalls(page)).map((call: any) => call.command)).toEqual(['publish_project']);
  await page.evaluate(() => (window as any).__TAURI_INTERNALS__.invoke('test_withdrawal_blocked', { blocked: true }));
  page.once('dialog', dialog => dialog.accept());
  await withdraw.click();
  await expect(page.getByRole('alert')).toContainText('Riferimenti entranti: altra-guida');
  await expect(page.getByText('Versione pubblicata: ogni modifica crea una bozza.', { exact: true })).toBeVisible();
  await expect(withdraw).toBeEnabled();
  await page.evaluate(() => (window as any).__TAURI_INTERNALS__.invoke('test_withdrawal_blocked', { blocked: false }));
  await page.evaluate(() => (window as any).__TAURI_INTERNALS__.invoke('test_publication', { fail: false, pause: true }));
  page.once('dialog', dialog => dialog.accept());
  await withdraw.click();
  await expect(page.getByLabel('Titolo guida', { exact: true })).toBeDisabled();
  await expect(page.getByRole('button', { name: 'Annulla', exact: true })).toBeDisabled();
  await expect(page.getByRole('button', { name: 'Elenco progetti', exact: true })).toBeDisabled();
  await expect(publishButton).toBeDisabled();
  await expect(withdraw).toBeDisabled();
  await page.evaluate(() => (window as any).__TAURI_INTERNALS__.invoke('test_release_publication'));
  await page.evaluate(() => (window as any).__TAURI_INTERNALS__.invoke('test_publication', { fail: false, pause: false }));
  await expect(page.getByLabel('Titolo guida', { exact: true })).toHaveValue('Da ritirare');
  expect((await publicationCalls(page)).at(-1)).toEqual({ command: 'withdraw_project', args: { confirmed: true } });
  await page.getByRole('button', { name: 'Elenco progetti', exact: true }).click();
  await page.getByRole('button', { name: 'Da ritirare', exact: true }).click();
  await expect(withdraw).toBeDisabled();
  await expect(publishButton).toBeEnabled();
  await publishButton.click();
  await expectPublished(page);
  expect((await publicationCalls(page)).at(-1)).toEqual({ command: 'publish_project', args: {} });
  await expect(withdraw).toBeEnabled();
});

async function preparePublication(page: Page, title: string) {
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

async function publishable(page: Page) {
  await preparePublication(page, 'Revisioni');
  await page.getByRole('button', { name: 'Pubblica', exact: true }).click();
  await expectPublished(page);
}

test('new operational blocks transition to draft while incomplete drafts still reopen and block publication', async ({ page }) => {
  await publishable(page);
  await page.evaluate(() => (window as any).__TAURI_INTERNALS__.invoke('test_readiness', { blockers: ['Contenuto incompleto'] }));
  await insert(page, 'command', 0, false);
  await expect(page.getByText('Versione pubblicata: ogni modifica crea una bozza.', { exact: true })).toHaveCount(0);
  await expect(page.getByRole('button', { name: 'Elenco progetti', exact: true })).toBeEnabled();
  await page.getByRole('button', { name: 'Elenco progetti', exact: true }).click();
  await page.getByRole('button', { name: 'Revisioni', exact: true }).click();
  await expect(page.getByLabel('Testo comando 1', { exact: true })).toHaveValue('');
  await page.getByRole('button', { name: 'Pubblica', exact: true }).click();
  await expect(page.getByRole('alert')).toContainText('Contenuto incompleto');
  await page.getByLabel('Etichetta comando 1', { exact: true }).fill('Console');
  const command = page.getByLabel('Testo comando 1', { exact: true });
  await command.fill('echo offline');
  await command.press('ControlOrMeta+z');
  await expect(command).toHaveValue('');
  await command.press('ControlOrMeta+Shift+z');
  await expect(command).toHaveValue('echo offline');
  await insert(page, 'warning', 0, false);
  await expect(page.getByRole('button', { name: 'Elenco progetti', exact: true })).toBeEnabled();
  await page.getByRole('button', { name: 'Pubblica', exact: true }).click();
  await expect(page.getByRole('alert')).toContainText('Contenuto incompleto');
  await page.evaluate(() => (window as any).__TAURI_INTERNALS__.invoke('test_readiness', { blockers: [] }));
  await page.getByLabel('Testo avviso 1', { exact: true }).fill('Non eseguire senza controllo');
  await expect(page.getByRole('button', { name: 'Elenco progetti', exact: true })).toBeEnabled();
  await page.getByRole('button', { name: 'Pubblica', exact: true }).click();
  await expectPublished(page);
  await page.evaluate(() => Object.defineProperty(navigator, 'clipboard', { configurable: true, value: { writeText: async (text: string) => { (window as any).__copied = text; } } }));
  await selectBlock(page, 2);
  await page.getByRole('button', { name: 'Copia comando', exact: true }).click();
  await expect(page.getByRole('status').filter({ hasText: 'Copiato. Nessun comando eseguito.' })).toBeVisible();
  expect(await page.evaluate(() => (window as any).__copied)).toBe('echo offline');
  await page.getByLabel('Testo avviso 1', { exact: true }).fill('Modificato');
  await expect(page.getByText('Versione pubblicata: ogni modifica crea una bozza.', { exact: true })).toHaveCount(0);
  await expect(page.getByRole('button', { name: 'Elenco progetti', exact: true })).toBeEnabled();
});

test('unavailable publication on reopen reports error and allows direct republication', async ({ page }) => {
  await publishable(page);
  await page.evaluate(() => (window as any).__TAURI_INTERNALS__.invoke('test_damage_catalog'));
  await page.getByRole('button', { name: 'Elenco progetti', exact: true }).click();
  await page.getByRole('button', { name: 'Revisioni', exact: true }).click();
  await expect(page.getByRole('alert')).toContainText('catalogo non valido');
  await page.getByRole('button', { name: 'Pubblica', exact: true }).click();
  await expectPublished(page);
  expect((await publicationCalls(page)).at(-1)).toEqual({ command: 'publish_project', args: {} });
});

test('replacement publishes directly without a version prompt; separate cleanup warns about OneDrive and stays enabled on drafts', async ({ page }) => {
  await publishable(page);
  const cleanup = page.getByRole('button', { name: 'Pulisci versioni precedenti', exact: true });
  await expect(cleanup).toBeDisabled();
  await openMetadata(page);
  await page.getByLabel('Titolo guida', { exact: true }).fill('Nuova revisione');
  await expect(page.getByRole('button', { name: 'Elenco progetti', exact: true })).toBeEnabled();
  await page.getByRole('button', { name: 'Pubblica', exact: true }).click();
  await expectPublished(page);
  await expect(cleanup).toBeEnabled();
  await expect(page.getByRole('region', { name: 'Versioni precedenti', exact: true })).toHaveCount(0);
  await expect(page.getByRole('button', { name: /^(Conserva|Elimina) versioni precedenti/ })).toHaveCount(0);
  expect((await publicationCalls(page)).map((call: any) => call.command)).toEqual(['publish_project', 'publish_project']);
  await page.getByLabel('Titolo guida', { exact: true }).fill('Bozza con versioni precedenti');
  await expect(cleanup).toBeEnabled();
  let warning = '';
  page.once('dialog', dialog => { warning = dialog.message(); return dialog.dismiss(); });
  await cleanup.click();
  expect(warning).toMatch(/OneDrive/);
  expect(warning).toMatch(/sincronizzate/);
  expect(warning).toMatch(/prima delle nuove risorse/);
  expect(warning).toMatch(/recupero/);
  expect(warning).toMatch(/non \u00e8 un backup/);
  expect(warning).toMatch(/sorgenti/);
  expect((await publicationCalls(page)).map((call: any) => call.command)).toEqual(['publish_project', 'publish_project']);
  page.once('dialog', dialog => dialog.accept());
  await cleanup.click();
  await expect.poll(async () => (await publicationCalls(page)).at(-1)).toEqual({ command: 'cleanup_project_publications', args: { confirmed: true } });
  await expect(cleanup).toBeDisabled();
});

test('non-blocking auto-cleanup warning is shown while keeping publication succeeded', async ({ page }) => {
  await preparePublication(page, 'Avviso pulizia');
  await page.evaluate(() => (window as any).__TAURI_INTERNALS__.invoke('test_cleanup_warning', { warning: 'Versione r1-v1: file bloccato' }));
  await page.getByRole('button', { name: 'Pubblica', exact: true }).click();
  await expectPublished(page);
  const warning = page.getByRole('note', { name: 'Avviso pulizia automatica', exact: true });
  await expect(warning).toBeVisible();
  await expect(warning).toContainText('Versione r1-v1: file bloccato');
  await expect(warning).toContainText('La guida è stata comunque pubblicata.');
  await openMetadata(page);
  await page.getByLabel('Titolo guida', { exact: true }).fill('Avviso pulizia aggiornato');
  await expect(warning).toHaveCount(0);
  await page.evaluate(() => (window as any).__TAURI_INTERNALS__.invoke('test_cleanup_warning', { warning: null }));
  await page.getByRole('button', { name: 'Pubblica', exact: true }).click();
  await expectPublished(page);
  await expect(warning).toHaveCount(0);
});

test('legacy error path can move and delete without losing its destination on undo', async ({ page }) => {
  await page.evaluate(() => (window as any).__TAURI_INTERNALS__.invoke('test_legacy_paths'));
  await page.getByRole('button', { name: 'Scegli archivio', exact: true }).click();
  await page.getByRole('button', { name: 'Nuova guida', exact: true }).click();
  const destination = page.getByLabel('Percorso legacy — destinazione', { exact: true });
  await expect(destination).toHaveValue('primo');
  await blockAction(page, 'Sposta blocco 3 su');
  await expect(page.getByRole('group', { name: 'Blocco 2', exact: true }).getByRole('heading', { name: 'Percorso di errore', exact: true })).toBeVisible();
  await blockAction(page, 'Elimina blocco 2');
  await expect(destination).toHaveCount(0);
  await page.getByRole('button', { name: 'Annulla', exact: true }).click();
  await expect(destination).toHaveValue('primo');
});

test('legacy step and guide links and scalar error path are editable without manual JSON', async ({ page }) => {
  await page.evaluate(() => (window as any).__TAURI_INTERNALS__.invoke('test_legacy_paths'));
  await page.getByRole('button', { name: 'Scegli archivio', exact: true }).click();
  await page.getByRole('button', { name: 'Nuova guida', exact: true }).click();
  await openMetadata(page);
  await page.getByLabel('Titolo guida', { exact: true }).fill('Compatibilità percorsi');
  await expect(page.getByLabel('Etichetta riferimento 1', { exact: true })).toHaveValue('Passaggio legacy');
  await expect(page.getByLabel('Riferimento 2 — destinazione', { exact: true })).toHaveValue('soccorso');
  await page.getByLabel('Riferimento 1 — tipo destinazione', { exact: true }).selectOption('guide');
  const choice = page.getByRole('group', { name: 'Blocco 1', exact: true });
  await expect(choice.getByLabel('Etichetta alternativa 1', { exact: true })).toHaveValue('Passaggio legacy');
  await choice.getByLabel('Alternativa 1 — destinazione', { exact: true }).selectOption('soccorso');
  await page.getByLabel('Percorso legacy — tipo destinazione', { exact: true }).selectOption('guide');
  await page.getByLabel('Percorso di errore — destinazione', { exact: true }).selectOption('soccorso');
  await expect(page.getByLabel('Percorso legacy — tipo destinazione', { exact: true })).toHaveCount(0);
  await page.getByRole('button', { name: 'Annulla', exact: true }).click();
  await page.getByRole('button', { name: 'Annulla', exact: true }).click();
  await expect(page.getByLabel('Percorso legacy — destinazione', { exact: true })).toHaveValue('primo');
  await page.getByRole('button', { name: 'Ripristina', exact: true }).click();
  await page.getByRole('button', { name: 'Ripristina', exact: true }).click();
  await expect(page.getByRole('button', { name: 'Elenco progetti', exact: true })).toBeEnabled();
  await page.getByRole('button', { name: 'Elenco progetti', exact: true }).click();
  await page.getByRole('button', { name: 'Compatibilità percorsi', exact: true }).click();
  await expect(choice.getByLabel('Alternativa 1 — destinazione', { exact: true })).toHaveValue('soccorso');
  await expect(page.getByLabel('Riferimento 2 — destinazione', { exact: true })).toHaveValue('soccorso');
  await expect(page.getByLabel('Percorso di errore — destinazione', { exact: true })).toHaveValue('soccorso');
});

test('choices reorder, remove, undo and persist incomplete or withdrawn destinations visibly', async ({ page }) => {
  await page.getByRole('button', { name: 'Scegli archivio', exact: true }).click();
  await page.getByRole('button', { name: 'Nuova guida', exact: true }).click();
  await openMetadata(page);
  await page.getByLabel('Titolo guida', { exact: true }).fill('Alternative');
  await insert(page, 'choice', 0, false);
  await page.getByRole('textbox', { name: 'Azione testuale 2', exact: true }).fill('Contenuto da riordinare');
  const choice = page.locator('.writing-surface article[data-draft="false"]').filter({ hasText: 'Scelta condizionale' });
  await choice.getByLabel('Etichetta alternativa 1', { exact: true }).fill('Prima');
  await choice.getByLabel('Alternativa 1 — tipo destinazione', { exact: true }).selectOption('guide');
  await choice.getByLabel('Alternativa 1 — destinazione', { exact: true }).selectOption('soccorso');
  await choice.getByLabel('Etichetta alternativa 1', { exact: true }).focus();
  await choice.getByRole('button', { name: 'Aggiungi alternativa', exact: true }).click();
  await choice.getByLabel('Etichetta alternativa 2', { exact: true }).fill('Seconda incompleta');
  await choice.getByLabel('Alternativa 2 — tipo destinazione', { exact: true }).selectOption('step');
  await choice.getByLabel('Etichetta alternativa 2', { exact: true }).focus();
  await choice.getByRole('button', { name: 'Sposta alternativa 2 su', exact: true }).click();
  await expect(choice.getByLabel('Etichetta alternativa 1', { exact: true })).toHaveValue('Seconda incompleta');
  await choice.getByLabel('Etichetta alternativa 1', { exact: true }).focus();
  await choice.getByRole('button', { name: 'Elimina alternativa 1', exact: true }).click();
  await page.getByRole('button', { name: 'Annulla', exact: true }).click();
  await expect(choice.getByLabel('Etichetta alternativa 1', { exact: true })).toHaveValue('Seconda incompleta');
  await blockAction(page, 'Sposta blocco 1 giù');
  await blockAction(page, 'Elimina blocco 2');
  await page.getByRole('button', { name: 'Annulla', exact: true }).click();
  await expect(choice.getByLabel('Etichetta alternativa 2', { exact: true })).toHaveValue('Prima');
  await errorPath(page, 'guide');
  await page.getByLabel('Percorso di errore — destinazione', { exact: true }).selectOption('soccorso');
  await errorPath(page, '');
  await page.getByRole('button', { name: 'Annulla', exact: true }).click();
  await expect(page.getByLabel('Percorso di errore — destinazione', { exact: true })).toHaveValue('soccorso');
  await page.evaluate(() => (window as any).__TAURI_INTERNALS__.invoke('test_destination_withdrawn'));
  await page.getByRole('button', { name: 'Aggiorna guide destinazione', exact: true }).click();
  await expect(choice.getByLabel('Alternativa 2 — destinazione', { exact: true })).toHaveValue('soccorso');
  await expect(choice.getByLabel('Alternativa 2 — destinazione', { exact: true })).toContainText('mancante o ritirata: soccorso');
  await expect(page.getByRole('region', { name: 'Problemi dei percorsi', exact: true })).toContainText('Prima');
  await expect(page.getByRole('button', { name: 'Elenco progetti', exact: true })).toBeEnabled();
  await page.evaluate(() => (window as any).__TAURI_INTERNALS__.invoke('test_readiness', { blockers: ['Guida destinazione non pubblicata: soccorso'] }));
  await page.getByRole('button', { name: 'Pubblica', exact: true }).click();
  await expect(page.locator('.notification[role="alert"]')).toContainText('Guida destinazione non pubblicata: soccorso');
  await page.getByRole('button', { name: 'Elenco progetti', exact: true }).click();
  await page.getByRole('button', { name: 'Alternative', exact: true }).click();
  await expect(choice.getByLabel('Etichetta alternativa 1', { exact: true })).toHaveValue('Seconda incompleta');
  await expect(choice.getByLabel('Alternativa 1 — destinazione', { exact: true })).toHaveValue('');
  await expect(choice.getByLabel('Alternativa 2 — destinazione', { exact: true })).toHaveValue('soccorso');
  await expect(page.getByLabel('Percorso di errore — destinazione', { exact: true })).toHaveValue('soccorso');
});

test('choice destinations retain identity through rename, deletion confirmation, undo and reopen', async ({ page }) => {
  await page.goto('/');
  await page.getByRole('button', { name: 'Scegli archivio', exact: true }).click();
  await page.getByRole('button', { name: 'Nuova guida', exact: true }).click();
  await openMetadata(page);
  await page.getByLabel('Titolo guida', { exact: true }).fill('Percorsi');
  await page.getByLabel('Titolo passaggio', { exact: true }).fill('Controlla');
  await page.getByRole('button', { name: 'Aggiungi passaggio', exact: true }).click();
  await page.getByLabel('Titolo passaggio', { exact: true }).fill('Destinazione');
  await page.getByRole('button', { name: 'Seleziona 1: Controlla', exact: true }).click();
  await insert(page, 'choice', 0, false);
  const choice = page.getByRole('group', { name: 'Blocco 1', exact: true });
  await choice.getByLabel('Etichetta alternativa 1', { exact: true }).fill('Se pronto');
  await choice.getByLabel('Alternativa 1 — tipo destinazione', { exact: true }).selectOption('step');
  await choice.getByLabel('Alternativa 1 — destinazione', { exact: true }).selectOption({ label: 'Destinazione' });
  await errorPath(page, 'guide');
  await page.getByLabel('Percorso di errore — destinazione', { exact: true }).selectOption('soccorso');
  await page.getByRole('button', { name: 'Seleziona 2: Destinazione', exact: true }).click();
  await page.getByLabel('Titolo passaggio', { exact: true }).fill('Rinominato');
  await page.getByRole('button', { name: 'Seleziona 1: Controlla', exact: true }).click();
  await expect(choice.getByLabel('Alternativa 1 — destinazione', { exact: true })).toContainText('Rinominato');
  await expect(page.getByRole('region', { name: 'Problemi dei percorsi', exact: true })).toHaveCount(0);
  let confirmation = '';
  page.once('dialog', async dialog => { confirmation = dialog.message(); await dialog.dismiss(); });
  await page.getByRole('button', { name: 'Elimina passaggio 2', exact: true }).click();
  expect(confirmation).toContain('Se pronto');
  expect(confirmation).toContain('Controlla');
  await expect(page.getByRole('button', { name: 'Seleziona 2: Rinominato', exact: true })).toBeVisible();
  page.once('dialog', dialog => dialog.accept());
  await page.getByRole('button', { name: 'Elimina passaggio 2', exact: true }).click();
  await expect(page.getByRole('region', { name: 'Problemi dei percorsi', exact: true })).toContainText('Se pronto');
  await expect(choice.getByLabel('Alternativa 1 — destinazione', { exact: true })).toContainText('mancante');
  await page.getByRole('button', { name: 'Annulla', exact: true }).click();
  await expect(choice.getByLabel('Alternativa 1 — destinazione', { exact: true })).toContainText('Rinominato');
  await expect(page.getByRole('region', { name: 'Problemi dei percorsi', exact: true })).toHaveCount(0);
  await expect(page.getByRole('button', { name: 'Elenco progetti', exact: true })).toBeEnabled();
  await page.getByRole('button', { name: 'Elenco progetti', exact: true }).click();
  await page.getByRole('button', { name: 'Percorsi', exact: true }).click();
  await expect(choice.getByLabel('Alternativa 1 — destinazione', { exact: true })).toContainText('Rinominato');
  await expect(page.getByLabel('Percorso di errore — destinazione', { exact: true })).toHaveValue('soccorso');
});

test('video file imports at chosen position, plays, trims, reorders, undoes and reopens', async ({ page }) => {
  await page.getByRole('button', { name: 'Scegli archivio' }).click();
  await page.getByRole('button', { name: 'Nuova guida', exact: true }).click();
  const chooser = page.waitForEvent('filechooser');
  await page.getByRole('textbox', { name: 'Azione testuale 1', exact: true }).fill('Contenuto precedente'); await insert(page, 'video', 0, true);
  await (await chooser).setFiles('fixtures/sample/risorse/esempio.mp4');
  await (await mediaField(page, 'Descrizione video 2')).fill('Dimostrazione accessibile');
  const video = page.locator('video[aria-label="Dimostrazione accessibile"]');
  await expect.poll(() => video.evaluate((node: HTMLVideoElement) => node.readyState)).toBeGreaterThanOrEqual(2);
  await video.evaluate((node: HTMLVideoElement) => node.play());
  await expect.poll(() => video.evaluate((node: HTMLVideoElement) => node.currentTime)).toBeGreaterThan(0);
  await page.getByLabel('Inizio video (secondi)', { exact: true }).fill('0.3');
  await page.getByLabel('Fine video (secondi)', { exact: true }).fill('0.8');
  await expect(page.getByRole('button', { name: 'Elenco progetti', exact: true })).toBeEnabled();
  await page.getByRole('button', { name: 'Applica taglio', exact: true }).click();
  await expect(page.getByText('Intervallo selezionato: 0.3–0.8 secondi', { exact: true })).toBeVisible();
  await page.getByRole('button', { name: 'Annulla', exact: true }).click();
  await expect(page.getByLabel('Inizio video (secondi)', { exact: true })).toHaveValue('0');
  await page.getByRole('button', { name: 'Ripristina', exact: true }).click();
  await expect(page.getByLabel('Inizio video (secondi)', { exact: true })).toHaveValue('0.3');
  await blockAction(page, 'Sposta blocco 2 su');
  await expect(page.getByLabel('Descrizione video 1', { exact: true })).toHaveValue('Dimostrazione accessibile');
  await expect(page.getByRole('button', { name: 'Elenco progetti', exact: true })).toBeEnabled();
  await page.reload();
  await selectBlock(page, 1);
  await expect(page.getByLabel('Descrizione video 1', { exact: true })).toHaveValue('Dimostrazione accessibile');
  await expect(page.getByLabel('Inizio video (secondi)', { exact: true })).toHaveValue('0.3');
  await expect.poll(() => page.locator('video').evaluate((node: HTMLVideoElement) => node.readyState)).toBeGreaterThanOrEqual(2);
});

test('pending trim range survives autosave of an unrelated video description', async ({ page }) => {
  await page.getByRole('button', { name: 'Scegli archivio' }).click();
  await page.getByRole('button', { name: 'Nuova guida', exact: true }).click();
  const chooser = page.waitForEvent('filechooser');
  await page.getByRole('textbox', { name: 'Azione testuale 1', exact: true }).fill('Contenuto precedente'); await insert(page, 'video', 0, true);
  await (await chooser).setFiles('fixtures/sample/risorse/esempio.mp4');
  await expect(page.getByLabel('Fine video (secondi)', { exact: true })).toHaveValue('2');
  await (await mediaField(page, 'Descrizione video 2')).fill('Descrizione salvata durante il taglio');
  await page.getByLabel('Inizio video (secondi)', { exact: true }).fill('0.3');
  await page.getByLabel('Fine video (secondi)', { exact: true }).fill('0.8');
  await expect(page.getByRole('button', { name: 'Elenco progetti', exact: true })).toBeEnabled();
  await expect(page.getByLabel('Inizio video (secondi)', { exact: true })).toHaveValue('0.3');
  await expect(page.getByLabel('Fine video (secondi)', { exact: true })).toHaveValue('0.8');
  await page.getByRole('button', { name: 'Applica taglio', exact: true }).click();
  await expect(page.getByText('Intervallo selezionato: 0.3–0.8 secondi', { exact: true })).toBeVisible();
});

test('unavailable selected video can be repaired from its retained original', async ({ page }) => {
  await page.getByRole('button', { name: 'Scegli archivio' }).click();
  await page.getByRole('button', { name: 'Nuova guida', exact: true }).click();
  await page.evaluate(() => (window as any).__TAURI_INTERNALS__.invoke('test_video_source_failure', { fail: true }));
  const chooser = page.waitForEvent('filechooser');
  await insert(page, 'video', 0, false);
  await (await chooser).setFiles('fixtures/sample/risorse/esempio.mp4');
  await expect(page.getByRole('alert')).toContainText('Riapplicare il taglio video');
  await expect(page.getByLabel('Fine video (secondi)', { exact: true })).toHaveValue('2');
  const apply = page.getByRole('button', { name: 'Applica taglio', exact: true });
  await expect(apply).toBeEnabled();
  await apply.click();
  await expect(page.getByRole('alert').filter({ hasText: 'Riapplicare il taglio video' })).toHaveCount(0);
  await expect.poll(() => page.locator('video').evaluate((node: HTMLVideoElement) => node.readyState)).toBeGreaterThanOrEqual(2);
});

test('video errors and invalid intervals preserve content and stale file choosers never change the selected step', async ({ page }) => {
  await page.getByRole('button', { name: 'Scegli archivio' }).click();
  await page.getByRole('button', { name: 'Nuova guida', exact: true }).click();
  await openMetadata(page);
  await page.getByLabel('Titolo guida', { exact: true }).fill('Video sicuro');
  await expect(page.getByRole('button', { name: 'Elenco progetti', exact: true })).toBeEnabled();
  let chooser = page.waitForEvent('filechooser');
  await insert(page, 'video', 0, false);
  await (await chooser).setFiles({ name: 'disguised.mp4', mimeType: 'video/mp4', buffer: Buffer.from('not video') });
  await expect(page.getByRole('alert')).toContainText('Video MP4 non valido');
  await expect(page.getByLabel(/Descrizione video/)).toHaveCount(0);
  chooser = page.waitForEvent('filechooser');
  await insert(page, 'video', 0, false);
  await page.getByRole('button', { name: 'Aggiungi passaggio', exact: true }).click();
  await (await chooser).setFiles('fixtures/sample/risorse/esempio.mp4');
  await expect(page.getByRole('alert')).toContainText('Destinazione modificata');
  await expect(page.getByLabel(/Descrizione video/)).toHaveCount(0);
  await expect(page.getByRole('button', { name: 'Elenco progetti', exact: true })).toBeEnabled();
  chooser = page.waitForEvent('filechooser');
  await insert(page, 'video', 0, false);
  await (await chooser).setFiles('fixtures/sample/risorse/esempio.mp4');
  await expect(await mediaField(page, 'Descrizione video 1')).toBeVisible();
  const apply = page.getByRole('button', { name: 'Applica taglio', exact: true });
  await expect(apply).toBeEnabled();
  await page.getByLabel('Inizio video (secondi)', { exact: true }).fill('1.5');
  await page.getByLabel('Fine video (secondi)', { exact: true }).fill('1');
  await expect(apply).toBeDisabled();
  await page.getByLabel('Fine video (secondi)', { exact: true }).fill('999999');
  await expect(apply).toBeDisabled();
  await page.getByLabel('Fine video (secondi)', { exact: true }).fill('1.8');
  await page.evaluate(() => (window as any).__TAURI_INTERNALS__.invoke('test_video_trim_failure', { fail: true }));
  await apply.click();
  await expect(page.getByRole('alert')).toContainText('originale e selezione precedente conservati');
  await selectBlock(page, 1);
  await expect(page.getByText('Intervallo selezionato: 0–2 secondi', { exact: true })).toBeVisible();
  await expect(page.getByLabel('Titolo guida', { exact: true })).toHaveValue('Video sicuro');
});

test('file and keyboard paste insert images at chosen positions with editable alt and undo', async ({ page }) => {
  await page.getByRole('button', { name: 'Scegli archivio' }).click();
  await page.getByRole('button', { name: 'Nuova guida', exact: true }).click();
  const png = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNk+A8AAQUBAScY42YAAAAASUVORK5CYII=', 'base64');
  const chooser = page.waitForEvent('filechooser');
  await page.getByRole('textbox', { name: 'Azione testuale 1', exact: true }).fill('Contenuto precedente'); await insert(page, 'image', 0, true);
  await (await chooser).setFiles({ name: 'screen.png', mimeType: 'image/png', buffer: png });
  await (await mediaField(page, 'Descrizione immagine 2')).fill('Controllo visibile');
  await page.getByLabel('Titolo passaggio', { exact: true }).evaluate((element, bytes) => {
    const data = new DataTransfer();
    data.items.add(new File([new Uint8Array(bytes)], 'clipboard.png', { type: 'image/png' }));
    element.dispatchEvent(new ClipboardEvent('paste', { clipboardData: data, bubbles: true, cancelable: true }));
  }, [...png]);
  await expect(page.getByLabel('Descrizione immagine 1', { exact: true })).toHaveValue('');
  await expect(page.getByLabel('Descrizione immagine 3', { exact: true })).toHaveValue('Controllo visibile');
  const previewImage = page.frameLocator('iframe[title="Anteprima guida"]').getByRole('img', { name: 'Controllo visibile', exact: true });
  await expect(previewImage).toBeVisible();
  await expect.poll(() => previewImage.evaluate((element: HTMLImageElement) => element.naturalWidth)).toBe(1);
  await page.getByRole('button', { name: 'Annulla', exact: true }).click();
  await expect(page.getByLabel('Descrizione immagine 1', { exact: true })).toHaveCount(0);
  await page.getByRole('button', { name: 'Ripristina', exact: true }).click();
  await expect(await mediaField(page, 'Descrizione immagine 1')).toBeVisible();
  await blockAction(page, 'Elimina blocco 1');
  await page.getByRole('button', { name: 'Annulla', exact: true }).click();
  await expect(await mediaField(page, 'Descrizione immagine 1')).toBeVisible();
  await expect(page.getByRole('button', { name: 'Elenco progetti', exact: true })).toBeEnabled();
  await page.reload();
  await expect(page.getByLabel('Descrizione immagine 3', { exact: true })).toHaveValue('Controllo visibile');
});


test('image errors preserve work and a file chooser never follows a changed step', async ({ page }) => {
  await page.getByRole('button', { name: 'Scegli archivio' }).click();
  await page.getByRole('button', { name: 'Nuova guida', exact: true }).click();
  await openMetadata(page);
  await page.getByLabel('Titolo guida', { exact: true }).fill('Lavoro valido');
  let chooser = page.waitForEvent('filechooser');
  await insert(page, 'image', 0, false);
  await (await chooser).setFiles({ name: 'fake.png', mimeType: 'image/png', buffer: Buffer.from('not an image') });
  await expect(page.getByRole('alert')).toContainText('Formato immagine non supportato');
  await expect(page.getByLabel('Titolo guida', { exact: true })).toHaveValue('Lavoro valido');
  await expect(page.getByLabel(/Descrizione immagine/)).toHaveCount(0);
  chooser = page.waitForEvent('filechooser');
  await insert(page, 'image', 0, false);
  await page.getByRole('button', { name: 'Aggiungi passaggio', exact: true }).click();
  await (await chooser).setFiles({ name: 'screen.png', mimeType: 'image/png', buffer: Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNk+A8AAQUBAScY42YAAAAASUVORK5CYII=', 'base64') });
  await expect(page.getByRole('alert')).toContainText('Destinazione modificata');
  await expect(page.getByLabel(/Descrizione immagine/)).toHaveCount(0);
});


async function dragCanvas(page: Page, canvas: ReturnType<Page['locator']>, imgW: number, imgH: number, x1: number, y1: number, x2: number, y2: number) {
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

test('image editor opens only manually, occupies near-fullscreen without numeric coordinate inputs, and prevents raster races', async ({ page }) => {
  await page.getByRole('button', { name: 'Scegli archivio' }).click();
  await page.getByRole('button', { name: 'Nuova guida', exact: true }).click();
  await page.evaluate(() => {
    const canvas = document.createElement('canvas'); canvas.width = 400; canvas.height = 200;
    return (window as any).__TAURI_INTERNALS__.invoke('test_image_source', { source: canvas.toDataURL() });
  });
  await insert(page, 'capture', 0, false);
  await page.getByRole('button', { name: 'Cattura monitor', exact: true }).click();
  const dialog = page.getByRole('dialog', { name: 'Modifica immagine', exact: true });
  await expect(dialog).not.toBeVisible();

  await page.getByRole('button', { name: 'Controlli immagine 1', exact: true }).click();
  await expect(dialog).not.toBeVisible();
  await expect(page.getByLabel('Descrizione immagine 1', { exact: true })).toBeVisible();
  await page.getByRole('button', { name: 'Modifica immagine 1', exact: true }).click();
  await expect(dialog).toBeVisible();
  const editor = page.getByRole('region', { name: 'Annotazioni immagine' });
  const dialogBox = (await dialog.boundingBox())!;
  const viewportSize = page.viewportSize()!;
  expect(dialogBox.width).toBeGreaterThan(viewportSize.width * 0.85);
  expect(dialogBox.height).toBeGreaterThan(viewportSize.height * 0.85);
  await expect(editor.locator('input[type="number"]')).toHaveCount(0);
  await expect(page.getByRole('button', { name: 'Pubblica', exact: true })).toBeDisabled();
  await expect(page.getByRole('button', { name: 'Pulisci versioni precedenti', exact: true })).toBeDisabled();

  const canvas = editor.locator('canvas');
  await expect(canvas).toHaveJSProperty('width', 400);
  const box = (await canvas.boundingBox())!;
  expect(Math.round(box.width)).not.toBe(400);

  await editor.getByRole('button', { name: 'Rettangolo (R)', exact: true }).click();
  await dragCanvas(page, canvas, 400, 200, 100, 40, 200, 100);
  await page.keyboard.press('ArrowRight');

  await page.evaluate(() => (window as any).__TAURI_INTERNALS__.invoke('test_image_import', { pause: true, fail: true }));
  await editor.getByRole('button', { name: 'Applica immagine', exact: true }).click();
  await expect(editor.getByRole('button', { name: 'Rettangolo (R)', exact: true })).toBeDisabled();
  await expect(editor.getByRole('button', { name: 'Annulla modifica immagine', exact: true })).toBeDisabled();
  await expect(page.getByRole('button', { name: 'Annulla', exact: true })).toBeDisabled();
  await page.evaluate(() => (window as any).__TAURI_INTERNALS__.invoke('test_release_image_import'));
  await expect(editor.getByRole('alert')).toContainText('Scrittura livello non completata');

  await page.evaluate(() => (window as any).__TAURI_INTERNALS__.invoke('test_image_import', { pause: false, fail: false }));
  await editor.getByRole('button', { name: 'Applica immagine', exact: true }).click();
  await expect(editor).not.toBeVisible();
  await expect(page.getByRole('button', { name: 'Elenco progetti', exact: true })).toBeEnabled();

  const saved = await page.evaluate(() => JSON.parse(sessionStorage.getItem('mock-projects')!).projects[0][1].steps[0].blocks[0].edit);
  expect(saved.objects).toHaveLength(1);
  expect(saved.objects[0]).toMatchObject({ kind: 'rectangle', x: 101, y: 40, width: 100, height: 60 });
});

test('image editor supports zoom, pan, continuous rectangle and mask drawing, handle resize, clamping, crop overlay, and keyboard shortcuts', async ({ page }) => {
  await page.getByRole('button', { name: 'Scegli archivio' }).click();
  await page.getByRole('button', { name: 'Nuova guida', exact: true }).click();
  await openMetadata(page);
  await page.getByLabel('Titolo guida', { exact: true }).fill('Canvas ShareX');
  await page.evaluate(() => {
    const source = document.createElement('canvas'); source.width = 400; source.height = 200;
    const ctx = source.getContext('2d')!; ctx.fillStyle = '#336699'; ctx.fillRect(0, 0, 400, 200);
    return (window as any).__TAURI_INTERNALS__.invoke('test_image_source', { source: source.toDataURL() });
  });
  await insert(page, 'capture', 0, false);
  await page.getByRole('button', { name: 'Cattura monitor', exact: true }).click();
  await blockAction(page, 'Modifica immagine 1');
  const editor = page.getByRole('region', { name: 'Annotazioni immagine' });
  const canvas = editor.locator('canvas');
  const stage = editor.getByRole('application', { name: 'Area di modifica immagine', exact: true });
  await expect(canvas).toHaveJSProperty('width', 400);

  const initialZoom = await editor.getByTestId('zoom-level').textContent();
  await editor.getByRole('button', { name: '100%', exact: true }).click();
  await expect(editor.getByTestId('zoom-level')).toHaveText('100%');
  await editor.getByRole('button', { name: 'Aumenta zoom', exact: true }).click();
  await expect(editor.getByTestId('zoom-level')).toHaveText('125%');
  await editor.getByRole('button', { name: 'Riduci zoom', exact: true }).click();
  await expect(editor.getByTestId('zoom-level')).toHaveText('100%');
  const stageBox = (await stage.boundingBox())!;
  await page.mouse.move(stageBox.x + stageBox.width / 2, stageBox.y + stageBox.height / 2);
  await page.keyboard.down('Control');
  await page.mouse.wheel(0, -120);
  await page.keyboard.up('Control');
  expect(Number.parseInt((await editor.getByTestId('zoom-level').textContent())!, 10)).toBeGreaterThan(100);
  await editor.getByRole('button', { name: 'Adatta', exact: true }).click();
  await expect(editor.getByTestId('zoom-level')).toHaveText(initialZoom!);

  const beforePan = (await canvas.boundingBox())!;
  await page.keyboard.down('Space');
  await page.mouse.move(stageBox.x + 200, stageBox.y + 200);
  await page.mouse.down();
  await page.mouse.move(stageBox.x + 260, stageBox.y + 230, { steps: 4 });
  await page.mouse.up();
  await page.keyboard.up('Space');
  const afterPan = (await canvas.boundingBox())!;
  expect(Math.round(afterPan.x - beforePan.x)).toBe(60);
  expect(Math.round(afterPan.y - beforePan.y)).toBe(30);
  await editor.getByRole('button', { name: 'Adatta', exact: true }).click();

  await page.keyboard.press('r');
  await expect(editor.getByRole('button', { name: 'Rettangolo (R)', exact: true })).toHaveAttribute('aria-pressed', 'true');
  await dragCanvas(page, canvas, 400, 200, 20, 20, 120, 80);
  await expect(editor.getByRole('button', { name: 'Rettangolo (R)', exact: true })).toHaveAttribute('aria-pressed', 'true');
  await dragCanvas(page, canvas, 400, 200, 200, 40, 280, 120);

  await dragCanvas(page, canvas, 400, 200, 70, 20, 90, 30);
  const seHandle = editor.locator('[data-handle="se"]');
  const handleBox = (await seHandle.boundingBox())!;
  await page.mouse.move(handleBox.x + handleBox.width / 2, handleBox.y + handleBox.height / 2);
  await page.mouse.down();
  const canvasBox = (await canvas.boundingBox())!;
  await page.mouse.move(canvasBox.x + canvasBox.width + 80, canvasBox.y + canvasBox.height + 80, { steps: 4 });
  await page.mouse.up();

  await page.keyboard.press('Escape');
  await expect(editor.getByTestId('selection-box')).toHaveCount(0);
  await page.keyboard.press('Escape');
  await expect(editor.getByRole('button', { name: 'Selezione (V)', exact: true })).toHaveAttribute('aria-pressed', 'true');

  await page.keyboard.press('m');
  await expect(editor.getByRole('button', { name: 'Oscuramento (M)', exact: true })).toHaveAttribute('aria-pressed', 'true');
  await dragCanvas(page, canvas, 400, 200, 10, 140, 90, 190);
  await dragCanvas(page, canvas, 400, 200, 100, 140, 150, 180);
  await expect(editor.getByTestId('mask-1')).toBeVisible();
  await page.keyboard.press('Delete');
  await expect(editor.getByTestId('mask-1')).toHaveCount(0);
  await expect(editor.getByTestId('mask-0')).toBeVisible();

  await page.keyboard.press('c');
  await expect(editor.getByRole('button', { name: 'Ritaglia (C)', exact: true })).toHaveAttribute('aria-pressed', 'true');
  const cropSe = editor.locator('[data-crop-handle="se"]');
  const cropSeBox = (await cropSe.boundingBox())!;
  const currentCanvasBox = (await canvas.boundingBox())!;
  await page.mouse.move(cropSeBox.x + cropSeBox.width / 2, cropSeBox.y + cropSeBox.height / 2);
  await page.mouse.down();
  await page.mouse.move(currentCanvasBox.x + currentCanvasBox.width * 0.75, currentCanvasBox.y + currentCanvasBox.height * 0.75, { steps: 4 });
  await page.mouse.up();

  await page.keyboard.press('v');
  await expect(editor.getByTestId('crop-frame')).toBeVisible();
  await expect(editor.getByTestId('crop-shade-right')).toBeVisible();

  await page.keyboard.press('Control+Enter');
  await expect(editor).not.toBeVisible();
  await expect(page.getByRole('button', { name: 'Elenco progetti', exact: true })).toBeEnabled();

  const stored = await page.evaluate(() => JSON.parse(sessionStorage.getItem('mock-projects')!).projects[0][1].steps[0].blocks[0].edit);
  expect(stored.objects).toHaveLength(2);
  for (const obj of stored.objects) {
    expect(obj.x).toBeGreaterThanOrEqual(0);
    expect(obj.y).toBeGreaterThanOrEqual(0);
    expect(obj.x + obj.width).toBeLessThanOrEqual(400);
    expect(obj.y + obj.height).toBeLessThanOrEqual(200);
  }
  expect(stored.objects[0].x + stored.objects[0].width).toBe(400);
  expect(stored.objects[0].y + stored.objects[0].height).toBe(200);
  expect(stored.masks).toEqual([{ x: 10, y: 140, width: 80, height: 50 }]);
  expect(stored.crop.width).toBeLessThan(400);
  expect(stored.crop.height).toBeLessThan(200);
});

test('legacy arrows and existing text annotations render, persist identically on reopen, and deleting all clears the layer', async ({ page }) => {
  await page.getByRole('button', { name: 'Scegli archivio' }).click();
  await page.getByRole('button', { name: 'Nuova guida', exact: true }).click();
  await openMetadata(page);
  await page.getByLabel('Titolo guida', { exact: true }).fill('Legacy oggetti');
  await page.evaluate(() => {
    const source = document.createElement('canvas'); source.width = 200; source.height = 100;
    const ctx = source.getContext('2d')!; ctx.fillStyle = '#ddeeff'; ctx.fillRect(0, 0, 200, 100);
    return (window as any).__TAURI_INTERNALS__.invoke('test_image_source', { source: source.toDataURL() });
  });
  await insert(page, 'capture', 0, false);
  await page.getByRole('button', { name: 'Cattura monitor', exact: true }).click();
  await expect(page.getByRole('button', { name: 'Elenco progetti', exact: true })).toBeEnabled();

  await page.evaluate(() => {
    const stored = JSON.parse(sessionStorage.getItem('mock-projects')!);
    const project = stored.projects[0][1];
    const image = project.steps[0].blocks[0];
    project.schema_version = 3;
    project.steps[0].blocks[0] = {
      type: 'editedimage',
      path: image.path,
      alt: image.alt,
      edit: {
        version: 1,
        layer: 'risorse/legacy.png',
        crop: null,
        masks: [],
        objects: [
          { id: 'arrow-legacy', kind: 'arrow', direction: 'right', x: 10, y: 10, width: 80, height: 40 },
          { id: 'text-legacy', kind: 'text', text: 'Nota esistente', x: 100, y: 20, width: 90, height: 40 },
        ],
      },
    };
    sessionStorage.setItem('mock-projects', JSON.stringify(stored));
  });
  await page.reload();
  await page.evaluate(() => {
    const source = document.createElement('canvas'); source.width = 200; source.height = 100;
    const ctx = source.getContext('2d')!; ctx.fillStyle = '#ddeeff'; ctx.fillRect(0, 0, 200, 100);
    return (window as any).__TAURI_INTERNALS__.invoke('test_image_source', { source: source.toDataURL() });
  });
  await page.getByRole('button', { name: 'Scegli archivio' }).click();
  await page.getByRole('button', { name: 'Legacy oggetti', exact: true }).click();

  await blockAction(page, 'Modifica immagine 1');
  const editor = page.getByRole('region', { name: 'Annotazioni immagine' });
  const canvas = editor.locator('canvas');
  await expect(canvas).toHaveJSProperty('width', 200);
  const livePixels = await canvas.evaluate((el: HTMLCanvasElement) => Array.from(el.getContext('2d')!.getImageData(0, 0, 200, 100).data));
  expect(livePixels.some((value, index) => index % 4 === 3 && value > 0)).toBe(true);

  await editor.getByRole('button', { name: 'Applica immagine', exact: true }).click();
  await expect(editor).not.toBeVisible();

  const captured = await page.evaluate(async () => {
    const invoke = (window as any).__TAURI_INTERNALS__.invoke;
    const objects = await invoke('test_image_objects');
    const bytes = await invoke('test_image_layer');
    const bitmap = await createImageBitmap(new Blob([new Uint8Array(bytes)], { type: 'image/png' }));
    const offscreen = document.createElement('canvas'); offscreen.width = 200; offscreen.height = 100;
    const ctx = offscreen.getContext('2d')!; ctx.drawImage(bitmap, 0, 0); bitmap.close();
    return { objects, pixels: Array.from(ctx.getImageData(0, 0, 200, 100).data) };
  });
  expect(captured.objects).toEqual([
    { id: 'arrow-legacy', kind: 'arrow', direction: 'right', x: 10, y: 10, width: 80, height: 40 },
    { id: 'text-legacy', kind: 'text', text: 'Nota esistente', x: 100, y: 20, width: 90, height: 40 },
  ]);
  expect(captured.pixels).toEqual(livePixels);

  await blockAction(page, 'Modifica immagine 1');
  await expect(canvas).toHaveJSProperty('width', 200);
  const reopenedPixels = await canvas.evaluate((el: HTMLCanvasElement) => Array.from(el.getContext('2d')!.getImageData(0, 0, 200, 100).data));
  expect(reopenedPixels).toEqual(captured.pixels);

  const box = (await canvas.boundingBox())!;
  await page.mouse.click(box.x + (50 / 200) * box.width, box.y + (30 / 100) * box.height);
  await page.keyboard.press('Delete');
  await page.mouse.click(box.x + (140 / 200) * box.width, box.y + (40 / 100) * box.height);
  await page.keyboard.press('Backspace');
  await editor.getByRole('button', { name: 'Applica immagine', exact: true }).click();
  await expect(editor).not.toBeVisible();
  await expect(page.getByRole('button', { name: 'Elenco progetti', exact: true })).toBeEnabled();
  expect(await page.evaluate(() => JSON.parse(sessionStorage.getItem('mock-projects')!).projects[0][1].steps[0].blocks[0].edit)).toMatchObject({ objects: [], layer: null });
});

test('arrow tool draws free-point arrows with independent handles, Shift 45/90 snap, bounds clamping, and converts legacy arrows only on explicit edit', async ({ page }) => {
  await page.getByRole('button', { name: 'Scegli archivio' }).click();
  await page.getByRole('button', { name: 'Nuova guida', exact: true }).click();
  await openMetadata(page);
  await page.getByLabel('Titolo guida', { exact: true }).fill('Frecce libere');
  await page.evaluate(() => {
    const source = document.createElement('canvas'); source.width = 400; source.height = 200;
    const ctx = source.getContext('2d')!; ctx.fillStyle = '#ddeeff'; ctx.fillRect(0, 0, 400, 200);
    return (window as any).__TAURI_INTERNALS__.invoke('test_image_source', { source: source.toDataURL() });
  });
  await insert(page, 'capture', 0, false);
  await page.getByRole('button', { name: 'Cattura monitor', exact: true }).click();
  await expect(page.getByRole('button', { name: 'Elenco progetti', exact: true })).toBeEnabled();

  await page.evaluate(() => {
    const stored = JSON.parse(sessionStorage.getItem('mock-projects')!);
    const project = stored.projects[0][1];
    const image = project.steps[0].blocks[0];
    project.schema_version = 3;
    project.steps[0].blocks[0] = {
      type: 'editedimage',
      path: image.path,
      alt: image.alt,
      edit: {
        version: 1,
        layer: 'risorse/legacy.png',
        crop: null,
        masks: [],
        objects: [
          { id: 'arrow-legacy-keep', kind: 'arrow', direction: 'up-right', x: 20, y: 120, width: 60, height: 60 },
          { id: 'arrow-legacy-edit', kind: 'arrow', direction: 'right', x: 220, y: 120, width: 80, height: 40 },
        ],
      },
    };
    sessionStorage.setItem('mock-projects', JSON.stringify(stored));
  });
  await page.reload();
  await page.evaluate(() => {
    const source = document.createElement('canvas'); source.width = 400; source.height = 200;
    const ctx = source.getContext('2d')!; ctx.fillStyle = '#ddeeff'; ctx.fillRect(0, 0, 400, 200);
    return (window as any).__TAURI_INTERNALS__.invoke('test_image_source', { source: source.toDataURL() });
  });
  await page.getByRole('button', { name: 'Scegli archivio' }).click();
  await page.getByRole('button', { name: 'Frecce libere', exact: true }).click();

  await blockAction(page, 'Modifica immagine 1');
  const editor = page.getByRole('region', { name: 'Annotazioni immagine' });
  const canvas = editor.locator('canvas');
  await expect(canvas).toHaveJSProperty('width', 400);

  await page.keyboard.press('a');
  await expect(editor.getByRole('button', { name: 'Freccia (A)', exact: true })).toHaveAttribute('aria-pressed', 'true');

  await page.keyboard.down('Shift');
  await dragCanvas(page, canvas, 400, 200, 40, 40, 200, 52);
  await page.keyboard.up('Shift');

  await expect(editor.getByRole('button', { name: 'Freccia (A)', exact: true })).toHaveAttribute('aria-pressed', 'true');
  const fromHandle = editor.locator('[data-arrow-handle="from"]');
  const toHandle = editor.locator('[data-arrow-handle="to"]');
  await expect(fromHandle).toBeVisible();
  await expect(toHandle).toBeVisible();

  const toBox = (await toHandle.boundingBox())!;
  const canvasBox = (await canvas.boundingBox())!;
  await page.mouse.move(toBox.x + toBox.width / 2, toBox.y + toBox.height / 2);
  await page.mouse.down();
  await page.mouse.move(canvasBox.x + canvasBox.width + 80, canvasBox.y + (90 / 200) * canvasBox.height, { steps: 5 });
  await page.mouse.up();

  const fromBox = (await fromHandle.boundingBox())!;
  await page.mouse.move(fromBox.x + fromBox.width / 2, fromBox.y + fromBox.height / 2);
  await page.mouse.down();
  await page.mouse.move(canvasBox.x + (60 / 400) * canvasBox.width, canvasBox.y + (20 / 200) * canvasBox.height, { steps: 5 });
  await page.mouse.up();

  await page.keyboard.press('v');
  await page.mouse.click(canvasBox.x + (260 / 400) * canvasBox.width, canvasBox.y + (140 / 200) * canvasBox.height);
  const legacyToHandle = editor.locator('[data-arrow-handle="to"]');
  await expect(legacyToHandle).toBeVisible();
  const legacyToBox = (await legacyToHandle.boundingBox())!;
  await page.mouse.move(legacyToBox.x + legacyToBox.width / 2, legacyToBox.y + legacyToBox.height / 2);
  await page.mouse.down();
  await page.keyboard.down('Shift');
  await page.mouse.move(canvasBox.x + (320 / 400) * canvasBox.width, canvasBox.y + (150 / 200) * canvasBox.height, { steps: 5 });
  await page.mouse.up();
  await page.keyboard.up('Shift');

  await editor.getByRole('button', { name: 'Applica immagine', exact: true }).click();
  await expect(editor).not.toBeVisible();
  await expect(page.getByRole('button', { name: 'Elenco progetti', exact: true })).toBeEnabled();

  const saved = await page.evaluate(() => JSON.parse(sessionStorage.getItem('mock-projects')!).projects[0][1].steps[0].blocks[0].edit);
  expect(saved.objects).toHaveLength(3);
  expect(saved.objects[0]).toEqual({ id: 'arrow-legacy-keep', kind: 'arrow', direction: 'up-right', x: 20, y: 120, width: 60, height: 60 });
  expect(saved.objects[1].direction).toBeUndefined();
  expect(saved.objects[1].from).toEqual({ x: 220, y: 140 });
  expect(saved.objects[1].to.y).toBe(140);
  expect(saved.objects[1].to.x).toBeGreaterThan(300);

  expect(saved.objects[2].kind).toBe('arrow');
  expect(saved.objects[2].direction).toBeUndefined();
  expect(saved.objects[2].from.x).toBeGreaterThanOrEqual(55);
  expect(saved.objects[2].from.x).toBeLessThanOrEqual(65);
  expect(saved.objects[2].from.y).toBeGreaterThanOrEqual(15);
  expect(saved.objects[2].from.y).toBeLessThanOrEqual(25);
  expect(saved.objects[2].to.x).toBe(400);
  expect(saved.objects[2].to.y).toBeGreaterThanOrEqual(85);
  expect(saved.objects[2].to.y).toBeLessThanOrEqual(95);
});

test('image objects, crop, and masks remain independently editable after apply, undo and reopen', async ({ page }) => {
  await page.getByRole('button', { name: 'Scegli archivio' }).click();
  await page.getByRole('button', { name: 'Nuova guida', exact: true }).click();
  await openMetadata(page);
  await page.getByLabel('Titolo guida', { exact: true }).fill('Oggetti');
  await page.evaluate(() => {
    const canvas = document.createElement('canvas'); canvas.width = 200; canvas.height = 100;
    return (window as any).__TAURI_INTERNALS__.invoke('test_image_source', { source: canvas.toDataURL() });
  });
  await insert(page, 'capture', 0, false);
  await page.getByRole('button', { name: 'Cattura monitor', exact: true }).click();
  await blockAction(page, 'Modifica immagine 1');
  const editor = page.getByRole('region', { name: 'Annotazioni immagine' });
  const canvas = editor.locator('canvas');
  await expect(canvas).toHaveJSProperty('width', 200);

  await editor.getByRole('button', { name: 'Rettangolo (R)', exact: true }).click();
  await dragCanvas(page, canvas, 200, 100, 20, 15, 90, 55);
  await editor.getByRole('button', { name: 'Ritaglia (C)', exact: true }).click();
  await dragCanvas(page, canvas, 200, 100, 10, 10, 190, 90);
  await editor.getByRole('button', { name: 'Oscuramento (M)', exact: true }).click();
  await dragCanvas(page, canvas, 200, 100, 110, 20, 180, 70);
  await editor.getByRole('button', { name: 'Applica immagine', exact: true }).click();
  await expect(editor).not.toBeVisible();

  await page.getByRole('button', { name: 'Annulla', exact: true }).click();
  await page.getByRole('button', { name: 'Ripristina', exact: true }).click();
  await expect(page.getByRole('button', { name: 'Elenco progetti', exact: true })).toBeEnabled();
  await page.getByRole('button', { name: 'Elenco progetti', exact: true }).click();
  await page.getByRole('button', { name: 'Oggetti', exact: true }).click();

  await blockAction(page, 'Modifica immagine 1');
  await expect(canvas).toHaveJSProperty('width', 200);
  await expect(editor.getByTestId('crop-frame')).toBeVisible();
  await expect(editor.getByTestId('mask-0')).toBeVisible();
  await editor.getByRole('button', { name: 'Rimuovi ritaglio', exact: true }).click();
  await expect(editor.getByTestId('crop-frame')).toHaveCount(0);
  await editor.getByRole('button', { name: 'Applica immagine', exact: true }).click();
  await expect(editor).not.toBeVisible();
  await expect(page.getByRole('button', { name: 'Elenco progetti', exact: true })).toBeEnabled();
  const reopenedEdit = await page.evaluate(() => JSON.parse(sessionStorage.getItem('mock-projects')!).projects[0][1].steps[0].blocks[0].edit);
  expect(reopenedEdit.crop).toBeNull();
  expect(reopenedEdit.objects).toHaveLength(1);
  expect(reopenedEdit.masks).toHaveLength(1);
});

test('inline text tool supports click auto-expand, drag wrap width, multiline Enter, Ctrl+Enter/click-outside confirm, empty discard, double-click edit, shortcut isolation, move/resize/delete, and persistence', async ({ page }) => {
  await page.getByRole('button', { name: 'Scegli archivio' }).click();
  await page.getByRole('button', { name: 'Nuova guida', exact: true }).click();
  await openMetadata(page);
  await page.getByLabel('Titolo guida', { exact: true }).fill('Testo inline');
  await page.evaluate(() => {
    const source = document.createElement('canvas'); source.width = 400; source.height = 200;
    const ctx = source.getContext('2d')!; ctx.fillStyle = '#ddeeff'; ctx.fillRect(0, 0, 400, 200);
    return (window as any).__TAURI_INTERNALS__.invoke('test_image_source', { source: source.toDataURL() });
  });
  await insert(page, 'capture', 0, false);
  await page.getByRole('button', { name: 'Cattura monitor', exact: true }).click();
  await blockAction(page, 'Modifica immagine 1');
  const editor = page.getByRole('region', { name: 'Annotazioni immagine' });
  const canvas = editor.locator('canvas');
  await expect(canvas).toHaveJSProperty('width', 400);

  await page.keyboard.press('t');
  await expect(editor.getByRole('button', { name: 'Testo (T)', exact: true })).toHaveAttribute('aria-pressed', 'true');

  const canvasBox = (await canvas.boundingBox())!;
  const clickAt = async (x: number, y: number) => {
    await page.mouse.click(canvasBox.x + (x / 400) * canvasBox.width, canvasBox.y + (y / 200) * canvasBox.height);
  };

  await clickAt(40, 30);
  const inlineInput = editor.getByTestId('inline-text-editor');
  await expect(inlineInput).toBeVisible();
  await expect(inlineInput).toBeFocused();
  const initialBox = (await inlineInput.boundingBox())!;

  await page.keyboard.type('vr cm test');
  await page.keyboard.press('Backspace');
  await page.keyboard.type('t');
  await page.keyboard.press('Enter');
  await page.keyboard.type('Seconda riga');
  await expect(editor.getByRole('button', { name: 'Testo (T)', exact: true })).toHaveAttribute('aria-pressed', 'true');

  const expandedBox = (await inlineInput.boundingBox())!;
  expect(expandedBox.width).toBeGreaterThan(initialBox.width);
  expect(expandedBox.height).toBeGreaterThan(initialBox.height);

  await page.keyboard.press('Control+Enter');
  await expect(inlineInput).toHaveCount(0);
  await expect(editor).toBeVisible();
  await expect(editor.getByTestId('selection-box')).toBeVisible();

  await clickAt(250, 30);
  await expect(inlineInput).toBeVisible();
  await page.keyboard.type('Bozza annullata');
  await page.keyboard.press('Escape');
  await expect(inlineInput).toHaveCount(0);

  await clickAt(250, 30);
  await expect(inlineInput).toBeVisible();
  await page.keyboard.type('   ');
  await page.keyboard.press('Control+Enter');
  await expect(inlineInput).toHaveCount(0);

  await dragCanvas(page, canvas, 400, 200, 220, 40, 340, 90);
  await expect(inlineInput).toBeVisible();
  await page.keyboard.type('Testo avvolto su larghezza fissa');
  await clickAt(10, 180);
  await expect(inlineInput).toHaveCount(0);

  await page.keyboard.press('v');
  await expect(editor.getByRole('button', { name: 'Selezione (V)', exact: true })).toHaveAttribute('aria-pressed', 'true');

  await page.mouse.dblclick(canvasBox.x + (80 / 400) * canvasBox.width, canvasBox.y + (50 / 200) * canvasBox.height);
  await expect(inlineInput).toBeVisible();
  await expect(inlineInput).toHaveValue('vr cm test\nSeconda riga');
  const beforeReeditBox = (await inlineInput.boundingBox())!;
  await page.keyboard.type(' annullata');
  await page.keyboard.press('Escape');
  await expect(inlineInput).toHaveCount(0);

  await page.mouse.dblclick(canvasBox.x + (80 / 400) * canvasBox.width, canvasBox.y + (50 / 200) * canvasBox.height);
  await expect(inlineInput).toBeVisible();
  await expect(inlineInput).toHaveValue('vr cm test\nSeconda riga');
  await page.keyboard.type(' ok estesa');
  const reeditedBox = (await inlineInput.boundingBox())!;
  expect(reeditedBox.width).toBeGreaterThan(beforeReeditBox.width);
  await page.keyboard.press('Control+Enter');
  await expect(inlineInput).toHaveCount(0);

  await dragCanvas(page, canvas, 400, 200, 80, 50, 95, 60);
  const seHandle = editor.locator('[data-handle="se"]');
  const handleBox = (await seHandle.boundingBox())!;
  await page.mouse.move(handleBox.x + handleBox.width / 2, handleBox.y + handleBox.height / 2);
  await page.mouse.down();
  await page.mouse.move(handleBox.x + 25, handleBox.y + 15, { steps: 4 });
  await page.mouse.up();

  await clickAt(260, 60);
  await page.keyboard.press('Delete');

  const livePixels = await canvas.evaluate((el: HTMLCanvasElement) => Array.from(el.getContext('2d')!.getImageData(0, 0, 400, 200).data));
  expect(livePixels.some((value, index) => index % 4 === 3 && value > 0)).toBe(true);

  await editor.getByRole('button', { name: 'Applica immagine', exact: true }).click();
  await expect(editor).not.toBeVisible();

  const captured = await page.evaluate(async () => {
    const invoke = (window as any).__TAURI_INTERNALS__.invoke;
    const objects = await invoke('test_image_objects');
    const bytes = await invoke('test_image_layer');
    const bitmap = await createImageBitmap(new Blob([new Uint8Array(bytes)], { type: 'image/png' }));
    const offscreen = document.createElement('canvas'); offscreen.width = 400; offscreen.height = 200;
    const ctx = offscreen.getContext('2d')!; ctx.drawImage(bitmap, 0, 0); bitmap.close();
    return { objects, pixels: Array.from(ctx.getImageData(0, 0, 400, 200).data) };
  });
  expect(captured.objects).toHaveLength(1);
  expect(captured.objects[0]).toMatchObject({ kind: 'text', text: 'vr cm test\nSeconda riga ok estesa' });
  expect(captured.objects[0].x).toBeGreaterThanOrEqual(0);
  expect(captured.objects[0].y).toBeGreaterThanOrEqual(0);
  expect(captured.objects[0].x + captured.objects[0].width).toBeLessThanOrEqual(400);
  expect(captured.objects[0].y + captured.objects[0].height).toBeLessThanOrEqual(200);
  expect(captured.pixels).toEqual(livePixels);

  await blockAction(page, 'Modifica immagine 1');
  await expect(canvas).toHaveJSProperty('width', 400);
  const reopenedPixels = await canvas.evaluate((el: HTMLCanvasElement) => Array.from(el.getContext('2d')!.getImageData(0, 0, 400, 200).data));
  expect(reopenedPixels).toEqual(captured.pixels);
});

test('numbered badge tool (N) places max+1 badges without renumbering on delete, drags clamped to bounds, and edits numbers inline', async ({ page }) => {
  await page.getByRole('button', { name: 'Scegli archivio' }).click();
  await page.getByRole('button', { name: 'Nuova guida', exact: true }).click();
  await openMetadata(page);
  await page.getByLabel('Titolo guida', { exact: true }).fill('Badge numerati');
  await page.evaluate(() => {
    const source = document.createElement('canvas'); source.width = 400; source.height = 200;
    const ctx = source.getContext('2d')!; ctx.fillStyle = '#e8eef5'; ctx.fillRect(0, 0, 400, 200);
    return (window as any).__TAURI_INTERNALS__.invoke('test_image_source', { source: source.toDataURL() });
  });
  await insert(page, 'capture', 0, false);
  await page.getByRole('button', { name: 'Cattura monitor', exact: true }).click();
  await blockAction(page, 'Modifica immagine 1');
  const editor = page.getByRole('region', { name: 'Annotazioni immagine' });
  const canvas = editor.locator('canvas');
  await expect(canvas).toHaveJSProperty('width', 400);

  const clickCanvas = async (x: number, y: number) => {
    const box = (await canvas.boundingBox())!;
    await page.mouse.click(box.x + (x / 400) * box.width, box.y + (y / 200) * box.height);
  };
  const dblClickCanvas = async (x: number, y: number) => {
    const box = (await canvas.boundingBox())!;
    await page.mouse.dblclick(box.x + (x / 400) * box.width, box.y + (y / 200) * box.height);
  };

  await page.keyboard.press('n');
  await expect(editor.getByRole('button', { name: 'Badge (N)', exact: true })).toHaveAttribute('aria-pressed', 'true');

  await clickCanvas(60, 60);
  await clickCanvas(160, 60);
  await clickCanvas(260, 60);

  const renderedStats = await canvas.evaluate((el: HTMLCanvasElement) => {
    const data = el.getContext('2d')!.getImageData(0, 0, 400, 200).data;
    let redPixels = 0;
    let whitePixels = 0;
    for (let i = 0; i < data.length; i += 4) {
      if (data[i + 3] > 200 && data[i] > 200 && data[i + 1] < 60 && data[i + 2] < 60) redPixels++;
      if (data[i + 3] > 200 && data[i] > 240 && data[i + 1] > 240 && data[i + 2] > 240) whitePixels++;
    }
    return { redPixels, whitePixels };
  });
  expect(renderedStats.redPixels).toBeGreaterThan(200);
  expect(renderedStats.whitePixels).toBeGreaterThan(50);

  await clickCanvas(160, 60);
  await page.keyboard.press('Delete');

  await clickCanvas(340, 140);

  await dragCanvas(page, canvas, 400, 200, 60, 60, -80, -80);

  await dblClickCanvas(260, 60);
  const badgeInput = editor.getByLabel('Numero badge', { exact: true });
  await expect(badgeInput).toBeVisible();
  await badgeInput.fill('0');
  await badgeInput.press('Enter');
  await expect(badgeInput).toBeVisible();
  await expect(editor.getByTestId('badge-number-editor').getByRole('alert')).toBeVisible();

  await badgeInput.fill('v');
  await expect(editor.getByRole('button', { name: 'Badge (N)', exact: true })).toHaveAttribute('aria-pressed', 'true');
  await badgeInput.fill('9');
  await badgeInput.press('Enter');
  await expect(badgeInput).toHaveCount(0);

  await clickCanvas(160, 140);

  await editor.getByRole('button', { name: 'Applica immagine', exact: true }).click();
  await expect(editor).not.toBeVisible();
  await expect(page.getByRole('button', { name: 'Elenco progetti', exact: true })).toBeEnabled();

  const saved = await page.evaluate(async () => {
    const invoke = (window as any).__TAURI_INTERNALS__.invoke;
    const objects = await invoke('test_image_objects');
    const edit = JSON.parse(sessionStorage.getItem('mock-projects')!).projects[0][1].steps[0].blocks[0].edit;
    return { objects, edit };
  });
  expect(saved.objects).toEqual(saved.edit.objects);
  expect(saved.edit.objects.map((o: any) => ({ kind: o.kind, number: o.number }))).toEqual([
    { kind: 'badge', number: 1 },
    { kind: 'badge', number: 9 },
    { kind: 'badge', number: 4 },
    { kind: 'badge', number: 10 },
  ]);
  expect(saved.edit.objects[0].x).toBe(0);
  expect(saved.edit.objects[0].y).toBe(0);
  for (const obj of saved.edit.objects) {
    expect(obj.x).toBeGreaterThanOrEqual(0);
    expect(obj.y).toBeGreaterThanOrEqual(0);
    expect(obj.x + obj.width).toBeLessThanOrEqual(400);
    expect(obj.y + obj.height).toBeLessThanOrEqual(200);
  }

  await blockAction(page, 'Modifica immagine 1');
  await expect(canvas).toHaveJSProperty('width', 400);
  await editor.getByRole('button', { name: 'Annulla modifica immagine', exact: true }).click();
  await expect(editor).not.toBeVisible();
});

test('image editor undo/redo (Ctrl+Z/Y and toolbar) and Ctrl+D duplication cover all annotations, crop, masks, atomic drags, and inline shortcut isolation', async ({ page }) => {
  await page.getByRole('button', { name: 'Scegli archivio' }).click();
  await page.getByRole('button', { name: 'Nuova guida', exact: true }).click();
  await openMetadata(page);
  await page.getByLabel('Titolo guida', { exact: true }).fill('Cronologia e duplicazione');
  await page.evaluate(() => {
    const source = document.createElement('canvas'); source.width = 400; source.height = 200;
    const ctx = source.getContext('2d')!; ctx.fillStyle = '#e8eef5'; ctx.fillRect(0, 0, 400, 200);
    return (window as any).__TAURI_INTERNALS__.invoke('test_image_source', { source: source.toDataURL() });
  });
  await insert(page, 'capture', 0, false);
  await page.getByRole('button', { name: 'Cattura monitor', exact: true }).click();
  await blockAction(page, 'Modifica immagine 1');
  const editor = page.getByRole('region', { name: 'Annotazioni immagine' });
  const canvas = editor.locator('canvas');
  await expect(canvas).toHaveJSProperty('width', 400);

  const undoBtn = editor.getByRole('button', { name: 'Annulla (Ctrl+Z)', exact: true });
  const redoBtn = editor.getByRole('button', { name: 'Ripeti (Ctrl+Y)', exact: true });
  await expect(undoBtn).toBeDisabled();
  await expect(redoBtn).toBeDisabled();

  await page.keyboard.press('c');
  await expect(editor.getByRole('button', { name: 'Ritaglia (C)', exact: true })).toHaveAttribute('aria-pressed', 'true');
  await expect(undoBtn).toBeDisabled();
  await expect(editor.getByTestId('crop-frame')).toHaveCount(0);
  await expect(editor.locator('[data-crop-handle="se"]')).toBeVisible();
  await page.keyboard.press('v');
  await expect(undoBtn).toBeDisabled();

  const clickCanvas = async (x: number, y: number) => {
    const box = (await canvas.boundingBox())!;
    await page.mouse.click(box.x + (x / 400) * box.width, box.y + (y / 200) * box.height);
  };
  const dblClickCanvas = async (x: number, y: number) => {
    const box = (await canvas.boundingBox())!;
    await page.mouse.dblclick(box.x + (x / 400) * box.width, box.y + (y / 200) * box.height);
  };

  await page.keyboard.press('r');
  await dragCanvas(page, canvas, 400, 200, 20, 20, 90, 60);
  await expect(undoBtn).toBeEnabled();
  await expect(redoBtn).toBeDisabled();
  await expect(editor.getByTestId('selection-box')).toBeVisible();

  await page.keyboard.press('Control+z');
  await expect(undoBtn).toBeDisabled();
  await expect(redoBtn).toBeEnabled();
  await expect(editor.getByTestId('selection-box')).toHaveCount(0);
  await expect(editor.getByRole('button', { name: 'Elimina selezione', exact: true })).toHaveCount(0);

  await redoBtn.click();
  await expect(undoBtn).toBeEnabled();
  await expect(redoBtn).toBeDisabled();

  await clickCanvas(35, 20);
  const boxBeforeMove = (await editor.getByTestId('selection-box').boundingBox())!;
  await dragCanvas(page, canvas, 400, 200, 35, 20, 105, 60);
  const boxAfterMove = (await editor.getByTestId('selection-box').boundingBox())!;
  expect(boxAfterMove.x).toBeGreaterThan(boxBeforeMove.x + 20);
  await clickCanvas(105, 60);
  await undoBtn.click();
  const boxAfterSingleUndo = (await editor.getByTestId('selection-box').boundingBox())!;
  expect(Math.abs(boxAfterSingleUndo.x - boxBeforeMove.x)).toBeLessThan(3);
  await page.keyboard.press('Control+y');
  const boxAfterRedoMove = (await editor.getByTestId('selection-box').boundingBox())!;
  expect(Math.abs(boxAfterRedoMove.x - boxAfterMove.x)).toBeLessThan(3);

  await page.keyboard.press('Control+d');
  await expect(editor.locator('footer')).toContainText('Annotazioni: 2');

  await page.keyboard.press('a');
  await dragCanvas(page, canvas, 400, 200, 40, 130, 130, 170);
  await page.keyboard.press('Control+d');
  await expect(editor.locator('footer')).toContainText('Annotazioni: 4');

  await page.keyboard.press('t');
  await clickCanvas(210, 30);
  const textEditor = editor.getByTestId('inline-text-editor');
  await expect(textEditor).toBeVisible();
  await textEditor.fill('Nota');
  await textEditor.press('Control+d');
  await textEditor.press('Control+z');
  await expect(editor.locator('footer')).toContainText('Annotazioni: 4');
  await textEditor.fill('Etichetta');
  await textEditor.press('Control+Enter');
  await expect(editor.locator('footer')).toContainText('Annotazioni: 5');
  await page.keyboard.press('Control+d');
  await expect(editor.locator('footer')).toContainText('Annotazioni: 6');

  await page.keyboard.press('n');
  await clickCanvas(355, 45);
  await dblClickCanvas(355, 45);
  const badgeInput = editor.getByLabel('Numero badge', { exact: true });
  await expect(badgeInput).toBeVisible();
  await badgeInput.fill('3');
  await badgeInput.press('Control+d');
  await badgeInput.press('Control+z');
  await expect(editor.locator('footer')).toContainText('Annotazioni: 7');
  await badgeInput.fill('3');
  await badgeInput.press('Enter');
  await expect(badgeInput).toHaveCount(0);
  await page.keyboard.press('Control+d');
  await expect(editor.locator('footer')).toContainText('Annotazioni: 8');

  await page.keyboard.press('m');
  await dragCanvas(page, canvas, 400, 200, 330, 150, 398, 198);
  await expect(editor.locator('footer')).toContainText('Oscuramenti: 1');
  await page.keyboard.press('Control+d');
  await expect(editor.locator('footer')).toContainText('Oscuramenti: 2');

  await page.keyboard.press('c');
  const cropSe = editor.locator('[data-crop-handle="se"]');
  const cropSeBox = (await cropSe.boundingBox())!;
  const cropCanvasBox = (await canvas.boundingBox())!;
  await page.mouse.move(cropSeBox.x + cropSeBox.width / 2, cropSeBox.y + cropSeBox.height / 2);
  await page.mouse.down();
  await page.mouse.move(cropCanvasBox.x + cropCanvasBox.width * 0.85, cropCanvasBox.y + cropCanvasBox.height * 0.85, { steps: 4 });
  await page.mouse.up();
  await expect(editor.getByTestId('crop-frame')).toBeVisible();
  await page.keyboard.press('Control+z');
  await expect(editor.getByTestId('crop-frame')).toHaveCount(0);
  await page.keyboard.press('Control+y');
  await expect(editor.getByTestId('crop-frame')).toBeVisible();
  await editor.getByRole('button', { name: 'Rimuovi ritaglio', exact: true }).click();
  await expect(editor.getByTestId('crop-frame')).toHaveCount(0);
  await page.keyboard.press('Control+z');
  await expect(editor.getByTestId('crop-frame')).toBeVisible();

  await editor.getByRole('button', { name: 'Applica immagine', exact: true }).click();
  await expect(editor).not.toBeVisible();
  await expect(page.getByRole('button', { name: 'Elenco progetti', exact: true })).toBeEnabled();

  const saved = await page.evaluate(async () => {
    const invoke = (window as any).__TAURI_INTERNALS__.invoke;
    const objects = await invoke('test_image_objects');
    const edit = JSON.parse(sessionStorage.getItem('mock-projects')!).projects[0][1].steps[0].blocks[0].edit;
    return { objects, edit };
  });

  expect(saved.objects).toEqual(saved.edit.objects);
  expect(saved.edit.objects.filter((o: any) => o.kind === 'rectangle')).toHaveLength(2);
  expect(saved.edit.objects.filter((o: any) => o.kind === 'arrow')).toHaveLength(2);
  expect(saved.edit.objects.filter((o: any) => o.kind === 'text').map((o: any) => o.text)).toEqual(['Etichetta', 'Etichetta']);
  expect(saved.edit.objects.filter((o: any) => o.kind === 'badge').map((o: any) => o.number)).toEqual([3, 4]);
  expect(saved.edit.masks).toHaveLength(2);
  expect(saved.edit.masks[1]).not.toEqual(saved.edit.masks[0]);
  expect(saved.edit.crop).not.toBeNull();

  for (const rect of [...saved.edit.objects, ...saved.edit.masks, saved.edit.crop]) {
    expect(rect.x).toBeGreaterThanOrEqual(0);
    expect(rect.y).toBeGreaterThanOrEqual(0);
    expect(rect.x + rect.width).toBeLessThanOrEqual(400);
    expect(rect.y + rect.height).toBeLessThanOrEqual(200);
  }
});

test('record from chosen block, pause resume finish automatically returns a player with trim undo and reopen', async ({ page }) => {
  await page.getByRole('button', { name: 'Scegli archivio' }).click();
  await page.getByRole('button', { name: 'Nuova guida', exact: true }).click();
  await openMetadata(page);
  await page.getByLabel('Titolo guida', { exact: true }).fill('Registrata');
  const source = `data:video/mp4;base64,${(await readFile(resolve('fixtures/sample/risorse/esempio.mp4'))).toString('base64')}`;
  await page.evaluate(source => (window as any).__TAURI_INTERNALS__.invoke('test_recording_source', { source }), source);
  await page.getByRole('textbox', { name: 'Azione testuale 1', exact: true }).fill('Contenuto precedente'); await insert(page, 'record', 0, true);
  const dialog = page.getByRole('dialog', { name: 'Registra video nel passaggio' });
  await dialog.getByRole('combobox', { name: 'Monitor', exact: true }).selectOption('2');
  await dialog.getByLabel('Registra soltanto un’area', { exact: true }).check();
  await expect(dialog.getByRole('status').filter({ hasText: 'Area: 452×302 px' })).toBeVisible();
  await dialog.getByLabel('Microfono (facoltativo; niente audio di sistema)', { exact: true }).check();
  await dialog.getByRole('button', { name: 'Avvia registrazione', exact: true }).click();
  await expect(dialog.getByRole('status').filter({ hasText: /^Registrazione/ })).toBeVisible();
  await expect(page.getByLabel('Titolo guida', { exact: true })).toBeDisabled();
  await dialog.getByRole('button', { name: 'Pausa', exact: true }).click();
  await expect(dialog.getByRole('status').filter({ hasText: /^In pausa/ })).toBeVisible();
  await dialog.getByRole('button', { name: 'Riprendi', exact: true }).click();
  await dialog.getByRole('button', { name: 'Termina e salva', exact: true }).click();
  await expect(dialog).not.toBeVisible();
  await expect(await mediaField(page, 'Descrizione video 2')).toBeVisible();
  const player = page.locator('article[aria-label="Blocco 2"] video');
  await expect(player).toBeVisible();
  await expect.poll(() => player.evaluate((node: HTMLVideoElement) => node.readyState)).toBeGreaterThanOrEqual(1);
  await page.getByRole('button', { name: 'Annulla', exact: true }).click();
  await expect(page.getByLabel('Descrizione video 2', { exact: true })).not.toBeVisible();
  await page.getByRole('button', { name: 'Ripristina', exact: true }).click();
  await expect(await mediaField(page, 'Descrizione video 2')).toBeVisible();
  await expect(page.getByRole('button', { name: 'Elenco progetti', exact: true })).toBeEnabled();
  await page.getByRole('button', { name: 'Elenco progetti', exact: true }).click();
  await page.getByRole('button', { name: 'Registrata', exact: true }).click();
  await expect(await mediaField(page, 'Descrizione video 2')).toBeVisible();
  await page.getByLabel('Inizio video (secondi)', { exact: true }).fill('0.5');
  await page.getByLabel('Fine video (secondi)', { exact: true }).fill('1.5');
  await page.getByRole('button', { name: 'Applica taglio', exact: true }).click();
  await expect(page.getByText('Intervallo selezionato: 0.5–1.5 secondi', { exact: true })).toBeVisible();
  await page.getByRole('button', { name: 'Annulla', exact: true }).click();
  await selectBlock(page, 2);
  await expect(page.getByText('Intervallo selezionato: 0–2 secondi', { exact: true })).toBeVisible();
});

test('failed recording association keeps file and immutable target reachable after close and reload', async ({ page }) => {
  await page.getByRole('button', { name: 'Scegli archivio' }).click();
  await page.getByRole('button', { name: 'Nuova guida', exact: true }).click();
  await openMetadata(page);
  await page.getByLabel('Titolo guida', { exact: true }).fill('Recuperabile');
  await page.getByRole('textbox', { name: 'Azione testuale 1', exact: true }).fill('Contenuto precedente'); await insert(page, 'record', 0, true);
  const dialog = page.getByRole('dialog', { name: 'Registra video nel passaggio' });
  await dialog.getByRole('button', { name: 'Avvia registrazione', exact: true }).click();
  await page.evaluate(() => (window as any).__TAURI_INTERNALS__.invoke('test_recording', { outcome: 'stale' }));
  await dialog.getByRole('button', { name: 'Termina e salva', exact: true }).click();
  await expect(dialog.getByRole('alert')).toContainText('File conservato');
  await dialog.getByRole('button', { name: 'Torna al progetto', exact: true }).click();
  await page.reload();
  const recovery = page.locator('details[aria-label="Recupero registrazioni"]');
  await expect(recovery).not.toHaveAttribute('open', '');
  await expect(recovery.getByRole('button', { name: 'Elimina recupero sessione-1' })).not.toBeVisible();
  await recovery.locator('summary').click();
  await expect(recovery).toContainText('C:\\Recupero\\sessione-1\\registrazione.mp4');
  await expect(recovery).toContainText('guida-1 · primo');
  await recovery.getByRole('button', { name: 'Riprova associazione sessione-1', exact: true }).click();
  await expect(page.getByRole('alert')).toContainText('Destinazione originaria modificata');
  await recovery.getByRole('button', { name: 'Taglia e associa sessione-1', exact: true }).click();
  await expect(page.getByRole('alert')).toContainText('Indicare inizio e fine validi');
  await recovery.getByLabel('Inizio recupero sessione-1 (secondi)', { exact: true }).fill('0.5');
  await recovery.getByLabel('Fine recupero sessione-1 (secondi)', { exact: true }).fill('1.5');
  await recovery.getByRole('button', { name: 'Taglia e associa sessione-1', exact: true }).click();
  await expect(page.getByRole('alert')).toContainText('Destinazione originaria modificata');
  await expect(recovery).toContainText('Il filmato integrale resta privato fuori dal progetto');
  await expect(page.getByLabel('Descrizione video 2', { exact: true })).not.toBeVisible();
  page.once('dialog', dialog => dialog.dismiss());
  await recovery.getByRole('button', { name: 'Elimina recupero sessione-1' }).click();
  await expect(recovery).toBeVisible();
  page.once('dialog', dialog => dialog.accept());
  await recovery.getByRole('button', { name: 'Elimina recupero sessione-1' }).click();
  await expect(recovery).toHaveCount(0);
  await page.reload();
  await expect(recovery).toHaveCount(0);
  await expect(page.getByLabel('Titolo guida', { exact: true })).toHaveValue('Recuperabile');
});

test('cancel finalizes without insertion, blocks close while finalizing and preserves a durable recovery path', async ({ page }) => {
  await page.getByRole('button', { name: 'Scegli archivio' }).click();
  await page.getByRole('button', { name: 'Nuova guida', exact: true }).click();
  await page.getByRole('textbox', { name: 'Azione testuale 1', exact: true }).fill('Contenuto precedente'); await insert(page, 'record', 0, true);
  const dialog = page.getByRole('dialog', { name: 'Registra video nel passaggio' });
  await dialog.getByRole('button', { name: 'Avvia registrazione', exact: true }).click();
  await page.evaluate(() => (window as any).__TAURI_INTERNALS__.invoke('test_recording', { hold: true }));
  await dialog.getByRole('button', { name: 'Annulla registrazione — conserva file', exact: true }).click();
  await expect(dialog.getByText(/attendere finalizzazione e associazione/)).toBeVisible();
  expect(await page.evaluate(() => (window as any).__TAURI_INTERNALS__.invoke('test_can_close'))).toBe(false);
  await page.keyboard.press('Escape');
  await expect(dialog).toBeVisible();
  await page.evaluate(() => (window as any).__TAURI_INTERNALS__.invoke('test_release_recording'));
  await expect(dialog.getByRole('status').filter({ hasText: /^Annullata/ })).toBeVisible();
  await dialog.getByRole('button', { name: 'Torna al progetto', exact: true }).click();
  await expect(page.getByLabel('Descrizione video 2', { exact: true })).not.toBeVisible();
  const recovery = page.locator('details[aria-label="Recupero registrazioni"]');
  await expect(recovery).toContainText('registrazione.mp4');
  await page.reload();
  await expect(recovery).toContainText('registrazione.mp4');
  await expect(recovery).not.toHaveAttribute('open', '');
});

test('focusing and blurring a text block keeps vertical block positions stable', async ({ page }) => {
  await page.getByRole('button', { name: 'Scegli archivio', exact: true }).click();
  await page.getByRole('button', { name: 'Nuova guida', exact: true }).click();
  const first = page.getByRole('textbox', { name: 'Azione testuale 1', exact: true });
  await first.fill('Primo blocco');
  await separateText(page, 'Secondo blocco');
  const block1 = page.getByRole('group', { name: 'Blocco 1', exact: true });
  const block2 = page.getByRole('group', { name: 'Blocco 2', exact: true });

  await page.getByLabel('Titolo passaggio', { exact: true }).focus();
  await expect(page.getByRole('button', { name: 'Elimina blocco 1', exact: true })).not.toBeVisible();
  const initialTop1 = await topInSurface(block1);
  const initialTop2 = await topInSurface(block2);

  await first.focus();
  await expect(page.getByRole('button', { name: 'Elimina blocco 1', exact: true })).toBeVisible();
  expect(await topInSurface(block1)).toBeCloseTo(initialTop1, 0);
  expect(await topInSurface(block2)).toBeCloseTo(initialTop2, 0);

  await page.getByLabel('Titolo passaggio', { exact: true }).focus();
  await expect(page.getByRole('button', { name: 'Elimina blocco 1', exact: true })).not.toBeVisible();
  expect(await topInSurface(block1)).toBeCloseTo(initialTop1, 0);
  expect(await topInSurface(block2)).toBeCloseTo(initialTop2, 0);
});

test('activating and deactivating image and video controls does not shift subsequent blocks', async ({ page }) => {
  await page.getByRole('button', { name: 'Scegli archivio', exact: true }).click();
  await page.getByRole('button', { name: 'Nuova guida', exact: true }).click();

  const first = page.getByRole('textbox', { name: 'Azione testuale 1', exact: true });
  await first.fill('Prima\n\nDopo');
  await expect(page.getByRole('button', { name: 'Elenco progetti', exact: true })).toBeEnabled();
  await first.locator('p').nth(1).click();
  await first.pressSequentially('/capture');
  await page.getByRole('listbox', { name: 'Inserisci contenuto', exact: true }).getByRole('option', { name: 'Cattura schermata', exact: true }).click();
  await page.getByRole('dialog', { name: 'Cattura immagine', exact: true }).getByRole('button', { name: 'Cattura monitor', exact: true }).click();
  await expect(page.getByRole('dialog', { name: 'Cattura immagine', exact: true })).not.toBeVisible();

  const imageBlock = page.getByRole('group', { name: 'Blocco 2', exact: true });
  const afterImage = page.getByRole('group', { name: 'Blocco 3', exact: true });
  await expect(imageBlock.locator('img.inline-image')).toBeVisible();
  await page.getByLabel('Titolo passaggio', { exact: true }).focus();
  await expect(page.getByLabel('Descrizione immagine 2', { exact: true })).not.toBeVisible();
  const afterImageTop = await topInSurface(afterImage);

  await imageBlock.getByRole('button', { name: 'Controlli immagine 2', exact: true }).focus();
  await expect(page.getByLabel('Descrizione immagine 2', { exact: true })).toBeVisible();
  expect(await topInSurface(afterImage)).toBeCloseTo(afterImageTop, 0);

  await page.getByLabel('Titolo passaggio', { exact: true }).focus();
  await expect(page.getByLabel('Descrizione immagine 2', { exact: true })).not.toBeVisible();
  expect(await topInSurface(afterImage)).toBeCloseTo(afterImageTop, 0);

  const third = page.getByRole('textbox', { name: 'Azione testuale 3', exact: true });
  await third.fill('Prima video\n\nDopo video');
  await third.locator('p').nth(1).click();
  await third.pressSequentially('/record');
  await page.getByRole('listbox', { name: 'Inserisci contenuto', exact: true }).getByRole('option').first().click();
  const recordDialog = page.getByRole('dialog', { name: 'Registra video nel passaggio', exact: true });
  await recordDialog.getByRole('button', { name: 'Avvia registrazione', exact: true }).click();
  await recordDialog.getByRole('button', { name: 'Termina e salva', exact: true }).click();
  await expect(recordDialog).not.toBeVisible();

  const videoBlock = page.getByRole('group', { name: 'Blocco 4', exact: true });
  const afterVideo = page.getByRole('group', { name: 'Blocco 5', exact: true });
  await page.getByLabel('Titolo passaggio', { exact: true }).focus();
  await expect(page.getByLabel('Descrizione video 4', { exact: true })).not.toBeVisible();
  const afterVideoTop = await topInSurface(afterVideo);

  await videoBlock.getByRole('button', { name: 'Controlli video 4', exact: true }).focus();
  await expect(page.getByLabel('Descrizione video 4', { exact: true })).toBeVisible();
  expect(await topInSurface(afterVideo)).toBeCloseTo(afterVideoTop, 0);

  await page.getByLabel('Titolo passaggio', { exact: true }).focus();
  await expect(page.getByLabel('Descrizione video 4', { exact: true })).not.toBeVisible();
  expect(await topInSurface(afterVideo)).toBeCloseTo(afterVideoTop, 0);
});

test('entering and leaving a table keeps surrounding text vertically stable', async ({ page }) => {
  await page.getByRole('button', { name: 'Scegli archivio', exact: true }).click();
  await page.getByRole('button', { name: 'Nuova guida', exact: true }).click();
  const editor = page.getByRole('textbox', { name: 'Azione testuale 1', exact: true });

  await editor.fill('Prima della tabella');
  await moveCaret(editor, 'ControlOrMeta+End');
  await editor.press('Enter');
  await editor.pressSequentially('/table');
  await editor.press('Enter');
  await expect(editor.getByRole('table')).toHaveCount(1);

  const beforeParagraph = editor.locator(':scope > p').first();
  const table = editor.getByRole('table');
  const afterParagraph = editor.locator(':scope > p').last();
  await afterParagraph.click();
  await page.keyboard.type('Dopo la tabella');
  await expect(page.getByRole('button', { name: 'Aggiungi riga', exact: true })).toHaveCount(0);

  const beforeTop = await topInSurface(beforeParagraph);
  const tableTop = await topInSurface(table);
  const afterTop = await topInSurface(afterParagraph);

  await editor.getByRole('cell').first().click();
  await expect(page.getByRole('button', { name: 'Aggiungi riga', exact: true })).toBeVisible();
  expect(await topInSurface(beforeParagraph)).toBeCloseTo(beforeTop, 0);
  expect(await topInSurface(table)).toBeCloseTo(tableTop, 0);
  expect(await topInSurface(afterParagraph)).toBeCloseTo(afterTop, 0);

  await afterParagraph.click();
  await expect(page.getByRole('button', { name: 'Aggiungi riga', exact: true })).toHaveCount(0);
  expect(await topInSurface(beforeParagraph)).toBeCloseTo(beforeTop, 0);
  expect(await topInSurface(table)).toBeCloseTo(tableTop, 0);
  expect(await topInSurface(afterParagraph)).toBeCloseTo(afterTop, 0);
});

test('published-to-draft transition and path problem notices do not shift the writing surface', async ({ page }) => {
  await publishable(page);
  await metadataDisclosure(page).locator('summary').click();
  await page.evaluate(() => window.scrollTo(0, 0));
  const surface = page.locator('.writing-surface');
  const documentTopOf = (locator: import('@playwright/test').Locator) => locator.evaluate(el => el.getBoundingClientRect().top + window.scrollY);

  const publishedNotice = page.getByText('Versione pubblicata: ogni modifica crea una bozza.', { exact: true });
  await expect(publishedNotice).toBeVisible();
  const initialSurfaceTop = await documentTopOf(surface);

  const editor = page.getByRole('textbox', { name: 'Azione testuale 1', exact: true });
  await editor.click();
  await page.keyboard.type(' aggiornata');
  await expect(publishedNotice).toHaveCount(0);
  expect(await documentTopOf(surface)).toBeCloseTo(initialSurfaceTop, 0);

  await insert(page, 'choice', 0, true);
  const pathNotice = page.getByRole('region', { name: 'Problemi dei percorsi', exact: true });
  await expect(pathNotice).toBeVisible();
  expect(await documentTopOf(surface)).toBeCloseTo(initialSurfaceTop, 0);

  const choice = page.getByRole('group', { name: 'Blocco 2', exact: true });
  await choice.getByLabel('Etichetta alternativa 1', { exact: true }).fill('Continua');
  await choice.getByLabel('Alternativa 1 — tipo destinazione', { exact: true }).selectOption('step');
  await choice.getByLabel('Alternativa 1 — destinazione', { exact: true }).selectOption({ label: 'Controlla' });
  await expect(pathNotice).toHaveCount(0);
  expect(await documentTopOf(surface)).toBeCloseTo(initialSurfaceTop, 0);
});

test('manual open and automatic resume unlock text editing while publication status and guides load in background', async ({ page }) => {
  await page.getByRole('button', { name: 'Scegli archivio', exact: true }).click();
  await page.getByRole('button', { name: 'Nuova guida', exact: true }).click();
  await openMetadata(page);
  await page.getByLabel('Titolo guida', { exact: true }).fill('Apertura rapida');
  await expect(page.getByRole('button', { name: 'Elenco progetti', exact: true })).toBeEnabled();
  await page.getByRole('button', { name: 'Elenco progetti', exact: true }).click();

  await page.evaluate(() => (window as any).__TAURI_INTERNALS__.invoke('test_pause_background', { status: true, guides: true }));
  await page.getByRole('button', { name: 'Apertura rapida', exact: true }).click();

  const editor = page.getByRole('textbox', { name: 'Azione testuale 1', exact: true });
  const publishButton = page.getByRole('button', { name: 'Pubblica', exact: true });
  const actions = page.locator('[aria-label="Azioni pubblicazione"]');

  await expect(editor).toBeVisible();
  await expect.poll(() => page.evaluate(() => (window as any).__TAURI_INTERNALS__.invoke('test_pending_background')))
    .toEqual({ status: ['guida-1'], guides: ['guida-1'] });
  await expect(publishButton).toBeDisabled();
  await expect(publishButton).toHaveText('Pubblica');
  await expect(actions).toHaveText(/^\s*Pubblica\s+Ritira guida\s+Pulisci versioni precedenti\s*$/);

  await editor.fill('Scritto subito');
  await expect(editor).toHaveText('Scritto subito');
  await expect(page.getByRole('button', { name: 'Elenco progetti', exact: true })).toBeEnabled();
  await expect(publishButton).toBeDisabled();

  await page.evaluate(() => (window as any).__TAURI_INTERNALS__.invoke('test_release_status'));
  await expect(publishButton).toBeEnabled();
  await page.evaluate(() => (window as any).__TAURI_INTERNALS__.invoke('test_release_guides'));

  await page.reload();
  await expect(editor).toHaveText('Scritto subito');
  await expect.poll(() => page.evaluate(() => (window as any).__TAURI_INTERNALS__.invoke('test_pending_background')))
    .toEqual({ status: ['guida-1'], guides: ['guida-1'] });
  await expect(publishButton).toBeDisabled();
  await expect(publishButton).toHaveText('Pubblica');
  await expect(actions).toHaveText(/^\s*Pubblica\s+Ritira guida\s+Pulisci versioni precedenti\s*$/);

  await editor.fill('Scritto alla ripresa');
  await expect(editor).toHaveText('Scritto alla ripresa');
  await expect(page.getByRole('button', { name: 'Elenco progetti', exact: true })).toBeEnabled();
  await expect(publishButton).toBeDisabled();

  await page.evaluate(() => (window as any).__TAURI_INTERNALS__.invoke('test_release_status'));
  await expect(publishButton).toBeEnabled();
  await page.evaluate(() => (window as any).__TAURI_INTERNALS__.invoke('test_release_guides'));
  await page.evaluate(() => (window as any).__TAURI_INTERNALS__.invoke('test_pause_background', { status: false, guides: false }));
});

test('recovery conflict keeps the editor blocked during background load until resolved', async ({ page }) => {
  await page.getByRole('button', { name: 'Scegli archivio', exact: true }).click();
  await page.getByRole('button', { name: 'Nuova guida', exact: true }).click();
  await page.getByRole('textbox', { name: 'Azione testuale 1', exact: true }).fill('Versione iniziale');
  await expect(page.getByRole('button', { name: 'Elenco progetti', exact: true })).toBeEnabled();

  await page.evaluate(async () => {
    const invoke = (window as any).__TAURI_INTERNALS__.invoke;
    await invoke('test_conflict');
    await invoke('test_pause_background', { status: true, guides: true });
  });
  await page.getByRole('textbox', { name: 'Azione testuale 1', exact: true }).fill('Modifica in conflitto');
  await expect(page.getByRole('heading', { name: 'Conflitto — salvataggi sospesi', exact: true })).toBeVisible();
  await expect(page.getByLabel('Titolo passaggio', { exact: true })).toBeDisabled();
  await expect(page.getByRole('textbox', { name: 'Azione testuale 1', exact: true })).toHaveAttribute('contenteditable', 'false');

  await page.getByRole('button', { name: 'Elenco — conserva recupero', exact: true }).click();
  await page.getByRole('button', { name: /Guida senza titolo/ }).click();
  await expect(page.getByRole('heading', { name: 'Conflitto — salvataggi sospesi', exact: true })).toBeVisible();
  await expect(page.getByLabel('Titolo passaggio', { exact: true })).toBeDisabled();
  await expect(page.getByRole('textbox', { name: 'Azione testuale 1', exact: true })).toHaveAttribute('contenteditable', 'false');
  await expect(page.getByRole('button', { name: 'Pubblica', exact: true })).toBeDisabled();

  await page.evaluate(() => (window as any).__TAURI_INTERNALS__.invoke('test_pause_background', { status: false, guides: false }));
  await page.getByRole('button', { name: 'Riapri versione archivio', exact: true }).click();
  await expect(page.getByLabel('Titolo passaggio', { exact: true })).toBeEnabled();
  await expect(page.getByRole('textbox', { name: 'Azione testuale 1', exact: true })).toHaveAttribute('contenteditable', 'true');
  await expect(page.getByRole('button', { name: 'Pubblica', exact: true })).toBeEnabled();
});

test('switching projects ignores stale background publication status and guide options responses', async ({ page }) => {
  await page.getByRole('button', { name: 'Scegli archivio', exact: true }).click();
  await page.getByRole('button', { name: 'Nuova guida', exact: true }).click();
  await openMetadata(page);
  await page.getByLabel('Titolo guida', { exact: true }).fill('Guida A');
  await expect(page.getByRole('button', { name: 'Elenco progetti', exact: true })).toBeEnabled();
  await page.getByRole('button', { name: 'Elenco progetti', exact: true }).click();

  await page.getByRole('button', { name: 'Nuova guida', exact: true }).click();
  await openMetadata(page);
  await page.getByLabel('Titolo guida', { exact: true }).fill('Guida B');
  await expect(page.getByRole('button', { name: 'Elenco progetti', exact: true })).toBeEnabled();
  await page.getByRole('button', { name: 'Elenco progetti', exact: true }).click();

  await page.evaluate(() => (window as any).__TAURI_INTERNALS__.invoke('test_pause_background', { status: true, guides: true }));
  await page.getByRole('button', { name: 'Guida A', exact: true }).click();
  await expect.poll(() => page.evaluate(() => (window as any).__TAURI_INTERNALS__.invoke('test_pending_background')))
    .toEqual({ status: ['guida-1'], guides: ['guida-1'] });

  await page.getByRole('button', { name: 'Elenco progetti', exact: true }).click();
  await page.getByRole('button', { name: 'Guida B', exact: true }).click();
  await expect.poll(() => page.evaluate(() => (window as any).__TAURI_INTERNALS__.invoke('test_pending_background')))
    .toEqual({ status: ['guida-1', 'guida-2'], guides: ['guida-1', 'guida-2'] });

  const publishButton = page.getByRole('button', { name: 'Pubblica', exact: true });
  await expect(publishButton).toBeDisabled();

  await page.evaluate(async () => {
    const invoke = (window as any).__TAURI_INTERNALS__.invoke;
    await invoke('test_release_status', {
      index: 0,
      status: { published: true, previous_versions: false, error: null, path: 'C:\\Archivio\\pubblicato\\guida-1', withdrawn: false },
    });
    await invoke('test_release_guides', {
      index: 0,
      guides: [{ id: 'obsoleta', title: 'Guida obsoleta' }],
    });
  });

  await expect(publishButton).toBeDisabled();
  await expect(page.getByText('Versione pubblicata: ogni modifica crea una bozza.', { exact: true })).toHaveCount(0);
  await expect(page.getByRole('alert')).toHaveCount(0);

  await page.evaluate(async () => {
    const invoke = (window as any).__TAURI_INTERNALS__.invoke;
    await invoke('test_release_status', {
      index: 0,
      status: { published: false, previous_versions: false, error: null, path: null, withdrawn: null },
    });
    await invoke('test_release_guides', {
      index: 0,
      guides: [{ id: 'corrente', title: 'Destinazione corrente' }],
    });
  });

  await expect(publishButton).toBeEnabled();
  await expect(page.getByText('Versione pubblicata: ogni modifica crea una bozza.', { exact: true })).toHaveCount(0);
  await errorPath(page, 'guide');
  const destination = page.getByLabel('Percorso di errore — destinazione', { exact: true });
  await expect(destination).toContainText('Destinazione corrente');
  await expect(destination).not.toContainText('Guida obsoleta');
  await page.evaluate(() => (window as any).__TAURI_INTERNALS__.invoke('test_pause_background', { status: false, guides: false }));
});

test('inline images of the active step load independently of full guide preview completion', async ({ page }) => {
  await page.getByRole('button', { name: 'Scegli archivio', exact: true }).click();
  await page.getByRole('button', { name: 'Nuova guida', exact: true }).click();
  await page.evaluate(() => (window as any).__TAURI_INTERNALS__.invoke('test_hold_preview', { hold: true }));

  const pngBytes = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNk+A8AAQUBAScY42YAAAAASUVORK5CYII=', 'base64');
  await insert(page, 'image', 0, true);
  await page.locator('input[type="file"][accept*="image/png"]').setInputFiles({
    name: 'schermata.png',
    mimeType: 'image/png',
    buffer: pngBytes,
  });

  const inlineImage = page.locator('.writing-surface img.inline-image');
  await expect(inlineImage).toBeVisible();
  const initialSrc = await inlineImage.getAttribute('src');
  expect(initialSrc).toMatch(/^blob:/);

  await expect(page.getByRole('button', { name: 'Elenco progetti', exact: true })).toBeEnabled();
  await blockAction(page, 'Modifica immagine 1');
  const dialog = page.getByRole('dialog', { name: 'Modifica immagine', exact: true });
  await expect(dialog).toBeVisible();
  await dialog.getByRole('button', { name: 'Ritaglia (C)', exact: true }).click();
  await dialog.getByRole('button', { name: 'Applica immagine', exact: true }).click();
  await expect(dialog).not.toBeVisible();
  await expect(inlineImage).not.toHaveAttribute('src', initialSrc!);

  await page.evaluate(() => (window as any).__TAURI_INTERNALS__.invoke('test_release_preview'));
  await expect(page.getByRole('alert')).toHaveCount(0);
});

test('reopening local version during pending background guides re-fetches guides and refreshes inline images', async ({ page }) => {
  await page.getByRole('button', { name: 'Scegli archivio', exact: true }).click();
  await page.getByRole('button', { name: 'Nuova guida', exact: true }).click();
  const editor = page.getByRole('textbox', { name: 'Azione testuale 1', exact: true });
  await editor.fill('Prima immagine');
  await insert(page, 'capture', 0, true);
  await page.getByRole('dialog', { name: 'Cattura immagine', exact: true }).getByRole('button', { name: 'Cattura monitor', exact: true }).click();
  await expect(page.getByRole('dialog', { name: 'Cattura immagine', exact: true })).not.toBeVisible();
  const inlineImage = page.locator('.writing-surface img.inline-image');
  await expect(inlineImage).toBeVisible();
  const initialSrc = await inlineImage.getAttribute('src');
  await expect(page.getByRole('button', { name: 'Elenco progetti', exact: true })).toBeEnabled();

  await page.evaluate(async () => {
    const invoke = (window as any).__TAURI_INTERNALS__.invoke;
    await invoke('test_conflict');
    await invoke('test_pause_background', { status: true, guides: true });
  });
  await editor.fill('Modifica locale in conflitto');
  await expect(page.getByRole('heading', { name: 'Conflitto — salvataggi sospesi', exact: true })).toBeVisible();

  await page.getByRole('button', { name: 'Elenco — conserva recupero', exact: true }).click();
  await page.getByRole('button', { name: /Guida senza titolo/ }).click();
  await expect(page.getByRole('heading', { name: 'Conflitto — salvataggi sospesi', exact: true })).toBeVisible();
  await expect.poll(() => page.evaluate(() => (window as any).__TAURI_INTERNALS__.invoke('test_pending_background')))
    .toEqual({ status: ['guida-1'], guides: ['guida-1'] });

  const updatedPng = 'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==';
  await page.evaluate(async source => {
    const invoke = (window as any).__TAURI_INTERNALS__.invoke;
    await invoke('test_image_source', { source });
    await invoke('test_pause_background', { status: false, guides: false });
  }, updatedPng);

  await page.getByRole('button', { name: 'Riapri versione locale', exact: true }).click();
  await expect(page.getByLabel('Titolo passaggio', { exact: true })).toBeEnabled();
  await expect(inlineImage).not.toHaveAttribute('src', initialSrc!);
  const refreshedSrc = await inlineImage.getAttribute('src');
  expect(refreshedSrc).toMatch(/^blob:/);

  await errorPath(page, 'guide');
  const destination = page.getByLabel('Percorso di errore — destinazione', { exact: true });
  await expect(destination).toContainText('Soccorso pubblicato');

  const thirdPng = 'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAIAAACQd1PeAAAADElEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==';
  await page.evaluate(source => (window as any).__TAURI_INTERNALS__.invoke('test_image_source', { source }), thirdPng);
  await expect(page.getByRole('button', { name: 'Elenco progetti', exact: true })).toBeEnabled();
  await blockAction(page, 'Cattura per immagine 2');
  await page.getByRole('dialog', { name: 'Cattura immagine', exact: true }).getByRole('button', { name: 'Cattura monitor', exact: true }).click();
  await expect(page.getByRole('dialog', { name: 'Cattura immagine', exact: true })).not.toBeVisible();
  await expect(inlineImage).not.toHaveAttribute('src', refreshedSrc!);
  expect(await inlineImage.getAttribute('src')).toMatch(/^blob:/);
});

test('live preview updates preserve main window and same-step preview scroll, and step selection scrolls only inside preview', async ({ page }) => {
  await page.setViewportSize({ width: 1280, height: 600 });
  await page.getByRole('button', { name: 'Scegli archivio' }).click();
  await page.getByRole('button', { name: 'Nuova guida', exact: true }).click();
  await openMetadata(page);
  await page.getByLabel('Titolo passaggio', { exact: true }).fill('Primo');
  const firstEditor = page.getByRole('textbox', { name: 'Azione testuale 1', exact: true });
  await firstEditor.fill(Array(80).fill('Contenuto lungo del primo passaggio').join('\n'));
  await page.getByRole('button', { name: 'Aggiungi passaggio', exact: true }).click();
  await page.getByLabel('Titolo passaggio', { exact: true }).fill('Secondo');
  await page.getByRole('textbox', { name: 'Azione testuale 1', exact: true }).fill(Array(60).fill('Contenuto lungo del secondo passaggio').join('\n'));

  await page.getByRole('button', { name: 'Seleziona 1: Primo', exact: true }).click();
  const preview = page.frameLocator('iframe[title="Anteprima guida"]');
  await expect(preview.getByRole('heading', { name: 'Primo', exact: true })).toBeVisible();

  await firstEditor.locator('p').nth(15).click();
  const mainScrollBeforeTyping = await page.evaluate(() => window.scrollY);
  expect(mainScrollBeforeTyping).toBeGreaterThan(200);

  await page.locator('iframe[title="Anteprima guida"]').evaluate((f: HTMLIFrameElement) => f.contentWindow!.scrollTo(0, 420));
  await expect.poll(() => page.locator('iframe[title="Anteprima guida"]').evaluate((f: HTMLIFrameElement) => f.contentWindow!.scrollY)).toBeGreaterThanOrEqual(400);
  const previewScrollBeforeTyping = await page.locator('iframe[title="Anteprima guida"]').evaluate((f: HTMLIFrameElement) => f.contentWindow!.scrollY);

  await page.keyboard.type(' aggiornamento-live');
  await expect(preview.getByText('aggiornamento-live', { exact: false })).toBeVisible();

  expect(await page.evaluate(() => window.scrollY)).toBe(mainScrollBeforeTyping);
  const previewScrollAfterTyping = await page.locator('iframe[title="Anteprima guida"]').evaluate((f: HTMLIFrameElement) => f.contentWindow!.scrollY);
  expect(Math.abs(previewScrollAfterTyping - previewScrollBeforeTyping)).toBeLessThan(20);

  const secondStepButton = page.getByRole('button', { name: 'Seleziona 2: Secondo', exact: true });
  await secondStepButton.scrollIntoViewIfNeeded();
  const mainScrollBeforeStepChange = await page.evaluate(() => window.scrollY);
  expect(mainScrollBeforeStepChange).toBeGreaterThan(100);
  await secondStepButton.click();
  await expect.poll(() => page.locator('iframe[title="Anteprima guida"]').evaluate((f: HTMLIFrameElement) => f.contentWindow!.scrollY)).toBeGreaterThan(1000);
  await expect(preview.getByRole('heading', { name: 'Secondo', exact: true })).toBeInViewport();
  expect(await page.evaluate(() => window.scrollY)).toBe(mainScrollBeforeStepChange);
});

test('autosave does not trigger a redundant preview reload when project content is unchanged', async ({ page }) => {
  await page.getByRole('button', { name: 'Scegli archivio' }).click();
  await page.getByRole('button', { name: 'Nuova guida', exact: true }).click();
  const preview = page.frameLocator('iframe[title="Anteprima guida"]');
  await page.evaluate(() => (window as any).__TAURI_INTERNALS__.invoke('test_hold_save'));

  await page.getByRole('textbox', { name: 'Azione testuale 1', exact: true }).fill('Contenuto stabile');
  await expect(preview.getByText('Contenuto stabile', { exact: true })).toBeVisible();
  const callsBeforeAutosave = await page.evaluate(() => (window as any).__TAURI_INTERNALS__.invoke('test_preview_calls'));

  await page.evaluate(() => (window as any).__TAURI_INTERNALS__.invoke('test_release_save'));
  await expect(page.getByRole('button', { name: 'Elenco progetti', exact: true })).toBeEnabled();
  await page.waitForTimeout(250);

  const callsAfterAutosave = await page.evaluate(() => (window as any).__TAURI_INTERNALS__.invoke('test_preview_calls'));
  expect(callsAfterAutosave).toBe(callsBeforeAutosave);

  await page.getByRole('textbox', { name: 'Azione testuale 1', exact: true }).fill('Contenuto aggiornato');
  await expect(preview.getByText('Contenuto aggiornato', { exact: true })).toBeVisible();
  const callsAfterNextEdit = await page.evaluate(() => (window as any).__TAURI_INTERNALS__.invoke('test_preview_calls'));
  expect(callsAfterNextEdit).toBeGreaterThan(callsAfterAutosave);
});

test('keyboard navigation reaches media block controls without noninteractive article tabindex', async ({ page }) => {
  await page.getByRole('button', { name: 'Scegli archivio', exact: true }).click();
  await page.getByRole('button', { name: 'Nuova guida', exact: true }).click();

  const first = page.getByRole('textbox', { name: 'Azione testuale 1', exact: true });
  await first.fill('Prima\n\nDopo immagine');
  await expect(page.getByRole('button', { name: 'Elenco progetti', exact: true })).toBeEnabled();
  await first.locator('p').nth(1).click();
  await first.pressSequentially('/capture');
  await page.getByRole('listbox', { name: 'Inserisci contenuto', exact: true }).getByRole('option', { name: 'Cattura schermata', exact: true }).click();
  await page.getByRole('dialog', { name: 'Cattura immagine', exact: true }).getByRole('button', { name: 'Cattura monitor', exact: true }).click();
  await expect(page.getByRole('dialog', { name: 'Cattura immagine', exact: true })).not.toBeVisible();

  const third = page.getByRole('textbox', { name: 'Azione testuale 3', exact: true });
  await third.fill('Dopo immagine\n\nDopo video');
  await third.locator('p').nth(1).click();
  await third.pressSequentially('/record');
  await page.getByRole('listbox', { name: 'Inserisci contenuto', exact: true }).getByRole('option').first().click();
  const recordDialog = page.getByRole('dialog', { name: 'Registra video nel passaggio', exact: true });
  await recordDialog.getByRole('button', { name: 'Avvia registrazione', exact: true }).click();
  await recordDialog.getByRole('button', { name: 'Termina e salva', exact: true }).click();
  await expect(recordDialog).not.toBeVisible();

  await expect(page.locator('.writing-surface article[tabindex]')).toHaveCount(0);

  await page.getByLabel('Titolo passaggio', { exact: true }).focus();
  await expect(page.getByLabel('Descrizione immagine 2', { exact: true })).not.toBeVisible();
  await expect(page.getByLabel('Descrizione video 4', { exact: true })).not.toBeVisible();

  await first.click();
  await moveCaret(first, 'ControlOrMeta+End');
  await moveCaret(first, 'ArrowDown');
  await expect(page.getByLabel('Descrizione immagine 2', { exact: true })).toBeVisible();
  await expect(page.getByRole('button', { name: 'Modifica immagine 2', exact: true })).toBeVisible();
  await expect(page.getByRole('button', { name: 'Elimina blocco 2', exact: true })).toBeVisible();

  await page.getByLabel('Titolo passaggio', { exact: true }).focus();
  await expect(page.getByLabel('Descrizione immagine 2', { exact: true })).not.toBeVisible();

  await first.focus();
  await page.keyboard.press('Tab');
  await page.keyboard.press('Tab');
  await page.keyboard.press('Tab');
  await expect(page.getByRole('button', { name: 'Controlli immagine 2', exact: true })).toBeFocused();
  await expect(page.getByLabel('Descrizione immagine 2', { exact: true })).toBeVisible();

  await page.getByLabel('Titolo passaggio', { exact: true }).focus();
  await expect(page.getByLabel('Descrizione immagine 2', { exact: true })).not.toBeVisible();

  const fifth = page.getByRole('textbox', { name: 'Azione testuale 5', exact: true });
  await fifth.click();
  await moveCaret(fifth, 'ControlOrMeta+Home');
  await moveCaret(fifth, 'ArrowUp');
  await expect(page.getByRole('button', { name: 'Controlli video 4', exact: true })).toBeFocused();
  await expect(page.getByLabel('Descrizione video 4', { exact: true })).toBeVisible();
  await expect(page.getByRole('button', { name: 'Elimina blocco 4', exact: true })).toBeVisible();

  await page.getByLabel('Titolo passaggio', { exact: true }).focus();
  await expect(page.getByLabel('Descrizione video 4', { exact: true })).not.toBeVisible();
});

test('preview opens immediately without initial debounce, loads images progressively via binary blob URLs, and supports lightbox zoom', async ({ page }) => {
  await page.getByRole('button', { name: 'Scegli archivio', exact: true }).click();
  await page.getByRole('button', { name: 'Nuova guida', exact: true }).click();
  await expect.poll(() => page.evaluate(() => (window as any).__TAURI_INTERNALS__.invoke('test_preview_fired_before_debounce')))
    .toBe(true);

  await openMetadata(page);
  await page.getByLabel('Titolo guida', { exact: true }).fill('Guida progressiva');
  await page.getByLabel('Titolo passaggio', { exact: true }).fill('Passaggio iniziale');
  await page.getByRole('textbox', { name: 'Azione testuale 1', exact: true }).fill('Testo subito visibile');

  const pngBytes = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNk+A8AAQUBAScY42YAAAAASUVORK5CYII=', 'base64');
  await insert(page, 'image', 0, true);
  await page.locator('input[type="file"][accept*="image/png"]').setInputFiles({
    name: 'schermata.png',
    mimeType: 'image/png',
    buffer: pngBytes,
  });
  await (await mediaField(page, 'Descrizione immagine 2')).fill('Schermata principale');
  await expect(page.getByRole('button', { name: 'Elenco progetti', exact: true })).toBeEnabled();

  await page.getByRole('button', { name: 'Elenco progetti', exact: true }).click();
  await page.evaluate(() => (window as any).__TAURI_INTERNALS__.invoke('test_hold_preview_image', { hold: true }));
  await page.getByRole('button', { name: 'Guida progressiva', exact: true }).click();

  await expect.poll(() => page.evaluate(() => (window as any).__TAURI_INTERNALS__.invoke('test_preview_fired_before_debounce')))
    .toBe(true);

  const iframe = page.locator('iframe[title="Anteprima guida"]');
  const preview = page.frameLocator('iframe[title="Anteprima guida"]');
  await expect(preview.getByRole('heading', { name: 'Guida progressiva', exact: true })).toBeVisible();
  await expect(preview.getByText('Testo subito visibile', { exact: true })).toBeVisible();
  await expect(preview.getByText('Caricamento immagine…', { exact: true })).toBeVisible();
  expect(await iframe.getAttribute('srcdoc')).not.toContain('data:image/png');

  await page.evaluate(() => (window as any).__TAURI_INTERNALS__.invoke('test_release_preview_image'));

  const previewImg = preview.getByRole('img', { name: 'Schermata principale', exact: true });
  await expect(previewImg).toBeVisible();
  const blobSrc = await previewImg.getAttribute('src');
  expect(blobSrc).toMatch(/^blob:/);
  await expect.poll(() => previewImg.evaluate((el: HTMLImageElement) => el.naturalWidth)).toBe(1);

  await preview.locator('figure[data-preview-media="image"] a').click();
  const lightbox = page.getByRole('dialog', { name: 'Immagine ingrandita', exact: true });
  await expect(lightbox).toBeVisible();
  await expect(lightbox.getByRole('img', { name: 'Schermata principale', exact: true })).toHaveAttribute('src', blobSrc!);
  await lightbox.getByRole('button', { name: 'Chiudi', exact: true }).click();
  await expect(lightbox).not.toBeVisible();
});

test('preview isolates a broken image error to its single block while keeping the rest of the guide readable', async ({ page }) => {
  await page.getByRole('button', { name: 'Scegli archivio', exact: true }).click();
  await page.getByRole('button', { name: 'Nuova guida', exact: true }).click();
  await page.getByRole('textbox', { name: 'Azione testuale 1', exact: true }).fill('Testo leggibile della guida');

  const pngBytes = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNk+A8AAQUBAScY42YAAAAASUVORK5CYII=', 'base64');
  await insert(page, 'image', 0, true);
  await page.locator('input[type="file"][accept*="image/png"]').setInputFiles({
    name: 'prima.png',
    mimeType: 'image/png',
    buffer: pngBytes,
  });
  await (await mediaField(page, 'Descrizione immagine 2')).fill('Immagine valida');

  await page.evaluate(() => (window as any).__TAURI_INTERNALS__.invoke('test_preview_image_error', {
    path: 'risorse/importata-2.png',
    error: 'Riapplicare gli oggetti immagine: livello annotazioni obsoleto',
  }));
  await insert(page, 'image', 1, true);
  await page.locator('input[type="file"][accept*="image/png"]').setInputFiles({
    name: 'seconda.png',
    mimeType: 'image/png',
    buffer: pngBytes,
  });
  await (await mediaField(page, 'Descrizione immagine 3')).fill('Immagine corrotta');

  const preview = page.frameLocator('iframe[title="Anteprima guida"]');
  await expect(preview.getByText('Testo leggibile della guida', { exact: true })).toBeVisible();
  await expect(preview.getByRole('img', { name: 'Immagine valida', exact: true })).toBeVisible();
  const brokenFigure = preview.locator('figure[data-media-path="risorse/importata-2.png"]');
  await expect(brokenFigure.getByRole('alert')).toContainText('Riapplicare gli oggetti immagine');
  await expect(page.locator('aside[aria-label="Anteprima"] > p[role="alert"]')).toHaveCount(0);
});

test('preview opens immediately with video placeholder and loads video progressively via binary blob URL', async ({ page }) => {
  await page.getByRole('button', { name: 'Scegli archivio', exact: true }).click();
  await page.getByRole('button', { name: 'Nuova guida', exact: true }).click();

  await openMetadata(page);
  await page.getByLabel('Titolo guida', { exact: true }).fill('Guida con video');
  await page.getByLabel('Titolo passaggio', { exact: true }).fill('Passaggio video');
  await page.getByRole('textbox', { name: 'Azione testuale 1', exact: true }).fill('Istruzioni subito visibili');

  const mp4Bytes = Buffer.from([0, 0, 0, 16, 102, 116, 121, 112, 105, 115, 111, 109, 0, 0, 0, 0, 0, 0, 0, 8, 109, 111, 111, 118, 0, 0, 0, 8, 109, 100, 97, 116]);
  await insert(page, 'video', 0, true);
  await page.locator('input[type="file"][accept*="video/mp4"]').setInputFiles({
    name: 'dimostrazione.mp4',
    mimeType: 'video/mp4',
    buffer: mp4Bytes,
  });
  await (await mediaField(page, 'Descrizione video 2')).fill('Dimostrazione principale');
  await expect(page.getByRole('button', { name: 'Elenco progetti', exact: true })).toBeEnabled();

  await page.getByRole('button', { name: 'Elenco progetti', exact: true }).click();
  await page.evaluate(() => (window as any).__TAURI_INTERNALS__.invoke('test_hold_preview_video', { hold: true }));
  await page.getByRole('button', { name: 'Guida con video', exact: true }).click();

  const iframe = page.locator('iframe[title="Anteprima guida"]');
  const preview = page.frameLocator('iframe[title="Anteprima guida"]');
  await expect(preview.getByRole('heading', { name: 'Guida con video', exact: true })).toBeVisible();
  await expect(preview.getByText('Istruzioni subito visibili', { exact: true })).toBeVisible();
  await expect(preview.getByText('Caricamento video…', { exact: true })).toBeVisible();
  const srcdoc = await iframe.getAttribute('srcdoc');
  expect(srcdoc).not.toContain('data:video/mp4');
  expect(srcdoc).toContain('media-src blob:');

  await page.evaluate(() => (window as any).__TAURI_INTERNALS__.invoke('test_release_preview_video'));

  const previewVideo = preview.locator('figure[data-preview-media="video"] video');
  await expect(previewVideo).toBeVisible();
  await expect(previewVideo).toHaveAttribute('aria-label', 'Dimostrazione principale');
  await expect(previewVideo).toHaveAttribute('src', /^blob:/);
  const videoCalls = await page.evaluate(() => (window as any).__TAURI_INTERNALS__.invoke('test_preview_video_calls'));
  expect(videoCalls.length).toBeGreaterThan(0);
  expect(videoCalls.at(-1).block.path).toBe('risorse/video-1.mp4');
});

test('preview isolates a broken video error to its single block while keeping the rest of the guide readable', async ({ page }) => {
  await page.getByRole('button', { name: 'Scegli archivio', exact: true }).click();
  await page.getByRole('button', { name: 'Nuova guida', exact: true }).click();
  await page.getByRole('textbox', { name: 'Azione testuale 1', exact: true }).fill('Testo leggibile accanto al video');
  await expect(page.getByRole('button', { name: 'Elenco progetti', exact: true })).toBeEnabled();

  const mp4Bytes = Buffer.from([0, 0, 0, 16, 102, 116, 121, 112, 105, 115, 111, 109, 0, 0, 0, 0, 0, 0, 0, 8, 109, 111, 111, 118, 0, 0, 0, 8, 109, 100, 97, 116]);
  await insert(page, 'video', 0, true);
  await page.locator('input[type="file"][accept*="video/mp4"]').setInputFiles({
    name: 'primo.mp4',
    mimeType: 'video/mp4',
    buffer: mp4Bytes,
  });
  await (await mediaField(page, 'Descrizione video 2')).fill('Video valido');
  await expect(page.getByRole('button', { name: 'Elenco progetti', exact: true })).toBeEnabled();

  await page.evaluate(() => (window as any).__TAURI_INTERNALS__.invoke('test_preview_video_error', {
    path: 'risorse/video-2.mp4',
    error: 'Riapplicare il taglio video',
  }));
  await page.getByRole('button', { name: 'Aggiungi passaggio', exact: true }).click();
  await expect(page.getByRole('button', { name: 'Elenco progetti', exact: true })).toBeEnabled();
  await insert(page, 'video', 0, true);
  await page.locator('input[type="file"][accept*="video/mp4"]').setInputFiles({
    name: 'secondo.mp4',
    mimeType: 'video/mp4',
    buffer: mp4Bytes,
  });
  await (await mediaField(page, 'Descrizione video 1')).fill('Video con binding obsoleto');

  const preview = page.frameLocator('iframe[title="Anteprima guida"]');
  await expect(preview.getByText('Testo leggibile accanto al video', { exact: true })).toBeVisible();
  const validVideo = preview.locator('figure[data-media-path="risorse/video-1.mp4"] video');
  await expect(validVideo).toBeVisible();
  await expect(validVideo).toHaveAttribute('src', /^blob:/);
  const brokenFigure = preview.locator('figure[data-media-path="risorse/video-2.mp4"]');
  await expect(brokenFigure.getByRole('alert')).toContainText('Riapplicare il taglio video');
  await expect(page.locator('aside[aria-label="Anteprima"] > p[role="alert"]')).toHaveCount(0);
});

test('preview lazily loads media near the viewport on open, loads off-screen media on scroll or step selection, and avoids duplicate requests', async ({ page }) => {
  await page.setViewportSize({ width: 1280, height: 600 });
  await page.getByRole('button', { name: 'Scegli archivio', exact: true }).click();
  await page.getByRole('button', { name: 'Nuova guida', exact: true }).click();

  const pngBytes = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNk+A8AAQUBAScY42YAAAAASUVORK5CYII=', 'base64');
  const mp4Bytes = Buffer.from([0, 0, 0, 16, 102, 116, 121, 112, 105, 115, 111, 109, 0, 0, 0, 0, 0, 0, 0, 8, 109, 111, 111, 118, 0, 0, 0, 8, 109, 100, 97, 116]);

  await openMetadata(page);
  await page.getByLabel('Titolo guida', { exact: true }).fill('Guida lunga lazy');
  await page.getByLabel('Titolo passaggio', { exact: true }).fill('Primo visibile');
  await page.getByRole('textbox', { name: 'Azione testuale 1', exact: true }).fill('Introduzione breve');
  await insert(page, 'image', 0, true);
  await page.locator('input[type="file"][accept*="image/png"]').setInputFiles({
    name: 'visibile.png',
    mimeType: 'image/png',
    buffer: pngBytes,
  });
  await (await mediaField(page, 'Descrizione immagine 2')).fill('Immagine visibile');
  await insert(page, 'video', 1, true);
  await page.locator('input[type="file"][accept*="video/mp4"]').setInputFiles({
    name: 'visibile.mp4',
    mimeType: 'video/mp4',
    buffer: mp4Bytes,
  });
  await (await mediaField(page, 'Descrizione video 3')).fill('Video visibile');

  await page.getByRole('button', { name: 'Aggiungi passaggio', exact: true }).click();
  await page.getByLabel('Titolo passaggio', { exact: true }).fill('Secondo spaziatore');
  await page.getByRole('textbox', { name: 'Azione testuale 1', exact: true }).fill(Array(90).fill('Contenuto di separazione per spingere i media fuori schermo').join('\n'));

  await page.getByRole('button', { name: 'Aggiungi passaggio', exact: true }).click();
  await page.getByLabel('Titolo passaggio', { exact: true }).fill('Terzo lontano');
  await page.getByRole('textbox', { name: 'Azione testuale 1', exact: true }).fill('Passaggio lontano fuori viewport');
  await insert(page, 'image', 0, true);
  await page.locator('input[type="file"][accept*="image/png"]').setInputFiles({
    name: 'lontana.png',
    mimeType: 'image/png',
    buffer: pngBytes,
  });
  await (await mediaField(page, 'Descrizione immagine 2')).fill('Immagine lontana');
  await insert(page, 'video', 1, true);
  await page.locator('input[type="file"][accept*="video/mp4"]').setInputFiles({
    name: 'lontano.mp4',
    mimeType: 'video/mp4',
    buffer: mp4Bytes,
  });
  await (await mediaField(page, 'Descrizione video 3')).fill('Video lontano');
  await expect(page.getByRole('button', { name: 'Elenco progetti', exact: true })).toBeEnabled();

  await page.getByRole('button', { name: 'Elenco progetti', exact: true }).click();
  const imageCallsBeforeOpen = (await page.evaluate(() => (window as any).__TAURI_INTERNALS__.invoke('test_preview_image_calls'))).length;
  const videoCallsBeforeOpen = (await page.evaluate(() => (window as any).__TAURI_INTERNALS__.invoke('test_preview_video_calls'))).length;

  await page.getByRole('button', { name: 'Guida lunga lazy', exact: true }).click();
  const iframe = page.locator('iframe[title="Anteprima guida"]');
  const preview = page.frameLocator('iframe[title="Anteprima guida"]');

  await expect(preview.getByRole('img', { name: 'Immagine visibile', exact: true })).toBeVisible();
  await expect(preview.locator('figure[data-media-path="risorse/video-1.mp4"] video')).toBeVisible();
  await page.waitForTimeout(150);

  const imageCallsAfterOpen = (await page.evaluate(() => (window as any).__TAURI_INTERNALS__.invoke('test_preview_image_calls'))).slice(imageCallsBeforeOpen);
  const videoCallsAfterOpen = (await page.evaluate(() => (window as any).__TAURI_INTERNALS__.invoke('test_preview_video_calls'))).slice(videoCallsBeforeOpen);
  expect(imageCallsAfterOpen.some((call: any) => call.path === 'risorse/importata-1.png')).toBe(true);
  expect(imageCallsAfterOpen.some((call: any) => call.path === 'risorse/importata-2.png')).toBe(false);
  expect(videoCallsAfterOpen.map((call: any) => call.block.path)).toEqual(['risorse/video-1.mp4']);
  await expect(preview.locator('figure[data-media-path="risorse/importata-2.png"] .preview-media-slot')).toHaveText('Caricamento immagine…');
  await expect(preview.locator('figure[data-media-path="risorse/video-2.mp4"] .preview-media-slot')).toHaveText('Caricamento video…');

  await iframe.evaluate((el: HTMLIFrameElement) => {
    const win = el.contentWindow!;
    win.scrollTo(0, el.contentDocument!.documentElement.scrollHeight);
  });

  await expect(preview.getByRole('img', { name: 'Immagine lontana', exact: true })).toBeVisible();
  await expect(preview.locator('figure[data-media-path="risorse/video-2.mp4"] video')).toBeVisible();

  const imageCallsAfterScroll = (await page.evaluate(() => (window as any).__TAURI_INTERNALS__.invoke('test_preview_image_calls'))).slice(imageCallsBeforeOpen);
  const videoCallsAfterScroll = (await page.evaluate(() => (window as any).__TAURI_INTERNALS__.invoke('test_preview_video_calls'))).slice(videoCallsBeforeOpen);
  const farImageCount = imageCallsAfterScroll.filter((call: any) => call.path === 'risorse/importata-2.png').length;
  const farVideoCount = videoCallsAfterScroll.filter((call: any) => call.block.path === 'risorse/video-2.mp4').length;
  expect(farImageCount).toBe(1);
  expect(farVideoCount).toBe(1);

  await iframe.evaluate((el: HTMLIFrameElement) => el.contentWindow!.scrollTo(0, 0));
  await page.waitForTimeout(100);
  await iframe.evaluate((el: HTMLIFrameElement) => el.contentWindow!.scrollTo(0, el.contentDocument!.documentElement.scrollHeight));
  await page.waitForTimeout(100);

  const imageCallsAfterRepeatedScroll = (await page.evaluate(() => (window as any).__TAURI_INTERNALS__.invoke('test_preview_image_calls'))).slice(imageCallsBeforeOpen);
  const videoCallsAfterRepeatedScroll = (await page.evaluate(() => (window as any).__TAURI_INTERNALS__.invoke('test_preview_video_calls'))).slice(videoCallsBeforeOpen);
  expect(imageCallsAfterRepeatedScroll.filter((call: any) => call.path === 'risorse/importata-2.png').length).toBe(1);
  expect(videoCallsAfterRepeatedScroll.filter((call: any) => call.block.path === 'risorse/video-2.mp4').length).toBe(1);

  await page.getByRole('button', { name: 'Elenco progetti', exact: true }).click();
  const imageCallsBeforeSecondOpen = (await page.evaluate(() => (window as any).__TAURI_INTERNALS__.invoke('test_preview_image_calls'))).length;
  const videoCallsBeforeSecondOpen = (await page.evaluate(() => (window as any).__TAURI_INTERNALS__.invoke('test_preview_video_calls'))).length;

  await page.getByRole('button', { name: 'Guida lunga lazy', exact: true }).click();
  await expect(preview.getByRole('img', { name: 'Immagine visibile', exact: true })).toBeVisible();
  await page.waitForTimeout(150);

  const videoCallsBeforeStepSelect = (await page.evaluate(() => (window as any).__TAURI_INTERNALS__.invoke('test_preview_video_calls'))).slice(videoCallsBeforeSecondOpen);
  expect(videoCallsBeforeStepSelect.map((call: any) => call.block.path)).toEqual(['risorse/video-1.mp4']);

  await page.getByRole('button', { name: 'Seleziona 3: Terzo lontano', exact: true }).click();
  await expect(preview.getByRole('img', { name: 'Immagine lontana', exact: true })).toBeVisible();
  await expect(preview.locator('figure[data-media-path="risorse/video-2.mp4"] video')).toBeVisible();

  const imageCallsAfterStepSelect = (await page.evaluate(() => (window as any).__TAURI_INTERNALS__.invoke('test_preview_image_calls'))).slice(imageCallsBeforeSecondOpen);
  const videoCallsAfterStepSelect = (await page.evaluate(() => (window as any).__TAURI_INTERNALS__.invoke('test_preview_video_calls'))).slice(videoCallsBeforeSecondOpen);
  expect(imageCallsAfterStepSelect.some((call: any) => call.path === 'risorse/importata-2.png')).toBe(true);
  expect(videoCallsAfterStepSelect.filter((call: any) => call.block.path === 'risorse/video-2.mp4').length).toBe(1);
});

test('preview revokes blob URLs on single-media replacement, hiding preview, and switching project', async ({ page }) => {
  await page.evaluate(() => {
    const revoked: string[] = [];
    const originalRevoke = URL.revokeObjectURL.bind(URL);
    (window as any).__revokedBlobUrls = revoked;
    URL.revokeObjectURL = (url: string) => {
      revoked.push(url);
      return originalRevoke(url);
    };
  });

  await page.getByRole('button', { name: 'Scegli archivio', exact: true }).click();
  await page.getByRole('button', { name: 'Nuova guida', exact: true }).click();

  const pngBytes = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNk+A8AAQUBAScY42YAAAAASUVORK5CYII=', 'base64');
  const mp4Bytes = Buffer.from([0, 0, 0, 16, 102, 116, 121, 112, 105, 115, 111, 109, 0, 0, 0, 0, 0, 0, 0, 8, 109, 111, 111, 118, 0, 0, 0, 8, 109, 100, 97, 116]);

  await page.getByRole('textbox', { name: 'Azione testuale 1', exact: true }).fill('Testo iniziale');
  await insert(page, 'image', 0, true);
  await page.locator('input[type="file"][accept*="image/png"]').setInputFiles({
    name: 'schermata.png',
    mimeType: 'image/png',
    buffer: pngBytes,
  });
  await (await mediaField(page, 'Descrizione immagine 2')).fill('Schermata da modificare');
  await insert(page, 'video', 1, true);
  await page.locator('input[type="file"][accept*="video/mp4"]').setInputFiles({
    name: 'clip.mp4',
    mimeType: 'video/mp4',
    buffer: mp4Bytes,
  });
  await (await mediaField(page, 'Descrizione video 3')).fill('Clip di prova');
  await expect(page.getByRole('button', { name: 'Elenco progetti', exact: true })).toBeEnabled();

  const preview = page.frameLocator('iframe[title="Anteprima guida"]');
  const previewImg = preview.getByRole('img', { name: 'Schermata da modificare', exact: true });
  const previewVideo = preview.locator('figure[data-media-path="risorse/video-1.mp4"] video');
  await expect(previewImg).toBeVisible();
  await expect(previewVideo).toBeVisible();

  const initialImageBlob = await previewImg.getAttribute('src');
  const initialVideoBlob = await previewVideo.getAttribute('src');
  expect(initialImageBlob).toMatch(/^blob:/);
  expect(initialVideoBlob).toMatch(/^blob:/);

  await blockAction(page, 'Modifica immagine 2');
  const dialog = page.getByRole('dialog', { name: 'Modifica immagine', exact: true });
  await expect(dialog).toBeVisible();
  await dialog.getByRole('button', { name: 'Ritaglia (C)', exact: true }).click();
  await dialog.getByRole('button', { name: 'Applica immagine', exact: true }).click();
  await expect(dialog).not.toBeVisible();

  await expect(previewImg).not.toHaveAttribute('src', initialImageBlob!);
  const replacedImageBlob = await previewImg.getAttribute('src');
  expect(replacedImageBlob).toMatch(/^blob:/);
  await expect.poll(() => page.evaluate((url) => (window as any).__revokedBlobUrls.includes(url), initialImageBlob!)).toBe(true);

  const videoBlobBeforeHide = await previewVideo.getAttribute('src');
  expect(videoBlobBeforeHide).toMatch(/^blob:/);

  await page.getByRole('button', { name: 'Nascondi anteprima', exact: true }).click();
  await expect(page.locator('iframe[title="Anteprima guida"]')).toHaveCount(0);
  await expect.poll(() => page.evaluate((urls: string[]) => urls.every(url => (window as any).__revokedBlobUrls.includes(url)), [replacedImageBlob!, videoBlobBeforeHide!])).toBe(true);

  await page.getByRole('button', { name: 'Mostra anteprima', exact: true }).click();
  await expect(previewImg).toBeVisible();
  await expect(previewVideo).toBeVisible();
  const reopenedImageBlob = await previewImg.getAttribute('src');
  const reopenedVideoBlob = await previewVideo.getAttribute('src');
  expect(reopenedImageBlob).toMatch(/^blob:/);
  expect(reopenedVideoBlob).toMatch(/^blob:/);
  expect(reopenedImageBlob).not.toBe(replacedImageBlob);
  expect(reopenedVideoBlob).not.toBe(videoBlobBeforeHide);

  await expect(page.getByRole('button', { name: 'Elenco progetti', exact: true })).toBeEnabled();
  await page.getByRole('button', { name: 'Elenco progetti', exact: true }).click();
  await expect.poll(() => page.evaluate((urls: string[]) => urls.every(url => (window as any).__revokedBlobUrls.includes(url)), [reopenedImageBlob!, reopenedVideoBlob!])).toBe(true);
});

test('live text edits update preview in-place without reloading iframe, triggering media IPCs, or losing scroll, theme, and mounted media nodes', async ({ page }) => {
  await page.setViewportSize({ width: 1280, height: 600 });
  const sampleMp4 = await readFile(resolve(dirname(fileURLToPath(import.meta.url)), '../../fixtures/sample/risorse/esempio.mp4'));
  await page.evaluate(source => (window as any).__TAURI_INTERNALS__.invoke('test_recording_source', { source }), `data:video/mp4;base64,${sampleMp4.toString('base64')}`);
  await page.getByRole('button', { name: 'Modalità scura', exact: true }).click();
  await page.getByRole('button', { name: 'Scegli archivio', exact: true }).click();
  await page.getByRole('button', { name: 'Nuova guida', exact: true }).click();

  const pngBytes = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNk+A8AAQUBAScY42YAAAAASUVORK5CYII=', 'base64');

  await openMetadata(page);
  await page.getByLabel('Titolo guida', { exact: true }).fill('Guida iniziale');
  await page.getByLabel('Titolo passaggio', { exact: true }).fill('Passaggio iniziale');
  const textEditor = page.getByRole('textbox', { name: 'Azione testuale 1', exact: true });
  await textEditor.fill('Testo iniziale');

  await insert(page, 'image', 0, true);
  await page.locator('input[type="file"][accept*="image/png"]').setInputFiles({
    name: 'schermata.png',
    mimeType: 'image/png',
    buffer: pngBytes,
  });
  await (await mediaField(page, 'Descrizione immagine 2')).fill('Schermata stabile');

  await insert(page, 'video', 1, true);
  await page.locator('input[type="file"][accept*="video/mp4"]').setInputFiles({
    name: 'clip.mp4',
    mimeType: 'video/mp4',
    buffer: sampleMp4,
  });
  await (await mediaField(page, 'Descrizione video 3')).fill('Video stabile');

  await insert(page, 'command', 2, true);
  const commandField = page.getByRole('textbox', { name: /^Testo comando \d+$/ });
  await commandField.fill('echo prima');

  await insert(page, 'warning', 2, true);
  const warningField = page.getByRole('textbox', { name: /^Testo avviso \d+$/ });
  await warningField.fill('Avviso iniziale');

  await page.getByRole('button', { name: 'Aggiungi passaggio', exact: true }).click();
  await page.getByLabel('Titolo passaggio', { exact: true }).fill('Secondo passaggio lungo');
  await page.getByRole('textbox', { name: 'Azione testuale 1', exact: true }).fill(Array(60).fill('Riga di contesto').join('\n'));
  await page.getByRole('button', { name: 'Seleziona 1: Passaggio iniziale', exact: true }).click();

  const iframe = page.locator('iframe[title="Anteprima guida"]');
  const preview = page.frameLocator('iframe[title="Anteprima guida"]');
  const previewImg = preview.getByRole('img', { name: 'Schermata stabile', exact: true });
  const previewVideo = preview.locator('figure[data-media-path="risorse/video-1.mp4"] video');

  await expect(previewImg).toBeVisible();
  await expect(previewVideo).toBeVisible();
  await expect(preview.locator('html')).toHaveAttribute('data-theme', 'dark');
  await expect(preview.getByText('Avviso iniziale', { exact: true })).toBeVisible();

  await expect.poll(() => previewVideo.evaluate((node: HTMLVideoElement) => node.readyState)).toBeGreaterThanOrEqual(2);
  await previewVideo.evaluate(async (node: HTMLVideoElement) => {
    node.muted = true;
    node.loop = true;
    node.playbackRate = 0.25;
    node.currentTime = 0.2;
    await node.play();
  });
  await expect.poll(() => previewVideo.evaluate((node: HTMLVideoElement) => !node.paused && node.currentTime >= 0.2)).toBe(true);
  const videoTimeBefore = await previewVideo.evaluate((node: HTMLVideoElement) => node.currentTime);

  await iframe.evaluate((el: HTMLIFrameElement) => {
    const doc = el.contentDocument!;
    el.contentWindow!.scrollTo(0, 180);
    const img = doc.querySelector('figure[data-preview-media="image"] img')!;
    const video = doc.querySelector('figure[data-preview-media="video"] video')!;
    let mediaDetached = false;
    const observer = new MutationObserver(mutations => {
      for (const mutation of mutations) {
        for (const removed of mutation.removedNodes) {
          if (removed === img || removed === video || (removed instanceof Element && (removed.contains(img) || removed.contains(video)))) {
            mediaDetached = true;
          }
        }
      }
    });
    observer.observe(doc.body, { childList: true, subtree: true });
    (window as any).__previewInPlaceCheck = {
      doc,
      img,
      video,
      imgSrc: img.getAttribute('src'),
      videoSrc: video.getAttribute('src'),
      wasDetached: () => mediaDetached,
      disconnect: () => observer.disconnect(),
    };
  });

  const scrollBefore = await iframe.evaluate((el: HTMLIFrameElement) => el.contentWindow!.scrollY);
  expect(scrollBefore).toBeGreaterThan(100);
  const imageCallsBefore = (await page.evaluate(() => (window as any).__TAURI_INTERNALS__.invoke('test_preview_image_calls'))).length;
  const videoCallsBefore = (await page.evaluate(() => (window as any).__TAURI_INTERNALS__.invoke('test_preview_video_calls'))).length;

  await commandField.fill('echo dopo');
  await warningField.fill('Avviso aggiornato');
  await expect(preview.getByText('echo dopo', { exact: true })).toBeVisible();
  await expect(preview.getByText('Avviso aggiornato', { exact: true })).toBeVisible();
  const scrollAfterInViewEdits = await iframe.evaluate((el: HTMLIFrameElement) => el.contentWindow!.scrollY);
  expect(Math.abs(scrollAfterInViewEdits - scrollBefore)).toBeLessThan(20);

  await page.getByLabel('Titolo guida', { exact: true }).fill('Guida aggiornata');
  await page.getByLabel('Titolo passaggio', { exact: true }).fill('Passaggio aggiornato');
  await textEditor.locator('p').first().click();
  await page.keyboard.type(' modificato');

  await expect(preview.getByRole('heading', { name: 'Guida aggiornata', exact: true })).toBeVisible();
  await expect(preview.getByRole('heading', { name: 'Passaggio aggiornato', exact: true })).toBeVisible();
  await expect(preview.getByText('modificato', { exact: false })).toBeVisible();

  const imageCallsAfter = (await page.evaluate(() => (window as any).__TAURI_INTERNALS__.invoke('test_preview_image_calls'))).length;
  const videoCallsAfter = (await page.evaluate(() => (window as any).__TAURI_INTERNALS__.invoke('test_preview_video_calls'))).length;
  expect(imageCallsAfter).toBe(imageCallsBefore);
  expect(videoCallsAfter).toBe(videoCallsBefore);

  const inPlace = await iframe.evaluate((el: HTMLIFrameElement) => {
    const check = (window as any).__previewInPlaceCheck;
    check.disconnect();
    const doc = el.contentDocument!;
    const img = doc.querySelector('figure[data-preview-media="image"] img');
    const video = doc.querySelector('figure[data-preview-media="video"] video');
    return {
      sameDoc: doc === check.doc,
      sameImg: img === check.img,
      sameVideo: video === check.video,
      sameImgSrc: img?.getAttribute('src') === check.imgSrc,
      sameVideoSrc: video?.getAttribute('src') === check.videoSrc,
      videoPaused: (video as HTMLVideoElement | null)?.paused ?? true,
      videoCurrentTime: (video as HTMLVideoElement | null)?.currentTime ?? 0,
      videoPlaybackRate: (video as HTMLVideoElement | null)?.playbackRate ?? 1,
      detached: check.wasDetached(),
      theme: doc.documentElement.dataset.theme,
      scrollY: el.contentWindow!.scrollY,
    };
  });

  expect(inPlace.sameDoc).toBe(true);
  expect(inPlace.sameImg).toBe(true);
  expect(inPlace.sameVideo).toBe(true);
  expect(inPlace.sameImgSrc).toBe(true);
  expect(inPlace.sameVideoSrc).toBe(true);
  expect(inPlace.videoPaused).toBe(false);
  expect(inPlace.videoCurrentTime).toBeGreaterThan(0);
  expect(inPlace.videoCurrentTime).toBeGreaterThanOrEqual(videoTimeBefore);
  expect(inPlace.videoPlaybackRate).toBe(0.25);
  expect(inPlace.detached).toBe(false);
  expect(inPlace.theme).toBe('dark');
});

test('empty srcdoc reset during recovery does not mark preview ready or drop head CSP and styles', async ({ page }) => {
  await page.getByRole('button', { name: 'Scegli archivio', exact: true }).click();
  await page.getByRole('button', { name: 'Nuova guida', exact: true }).click();
  await openMetadata(page);
  await page.getByLabel('Titolo guida', { exact: true }).fill('Guida prima del conflitto');
  await expect(page.getByRole('button', { name: 'Elenco progetti', exact: true })).toBeEnabled();

  const iframe = page.locator('iframe[title="Anteprima guida"]');
  const preview = page.frameLocator('iframe[title="Anteprima guida"]');
  await expect(preview.getByRole('heading', { name: 'Guida prima del conflitto', exact: true })).toBeVisible();

  await page.evaluate(() => (window as any).__TAURI_INTERNALS__.invoke('test_conflict'));
  await page.getByLabel('Titolo guida', { exact: true }).fill('Guida in conflitto');
  await expect(page.getByRole('alert')).toContainText('Conflitto');

  await page.evaluate(() => (window as any).__TAURI_INTERNALS__.invoke('test_hold_preview', { hold: true }));
  await page.getByRole('button', { name: 'Riapri versione locale', exact: true }).click();

  await expect.poll(() => iframe.evaluate((el: HTMLIFrameElement) => ({
    srcdoc: el.getAttribute('srcdoc'),
    hasCsp: !!el.contentDocument?.head.querySelector('meta[http-equiv="Content-Security-Policy"]'),
  }))).toEqual({ srcdoc: '', hasCsp: false });

  await page.evaluate(() => (window as any).__TAURI_INTERNALS__.invoke('test_release_preview'));
  await expect(preview.getByRole('heading', { name: 'Guida in conflitto', exact: true })).toBeVisible();

  const headState = await iframe.evaluate((el: HTMLIFrameElement) => ({
    csp: el.contentDocument?.head.querySelector('meta[http-equiv="Content-Security-Policy"]')?.getAttribute('content') ?? null,
    styleCount: el.contentDocument?.head.querySelectorAll('style').length ?? 0,
  }));
  expect(headState.csp).toContain("default-src 'none'");
  expect(headState.styleCount).toBeGreaterThan(0);
});

test('adding, modifying, or removing a single media block updates only that media in preview without disturbing unchanged media, and re-showing preview reflects in-place edits', async ({ page }) => {
  await page.evaluate(() => {
    const revoked: string[] = [];
    const originalRevoke = URL.revokeObjectURL.bind(URL);
    (window as any).__revokedBlobUrls = revoked;
    URL.revokeObjectURL = (url: string) => {
      revoked.push(url);
      return originalRevoke(url);
    };
  });

  await page.getByRole('button', { name: 'Scegli archivio', exact: true }).click();
  await page.getByRole('button', { name: 'Nuova guida', exact: true }).click();

  const pngBytes = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNk+A8AAQUBAScY42YAAAAASUVORK5CYII=', 'base64');
  const mp4Bytes = Buffer.from([0, 0, 0, 16, 102, 116, 121, 112, 105, 115, 111, 109, 0, 0, 0, 0, 0, 0, 0, 8, 109, 111, 111, 118, 0, 0, 0, 8, 109, 100, 97, 116]);

  await page.getByRole('textbox', { name: 'Azione testuale 1', exact: true }).fill('Testo iniziale selettivo');
  await insert(page, 'image', 0, true);
  await page.locator('input[type="file"][accept*="image/png"]').setInputFiles({
    name: 'prima.png',
    mimeType: 'image/png',
    buffer: pngBytes,
  });
  await (await mediaField(page, 'Descrizione immagine 2')).fill('Prima immagine');

  await insert(page, 'video', 1, true);
  await page.locator('input[type="file"][accept*="video/mp4"]').setInputFiles({
    name: 'clip.mp4',
    mimeType: 'video/mp4',
    buffer: mp4Bytes,
  });
  await (await mediaField(page, 'Descrizione video 3')).fill('Video invariato');

  const iframe = page.locator('iframe[title="Anteprima guida"]');
  const preview = page.frameLocator('iframe[title="Anteprima guida"]');
  const firstImg = preview.getByRole('img', { name: 'Prima immagine', exact: true });
  const unchangedVideo = preview.locator('figure[data-media-path="risorse/video-1.mp4"] video');

  await expect(firstImg).toBeVisible();
  await expect(unchangedVideo).toBeVisible();

  await iframe.evaluate((el: HTMLIFrameElement) => {
    const doc = el.contentDocument!;
    const img1 = doc.querySelector('figure[data-media-path="risorse/importata-1.png"] img')!;
    const video = doc.querySelector('figure[data-media-path="risorse/video-1.mp4"] video')!;
    (window as any).__selectiveMedia = {
      doc,
      img1,
      img1Src: img1.getAttribute('src'),
      video,
      videoSrc: video.getAttribute('src'),
    };
  });

  const videoCallsBeforeEdit = (await page.evaluate(() => (window as any).__TAURI_INTERNALS__.invoke('test_preview_video_calls'))).length;

  await blockAction(page, 'Modifica immagine 2');
  const dialog = page.getByRole('dialog', { name: 'Modifica immagine', exact: true });
  await expect(dialog).toBeVisible();
  await dialog.getByRole('button', { name: 'Ritaglia (C)', exact: true }).click();
  await dialog.getByRole('button', { name: 'Applica immagine', exact: true }).click();
  await expect(dialog).not.toBeVisible();

  const img1OldSrc = await iframe.evaluate(() => (window as any).__selectiveMedia.img1Src as string);
  await expect(firstImg).not.toHaveAttribute('src', img1OldSrc);
  const img1EditedSrc = await firstImg.getAttribute('src');
  expect(img1EditedSrc).toMatch(/^blob:/);
  await expect.poll(() => page.evaluate((url) => (window as any).__revokedBlobUrls.includes(url), img1OldSrc)).toBe(true);

  const afterEdit = await iframe.evaluate((el: HTMLIFrameElement) => {
    const state = (window as any).__selectiveMedia;
    const doc = el.contentDocument!;
    const video = doc.querySelector('figure[data-media-path="risorse/video-1.mp4"] video');
    const img1 = doc.querySelector('figure[data-media-path="risorse/importata-1.png"] img')!;
    state.img1Edited = img1;
    state.img1EditedSrc = img1.getAttribute('src');
    return {
      sameDoc: doc === state.doc,
      sameVideo: video === state.video,
      sameVideoSrc: video?.getAttribute('src') === state.videoSrc,
    };
  });
  expect(afterEdit).toEqual({ sameDoc: true, sameVideo: true, sameVideoSrc: true });
  expect((await page.evaluate(() => (window as any).__TAURI_INTERNALS__.invoke('test_preview_video_calls'))).length).toBe(videoCallsBeforeEdit);

  const imageCallsBeforeAdd = (await page.evaluate(() => (window as any).__TAURI_INTERNALS__.invoke('test_preview_image_calls'))).length;
  await insert(page, 'image', 1, true);
  await page.locator('input[type="file"][accept*="image/png"]').setInputFiles({
    name: 'seconda.png',
    mimeType: 'image/png',
    buffer: pngBytes,
  });
  await (await mediaField(page, 'Descrizione immagine 3')).fill('Seconda immagine aggiunta');

  const secondImg = preview.getByRole('img', { name: 'Seconda immagine aggiunta', exact: true });
  await expect(secondImg).toBeVisible();
  const secondImgSrc = await secondImg.getAttribute('src');
  expect(secondImgSrc).toMatch(/^blob:/);

  const imageCallsAfterAdd = (await page.evaluate(() => (window as any).__TAURI_INTERNALS__.invoke('test_preview_image_calls'))).slice(imageCallsBeforeAdd);
  expect(imageCallsAfterAdd.some((call: any) => call.path === 'risorse/importata-2.png')).toBe(true);
  expect(imageCallsAfterAdd.some((call: any) => call.path === 'risorse/importata-1.png')).toBe(false);
  expect((await page.evaluate(() => (window as any).__TAURI_INTERNALS__.invoke('test_preview_video_calls'))).length).toBe(videoCallsBeforeEdit);

  const afterAdd = await iframe.evaluate((el: HTMLIFrameElement) => {
    const state = (window as any).__selectiveMedia;
    const doc = el.contentDocument!;
    const img1 = doc.querySelector('figure[data-media-path="risorse/importata-1.png"] img');
    const video = doc.querySelector('figure[data-media-path="risorse/video-1.mp4"] video');
    return {
      sameDoc: doc === state.doc,
      sameImg1: img1 === state.img1Edited,
      sameImg1Src: img1?.getAttribute('src') === state.img1EditedSrc,
      sameVideo: video === state.video,
      sameVideoSrc: video?.getAttribute('src') === state.videoSrc,
    };
  });
  expect(afterAdd).toEqual({ sameDoc: true, sameImg1: true, sameImg1Src: true, sameVideo: true, sameVideoSrc: true });

  const imageCallsBeforeDelete = (await page.evaluate(() => (window as any).__TAURI_INTERNALS__.invoke('test_preview_image_calls'))).length;
  await blockAction(page, 'Elimina blocco 3');
  await expect(secondImg).toHaveCount(0);
  await expect.poll(() => page.evaluate((url) => (window as any).__revokedBlobUrls.includes(url), secondImgSrc!)).toBe(true);
  expect((await page.evaluate(() => (window as any).__TAURI_INTERNALS__.invoke('test_preview_image_calls'))).length).toBe(imageCallsBeforeDelete);
  expect((await page.evaluate(() => (window as any).__TAURI_INTERNALS__.invoke('test_preview_video_calls'))).length).toBe(videoCallsBeforeEdit);

  await page.getByRole('textbox', { name: 'Azione testuale 1', exact: true }).fill('Testo finale dopo patch in-place');
  await expect(preview.getByText('Testo finale dopo patch in-place', { exact: true })).toBeVisible();

  await page.getByRole('button', { name: 'Nascondi anteprima', exact: true }).click();
  await expect(iframe).toHaveCount(0);
  await page.getByRole('button', { name: 'Mostra anteprima', exact: true }).click();
  await expect(preview.getByText('Testo finale dopo patch in-place', { exact: true })).toBeVisible();
  await expect(firstImg).toBeVisible();
  await expect(unchangedVideo).toBeVisible();
});

test('editing scrolls preview to the edited element only when out of view, without jumping on focus or undo', async ({ page }) => {
  await page.setViewportSize({ width: 1280, height: 600 });
  await page.getByRole('button', { name: 'Scegli archivio', exact: true }).click();
  await page.getByRole('button', { name: 'Nuova guida', exact: true }).click();
  await openMetadata(page);
  await page.getByLabel('Titolo guida', { exact: true }).fill('Guida lunga');
  await page.getByLabel('Titolo passaggio', { exact: true }).fill('Passaggio lungo');

  const pngBytes = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNk+A8AAQUBAScY42YAAAAASUVORK5CYII=', 'base64');
  const textEditor = page.getByRole('textbox', { name: 'Azione testuale 1', exact: true });
  const paragraphs = Array.from({ length: 40 }, (_, i) => `Paragrafo numero ${i + 1} con testo di riempimento per superare la viewport.`);
  await textEditor.fill(paragraphs.join('\n'));

  await insert(page, 'warning', 0, true);
  const warningField = page.getByRole('textbox', { name: /^Testo avviso \d+$/ });
  await warningField.fill('Avviso in fondo al passaggio');

  await insert(page, 'image', 1, true);
  await page.locator('input[type="file"][accept*="image/png"]').setInputFiles({
    name: 'foto.png',
    mimeType: 'image/png',
    buffer: pngBytes,
  });
  const altField = await mediaField(page, 'Descrizione immagine 3');
  await altField.fill('Didascalia iniziale');

  const iframe = page.locator('iframe[title="Anteprima guida"]');
  const preview = page.frameLocator('iframe[title="Anteprima guida"]');
  await expect(preview.getByText('Didascalia iniziale — apri per ingrandire', { exact: true })).toBeVisible();

  const isInPreviewViewport = (selector: string) => iframe.evaluate((el: HTMLIFrameElement, sel: string) => {
    const target = el.contentDocument!.querySelector(sel);
    if (!target) return false;
    const rect = target.getBoundingClientRect();
    const height = el.contentWindow!.innerHeight;
    return rect.top >= 0 && rect.bottom <= height;
  }, selector);

  await iframe.evaluate((el: HTMLIFrameElement) => el.contentWindow!.scrollTo(0, 0));
  expect(await isInPreviewViewport('p[data-block-index="0"][data-node-path="35"]')).toBe(false);

  await textEditor.locator('p').nth(35).click();
  await page.waitForTimeout(150);
  expect(await iframe.evaluate((el: HTMLIFrameElement) => el.contentWindow!.scrollY)).toBe(0);

  await page.keyboard.type(' aggiornato');
  await expect(preview.getByText('aggiornato', { exact: false })).toBeVisible();
  await expect.poll(() => isInPreviewViewport('p[data-block-index="0"][data-node-path="35"]')).toBe(true);

  const scrollAfterVisibleEdit = await iframe.evaluate((el: HTMLIFrameElement) => el.contentWindow!.scrollY);
  await page.keyboard.type(' ancora');
  await expect(preview.getByText('aggiornato ancora', { exact: false })).toBeVisible();
  expect(await iframe.evaluate((el: HTMLIFrameElement) => el.contentWindow!.scrollY)).toBe(scrollAfterVisibleEdit);

  await iframe.evaluate((el: HTMLIFrameElement) => el.contentWindow!.scrollTo(0, 0));
  await (await mediaField(page, 'Descrizione immagine 3')).fill('Didascalia modificata');
  await expect(preview.getByText('Didascalia modificata — apri per ingrandire', { exact: true })).toBeVisible();
  await expect.poll(() => isInPreviewViewport('figure[data-block-index="2"] figcaption')).toBe(true);

  await page.getByLabel('Titolo guida', { exact: true }).fill('Guida lunga aggiornata');
  await expect(preview.getByRole('heading', { name: 'Guida lunga aggiornata', exact: true })).toBeVisible();
  await expect.poll(() => isInPreviewViewport('h1')).toBe(true);

  await iframe.evaluate((el: HTMLIFrameElement) => el.contentWindow!.scrollTo(0, el.contentDocument!.documentElement.scrollHeight));
  await page.getByLabel('Titolo passaggio', { exact: true }).fill('Passaggio lungo aggiornato');
  await expect(preview.getByRole('heading', { name: 'Passaggio lungo aggiornato', exact: true })).toBeVisible();
  await expect.poll(() => isInPreviewViewport('section > h2')).toBe(true);

  await iframe.evaluate((el: HTMLIFrameElement) => el.contentWindow!.scrollTo(0, 0));
  await blockAction(page, 'Sposta blocco 3 su');
  await expect.poll(() => isInPreviewViewport('figure[data-block-index="1"]')).toBe(true);

  await iframe.evaluate((el: HTMLIFrameElement) => el.contentWindow!.scrollTo(0, 0));
  await blockAction(page, 'Elimina blocco 3');
  await expect(preview.locator('aside[data-block-index="2"]')).toHaveCount(0);
  await expect.poll(() => isInPreviewViewport('figure[data-block-index="1"]')).toBe(true);

  await iframe.evaluate((el: HTMLIFrameElement) => el.contentWindow!.scrollTo(0, 0));
  await page.getByRole('button', { name: 'Annulla', exact: true }).click();
  await expect(preview.locator('aside[data-block-index="2"]')).toHaveCount(1);
  expect(await iframe.evaluate((el: HTMLIFrameElement) => el.contentWindow!.scrollY)).toBe(0);
});

test('publication blockers are listed individually and cleared on edit', async ({ page }) => {
  await preparePublication(page, 'Guida con blocchi');
  await page.evaluate(() => (window as any).__TAURI_INTERNALS__.invoke('test_readiness', {
    blockers: [
      'Passaggio 1 (Prerequisiti), Blocco 1 (Comando): testo del comando mancante o non valido',
      'Passaggio 2 (Arresto), Blocco 1 (Avviso): testo dell’avviso mancante o non valido',
    ],
  }));
  await page.getByRole('button', { name: 'Pubblica', exact: true }).click();
  const problems = page.getByRole('region', { name: 'Problemi di pubblicazione', exact: true });
  await expect(problems).toBeVisible();
  await expect(problems.locator('li')).toHaveText([
    'Passaggio 1 (Prerequisiti), Blocco 1 (Comando): testo del comando mancante o non valido',
    'Passaggio 2 (Arresto), Blocco 1 (Avviso): testo dell’avviso mancante o non valido',
  ]);
  await page.getByLabel('Titolo passaggio', { exact: true }).fill('Prerequisiti aggiornati');
  await expect(problems).toHaveCount(0);
});

test('existing table tools anchor to the table and support adding and deleting rows and columns before and after', async ({ page }) => {
  await page.getByRole('button', { name: 'Scegli archivio', exact: true }).click();
  await page.getByRole('button', { name: 'Nuova guida', exact: true }).click();
  await openMetadata(page);
  await page.getByLabel('Titolo guida', { exact: true }).fill('Tabella esistente');
  const editor = page.getByRole('textbox', { name: 'Azione testuale 1', exact: true });
  await editor.fill('Riga introduttiva 1\n\nRiga introduttiva 2\n\nRiga introduttiva 3\n\nRiga introduttiva 4');
  await moveCaret(editor, 'ControlOrMeta+End');
  await editor.press('Enter');
  await editor.pressSequentially('/table');
  await editor.press('Enter');
  await expect(editor.getByRole('table')).toHaveCount(1);
  await editor.getByRole('columnheader').first().click();
  await page.keyboard.type('Colonna A');
  await editor.getByRole('cell').first().click();
  await page.keyboard.type('Valore 1');

  await expect(page.getByRole('button', { name: 'Elenco progetti', exact: true })).toBeEnabled();
  await page.getByRole('button', { name: 'Elenco progetti', exact: true }).click();
  await page.getByRole('button', { name: 'Tabella esistente', exact: true }).click();

  const block = page.getByRole('group', { name: 'Blocco 1', exact: true });
  const table = editor.getByRole('table');
  await expect(table).toHaveCount(1);
  await editor.getByRole('cell').first().click();

  const tools = block.getByRole('group', { name: 'Formattazione Azione testuale 1', exact: true });
  await expect(tools).toBeVisible();
  const tableBox = (await table.boundingBox())!;
  const toolsBox = (await tools.boundingBox())!;
  expect(Math.abs(toolsBox.y + toolsBox.height - tableBox.y)).toBeLessThanOrEqual(4);

  await tools.getByRole('button', { name: 'Riga sopra', exact: true }).click();
  await expect(editor.getByRole('row')).toHaveCount(3);
  await tools.getByRole('button', { name: 'Aggiungi riga', exact: true }).click();
  await expect(editor.getByRole('row')).toHaveCount(4);
  await tools.getByRole('button', { name: 'Colonna a sinistra', exact: true }).click();
  await expect(editor.getByRole('row').first().locator('th, td')).toHaveCount(3);
  await tools.getByRole('button', { name: 'Aggiungi colonna', exact: true }).click();
  await expect(editor.getByRole('row').first().locator('th, td')).toHaveCount(4);
  await tools.getByRole('button', { name: 'Elimina colonna', exact: true }).click();
  await expect(editor.getByRole('row').first().locator('th, td')).toHaveCount(3);
  await tools.getByRole('button', { name: 'Elimina riga', exact: true }).click();
  await expect(editor.getByRole('row')).toHaveCount(3);
});

test('block controls do not overlap the first line of text when typing', async ({ page }) => {
  await page.getByRole('button', { name: 'Scegli archivio', exact: true }).click();
  await page.getByRole('button', { name: 'Nuova guida', exact: true }).click();
  const editor = page.getByRole('textbox', { name: 'Azione testuale 1', exact: true });
  await editor.fill('Testo abbastanza lungo da arrivare fino alla fine della prima riga del blocco di testo senza essere coperto dai controlli');
  await editor.focus();

  const block = page.getByRole('group', { name: 'Blocco 1', exact: true });
  const controls = block.locator(':scope > .block-controls');
  await expect(controls).toBeVisible();
  await expect(block.getByRole('button', { name: 'Elimina blocco 1', exact: true })).toBeVisible();

  const controlsBox = (await controls.boundingBox())!;
  const firstParagraphBox = (await editor.locator('p').first().boundingBox())!;
  expect(controlsBox.y + controlsBox.height).toBeLessThanOrEqual(firstParagraphBox.y + 1);
});

async function setupLongTable(page: Page) {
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

test('table tools stay visible and usable at the top of the editor when scrolling a long table', async ({ page }) => {
  const { editor, tools, addRow } = await setupLongTable(page);

  const editorPane = page.locator('.editor');
  await editorPane.evaluate(node => { node.scrollTop = node.scrollHeight; });
  await editor.getByRole('row').last().locator('td').first().click();

  const paneBox = (await editorPane.boundingBox())!;
  const tableBox = (await editor.getByRole('table').boundingBox())!;
  const toolsBox = (await tools.boundingBox())!;
  const visibleTop = Math.max(paneBox.y, 0);
  expect(tableBox.y).toBeLessThan(visibleTop);
  expect(toolsBox.y).toBeGreaterThanOrEqual(visibleTop - 1);
  expect(toolsBox.y + toolsBox.height).toBeLessThanOrEqual(paneBox.y + paneBox.height + 1);

  await addRow.click();
  await expect(editor.getByRole('row')).toHaveCount(27);
  await tools.getByRole('button', { name: 'Elimina riga', exact: true }).click();
  await expect(editor.getByRole('row')).toHaveCount(26);
});

test('sticky table tools stop at the table bottom and auto-scroll an occluded active cell into view', async ({ page }) => {
  const { editor, tools } = await setupLongTable(page);

  await insert(page, 'command', 0, true);
  const commandInput = page.getByLabel('Testo comando 2', { exact: true });
  await commandInput.fill(
    Array.from({ length: 20 }, (_, i) => `echo riga_${i + 1}`).join('\n'),
  );

  const editorPane = page.locator('.editor');
  const rows = editor.getByRole('row');
  await rows.nth(10).locator('td').first().click();

  const targetRow = rows.nth(9).locator('td').first();
  await editorPane.evaluate((pane) => {
    const table = pane.querySelector('table');
    const row10 = table?.querySelectorAll('tr')[10];
    if (row10) {
      const paneRect = pane.getBoundingClientRect();
      const rowRect = row10.getBoundingClientRect();
      pane.scrollTop += rowRect.top - paneRect.top - 52;
    }
  });
  const scrollBeforeKey = await editorPane.evaluate(pane => pane.scrollTop);
  await page.waitForTimeout(50);
  expect(await editorPane.evaluate(pane => pane.scrollTop)).toBe(scrollBeforeKey);

  await page.keyboard.press('ArrowUp');
  const toolsBoxAfterKey = (await tools.boundingBox())!;
  const targetCellBox = (await targetRow.boundingBox())!;
  expect(targetCellBox.y).toBeGreaterThanOrEqual(toolsBoxAfterKey.y + toolsBoxAfterKey.height - 1);

  await commandInput.click();
  await editorPane.evaluate((pane) => {
    const table = pane.querySelector('table');
    const row9 = table?.querySelectorAll('tr')[9];
    if (row9) {
      const paneRect = pane.getBoundingClientRect();
      const rowRect = row9.getBoundingClientRect();
      pane.scrollTop += rowRect.top - paneRect.top - 8;
    }
  });
  await targetRow.click();
  const toolsBoxAfterClick = (await tools.boundingBox())!;
  const targetCellAfterClick = (await targetRow.boundingBox())!;
  expect(targetCellAfterClick.y).toBeGreaterThanOrEqual(toolsBoxAfterClick.y + toolsBoxAfterClick.height - 1);

  await editorPane.evaluate(pane => { pane.scrollTop = pane.scrollHeight; });
  const tableBoxAtBottom = (await editor.getByRole('table').boundingBox())!;
  const toolsBoxAtBottom = (await tools.boundingBox())!;
  expect(toolsBoxAtBottom.y + toolsBoxAtBottom.height).toBeLessThanOrEqual(tableBoxAtBottom.y + tableBoxAtBottom.height + 1);
});

test('editor and published catalog display adaptive P1 logo and favicon in light and dark modes', async ({ page, context }) => {
  const favicon = page.locator('head link[rel="icon"]');
  await expect(favicon).toHaveAttribute('type', 'image/svg+xml');
  await expect(favicon).toHaveAttribute('href', '/favicon.svg');

  const heading = page.getByRole('heading', { name: 'RunbookStudio', exact: true });
  await expect(heading).toBeVisible();
  const mark = heading.locator('svg.brand-mark');
  await expect(mark).toBeVisible();
  await expect(mark).toHaveAttribute('aria-hidden', 'true');
  await expect(mark.locator('path.bg')).toHaveCSS('fill', 'rgb(255, 255, 255)');
  await expect(mark.locator('rect.fg')).toHaveCSS('fill', 'rgb(0, 0, 0)');

  const toggle = page.getByRole('button', { name: 'Modalità scura', exact: true });
  await toggle.click();
  await expect(mark.locator('path.bg')).toHaveCSS('fill', 'rgb(0, 0, 0)');
  await expect(mark.locator('rect.fg')).toHaveCSS('fill', 'rgb(255, 255, 255)');

  const stdout = await runPublisherExample('publish_sample');
  const catalog = stdout.trim();
  const temporary = dirname(dirname(catalog));
  try {
    await context.setOffline(true);
    await page.goto(pathToFileURL(catalog).href);
    await expect(page.locator('head link[rel="icon"]')).toHaveAttribute('href', 'favicon.svg');
    const catalogHeading = page.getByRole('heading', { name: 'Catalogo', exact: true });
    await expect(catalogHeading).toBeVisible();
    const catalogMark = catalogHeading.locator('svg.brand-mark');
    await expect(catalogMark).toBeVisible();
    await expect(catalogMark).toHaveAttribute('aria-hidden', 'true');
    await expect(catalogMark.locator('path.bg')).toHaveCSS('fill', 'rgb(255, 255, 255)');
    await expect(catalogMark.locator('rect.fg')).toHaveCSS('fill', 'rgb(0, 0, 0)');

    await page.getByRole('button', { name: 'Modalità scura', exact: true }).click();
    await expect(catalogMark.locator('path.bg')).toHaveCSS('fill', 'rgb(0, 0, 0)');
    await expect(catalogMark.locator('rect.fg')).toHaveCSS('fill', 'rgb(255, 255, 255)');

    await page.locator('#guides a').first().click();
    await expect(page.locator('head link[rel="icon"]')).toHaveAttribute('href', 'favicon.svg');
    await expect(page.locator('svg.brand-mark')).toHaveCount(0);
  } finally {
    await rm(temporary, { recursive: true, force: true });
  }
});
