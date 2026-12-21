export type TextMark = { type: 'bold' | 'italic' | 'code' } | { type: 'link'; attrs: { href: string } };
type InlineText = { type: 'text'; text: string; marks?: TextMark[] };
export type DocumentNode =
  | { type: 'paragraph'; content?: InlineText[] }
  | { type: 'heading'; attrs: { level: 2 | 3 }; content?: InlineText[] }
  | { type: 'bulletList' | 'listItem' | 'table' | 'tableRow'; content: DocumentNode[] }
  | { type: 'orderedList'; attrs: { start: number }; content: DocumentNode[] }
  | { type: 'tableCell' | 'tableHeader'; attrs?: { colspan: 1; rowspan: 1; colwidth: null; align: null }; content: DocumentNode[] };
export type Document = { type: 'doc'; content: DocumentNode[] };
export type Target = { type: 'step' | 'guide'; id: string };
export type Alternative = { label: string; target: Target | null };
export type GuideOption = { id: string; title: string };
export type ImagePoint = { x: number; y: number };
export type ImageRect = { x: number; y: number; width: number; height: number };
export type ImageArrowDirection = 'up' | 'down' | 'left' | 'right' | 'up-left' | 'up-right' | 'down-left' | 'down-right';
export type ImageObject = ImageRect & {
  id: string;
  kind: 'arrow' | 'rectangle' | 'text' | 'badge';
  direction?: ImageArrowDirection;
  from?: ImagePoint;
  to?: ImagePoint;
  text?: string;
  number?: number;
};
export type ImageEdit = { version: 1; objects: ImageObject[]; layer: string | null; crop: ImageRect | null; masks: ImageRect[] };
export type ImageBlock = { type: 'image'; path: string; alt: string } | { type: 'editedimage'; path: string; alt: string; edit: ImageEdit };
export type VideoBlock = { type: 'video'; path: string; alt: string } | { type: 'editedvideo'; path: string; original: string; alt: string; start_ms: number; end_ms: number; binding?: string | null };
export type Block =
  | { type: 'text'; id?: string; document: Document }
  | ImageBlock
  | VideoBlock
  | { type: 'command'; text: string; label: string }
  | { type: 'warning'; text: string }
  | { type: 'stepref'; step: string; label: string }
  | { type: 'guideref'; guide: string; label: string }
  | { type: 'choice'; alternatives: Alternative[] }
  | { type: 'errorpath' };
export type Project = {
  schema_version: number;
  id: string;
  revision: number;
  title: string;
  tags: string[];
  authors: string[];
  maintainer: string;
  steps: { id: string; title: string; blocks: Block[]; expected: string; alternative: string | null; error_path?: Target | null }[];
};
export type ProjectSummary = { id: string; title: string; error: string | null; recovery: boolean };
export type PublicationStatus = { withdrawn: boolean | null; previous_versions: boolean; published: boolean; error: string | null; path: string | null; cleanup_warning?: string | null };
export type ArchiveView = { root: string; projects: ProjectSummary[] };

export function archiveFolderName(root: string): string {
  const trimmed = root.trim().replace(/[\\/]+$/, '');
  if (!trimmed) return root.trim();
  const segments = trimmed.split(/[\\/]+/).filter(Boolean);
  return segments[segments.length - 1] ?? trimmed;
}
