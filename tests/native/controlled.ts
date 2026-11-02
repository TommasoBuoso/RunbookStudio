// Explicit opt-in: isolated debug build, unlocked Windows desktop, own opaque ROI, no microphone.
// No replacement IPC or application test commands: this drives the shipped controls via WebView2 CDP.
import { chromium, expect, type Page } from '@playwright/test';
import { videoPixels } from '../media';
import { spawn, execFile } from 'node:child_process';
import { once } from 'node:events';
import { promisify } from 'node:util';
import { mkdtemp, mkdir, readFile, readdir, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { resolve, join } from 'node:path';
import { pathToFileURL } from 'node:url';
import { createHash } from 'node:crypto';
import { createServer, type AddressInfo } from 'node:net';

const executable = process.env.RUNBOOK_CONTROLLED_EXE;
if (process.platform !== 'win32' || !executable || !executable.includes('runbook22-isolated')) {
  throw new Error('Requires a debug executable built with identifier it.runbookstudio.validation22, copied into runbook22-isolated; never use the normal user profile');
}
const executableBytes = await readFile(executable);
if (!executableBytes.includes(Buffer.from('it.runbookstudio.validation22'))) throw new Error('Executable does not contain the isolated validation identifier');
console.log(JSON.stringify({ harness_sha256: createHash('sha256').update(await readFile(new URL(import.meta.url))).digest('hex'), executable_sha256: createHash('sha256').update(executableBytes).digest('hex') }));
const reservation = createServer();
await new Promise<void>((accept, reject) => { reservation.once('error', reject); reservation.listen(0, '127.0.0.1', accept); });
const { port } = reservation.address() as AddressInfo;
await new Promise<void>((accept, reject) => reservation.close(error => error ? reject(error) : accept()));
const root = await mkdtemp(join(tmpdir(), 'runbook22-native-'));
const archive = join(root, 'archive'); await mkdir(archive);
const profile = join(root, 'webview');
const data = join(process.env.LOCALAPPDATA!, 'it.runbookstudio.validation22');
try { await readdir(data); throw new Error('Validation app-data directory already exists; refusing to touch it'); }
catch (e: any) { if (e.code !== 'ENOENT') throw e; }
const own = spawn('powershell.exe', ['-NoProfile', '-File', resolve('tests/native/controlled-window.ps1')], { stdio: ['ignore', 'pipe', 'pipe'] });
let ownedBounds: number[] = [];
await new Promise<void>((accept, reject) => {
  own.stdout!.on('data', text => {
    const match = String(text).match(/OWN_WINDOW_READY (-?\d+) (-?\d+) (-?\d+) (-?\d+)/);
    if (match) { ownedBounds = match.slice(1).map(Number); console.log('Owned physical window bounds', ownedBounds); accept(); }
  });
  own.once('exit', code => reject(new Error(`Own window exited before ready: ${code}`)));
});
const app = spawn(executable, [], { env: { ...process.env, WEBVIEW2_USER_DATA_FOLDER: profile,
  WEBVIEW2_ADDITIONAL_BROWSER_ARGUMENTS: `--remote-debugging-port=${port} --remote-debugging-address=127.0.0.1` }, stdio: ['ignore', 'pipe', 'pipe'] });
app.stderr!.on('data', text => process.stderr.write(text));
let browser: Awaited<ReturnType<typeof chromium.connectOverCDP>> | undefined;
const saved = async (page: Page) => expect(page.getByRole('button', { name: 'Elenco progetti', exact: true })).toBeEnabled({ timeout: 15000 });
const button = (page: Page, name: string) => page.getByRole('button', { name, exact: true });
const snapshot = async (directory: string): Promise<Record<string, string>> => {
  const result: Record<string, string> = {};
  for (const item of await readdir(directory, { withFileTypes: true })) {
    if (item.isDirectory()) for (const [path, hash] of Object.entries(await snapshot(join(directory, item.name)))) result[`${item.name}/${path}`] = hash;
    else result[item.name] = createHash('sha256').update(await readFile(join(directory, item.name))).digest('hex');
  }
  return result;
};
try {
  await expect(async () => { browser = await chromium.connectOverCDP(`http://127.0.0.1:${port}`); }).toPass({ timeout: 30000 });
  const context = browser!.contexts()[0];
  let page: Page;
  await expect(() => { page = context.pages().find(p => !p.url().includes('view='))!; expect(page).toBeTruthy(); }).toPass({ timeout: 15000 });
  page = page!;
  page.setDefaultTimeout(10000);
  console.log('Connected to isolated native WebView2', page.url());
  await button(page, 'Scegli archivio').click();
  await promisify(execFile)('powershell.exe', ['-NoProfile', '-File', resolve('tests/native/pick-folder.ps1'), '-AppProcess', String(app.pid), '-Folder', archive], { timeout: 15000 });
  await expect(page.getByText(archive, { exact: false })).toBeVisible();
  console.log('Native folder picker selected isolated real archive');
  await button(page, 'Nuova guida').click();
  await page.getByLabel('Titolo guida', { exact: true }).fill('Ciclo completo sei blocchi');
  await page.getByLabel('Autori (separati da virgola)').fill('autore');
  await page.getByLabel('Responsabile manutenzione').fill('autore');
  await page.getByLabel('Tag (separati da virgola)').fill('controllato, offline');
  await page.getByLabel('Titolo passaggio', { exact: true }).fill('Primo');
  await expect(page.getByLabel('Risultato atteso', { exact: true })).toHaveCount(0);
  await page.getByRole('textbox', { name: 'Azione testuale 1', exact: true }).fill('Istruzioni essenziali anche nel testo');
  await button(page, 'Aggiungi passaggio').click();
  await page.getByLabel('Titolo passaggio', { exact: true }).fill('Arrivo');

  await button(page, 'Aggiungi testo prima dei contenuti').click();
  await page.getByRole('textbox', { name: 'Azione testuale 1', exact: true }).fill('Fine controllata');
  await button(page, 'Seleziona 1: Primo').click();
  await button(page, 'Aggiungi comando dopo blocco 1').click();
  await page.getByLabel('Etichetta comando 2', { exact: true }).fill('Comando letterale');
  await page.getByLabel('Testo comando 2', { exact: true }).fill('echo solo-testo');
  await button(page, 'Aggiungi avviso dopo blocco 2').click();
  await page.getByLabel('Testo avviso 3', { exact: true }).fill('Avviso precedente');
  await saved(page);
  await page.getByLabel('Testo avviso 3', { exact: true }).fill('Avviso corretto');
  await button(page, 'Annulla').click();
  await expect(page.getByLabel('Testo avviso 3', { exact: true })).toHaveValue('Avviso precedente');
  await button(page, 'Ripristina').click();
  await expect(page.getByLabel('Testo avviso 3', { exact: true })).toHaveValue('Avviso corretto');
  await button(page, 'Aggiungi scelta dopo blocco 3').click();
  await page.getByLabel('Etichetta alternativa 1', { exact: true }).fill('Prosegui esplicitamente');
  await page.getByLabel('Alternativa 1 — tipo destinazione', { exact: true }).selectOption('step');
  await page.getByLabel('Alternativa 1 — destinazione', { exact: true }).selectOption({ label: 'Arrivo' });
  const png = await page.evaluate(() => {
    const canvas = document.createElement('canvas'); canvas.width = canvas.height = 32;
    const c = canvas.getContext('2d')!; c.fillStyle = 'red'; c.fillRect(0, 0, 32, 32);
    return canvas.toDataURL().split(',')[1];
  });
  const external = join(root, 'private-original.png'); await writeFile(external, Buffer.from(png, 'base64'));
  const chooser = page.waitForEvent('filechooser');
  await button(page, 'Importa immagine dopo blocco 4').click();
  await (await chooser).setFiles(external);
  await page.getByLabel('Descrizione immagine 5', { exact: true }).fill('Immagine oscurata');
  await saved(page);
  await button(page, 'Modifica immagine 5').click();
  await button(page, 'Aggiungi rettangolo').click();
  await button(page, 'Aggiungi oscuramento').click();
  await page.getByLabel('X oscuramento 1', { exact: true }).fill('0');
  await page.getByLabel('Y oscuramento 1', { exact: true }).fill('0');
  await page.getByLabel('Larghezza oscuramento 1', { exact: true }).fill('32');
  await page.getByLabel('Altezza oscuramento 1', { exact: true }).fill('32');
  await button(page, 'Applica immagine').click();
  await saved(page);
  await rm(external);
  await button(page, 'Registra video dopo blocco 5').click();
  const recordingDialog = page.getByRole('dialog', { name: 'Registra video nel passaggio', exact: true });
  await expect(recordingDialog).toBeVisible();
  const monitors = await page.evaluate(() => (window as any).__TAURI_INTERNALS__.invoke('list_monitors'));
  // The owned opaque window is at desktop (100,100); enumeration order is not monitor position.
  const ownedMonitor = monitors.find((m: any) => m.x === 0 && m.y === 0);
  expect(ownedMonitor).toBeTruthy();
  expect(ownedMonitor.width).toBeGreaterThan(700); expect(ownedMonitor.height).toBeGreaterThan(600);
  expect(ownedBounds[0]).toBeLessThan(200); expect(ownedBounds[1]).toBeLessThan(350);
  expect(ownedBounds[2]).toBeGreaterThan(456); expect(ownedBounds[3]).toBeGreaterThan(478);
  await recordingDialog.getByRole('combobox', { name: /^Monitor/ }).selectOption(String(ownedMonitor.id));
  await recordingDialog.getByLabel('Registra soltanto un’area').check();
  // Cancel the visual selector without capturing any pixels; specify the safe interior ROI via keyboard controls.
  let selector: Page | undefined;
  await expect(() => { selector = context.pages().find(p => p.url().includes('view=area-selection')); expect(selector).toBeTruthy(); }).toPass({ timeout: 15000 });
  await selector!.getByRole('button', { name: 'Annulla', exact: true }).click();
  await page.getByText('Regolazione precisa / selezione da tastiera', { exact: true }).click();
  for (const [name, value] of [['X (px fisici)', '200'], ['Y (px fisici)', '350'], ['Larghezza (px fisici)', '256'], ['Altezza (px fisici)', '128']]) await page.getByLabel(name, { exact: true }).fill(value);
  await expect(recordingDialog.getByLabel('Microfono (facoltativo; niente audio di sistema)')).not.toBeChecked();
  const checkOwnedSurface = async () => {
    const { stdout } = await promisify(execFile)('powershell.exe', ['-NoProfile', '-File', resolve('tests/native/controlled-window.ps1'), '-CheckSurface'], { timeout: 10000 });
    expect(stdout).toContain('OWN_SURFACE_GREEN');
  };
  await checkOwnedSurface();
  console.log('Owned surface visible green before capture');
  await recordingDialog.getByRole('button', { name: 'Avvia registrazione', exact: true }).click();
  let toolbar: Page, overlay: Page;
  await expect(() => {
    toolbar = context.pages().find(p => p.url().includes('view=toolbar'))!;
    overlay = context.pages().find(p => p.url().includes('view=overlay'))!;
    expect(toolbar).toBeTruthy(); expect(overlay).toBeTruthy();
  }).toPass({ timeout: 15000 });
  await checkOwnedSurface();
  console.log('Owned surface visible green through capture overlay');
  const status = () => toolbar!.evaluate(() => (window as any).__TAURI_INTERNALS__.invoke('recording_status'));
  await expect.poll(async () => (await status()).elapsed_ms, { timeout: 15000 }).toBeGreaterThan(1000);
  await button(toolbar!, 'Pausa').click();
  await expect(toolbar!.getByRole('status').filter({ hasText: /In pausa/ })).toBeVisible();
  await button(toolbar!, 'Riprendi').click();
  await button(toolbar!, 'Rettangolo').click();
  await expect(overlay!.locator('.overlay-surface')).toHaveClass(/editing/);
  overlay!.on('pageerror', error => console.error('Own overlay error', error));
  const scale = await overlay!.evaluate(() => devicePixelRatio);
  await overlay!.mouse.move(220 / scale, 370 / scale);
  await overlay!.mouse.down(); await overlay!.mouse.move(420 / scale, 450 / scale); await overlay!.mouse.up();
  await expect(overlay!.locator('[data-annotation-id]')).toHaveCount(1);
  await expect.poll(async () => (await status()).elapsed_ms, { timeout: 15000 }).toBeGreaterThan(4000);
  await button(toolbar!, 'Termina e salva').click();
  await page.getByLabel('Descrizione video 6', { exact: true }).fill('Registrazione controllata annotata');
  await saved(page);
  await expect(page.locator('video')).toBeVisible();
  await page.getByLabel('Inizio video (secondi)').fill('2');
  await page.getByLabel('Fine video (secondi)').fill('3.5');
  await button(page, 'Applica taglio').click();
  await saved(page);
  await button(page, 'Seleziona 2: Arrivo').click();
  await button(page, 'Seleziona 1: Primo').click();
  await button(page, 'Elenco progetti').click();
  await button(page, 'Ciclo completo sei blocchi').click();
  await expect(page.getByLabel('Testo avviso 3', { exact: true })).toHaveValue('Avviso corretto');
  const ids = await readdir(join(archive, 'progetti')); expect(ids).toHaveLength(1);
  const source = join(archive, 'progetti', ids[0]);
  const project = JSON.parse(await readFile(join(source, 'progetto.json'), 'utf8'));
  expect(project.steps.map((step: any) => step.expected)).toEqual(['', '']);
  expect(project.steps[0].blocks.map((b: any) => b.type)).toEqual(['text', 'command', 'warning', 'choice', 'editedimage', 'editedvideo']);
  const recordedBlock = project.steps[0].blocks[5];
  const info = await page.evaluate(args => (window as any).__TAURI_INTERNALS__.invoke('project_video_info', args), { projectId: project.id, path: recordedBlock.path });
  expect(info.has_audio).toBe(false); expect([info.width, info.height]).toEqual([256, 128]);
  expect(info.duration_ms).toBeGreaterThan(3900); // This API deliberately describes the retained original.
  const selectedPlayer = page.locator('video[aria-label="Registrazione controllata annotata"]');
  await expect.poll(() => selectedPlayer.evaluate((v: HTMLVideoElement) => v.readyState)).toBeGreaterThanOrEqual(2);
  expect(await selectedPlayer.evaluate((v: HTMLVideoElement) => Math.abs(v.duration * 1000 - 1500))).toBeLessThan(100);
  expect(await selectedPlayer.evaluate((v: HTMLVideoElement) => [v.videoWidth, v.videoHeight])).toEqual([256, 128]);
  expect(project.steps[0].blocks[4].edit.objects).toHaveLength(1);
  expect(project.steps[0].blocks[4].edit.layer).toBeTruthy();
  expect((await readFile(join(source, project.steps[0].blocks[4].edit.layer))).length).toBeGreaterThan(0);
  const privateImage = await readFile(join(source, project.steps[0].blocks[4].path));
  expect(privateImage).toEqual(Buffer.from(png, 'base64'));
  const recordingDirectories = await readdir(join(data, 'registrazioni'));
  expect(recordingDirectories).toHaveLength(1);
  const raw = await readFile(join(data, 'registrazioni', recordingDirectories[0], 'registrazione.mp4'));
  expect(await readFile(join(source, recordedBlock.original))).toEqual(raw);
  const publish = async () => {
    await button(page, 'Pubblica').click();
    const dialog = page.getByRole('dialog', { name: 'Verifica e pubblicazione', exact: true });
    await expect(dialog).toBeVisible();
    await expect(dialog.locator('input')).toHaveCount(2);
    await expect(dialog.getByRole('button')).toHaveText(['Conferma verifica e pubblica', 'Ritira guida']);
    await expect(dialog.getByRole('checkbox')).toHaveCount(0);
    await expect(dialog.locator('h1, h2, h3, p, legend, ul, [role="alert"], [role="status"]')).toHaveCount(0);
    await expect(dialog).toHaveText(/^\s*Verificatore\s+Data verifica\s+Conferma verifica e pubblica\s+Ritira guida\s*$/);
    await page.getByLabel('Verificatore', { exact: true }).fill('collega');
    await page.getByLabel('Data verifica', { exact: true }).fill('2026-06-01');
    await button(page, 'Conferma verifica e pubblica').click();
    await expect(dialog).not.toBeVisible({ timeout: 30000 });
    await expect.poll(() => page.evaluate(() => (window as any).__TAURI_INTERNALS__.invoke('project_publication_status'))).toMatchObject({ verified: true, published: true, withdrawn: false });
  };
  await publish();
  const versions = join(archive, 'pubblicato/catalogo/guides', ids[0], 'versions');
  const first = (await readdir(versions))[0]; const prior = await snapshot(join(versions, first));
  await page.getByLabel('Titolo guida', { exact: true }).fill('Ciclo completo ripubblicato');
  await saved(page); expect(await snapshot(join(versions, first))).toEqual(prior);
  await publish(); expect(await snapshot(join(versions, first))).toEqual(prior);
  expect(await readdir(versions)).toHaveLength(2);
  for (const version of await readdir(versions)) {
    const files = await snapshot(join(versions, version));
    expect(Object.keys(files).filter(f => f.startsWith('risorse/'))).toHaveLength(2);
    for (const b of project.steps[0].blocks) {
      if (b.type === 'editedimage') { expect(files[b.path]).toBeUndefined(); expect(files[b.edit.layer]).toBeUndefined(); }
      if (b.type === 'editedvideo') expect(files[b.original]).toBeUndefined();
    }
  }
  console.log('Actual Tauri lifecycle: six mixed blocks, undo/redo/navigation/save/reopen/publish/edit/republish; old publication and private originals preserved');
  const edge = await chromium.launch({ channel: 'msedge', headless: true });
  try {
    const offline = await edge.newContext({ offline: true }); const reader = await offline.newPage();
    await reader.goto(pathToFileURL(join(archive, 'pubblicato/catalogo/index.html')).href);
    await reader.getByRole('link', { name: 'Ciclo completo ripubblicato', exact: true }).click();
    await expect(reader.getByText('Risultato atteso:', { exact: false })).toHaveCount(0);
    await expect(reader.getByText('Avviso corretto', { exact: true })).toBeVisible();
    await expect(reader.getByText('Istruzioni essenziali anche nel testo', { exact: true })).toBeVisible();
    await expect(reader.getByText('echo solo-testo', { exact: true })).toBeVisible();
    const image = reader.getByRole('img', { name: 'Immagine oscurata', exact: true });
    const imageSrc = await image.getAttribute('src');
    const imageBytes = await readFile(new URL(imageSrc!, reader.url()));
    expect(imageBytes[25]).toBe(2); // Canonical opaque RGB, not the private original/layer.
    for (let offset = 8; offset < imageBytes.length; offset += imageBytes.readUInt32BE(offset) + 12) {
      expect(['iTXt', 'tEXt', 'zTXt', 'eXIf']).not.toContain(imageBytes.subarray(offset + 4, offset + 8).toString());
    }
    const imageDecoder = await offline.newPage();
    const pixels = await imageDecoder.evaluate(async bytes => {
      const url = URL.createObjectURL(new Blob([new Uint8Array(bytes)], { type: 'image/png' }));
      try {
        const img = new Image(); img.src = url; await img.decode();
        const canvas = document.createElement('canvas'); canvas.width = canvas.height = 32;
        const c = canvas.getContext('2d')!; c.drawImage(img, 0, 0); return [...c.getImageData(0, 0, 32, 32).data];
      } finally { URL.revokeObjectURL(url); }
    }, [...imageBytes]);
    await imageDecoder.close();
    expect(pixels.every((value, index) => value === (index % 4 === 3 ? 255 : 0))).toBe(true);
    const media = reader.locator('video');
    await expect.poll(() => media.evaluate((v: HTMLVideoElement) => v.readyState)).toBeGreaterThanOrEqual(2);
    expect(await media.evaluate((v: HTMLVideoElement) => Math.abs(v.duration * 1000 - 1500))).toBeLessThan(100);
    expect(await media.evaluate((v: HTMLVideoElement) => [v.videoWidth, v.videoHeight])).toEqual([256, 128]);
    const mediaSrc = await media.evaluate((v: HTMLVideoElement) => v.currentSrc);
    const colour = await videoPixels(reader, await readFile(new URL(mediaSrc)), 256, 128, 0.7);
    let red = 0, green = 0;
    for (let i = 0; i < colour.length; i += 4) {
      if (colour[i] > 180 && colour[i + 1] < 100 && colour[i + 2] < 100) red++;
      if (colour[i] < 80 && colour[i + 1] > 180 && colour[i + 2] < 80) green++;
    }
    expect(red).toBeGreaterThan(200); expect(green).toBeGreaterThan(20000);
    let corner = 0;
    for (let y = 18; y <= 22; y++) for (let x = 18; x <= 22; x++) {
      const i = (y * 256 + x) * 4;
      if (colour[i] > 180 && colour[i + 1] < 100) corner++;
    }
    expect(corner).toBeGreaterThan(5); // Physical top-left (20,20), catches a vertical flip/crop offset.
    await media.evaluate((v: HTMLVideoElement) => { v.muted = true; return v.play(); });
    await expect.poll(() => media.evaluate((v: HTMLVideoElement) => v.currentTime)).toBeGreaterThan(0);
    await reader.getByRole('link', { name: 'Prosegui esplicitamente', exact: true }).click();
    await expect(reader.locator('#' + project.steps[1].id)).toBeVisible();
    console.log(`Offline Edge: actual decoded mask pixels; native video-only trimmed frames green=${green}, burned red annotation=${red}; player/catalog/choice links`);
  } finally { await edge.close(); }
} catch (error) {
  console.error('PRIMARY NATIVE VALIDATION FAILURE', error);
  const main = browser?.contexts()[0]?.pages().find(p => !p.url().includes('view='));
  if (main) console.error('OWN APP OBSERVABLE STATE', await main.locator('body').innerText().catch(() => 'unavailable'));
  throw error;
} finally {
  if (app.exitCode === null) await promisify(execFile)('taskkill.exe', ['/PID', String(app.pid), '/T', '/F']).catch(error => console.error('Owned app cleanup', error));
  await browser?.close().catch(() => {});
  own.kill();
  if (own.exitCode === null) await once(own, 'close');
  for (const directory of [data, root]) {
    // WebView2 teardown releases its temporary profile handles asynchronously.
    await rm(directory, { recursive: true, force: true, maxRetries: 5, retryDelay: 100 }).catch(error => { console.error('Owned temporary cleanup', directory, error); process.exitCode = 1; });
  }
}
