import type { Block, Project } from './projects';

export type PreviewPatchHooks = {
  mediaKey: (projectId: string, block: Block) => string | null;
  getFigureKey: (figure: HTMLElement) => string | undefined;
  onReuseFigure: (figure: HTMLElement, key: string, alt: string) => void;
  onAddFigure: (figure: HTMLElement, key: string | null) => void;
  onRemoveFigure: (figure: HTMLElement) => void;
};

function figureKeyFromSnapshot(figure: HTMLElement, snapshot: Project, mediaKey: PreviewPatchHooks['mediaKey']): string | null {
  const stepIndex = Number(figure.dataset.stepIndex);
  const blockIndex = Number(figure.dataset.blockIndex);
  const block = snapshot.steps[stepIndex]?.blocks[blockIndex];
  return block ? mediaKey(snapshot.id, block) : null;
}

function updateReusedFigure(existing: HTMLElement, next: HTMLElement) {
  existing.dataset.stepIndex = next.dataset.stepIndex ?? '';
  existing.dataset.blockIndex = next.dataset.blockIndex ?? '';
  existing.dataset.mediaPath = next.dataset.mediaPath ?? '';
  const nextAlt = next.dataset.mediaAlt ?? '';
  existing.dataset.mediaAlt = nextAlt;
  const existingCaption = existing.querySelector('figcaption');
  const nextCaption = next.querySelector('figcaption');
  if (existingCaption && nextCaption && existingCaption.textContent !== nextCaption.textContent) {
    existingCaption.textContent = nextCaption.textContent;
  }
  const img = existing.querySelector('img');
  if (img && img.alt !== nextAlt) img.alt = nextAlt;
  const video = existing.querySelector('video');
  if (video) {
    if (video.getAttribute('aria-label') !== nextAlt) video.setAttribute('aria-label', nextAlt);
    if (video.textContent !== nextAlt) video.textContent = nextAlt;
  }
}

function isManagedContainerOrMedia(node: Element): boolean {
  return node.matches('figure[data-preview-media], section[id], main');
}

type ReconcileContext = {
  doc: globalThis.Document;
  figureMapping: Map<HTMLElement, HTMLElement>;
  addedFigures: { figure: HTMLElement; key: string | null }[];
  snapshot: Project;
  mediaKey: PreviewPatchHooks['mediaKey'];
};

