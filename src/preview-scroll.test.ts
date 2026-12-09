import { describe, expect, test } from 'bun:test';
import { parseHTML } from 'linkedom';
import {
  computeCenteredScrollTop,
  resolvePreviewTarget,
  scrollPreviewToTarget,
} from './preview-scroll';

function previewDoc(body: string): Document {
  const { document } = parseHTML(`<!doctype html><html><body>${body}</body></html>`);
  return document as unknown as Document;
}

describe('resolvePreviewTarget', () => {
  const doc = previewDoc(`
    <h1>Titolo Guida</h1>
    <main>
      <section id="s1">
        <h2>Primo passaggio</h2>
        <p data-block-index="0" data-node-path="0">Paragrafo uno</p>
        <ul data-block-index="0" data-node-path="1">
          <li data-block-index="0" data-node-path="1.0"><p data-block-index="0" data-node-path="1.0.0">Voce A</p></li>
          <li data-block-index="0" data-node-path="1.1"><p data-block-index="0" data-node-path="1.1.0">Voce B</p></li>
        </ul>
        <table data-block-index="0" data-node-path="2">
          <tbody>
            <tr data-block-index="0" data-node-path="2.0"><th data-block-index="0" data-node-path="2.0.0"><p data-block-index="0" data-node-path="2.0.0.0">Int</p></th></tr>
            <tr data-block-index="0" data-node-path="2.1"><td data-block-index="0" data-node-path="2.1.0"><p data-block-index="0" data-node-path="2.1.0.0">Cella</p></td></tr>
          </tbody>
        </table>
        <aside data-block-index="1" class="warning"><p>Avviso</p></aside>
        <figure data-preview-media="image" data-step-index="0" data-block-index="2">
          <div class="preview-media-slot">Caricamento</div>
          <figcaption>Descrizione immagine — apri per ingrandire</figcaption>
        </figure>
      </section>
      <section id="s2">
        <h2>Secondo passaggio</h2>
      </section>
    </main>
  `);

  test('resolves guide title and step title', () => {
    expect(resolvePreviewTarget(doc, { kind: 'guide-title' })?.textContent).toBe('Titolo Guida');
    expect(
      resolvePreviewTarget(doc, { kind: 'step-title', stepId: 's2', stepIndex: 1 })?.textContent,
    ).toBe('Secondo passaggio');
  });

  test('resolves exact rich-text node path and walks up prefixes when deeper node is absent', () => {
    expect(
      resolvePreviewTarget(doc, {
        kind: 'block',
        stepId: 's1',
        stepIndex: 0,
        blockIndex: 0,
        nodePath: '1.1.0',
      })?.textContent,
    ).toBe('Voce B');

    expect(
      resolvePreviewTarget(doc, {
        kind: 'block',
        stepId: 's1',
        stepIndex: 0,
        blockIndex: 0,
        nodePath: '2.1.9',
      })?.tagName,
    ).toBe('TR');
  });

  test('resolves non-text blocks, media captions, and falls back to step heading if block missing', () => {
    expect(
      resolvePreviewTarget(doc, { kind: 'block', stepId: 's1', stepIndex: 0, blockIndex: 1 })
        ?.tagName,
    ).toBe('ASIDE');

    expect(
      resolvePreviewTarget(doc, {
        kind: 'block',
        stepId: 's1',
        stepIndex: 0,
        blockIndex: 2,
        caption: true,
      })?.tagName,
    ).toBe('FIGCAPTION');

    expect(
      resolvePreviewTarget(doc, { kind: 'block', stepId: 's2', stepIndex: 1, blockIndex: 0 })
        ?.textContent,
    ).toBe('Secondo passaggio');
  });
});

describe('computeCenteredScrollTop', () => {
  test('returns null when element is already comfortably inside viewport', () => {
    expect(computeCenteredScrollTop(100, 40, 200, 500, 2000, 24)).toBeNull();
  });

  test('centers vertically when element is below viewport', () => {
    expect(computeCenteredScrollTop(620, 40, 200, 500, 2000, 24)).toBe(590);
  });

  test('centers vertically when element is above viewport and clamps to bounds', () => {
    expect(computeCenteredScrollTop(-180, 40, 200, 500, 2000, 24)).toBe(0);
    expect(computeCenteredScrollTop(1900, 40, 200, 500, 2000, 24)).toBe(1500);
  });

  test('does not scroll when a tall element already spans the viewport', () => {
    expect(computeCenteredScrollTop(-40, 700, 100, 500, 2000, 24)).toBeNull();
  });
});

describe('scrollPreviewToTarget', () => {
  test('performs instant centered scroll only when target is out of view', () => {
    const doc = previewDoc('<main><section id="s1"><h2>Passo</h2><p data-block-index="0" data-node-path="0">Testo</p></section></main>');
    const targetEl = doc.querySelector('p') as HTMLElement;
    let currentScroll = 0;
    const calls: ScrollToOptions[] = [];

    Object.defineProperty(doc, 'scrollingElement', {
      value: { clientHeight: 400, scrollHeight: 2000, get scrollTop() { return currentScroll; } },
      configurable: true,
    });
    Object.defineProperty(doc, 'defaultView', {
      value: {
        innerHeight: 400,
        get scrollY() { return currentScroll; },
        scrollTo(options: ScrollToOptions) {
          calls.push(options);
          currentScroll = options.top ?? currentScroll;
        },
      },
      configurable: true,
    });

    targetEl.getBoundingClientRect = () =>
      ({ top: 700 - currentScroll, height: 40, bottom: 740 - currentScroll }) as DOMRect;

    const scrolled = scrollPreviewToTarget(doc, {
      kind: 'block',
      stepId: 's1',
      stepIndex: 0,
      blockIndex: 0,
      nodePath: '0',
    });
    expect(scrolled).toBe(true);
    expect(calls).toEqual([{ top: 520, behavior: 'auto' }]);

    const scrolledAgain = scrollPreviewToTarget(doc, {
      kind: 'block',
      stepId: 's1',
      stepIndex: 0,
      blockIndex: 0,
      nodePath: '0',
    });
    expect(scrolledAgain).toBe(false);
    expect(calls).toHaveLength(1);
  });
});
