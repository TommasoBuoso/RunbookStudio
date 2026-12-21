import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import type { VerifyStep, VerifyStepId } from './verify-plan';

const CODE_EXTENSIONS = new Set(['.rs', '.ts', '.js', '.mjs', '.svelte', '.css', '.ps1', '.html']);

export type VerifyCacheData = Partial<Record<VerifyStepId, string>>;

function extensionOf(path: string): string {
  const match = path.match(/(\.[^.]+)$/);
  return match ? match[1] : '';
}

export function stepMatchesInputPath(stepId: VerifyStepId, path: string): boolean {
  switch (stepId) {
    case 'lint:comments':
      return (
        CODE_EXTENSIONS.has(extensionOf(path)) ||
        path === 'scripts/comment-baseline.json' ||
        path === 'package.json'
      );
    case 'test:unit':
      return (
        path.startsWith('src/') ||
        path.startsWith('scripts/') ||
        path === 'package.json' ||
        path === 'bun.lock' ||
        /^tsconfig[^/]*\.json$/.test(path)
      );
    case 'build':
      return (
        path.startsWith('src/') ||
        path.startsWith('public/') ||
        path === 'index.html' ||
        path === 'package.json' ||
        path === 'bun.lock' ||
        /^vite\.config\.[^/]+$/.test(path) ||
        /^tsconfig[^/]*\.json$/.test(path) ||
        path.startsWith('scripts/verify') ||
        path.startsWith('scripts/third-party-notices') ||
        path === 'scripts/generate-third-party-notices.ts'
      );
    case 'lint:rust':
      return (
        path.startsWith('publisher/') ||
        path.startsWith('recorder/') ||
        path.startsWith('src-tauri/') ||
        path === 'Cargo.toml' ||
        path === 'Cargo.lock' ||
        path === 'package.json'
      );
    case 'build:examples':
      return (
        path.startsWith('publisher/') ||
        path.startsWith('recorder/') ||
        path.startsWith('fixtures/') ||
        path === 'Cargo.toml' ||
        path === 'Cargo.lock' ||
        path === 'package.json'
      );
    case 'test:rust':
      return (
        path.startsWith('publisher/') ||
        path.startsWith('recorder/') ||
        path.startsWith('src-tauri/') ||
        path.startsWith('fixtures/') ||
        path === 'Cargo.toml' ||
        path === 'Cargo.lock'
      );
    case 'test:ui':
      return (
        path.startsWith('src/') ||
        path.startsWith('public/') ||
        path === 'index.html' ||
        path.startsWith('tests/') ||
        path.startsWith('fixtures/') ||
        path.startsWith('publisher/') ||
        path.startsWith('recorder/') ||
        path === 'package.json' ||
        path === 'bun.lock' ||
        /^vite\.config\.[^/]+$/.test(path) ||
        /^playwright\.config\.[^/]+$/.test(path)
      );
  }
}

export function requiredOutputsExist(stepId: VerifyStepId, rootDir: string, env: Record<string, string | undefined>): boolean {
  if (stepId === 'build') {
    return existsSync(resolve(rootDir, 'dist', 'index.html'));
  }
  if (stepId === 'build:examples') {
    const targetDir = env.CARGO_TARGET_DIR?.trim()
      ? resolve(rootDir, env.CARGO_TARGET_DIR.trim())
      : resolve(rootDir, 'target');
    const ext = process.platform === 'win32' ? '.exe' : '';
    return (
      existsSync(resolve(targetDir, 'debug', 'examples', `publish_sample${ext}`)) &&
      existsSync(resolve(targetDir, 'debug', 'examples', `video_sample${ext}`))
    );
  }
  return true;
}

export function computeStepFingerprint(
  step: VerifyStep,
  workspaceFiles: readonly string[],
  fileHashes: Map<string, string>,
  env: Record<string, string | undefined>
): string {
  const hasher = new Bun.CryptoHasher('sha256');
  hasher.update(`step:${step.id}\0`);
  hasher.update(`cmd:${JSON.stringify(step.command)}\0`);
  for (const key of ['CI', 'CARGO_TARGET_DIR', 'PLAYWRIGHT_PORT', 'PLAYWRIGHT_WORKERS']) {
    hasher.update(`env:${key}=${env[key] ?? ''}\0`);
  }
  for (const path of workspaceFiles) {
    if (!stepMatchesInputPath(step.id, path)) continue;
    const hash = fileHashes.get(path);
    if (hash === undefined) continue;
    hasher.update(`file:${path}=${hash}\0`);
  }
  return hasher.digest('hex');
}

export function hashWorkspaceFiles(rootDir: string, workspaceFiles: readonly string[]): Map<string, string> {
  const hashes = new Map<string, string>();
  for (const relPath of workspaceFiles) {
    const absPath = resolve(rootDir, relPath);
    if (!existsSync(absPath)) continue;
    try {
      const bytes = readFileSync(absPath);
      const hasher = new Bun.CryptoHasher('sha256');
      hasher.update(bytes);
      hashes.set(relPath, hasher.digest('hex'));
    } catch {
      continue;
    }
  }
  return hashes;
}

export function readVerifyCache(cachePath: string): VerifyCacheData {
  if (!existsSync(cachePath)) return {};
  try {
    const parsed = JSON.parse(readFileSync(cachePath, 'utf8'));
    if (parsed && typeof parsed === 'object') return parsed as VerifyCacheData;
  } catch {
    return {};
  }
  return {};
}

export function writeVerifyCache(cachePath: string, data: VerifyCacheData): void {
  mkdirSync(dirname(cachePath), { recursive: true });
  writeFileSync(cachePath, `${JSON.stringify(data, null, 2)}\n`, 'utf8');
}
