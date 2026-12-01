import { execFileSync } from "node:child_process";
import { existsSync, readFileSync, writeFileSync } from "node:fs";
import { resolve } from "node:path";

const CODE_EXTENSIONS = new Set([".rs", ".ts", ".js", ".mjs", ".svelte", ".css", ".ps1", ".html"]);
const BASELINE_PATH = resolve(import.meta.dir, "comment-baseline.json");

interface FoundComment {
  line: number;
  text: string;
}

function extensionOf(file: string): string {
  const match = file.match(/(\.[^.]+)$/);
  return match ? match[1] : "";
}

function scanComments(file: string, content: string): FoundComment[] {
  const ext = extensionOf(file);
  const allowHash = ext === ".ps1";
  const allowHtml = ext === ".svelte" || ext === ".html";
  const allowSlashLine = !allowHash && ext !== ".css" && ext !== ".html";
  const allowSlashBlock = !allowHash && ext !== ".html";
  const comments: FoundComment[] = [];
  let i = 0;
  let line = 1;
  const n = content.length;

  while (i < n) {
    const ch = content[i];
    const next = i + 1 < n ? content[i + 1] : "";

    if (ext === ".rs" && ch === "r" && (next === '"' || next === "#")) {
      let j = i + 1;
      let hashes = 0;
      while (j < n && content[j] === "#") {
        hashes++;
        j++;
      }
      if (j < n && content[j] === '"') {
        j++;
        while (j < n) {
          if (content[j] === "\n") line++;
          if (content[j] === '"') {
            let k = j + 1;
            let matched = 0;
            while (matched < hashes && k < n && content[k] === "#") {
              matched++;
              k++;
            }
            if (matched === hashes) {
              i = k;
              break;
            }
          }
          j++;
        }
        if (j >= n) break;
        continue;
      }
    }

    if (ch === '"' || ch === "'" || (ch === "`" && ext !== ".rs" && ext !== ".ps1")) {
      if (ext === ".rs" && ch === "'") {
        if (content[i + 1] === "\\") {
          i += 2;
          while (i < n && content[i] !== "'" && content[i] !== "\n") i++;
          if (i < n && content[i] === "'") i++;
          continue;
        }
        if (i + 2 < n && content[i + 2] === "'") {
          i += 3;
          continue;
        }
        i++;
        continue;
      }
      const quote = ch;
      i++;
      while (i < n) {
        if (content[i] === "\n") line++;
        if (content[i] === "\\" && ext !== ".ps1") {
          i += 2;
          continue;
        }
        if (ext === ".ps1" && content[i] === "`" && quote === '"') {
          i += 2;
          continue;
        }
        if (content[i] === quote) {
          i++;
          break;
        }
        i++;
      }
      continue;
    }

    if (allowHtml && content.startsWith("<!--", i)) {
      const start = i;
      const startLine = line;
      i += 4;
      while (i < n && !content.startsWith("-->", i)) {
        if (content[i] === "\n") line++;
        i++;
      }
      if (content.startsWith("-->", i)) i += 3;
      comments.push({ line: startLine, text: content.slice(start, i) });
      continue;
    }

    if (allowHash) {
      if (ch === "<" && next === "#") {
        const start = i;
        const startLine = line;
        i += 2;
        while (i < n && !(content[i] === "#" && content[i + 1] === ">")) {
          if (content[i] === "\n") line++;
          i++;
        }
        if (i < n) i += 2;
        comments.push({ line: startLine, text: content.slice(start, i) });
        continue;
      }
      if (ch === "#") {
        const start = i;
        const startLine = line;
        while (i < n && content[i] !== "\n" && content[i] !== "\r") i++;
        comments.push({ line: startLine, text: content.slice(start, i) });
        continue;
      }
    }

    if (allowSlashLine && ch === "/" && next === "/") {
      const start = i;
      const startLine = line;
      while (i < n && content[i] !== "\n" && content[i] !== "\r") i++;
      comments.push({ line: startLine, text: content.slice(start, i) });
      continue;
    }

    if (allowSlashBlock && ch === "/" && next === "*") {
      const start = i;
      const startLine = line;
      i += 2;
      while (i < n && !(content[i] === "*" && content[i + 1] === "/")) {
        if (content[i] === "\n") line++;
        i++;
      }
      if (i < n) i += 2;
      comments.push({ line: startLine, text: content.slice(start, i) });
      continue;
    }

    if (ch === "\n") line++;
    i++;
  }

  return comments;
}

