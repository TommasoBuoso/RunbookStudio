// @ts-ignore Bun's test runner is development-only; no browser dependency.
import { expect, test } from 'bun:test';
import { getSchema } from '@tiptap/core';
import StarterKit from '@tiptap/starter-kit';
import { TableKit } from '@tiptap/extension-table';
import { splitTextDocument, stored } from './editor-document';
import { matchingActions } from './editor-actions';

const schema = getSchema([StarterKit, TableKit]);
const paragraph = (text: string) => ({ type: 'paragraph', content: [{ type: 'text', text }] });

test('slash split preserves headings, marks, lists and tables on both sides', () => {
  const left = [
    { type: 'heading', attrs: { level: 2 }, content: [{ type: 'text', text: 'Titolo', marks: [{ type: 'bold' }] }] },
    { type: 'orderedList', attrs: { start: 3 }, content: [{ type: 'listItem', content: [paragraph('Prima')] }] },
  ];
  const right = [
    { type: 'table', content: [{ type: 'tableRow', content: [{ type: 'tableCell', content: [paragraph('Cella')] }] }] },
    { type: 'paragraph', content: [{ type: 'text', text: 'Link', marks: [{ type: 'link', attrs: { href: 'https://example.com' } }] }] },
  ];
  const doc = schema.nodeFromJSON({ type: 'doc', content: [...left, paragraph('/image'), ...right] });
  const from = doc.child(0).nodeSize + doc.child(1).nodeSize;
  const [before, after] = splitTextDocument(doc, from, from + doc.child(2).nodeSize);
  expect(before).toEqual(stored(schema.nodeFromJSON({ type: 'doc', content: left }).toJSON()));
  expect(after).toEqual(stored(schema.nodeFromJSON({ type: 'doc', content: right }).toJSON()));
});

test('slash split permits empty sides but rejects cutting inside a paragraph', () => {
  const doc = schema.nodeFromJSON({ type: 'doc', content: [paragraph('/command')] });
  const [before, after] = splitTextDocument(doc, 0, doc.content.size);
  expect(before.content ?? []).toEqual([]);
  expect(after.content ?? []).toEqual([]);
  expect(() => splitTextDocument(doc, 1, doc.content.size)).toThrow();
  expect(() => splitTextDocument(doc, 0, 2)).toThrow();
});

test('actions searchable in English and Italian, case insensitive', () => {
  expect(matchingActions(' TITLE ').map(action => action.id)).toEqual(['title', 'subtitle']);
  expect(matchingActions('risultato')).toEqual([]);
  expect(matchingActions('expected')).toEqual([]);
  expect(matchingActions('capture').map(action => action.id)).toEqual(['capture']);
  expect(matchingActions('inesistente')).toEqual([]);
});
