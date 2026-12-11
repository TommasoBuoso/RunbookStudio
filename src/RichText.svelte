<script lang="ts">
  import { onMount, onDestroy, untrack } from 'svelte';
  import { Editor, Extension } from '@tiptap/core';
  import { Plugin } from '@tiptap/pm/state';
  import { ReplaceStep } from '@tiptap/pm/transform';
  import StarterKit from '@tiptap/starter-kit';
  import { TableKit } from '@tiptap/extension-table';
  import type { Document } from './projects';
  import { matchingActions, type EditorAction } from './editor-actions';
  import { stored, splitTextDocument } from './editor-document';

  let { document, label, disabled, saving, onchange, onhistory, oninsert, onboundary }: {
    document: Document; label: string; disabled: boolean; saving: boolean;
    onchange: (value: Document, typing: boolean, nodePath?: string) => void;
    onhistory: (redo: boolean) => void;
    oninsert: (action: EditorAction, before: Document, after: Document) => void;
    onboundary: (direction: number) => void;
  } = $props();
  let element: HTMLDivElement;
  let editor = $state.raw<Editor>();
  let transaction = $state(0);
  let href = $state('');
  let menu = $state<{ from: number; to: number; query: string } | null>(null);
  let dismissed = '';
  let choice = $state(0);
  const menuId = `slash-${crypto.randomUUID()}`;
  let menuTop = $state(0);
  let menuLeft = $state(0);
  let tableTop = $state(0);
  let tableLeft = $state(0);
  let tableNearTop = $state(false);
  let toolsElement = $state<HTMLDivElement>();
  const actions = $derived(matchingActions(menu?.query ?? ''));

  function activeTableElement(instance: Editor): HTMLTableElement | null {
    const { $from: cursor } = instance.state.selection;
    for (let depth = cursor.depth; depth > 0; depth -= 1) {
      if (cursor.node(depth).type.name === 'table') {
        const dom = instance.view.nodeDOM(cursor.before(depth));
        if (dom instanceof HTMLTableElement) return dom;
        if (dom instanceof Element) return dom.querySelector('table');
      }
    }
    return null;
  }

  function updateTableTools() {
    if (!editor || !element?.parentElement) return;
    const table = activeTableElement(editor);
    if (!table) return;
    const bounds = element.parentElement.getBoundingClientRect();
    const rect = table.getBoundingClientRect();
    tableTop = rect.top - bounds.top;
    tableLeft = Math.max(0, rect.left - bounds.left);
    const toolsHeight = toolsElement?.offsetHeight ?? 96;
    tableNearTop = tableTop < toolsHeight + 8;
  }

  function selectionNodePath(instance: Editor): string | undefined {
    const { $from: cursor } = instance.state.selection;
    if (cursor.depth < 1) return undefined;
    const parts: number[] = [];
    for (let depth = 0; depth < cursor.depth; depth += 1) {
      parts.push(cursor.index(depth));
    }
    return parts.join('.');
  }

  function updateMenu() {
    if (!editor) return;
    const { $from: cursor, empty } = editor.state.selection;
    const text = cursor.parent.textContent;
    const signature = `${cursor.pos}:${text}`;
    if (empty && cursor.depth === 1 && cursor.parent.type.name === 'paragraph'
      && /^\/[^\n]*$/.test(text) && cursor.parentOffset === text.length && signature !== dismissed) {
      const previous = menu?.query;
      menu = { from: cursor.before(), to: cursor.after(), query: text.slice(1) };
      if (previous !== menu.query) choice = 0;
      const bounds = element.parentElement!.getBoundingClientRect();
      const caret = editor.view.coordsAtPos(cursor.pos);
      menuTop = caret.bottom - bounds.top;
      menuLeft = Math.max(0, editor.view.coordsAtPos(cursor.start()).left - bounds.left);
    } else menu = null;
  }

  function editLink() {
    if (!editor || disabled) return;
    const value = window.prompt('Indirizzo link (http://, https:// o mailto:). Vuoto per rimuovere.', editor.getAttributes('link').href ?? '');
    if (value === null) return;
    href = value;
    if (!value) focused()?.extendMarkRange('link').unsetLink().run();
    else link();
  }

  function runAction(action: EditorAction) {
    if (!editor || !menu || disabled || (saving && ['capture', 'record'].includes(action))) return;
    const range = menu;
    menu = null;
    if (['title', 'subtitle', 'table', 'link'].includes(action)) {
      const chain = focused()!.deleteRange({ from: range.from + 1, to: range.to - 1 });
      if (action === 'title' || action === 'subtitle') chain.setHeading({ level: action === 'title' ? 2 : 3 }).run();
      else if (action === 'table') chain.insertTable({ rows: 2, cols: 2, withHeaderRow: true }).run();
      else { chain.run(); editLink(); }
      return;
    }
    const [before, after] = splitTextDocument(editor.state.doc, range.from, range.to);
    oninsert(action, before, after);
  }
  let linkError = $state('');
  let pasteError = $state('');

  function allowedLink(value: string) {
    return !/[\s\u0000-\u001f\u007f\\<>]/u.test(value)
      && (/^https?:\/\/.+/u.test(value) || /^mailto:.+/u.test(value));
  }

  function active(name: string, attrs?: Record<string, unknown>) {
    transaction;
    return editor?.isActive(name, attrs) ?? false;
  }

  function focused() { editor?.view.focus(); return editor?.chain(); }

  function link() {
    if (!editor || disabled) return;
    if (!allowedLink(href)) { linkError = 'Usare un link completo http://, https:// o mailto:, senza spazi.'; return; }
    linkError = '';
    focused()?.extendMarkRange('link').setLink({ href }).run();
  }

  onMount(() => {
    editor = new Editor({
      element,
      content: document,
      editable: !disabled,
      extensions: [
        StarterKit.configure({
          heading: { levels: [2, 3] }, undoRedo: false,
          blockquote: false, codeBlock: false, hardBreak: false, horizontalRule: false,
          strike: false, underline: false,
          trailingNode: { notAfter: ['heading', 'bulletList', 'orderedList', 'codeBlock'] },
          code: { HTMLAttributes: {} },
          link: { openOnClick: false, autolink: false, linkOnPaste: false,
            isAllowedUri: allowedLink },
        }),
        TableKit.configure({ table: { resizable: false } }),
        Extension.create({
          name: 'supportedTables',
          addProseMirrorPlugins: () => [new Plugin({
            filterTransaction: transaction => {
              if (!transaction.docChanged) return true;
              let supported = true;
              transaction.doc.descendants((node, _position, parent) => {
                if (node.type.name === 'table' && parent?.type.name !== 'doc') supported = false;
                if (['tableCell', 'tableHeader'].includes(node.type.name)
                  && (node.attrs.colspan !== 1 || node.attrs.rowspan !== 1)) supported = false;
              });
              if (!supported) pasteError = 'Tabella annidata o con celle unite non supportata. Il lavoro precedente è conservato.';
              return supported;
            },
          })],
        }),
      ],
      editorProps: {
        attributes: { role: 'textbox', 'aria-multiline': 'true', 'aria-label': label },
        handlePaste: (_view, event, slice) => {
          const html = event.clipboardData?.getData('text/html');
          if (html && new DOMParser().parseFromString(html, 'text/html').querySelector('li table, td table, th table')) {
            pasteError = 'Tabella annidata non supportata. Il lavoro precedente è conservato.';
            return true;
          }
          let merged = false;
          slice.content.descendants(node => {
            if (['tableCell', 'tableHeader'].includes(node.type.name)
              && (node.attrs.colspan !== 1 || node.attrs.rowspan !== 1)) merged = true;
          });
          pasteError = merged ? 'Tabella con celle unite non supportata: incollare una tabella semplice. Il lavoro precedente è conservato.' : '';
          return merged;
        },
        handleKeyDown: (_view, event) => {
          if (menu) {
            if (event.key === 'Escape') {
              dismissed = `${editor!.state.selection.$from.pos}:${editor!.state.selection.$from.parent.textContent}`;
              menu = null; event.preventDefault(); return true;
            }
            if (event.key === 'ArrowDown' || event.key === 'ArrowUp') {
              choice = (choice + (event.key === 'ArrowDown' ? 1 : -1) + actions.length) % Math.max(1, actions.length);
              event.preventDefault(); return true;
            }
            if (event.key === 'Enter' && actions[choice]) {
              event.preventDefault(); runAction(actions[choice].id); return true;
            }
          }
          if ((event.ctrlKey || event.metaKey) && event.key.toLowerCase() === 'k') {
            event.preventDefault(); editLink(); return true;
          }
          if (!event.shiftKey && editor!.state.selection.empty && ['ArrowUp', 'ArrowDown'].includes(event.key)) {
            const { from, to } = editor!.state.selection;
            if ((event.key === 'ArrowUp' && from === 1) || (event.key === 'ArrowDown' && to === editor!.state.doc.content.size - 1)) {
              event.preventDefault(); onboundary(event.key === 'ArrowUp' ? -1 : 1); return true;
            }
          }
          if ((event.ctrlKey || event.metaKey) && !event.altKey && ['z', 'y'].includes(event.key.toLowerCase())) {
            event.preventDefault();
            if (!disabled) onhistory(event.shiftKey || event.key.toLowerCase() === 'y');
            return true;
          }
          return false;
        },
      },
      onTransaction: () => { transaction++; updateMenu(); updateTableTools(); },
      onBlur: () => { menu = null; },
      onUpdate: ({ editor, transaction }) => {
        if (disabled) return;
        const typing = !transaction.getMeta('paste') && transaction.steps.length > 0
          && transaction.steps.every(step => step instanceof ReplaceStep && step.slice.size <= 1 && step.to - step.from <= 1);
        onchange(stored(editor.getJSON()) as Document, typing, selectionNodePath(editor));
      },
    });
  });
  $effect(() => {
    if (!editor) return;
    const editable = !disabled;
    const name = label;
    untrack(() => {
      editor!.setEditable(editable, false);
      editor!.view.dom.setAttribute('aria-disabled', String(!editable));
      editor!.view.dom.setAttribute('aria-label', name);
    });
  });
  $effect(() => {
    const value = $state.snapshot(document);
    if (editor && !editor.schema.nodeFromJSON(value).eq(editor.state.doc)) {
      untrack(() => editor!.commands.setContent(value, { emitUpdate: false }));
    }
  });
  $effect(() => {
    if (!editor) return;
    const dom = editor.view.dom;
    dom.setAttribute('aria-controls', menuId);
    dom.setAttribute('aria-expanded', String(!!menu));
    if (menu && actions[choice]) {
      dom.setAttribute('aria-activedescendant', `${menuId}-${choice}`);
      element.ownerDocument.getElementById(`${menuId}-${choice}`)?.scrollIntoView({ block: 'nearest' });
    } else dom.removeAttribute('aria-activedescendant');
  });
  onDestroy(() => editor?.destroy());
