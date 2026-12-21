import { expect, test } from '@playwright/test';
import { setupProjectsMock, publicationCalls, metadataDisclosure, openMetadata, insert, blockAction, errorPath } from './projects-helpers';

test.beforeEach(async ({ page }) => {
  await setupProjectsMock(page);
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

test('choose archive, create, autosave metadata and text, reopen with stable identity', async ({ page }) => {
  await expect(page.getByRole('button', { name: 'Nuova guida', exact: true })).toHaveCount(0);
  await page.getByRole('button', { name: 'Scegli archivio' }).click();
  const newGuideButton = page.getByRole('button', { name: 'Nuova guida', exact: true });
  const selectedArchive = page.getByText('Archivio selezionato: Archivio', { exact: true });
  await expect(selectedArchive).toBeVisible();
  await expect(page.getByText('C:\\Archivio', { exact: true })).toHaveCount(0);
  const buttonBox = await newGuideButton.boundingBox();
  const labelBox = await selectedArchive.boundingBox();
  expect(buttonBox && labelBox && labelBox.x >= buttonBox.x + buttonBox.width && Math.abs((labelBox.y + labelBox.height / 2) - (buttonBox.y + buttonBox.height / 2)) < 8).toBe(true);
  await page.reload();
  await expect(selectedArchive).toBeVisible();
  await newGuideButton.click();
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
  await expect(page.getByText('guida-1')).toHaveCount(0);
  await page.getByRole('button', { name: 'Guida <script>alert(1)</script>', exact: true }).click();
  const metadata = await openMetadata(page);
  await expect(page.getByLabel('Titolo guida', { exact: true })).toHaveValue('Guida <script>alert(1)</script>');
  await expect(page.getByLabel('Tag (separati da virgola)')).toHaveValue('assistenza, ripristino');
  await expect(page.getByLabel('Autori (separati da virgola)')).toHaveValue('mario, anna');
  await expect(page.getByLabel('Responsabile manutenzione')).toHaveValue('anna');
  await expect(metadata.locator('> :last-child')).toHaveText('Codice guida: guida-1');
  await expect(page.getByLabel('Titolo passaggio', { exact: true })).toHaveValue('Controlla');
  await expect(page.getByLabel('Azione testuale 1', { exact: true }).locator('p')).toHaveText(['Apri la console', 'Non eseguire comandi.']);
  await expect(page.getByText('ID: guida-1 · Passaggio: primo', { exact: true })).toHaveCount(0);
  await expect(page.getByText('Sorgenti in progetti/ · Pubblicazioni in pubblicato/. Il salvataggio non pubblica.', { exact: true })).toHaveCount(0);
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
