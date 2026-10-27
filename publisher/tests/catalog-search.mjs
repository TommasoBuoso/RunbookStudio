// Execute the published script against the published HTML; DOM events are the browser boundary.
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { join } from "node:path";
import { pathToFileURL } from "node:url";

// shortcut: decode only the publisher's five escapes; use a full DOM parser if its encoding changes.
const entities = { "&amp;": "&", "&lt;": "<", "&gt;": ">", "&quot;": '"', "&#39;": "'" };
const decodeAttribute = value => value.replace(/&(amp|lt|gt|quot|#39);/g, entity => entities[entity]);
assert.equal(decodeAttribute("&lt;&gt;&quot;&#39;&amp; &amp;lt;"), '<>"\'& &lt;');

const catalog = process.argv[2];
const guides = [];
await new HTMLRewriter().on("#guides li", {
  element(element) {
    guides.push({
      dataset: {
        title: decodeAttribute(element.getAttribute("data-title")),
        tags: decodeAttribute(element.getAttribute("data-tags")),
      },
      hidden: false,
    });
  },
}).transform(new Response(await readFile(join(catalog, "index.html"), "utf8"))).text();
assert.equal(guides.length, 2);
let onInput;
const search = {
  value: "",
  addEventListener(type, listener) {
    assert.equal(type, "input");
    onInput = listener;
  },
};
globalThis.document = {
  getElementById(id) { assert.equal(id, "search"); return search; },
  querySelectorAll(selector) { assert.equal(selector, "#guides li"); return guides; },
};
await import(pathToFileURL(join(catalog, "catalog.js")).href);
assert.equal(typeof onInput, "function");
for (const [query, expected] of [
  ["  RETE  ", ["Controllare <rete> & cartella"]],
  ["ASSISTENZA", ["Controllare <rete> & cartella", "Preparare cartella"]],
  ["inesistente", []],
  ["", ["Controllare <rete> & cartella", "Preparare cartella"]],
]) {
  search.value = query;
  onInput();
  assert.deepEqual(guides.filter(guide => !guide.hidden).map(guide => guide.dataset.title), expected);
}

const checkbox = { checked: true };
let onPageShow;
globalThis.window = {
  addEventListener(type, listener) { assert.equal(type, "pageshow"); onPageShow = listener; },
};
globalThis.document = {
  querySelectorAll(selector) {
    if (selector === 'input[type="checkbox"]') return [checkbox];
    assert.equal(selector, "button[data-copy]");
    return [];
  },
};
await import(pathToFileURL(join(process.argv[3], "reader.js")).href);
assert.equal(typeof onPageShow, "function");
onPageShow();
assert.equal(checkbox.checked, false);
checkbox.checked = true;
onPageShow();
assert.equal(checkbox.checked, false);
