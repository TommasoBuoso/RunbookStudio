export type PreviewEditTarget =
  | { kind: 'guide-title' }
  | { kind: 'step-title'; stepId: string; stepIndex: number }
  | {
      kind: 'block';
      stepId: string;
      stepIndex: number;
      blockIndex: number;
      nodePath?: string;
      caption?: boolean;
    };

function findStepSection(doc: Document, stepId: string, stepIndex: number): HTMLElement | null {
  if (stepId) {
    const byId = doc.getElementById(stepId);
    if (byId && byId.tagName === 'SECTION') return byId as HTMLElement;
  }
  const sections = doc.querySelectorAll('main > section');
  return (sections[stepIndex] as HTMLElement | undefined) ?? null;
}

function stepHeading(section: HTMLElement): HTMLElement {
  const heading = Array.from(section.children).find(
    (child): child is HTMLElement => child.tagName === 'H2',
  );
  return heading ?? section;
}

export function resolvePreviewTarget(doc: Document, target: PreviewEditTarget): HTMLElement | null {
  if (target.kind === 'guide-title') {
    return doc.querySelector('h1') as HTMLElement | null;
  }

  const section = findStepSection(doc, target.stepId, target.stepIndex);
  if (!section) return null;
  if (target.kind === 'step-title') return stepHeading(section);

  const blockAttr = `[data-block-index="${target.blockIndex}"]`;

  if (target.caption) {
    const caption = section.querySelector(`${blockAttr} figcaption`);
    if (caption) return caption as HTMLElement;
  }

  if (target.nodePath) {
    const parts = target.nodePath.split('.');
    for (let len = parts.length; len >= 1; len -= 1) {
      const prefix = parts.slice(0, len).join('.');
      const match = section.querySelector(`${blockAttr}[data-node-path="${prefix}"]`);
      if (match) return match as HTMLElement;
    }
  }

  const blockEl = section.querySelector(blockAttr);
  if (blockEl) return blockEl as HTMLElement;

  return stepHeading(section);
}

export function computeCenteredScrollTop(
  rectTop: number,
  rectHeight: number,
  scrollTop: number,
  viewportHeight: number,
  scrollHeight: number,
  margin = 24,
): number | null {
  if (viewportHeight <= 0) return null;
  const effectiveMargin = Math.min(margin, Math.floor(viewportHeight / 4));
  const rectBottom = rectTop + rectHeight;
  const spansViewport =
    rectTop <= effectiveMargin && rectBottom >= viewportHeight - effectiveMargin;
  const insideViewport =
    rectTop >= effectiveMargin && rectBottom <= viewportHeight - effectiveMargin;
  if (insideViewport || spansViewport) return null;

  const absoluteCenter = scrollTop + rectTop + rectHeight / 2;
  const desired = absoluteCenter - viewportHeight / 2;
  const maxScroll = Math.max(0, scrollHeight - viewportHeight);
  const clamped = Math.max(0, Math.min(maxScroll, Math.round(desired)));
  if (clamped === Math.round(scrollTop)) return null;
  return clamped;
}

export function scrollPreviewToTarget(
  doc: Document,
  target: PreviewEditTarget,
  margin = 24,
): boolean {
  const element = resolvePreviewTarget(doc, target);
  if (!element) return false;
  const win = doc.defaultView;
  const scroller = (doc.scrollingElement ?? doc.documentElement) as HTMLElement | null;
  if (!scroller) return false;

  const viewportHeight = win?.innerHeight || scroller.clientHeight;
  const scrollTop = win?.scrollY ?? scroller.scrollTop;
  const scrollHeight = scroller.scrollHeight;
  const rect = element.getBoundingClientRect();
  const nextTop = computeCenteredScrollTop(
    rect.top,
    rect.height,
    scrollTop,
    viewportHeight,
    scrollHeight,
    margin,
  );
  if (nextTop === null) return false;

  if (win?.scrollTo) {
    win.scrollTo({ top: nextTop, behavior: 'auto' });
  } else {
    scroller.scrollTop = nextTop;
  }
  return true;
}
