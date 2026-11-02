// Execute the published script against the published HTML; DOM events are the browser boundary.
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { join } from "node:path";
import { pathToFileURL } from "node:url";
import { runInNewContext } from "node:vm";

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

const reader = await readFile(join(process.argv[3], "reader.js"), "utf8");
for (const stored of [null, "light", "dark", "invalid", "blocked", "read-only"]) {
  const checkbox = { checked: true };
  let onPageShow, onClick, inserted;
  const attributes = {};
  const button = {
    setAttribute(name, value) { attributes[name] = value; },
    addEventListener(type, listener) { assert.equal(type, "click"); onClick = listener; },
  };
  const document = {
    documentElement: { dataset: {} },
    body: { prepend(element) { inserted = element; } },
    createElement(tag) { assert.equal(tag, "button"); return button; },
    querySelectorAll(selector) {
      if (selector === 'input[type="checkbox"]') return [checkbox];
      assert.equal(selector, "button[data-copy]");
      return [];
    },
  };
  let saved;
  const context = {
    document,
    window: { addEventListener(type, listener) { assert.equal(type, "pageshow"); onPageShow = listener; } },
    get localStorage() {
      if (stored === "blocked") throw new Error("Storage blocked for file://");
      return {
        getItem(key) { assert.equal(key, "runbook-reader-theme"); return stored; },
        setItem(key, value) {
          assert.equal(key, "runbook-reader-theme");
          if (stored === "read-only") throw new Error("Storage read-only");
          saved = value;
        },
      };
    },
  };
  runInNewContext(reader, context);
  assert.equal(inserted, button);
  assert.equal(button.type, "button");
  assert.equal(attributes["aria-label"], "Modalità scura");
  const initial = stored === "dark" ? "dark" : "light";
  assert.equal(button.textContent, initial === "dark" ? "☀" : "☾");
  assert.equal(document.documentElement.dataset.theme, initial);
  assert.equal(attributes["aria-pressed"], String(initial === "dark"));
  onClick();
  const toggled = initial === "dark" ? "light" : "dark";
  assert.equal(button.textContent, toggled === "dark" ? "☀" : "☾");
  assert.equal(document.documentElement.dataset.theme, toggled);
  assert.equal(attributes["aria-pressed"], String(toggled === "dark"));
  if (stored !== "blocked" && stored !== "read-only") assert.equal(saved, toggled);
  onClick();
  assert.equal(document.documentElement.dataset.theme, initial);
  onPageShow();
  assert.equal(checkbox.checked, false);
  checkbox.checked = true;
  onPageShow();
  assert.equal(checkbox.checked, false);
}
