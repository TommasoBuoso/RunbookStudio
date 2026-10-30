<script lang="ts">
  import { onMount, onDestroy, untrack } from 'svelte';
  import { Editor, Extension, type JSONContent } from '@tiptap/core';
  import { Plugin } from '@tiptap/pm/state';
  import { ReplaceStep } from '@tiptap/pm/transform';
  import StarterKit from '@tiptap/starter-kit';
  import { TableKit } from '@tiptap/extension-table';
  import type { Document } from './projects';

  let { document, label, disabled, onchange, onhistory }: {
    document: Document; label: string; disabled: boolean;
    onchange: (value: Document, typing: boolean) => void;
    onhistory: (redo: boolean) => void;
  } = $props();
  let element: HTMLDivElement;
  let editor = $state.raw<Editor>();
  let transaction = $state(0);
  let href = $state('');
  let linkError = $state('');
  let pasteError = $state('');

  function allowedLink(value: string) {
    return !/[\s\u0000-\u001f\u007f\\<>]/u.test(value)
      && (/^https?:\/\/.+/u.test(value) || /^mailto:.+/u.test(value));
  }

  // Persist only the approved attributes, not Tiptap's presentation defaults.
  function stored(node: JSONContent): JSONContent {
    const result = { ...node };
    if (node.content) result.content = node.content.map(stored);
    if (node.type === 'orderedList') result.attrs = { start: node.attrs?.start ?? 1 };
    if (node.type === 'tableCell' || node.type === 'tableHeader') {
      result.attrs = { ...node.attrs, align: null, colwidth: null };
    }
    if (node.marks) result.marks = node.marks.map(mark => mark.type === 'link'
      ? { type: 'link', attrs: { href: mark.attrs?.href } } : mark);
    return result;
  }

  function active(name: string, attrs?: Record<string, unknown>) {
    transaction;
    return editor?.isActive(name, attrs) ?? false;
  }

  // Synchronous ProseMirror focus avoids Tiptap's deferred focus stealing input from the link field.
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
          strike: false, underline: false, trailingNode: false,
          // Keep inline code readable in legacy documents; no new code control.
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
          if ((event.ctrlKey || event.metaKey) && !event.altKey && ['z', 'y'].includes(event.key.toLowerCase())) {
            event.preventDefault();
            if (!disabled) onhistory(event.shiftKey || event.key.toLowerCase() === 'y');
            return true;
          }
          return false;
        },
      },
      onTransaction: () => { transaction++; },
      onUpdate: ({ editor, transaction }) => {
        if (disabled) return;
        const typing = !transaction.getMeta('paste') && transaction.steps.length > 0
          && transaction.steps.every(step => step instanceof ReplaceStep && step.slice.size <= 1 && step.to - step.from <= 1);
        onchange(stored(editor.getJSON()) as Document, typing);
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
  onDestroy(() => editor?.destroy());
</script>

<div class="rich-text">
  <p>{label}</p>
  <div role="group" aria-label={`Formattazione ${label}`}>
    <button type="button" disabled={disabled || !editor} aria-pressed={active('bold')} onclick={() => focused()?.toggleBold().run()}>Grassetto</button>
    <button type="button" disabled={disabled || !editor} aria-pressed={active('italic')} onclick={() => focused()?.toggleItalic().run()}>Corsivo</button>
    <button type="button" disabled={disabled || !editor} aria-pressed={active('paragraph')} onclick={() => focused()?.setParagraph().run()}>Paragrafo</button>
    <button type="button" disabled={disabled || !editor} aria-pressed={active('heading', { level: 2 })} onclick={() => focused()?.toggleHeading({ level: 2 }).run()}>Sottotitolo</button>
    <button type="button" disabled={disabled || !editor} aria-pressed={active('heading', { level: 3 })} onclick={() => focused()?.toggleHeading({ level: 3 }).run()}>Sottotitolo minore</button>
    <button type="button" disabled={disabled || !editor} aria-pressed={active('bulletList')} onclick={() => focused()?.toggleBulletList().run()}>Elenco puntato</button>
    <button type="button" disabled={disabled || !editor} aria-pressed={active('orderedList')} onclick={() => focused()?.toggleOrderedList().run()}>Elenco numerato</button>
    <label>Indirizzo link <input type="url" disabled={disabled} bind:value={href} /></label>
    <button type="button" disabled={disabled || !editor} onclick={link}>Applica link</button>
    <button type="button" disabled={disabled || !active('link')} onclick={() => focused()?.extendMarkRange('link').unsetLink().run()}>Rimuovi link</button>
    {#if linkError}<p role="alert">{linkError}</p>{/if}
    <button type="button" disabled={disabled || !editor || active('table') || active('bulletList') || active('orderedList')} title="Inserire la tabella fuori dagli elenchi e dalle altre tabelle" onclick={() => focused()?.insertTable({ rows: 2, cols: 2, withHeaderRow: true }).run()}>Inserisci tabella</button>
    <button type="button" disabled={disabled || !active('table')} onclick={() => focused()?.addRowAfter().run()}>Aggiungi riga</button>
    <button type="button" disabled={disabled || !active('table')} onclick={() => focused()?.addColumnAfter().run()}>Aggiungi colonna</button>
    <button type="button" disabled={disabled || !active('table')} onclick={() => focused()?.deleteRow().run()}>Elimina riga</button>
    <button type="button" disabled={disabled || !active('table')} onclick={() => focused()?.deleteColumn().run()}>Elimina colonna</button>
    <button type="button" disabled={disabled || !active('table')} onclick={() => focused()?.deleteTable().run()}>Elimina tabella</button>
  </div>
  {#if pasteError}<p role="alert">{pasteError}</p>{/if}
  <div bind:this={element}></div>
</div>

<style>
  button, input { font: inherit; padding: .4rem; margin: .15rem; max-width: 100%; box-sizing: border-box; }
  label { display: block; }
  [aria-pressed='true'] { background: #d9ebff; border: 2px solid #176599; }
  :global(.rich-text .tiptap) { min-height: 8rem; padding: .6rem; border: 1px solid #777; background: white; overflow-wrap: anywhere; white-space: pre-wrap; }
  :global(.rich-text .tiptap:focus-visible) { outline: 3px solid #176599; }
  :global(.rich-text table) { border-collapse: collapse; table-layout: fixed; width: 100%; }
  :global(.rich-text td), :global(.rich-text th) { border: 1px solid #777; padding: .4rem; min-width: 2rem; }
  :global(.rich-text .selectedCell) { background: #d9ebff; }
</style>