function listCandidateFiles(): string[] {
  const output = execFileSync(
    "git",
    ["ls-files", "--cached", "--others", "--exclude-standard"],
    { encoding: "utf8" }
  );
  return output
    .split(/\r?\n/)
    .map((f) => f.trim().replaceAll("\\", "/"))
    .filter((f) => f.length > 0 && CODE_EXTENSIONS.has(extensionOf(f)) && existsSync(f))
    .sort();
}

function readBaseline(): Record<string, number> {
  if (!existsSync(BASELINE_PATH)) return {};
  return JSON.parse(readFileSync(BASELINE_PATH, "utf8")) as Record<string, number>;
}

const args = new Set(process.argv.slice(2));
const updateBaseline = args.has("--update-baseline");
const listMode = args.has("--list");

const files = listCandidateFiles();
const foundByFile = new Map<string, FoundComment[]>();
for (const file of files) {
  const found = scanComments(file, readFileSync(file, "utf8"));
  if (found.length > 0) foundByFile.set(file, found);
}

if (listMode) {
  let total = 0;
  for (const [file, comments] of foundByFile) {
    for (const c of comments) {
      total++;
      console.log(`${file}:${c.line}: ${c.text.replace(/\r?\n/g, "\\n")}`);
    }
  }
  console.log(`\nTotal remaining comments: ${total}`);
  process.exit(0);
}

const baseline = readBaseline();

if (updateBaseline) {
  const next: Record<string, number> = {};
  const regressions: string[] = [];
  for (const [file, comments] of foundByFile) {
    const allowed = baseline[file] ?? 0;
    if (comments.length > allowed) {
      regressions.push(`${file}: ${comments.length} > baseline ${allowed}`);
    }
    next[file] = comments.length;
  }
  if (regressions.length > 0) {
    console.error("Cannot loosen comment ratchet baseline:");
    for (const r of regressions) console.error(`  - ${r}`);
    process.exit(1);
  }
  const sorted = Object.fromEntries(Object.entries(next).sort(([a], [b]) => a.localeCompare(b)));
  writeFileSync(BASELINE_PATH, `${JSON.stringify(sorted, null, 2)}\n`, "utf8");
  const total = Object.values(sorted).reduce((sum, n) => sum + n, 0);
  console.log(`Updated comment baseline: ${total} comments across ${Object.keys(sorted).length} files.`);
  process.exit(0);
}

const violations: string[] = [];
const staleEntries: string[] = [];

for (const [file, comments] of foundByFile) {
  const allowed = baseline[file] ?? 0;
  if (comments.length > allowed) {
    violations.push(`${file}: found ${comments.length} comment(s), ratchet allows ${allowed}`);
    for (const c of comments) {
      violations.push(`  ${file}:${c.line}: ${c.text.replace(/\r?\n/g, "\\n")}`);
    }
  } else if (comments.length < allowed) {
    staleEntries.push(`${file}: found ${comments.length}, baseline is ${allowed}`);
  }
}

for (const [file, allowed] of Object.entries(baseline)) {
  if (allowed > 0 && !foundByFile.has(file)) {
    staleEntries.push(`${file}: found 0, baseline is ${allowed}`);
  }
}

if (violations.length > 0) {
  console.error("Code comments are banned by the ratchet lint rule:\n");
  for (const line of violations) console.error(line);
  console.error("\nDelete the comment, move real decisions to docs/adr/, or file an issue for excuses.");
  process.exit(1);
}

if (staleEntries.length > 0) {
  console.error("Comment count decreased! Tighten the ratchet baseline with: bun run lint:comments -- --update-baseline\n");
  for (const line of staleEntries) console.error(`  - ${line}`);
  process.exit(1);
}

const remaining = [...foundByFile.values()].reduce((sum, list) => sum + list.length, 0);
console.log(`lint:comments passed (${remaining} baseline comment(s) remaining across ${foundByFile.size} file(s)).`);
