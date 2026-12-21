import { expect, test } from '@playwright/test';
import { setupProjectsMock, publicationCalls, metadataDisclosure, openMetadata, insert, blockAction, errorPath } from './projects-helpers';

test.beforeEach(async ({ page }) => {
  await setupProjectsMock(page);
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