</script>

<div class="rich-text">
  {#if menu}
    <div id={menuId} class="slash-menu" style:top={`${menuTop}px`} style:left={`${menuLeft}px`} role="listbox" aria-label="Inserisci contenuto">
      {#each actions as action, index}
        <button id={`${menuId}-${index}`} type="button" role="option" disabled={saving && ['capture', 'record'].includes(action.id)} title={saving && ['capture', 'record'].includes(action.id) ? 'Attendere il salvataggio' : undefined} aria-selected={choice === index} onmousedown={event => event.preventDefault()} onclick={() => runAction(action.id)}>{action.label}</button>
      {:else}<p role="status">Nessuna azione</p>{/each}
    </div>
  {/if}
  {#if active('table')}
  <div bind:this={toolsElement} class="context-tools" class:near-top={tableNearTop} style:top={`${tableTop}px`} style:left={`${tableLeft}px`} role="group" aria-label={`Formattazione ${label}`}>
    <button type="button" disabled={disabled || !active('table')} onmousedown={event => event.preventDefault()} onclick={() => focused()?.addRowBefore().run()}>Riga sopra</button>
    <button type="button" disabled={disabled || !active('table')} onmousedown={event => event.preventDefault()} onclick={() => focused()?.addRowAfter().run()}>Aggiungi riga</button>
    <button type="button" disabled={disabled || !active('table')} onmousedown={event => event.preventDefault()} onclick={() => focused()?.addColumnBefore().run()}>Colonna a sinistra</button>
    <button type="button" disabled={disabled || !active('table')} onmousedown={event => event.preventDefault()} onclick={() => focused()?.addColumnAfter().run()}>Aggiungi colonna</button>
    <button type="button" disabled={disabled || !active('table')} onmousedown={event => event.preventDefault()} onclick={() => focused()?.deleteRow().run()}>Elimina riga</button>
    <button type="button" disabled={disabled || !active('table')} onmousedown={event => event.preventDefault()} onclick={() => focused()?.deleteColumn().run()}>Elimina colonna</button>
    <button type="button" disabled={disabled || !active('table')} onmousedown={event => event.preventDefault()} onclick={() => focused()?.deleteTable().run()}>Elimina tabella</button>
  </div>
  {/if}
  {#if linkError}<p role="alert">{linkError}</p>{/if}
  {#if pasteError}<p role="alert">{pasteError}</p>{/if}
  <div bind:this={element}></div>
</div>

<style>
  button { font: inherit; padding: .4rem; margin: .15rem; max-width: 100%; box-sizing: border-box; }
  .rich-text { position: relative; }
  .slash-menu { position: absolute; z-index: 5; max-width: 100%; background: var(--surface); border: 1px solid #777; box-shadow: 0 3px 10px #0003; max-height: 18rem; overflow: auto; min-width: 12rem; }
  .slash-menu button { display: block; width: calc(100% - .3rem); text-align: left; }
  .slash-menu [aria-selected='true'] { background: var(--selection); }
  .context-tools { display: none; position: absolute; z-index: 8; transform: translateY(-100%); max-width: 100%; background: var(--surface); border: 1px solid #777; box-shadow: 0 3px 10px #0003; padding: .15rem; }
  .context-tools button { font-size: .875rem; padding: .25rem .45rem; margin: .1rem; }
  .context-tools.near-top { max-width: calc(100% - 10.5rem); }
  .rich-text:focus-within .context-tools { display: flex; flex-wrap: wrap; }
  :global(.rich-text .tiptap) { min-height: 2.5rem; padding: .1rem .6rem; border: 0; background: var(--surface); overflow-wrap: anywhere; white-space: pre-wrap; }
  :global(.rich-text .tiptap:focus-visible) { outline: 1px solid #176599; }
  :global(.rich-text table) { border-collapse: collapse; table-layout: fixed; width: 100%; }
  :global(.rich-text td), :global(.rich-text th) { border: 1px solid #777; padding: .4rem; min-width: 2rem; }
  :global(.rich-text .selectedCell) { background: var(--selection); }
</style>