function reconcileChildren(
  ctx: ReconcileContext,
  currentParent: HTMLElement,
  nextParent: HTMLElement,
) {
  const { doc, figureMapping, addedFigures, snapshot, mediaKey } = ctx;
  const existingMain = Array.from(currentParent.children).find(
    (child): child is HTMLElement => child.tagName === 'MAIN',
  );
  const existingSections = new Map<string, HTMLElement>();
  for (const child of Array.from(currentParent.children)) {
    if (child.tagName === 'SECTION' && child.id) {
      existingSections.set(child.id, child as HTMLElement);
    }
  }

  const desiredChildren: Node[] = [];
  const preservedSet = new Set<Node>();

  for (const nextChild of Array.from(nextParent.childNodes)) {
    if (nextChild instanceof Element) {
      if (nextChild.matches('figure[data-preview-media]')) {
        const nextFigure = nextChild as HTMLElement;
        const reused = figureMapping.get(nextFigure);
        if (reused) {
          desiredChildren.push(reused);
          preservedSet.add(reused);
        } else {
          const imported = doc.importNode(nextFigure, true) as HTMLElement;
          addedFigures.push({
            figure: imported,
            key: figureKeyFromSnapshot(nextFigure, snapshot, mediaKey),
          });
          desiredChildren.push(imported);
        }
        continue;
      }
      if (nextChild.tagName === 'MAIN') {
        const targetMain = existingMain ?? doc.createElement('main');
        reconcileChildren(ctx, targetMain, nextChild as HTMLElement);
        desiredChildren.push(targetMain);
        if (existingMain) preservedSet.add(targetMain);
        continue;
      }
      if (nextChild.tagName === 'SECTION' && nextChild.id) {
        const existingSection = existingSections.get(nextChild.id);
        const targetSection = existingSection ?? doc.createElement('section');
        if (!existingSection) targetSection.id = nextChild.id;
        reconcileChildren(ctx, targetSection, nextChild as HTMLElement);
        desiredChildren.push(targetSection);
        if (existingSection) preservedSet.add(targetSection);
        continue;
      }
      desiredChildren.push(doc.importNode(nextChild, true));
      continue;
    }
    desiredChildren.push(doc.importNode(nextChild, true));
  }

  let cursor = currentParent.firstChild;
  for (const desired of desiredChildren) {
    if (desired === cursor) {
      cursor = cursor.nextSibling;
      continue;
    }
    if (preservedSet.has(desired) && desired.parentNode === currentParent) {
      while (cursor && cursor !== desired && !preservedSet.has(cursor)) {
        const next = cursor.nextSibling;
        cursor.remove();
        cursor = next;
      }
      if (desired === cursor) {
        cursor = cursor.nextSibling;
        continue;
      }
    }
    if (
      cursor &&
      desired.nodeType === Node.ELEMENT_NODE &&
      cursor.nodeType === Node.ELEMENT_NODE &&
      !isManagedContainerOrMedia(desired as Element) &&
      !isManagedContainerOrMedia(cursor as Element) &&
      (desired as Element).outerHTML === (cursor as Element).outerHTML
    ) {
      cursor = cursor.nextSibling;
      continue;
    }
    if (
      cursor &&
      desired.nodeType === Node.TEXT_NODE &&
      cursor.nodeType === Node.TEXT_NODE &&
      desired.textContent === cursor.textContent
    ) {
      cursor = cursor.nextSibling;
      continue;
    }
    currentParent.insertBefore(desired, cursor);
  }
  while (cursor) {
    const next = cursor.nextSibling;
    cursor.remove();
    cursor = next;
  }
}

export function reconcilePreviewBody(
  doc: globalThis.Document,
  nextHtml: string,
  snapshot: Project,
  hooks: PreviewPatchHooks,
) {
  const parsed = new DOMParser().parseFromString(nextHtml, 'text/html');
  const existingFigures = Array.from(doc.body.querySelectorAll<HTMLElement>('figure[data-preview-media]'));
  const existingByKey = new Map<string, HTMLElement[]>();
  for (const figure of existingFigures) {
    const key = hooks.getFigureKey(figure);
    if (!key) continue;
    const bucket = existingByKey.get(key);
    if (bucket) bucket.push(figure);
    else existingByKey.set(key, [figure]);
  }

  const figureMapping = new Map<HTMLElement, HTMLElement>();
  const reusedFigures = new Set<HTMLElement>();
  for (const nextFigure of Array.from(parsed.body.querySelectorAll<HTMLElement>('figure[data-preview-media]'))) {
    const key = figureKeyFromSnapshot(nextFigure, snapshot, hooks.mediaKey);
    if (!key) continue;
    const bucket = existingByKey.get(key);
    if (!bucket?.length) continue;
    const nextStepId = nextFigure.closest('section')?.id ?? '';
    const sameStepIndex = bucket.findIndex(item => (item.closest('section')?.id ?? '') === nextStepId);
    const chosen = bucket.splice(sameStepIndex >= 0 ? sameStepIndex : 0, 1)[0];
    figureMapping.set(nextFigure, chosen);
    reusedFigures.add(chosen);
    updateReusedFigure(chosen, nextFigure);
    hooks.onReuseFigure(chosen, key, nextFigure.dataset.mediaAlt ?? '');
  }

  for (const figure of existingFigures) {
    if (!reusedFigures.has(figure)) hooks.onRemoveFigure(figure);
  }

  const addedFigures: { figure: HTMLElement; key: string | null }[] = [];
  reconcileChildren(
    { doc, figureMapping, addedFigures, snapshot, mediaKey: hooks.mediaKey },
    doc.body,
    parsed.body,
  );

  for (const { figure, key } of addedFigures) {
    hooks.onAddFigure(figure, key);
  }
}
