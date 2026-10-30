import type { JSONContent } from '@tiptap/core';
import type { Node } from '@tiptap/pm/model';
import type { Document } from './projects';

// Persist approved attributes, not Tiptap's presentation defaults.
export function stored(node: JSONContent): JSONContent {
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

export function splitTextDocument(doc: Node, from: number, to: number): [Document, Document] {
  // Only remove a whole top-level slash paragraph; never cut through lists/tables.
  const cursor = doc.resolve(from);
  const paragraph = doc.nodeAt(from);
  if (cursor.depth !== 0 || paragraph?.type.name !== 'paragraph' || to !== from + paragraph.nodeSize) {
    throw new Error('Inserimento consentito solo in un paragrafo di primo livello');
  }
  const document = (node: Node): Document => ({ type: 'doc', content: [], ...stored(node.toJSON()) }) as Document;
  return [document(doc.cut(0, from)), document(doc.cut(to))];
}
