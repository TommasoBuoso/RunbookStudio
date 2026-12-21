import { expect, test } from '@playwright/test';
import { resolve } from 'node:path';
import { setupProjectsMock, metadataDisclosure, openMetadata, moveCaret, topInSurface, insert, separateText, selectBlock, blockAction, errorPath, publishable, setupLongTable } from './projects-helpers';

test.beforeEach(async ({ page }) => {
  await setupProjectsMock(page);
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
