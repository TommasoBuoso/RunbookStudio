import { resolve } from 'node:path';
import {
  computeStepFingerprint,
  hashWorkspaceFiles,
  readVerifyCache,
  requiredOutputsExist,
  writeVerifyCache,
  type VerifyCacheData,
} from './verify-cache';
import {
  buildVerifyPlan,
  mergeChangedFileSources,
  type VerifyMode,
  type VerifyPlan,
  type VerifyStep,
  type VerifyStepId,
} from './verify-plan';

interface StepResult {
  step: VerifyStep;
  exitCode: number;
  durationMs: number;
  stdout: string;
  stderr: string;
  cached?: boolean;
}

interface GitOutput {
  exitCode: number;
  stdout: string;
}

async function runGit(args: string[]): Promise<GitOutput> {
  const proc = Bun.spawn(['git', '-c', 'core.quotepath=false', ...args], {
    stdout: 'pipe',
    stderr: 'pipe',
  });
  const [exitCode, stdout] = await Promise.all([proc.exited, new Response(proc.stdout).text()]);
  return { exitCode, stdout };
}

function splitLines(text: string): string[] {
  return text
    .split(/\r?\n/)
    .map((line) => line.trim())
    .filter((line) => line.length > 0);
}

async function resolveChangedFiles(): Promise<{ files: string[] | null; reason?: string }> {
  const mergeBase = await runGit(['merge-base', 'main', 'HEAD']);
  const baseCommit = mergeBase.stdout.trim();
  if (mergeBase.exitCode !== 0 || baseCommit.length === 0) {
    return {
      files: null,
      reason: 'Unable to resolve git merge-base with main',
    };
  }

  const [committed, workingTree, untracked] = await Promise.all([
    runGit(['diff', '--name-only', '--no-renames', `${baseCommit}..HEAD`]),
    runGit(['diff', '--name-only', '--no-renames', 'HEAD']),
    runGit(['ls-files', '--others', '--exclude-standard']),
  ]);

  if (committed.exitCode !== 0 || workingTree.exitCode !== 0 || untracked.exitCode !== 0) {
    return {
      files: null,
      reason: 'Unable to inspect git diff or working tree against main',
    };
  }

  return {
    files: mergeChangedFileSources({
      committed: splitLines(committed.stdout),
      workingTree: splitLines(workingTree.stdout),
      untracked: splitLines(untracked.stdout),
    }),
  };
}

function parseMode(argv: string[]): VerifyMode {
  return argv.includes('--changed') ? 'changed' : 'full';
}

function isCacheEnabled(argv: string[]): boolean {
  if (argv.includes('--no-cache')) return false;
  if (process.env.VERIFY_NO_CACHE === '1' || process.env.VERIFY_NO_CACHE === 'true') return false;
  return true;
}

async function listWorkspaceFiles(): Promise<string[]> {
  const result = await runGit(['ls-files', '--cached', '--others', '--exclude-standard']);
  if (result.exitCode !== 0) return [];
  return splitLines(result.stdout)
    .map((item) => item.replaceAll('\\', '/'))
    .sort();
}

function formatDuration(durationMs: number): string {
  return `${(durationMs / 1000).toFixed(2)}s`;
}

async function runStep(step: VerifyStep): Promise<StepResult> {
  const startedAt = performance.now();
  const proc = Bun.spawn(step.command, {
    stdout: 'pipe',
    stderr: 'pipe',
  });
  const [exitCode, stdout, stderr] = await Promise.all([
    proc.exited,
    new Response(proc.stdout).text(),
    new Response(proc.stderr).text(),
  ]);
  return {
    step,
    exitCode,
    durationMs: performance.now() - startedAt,
    stdout,
    stderr,
  };
}

const MAX_FAILURE_OUTPUT_CHARS = 12000;

function printFailureOutput(result: StepResult): void {
  console.error(`\n--- ${result.step.id} failed (exit ${result.exitCode}) ---`);
  const parts: string[] = [];
  if (result.stdout.trim().length > 0) {
    parts.push(result.stdout.trimEnd());
  }
  if (result.stderr.trim().length > 0) {
    parts.push(result.stderr.trimEnd());
  }
  const combined = parts.join('\n');
  if (combined.length === 0) return;
  if (combined.length > MAX_FAILURE_OUTPUT_CHARS) {
    const omitted = combined.length - MAX_FAILURE_OUTPUT_CHARS;
    console.error(`[verify] ... omitted ${omitted} leading chars ...`);
    console.error(combined.slice(-MAX_FAILURE_OUTPUT_CHARS));
    return;
  }
  console.error(combined);
}

function printSummary(plan: VerifyPlan, results: Map<VerifyStepId, StepResult>, totalMs: number): void {
  const maxLabel = plan.steps.length > 0 ? Math.max(...plan.steps.map((step) => step.id.length)) : 0;
  console.log('\nVerify summary:');
  for (const step of plan.steps) {
    const result = results.get(step.id);
    const label = step.id.padEnd(maxLabel);
    if (!result) {
      console.log(`  SKIP  ${label}  -`);
    } else if (result.cached) {
      console.log(`  CACHE ${label}  ${formatDuration(result.durationMs)}`);
    } else if (result.exitCode === 0) {
      console.log(`  PASS  ${label}  ${formatDuration(result.durationMs)}`);
    } else {
      console.log(`  FAIL  ${label}  ${formatDuration(result.durationMs)} (exit ${result.exitCode})`);
    }
  }
  console.log(`Total: ${formatDuration(totalMs)}`);
}

async function executeVerifyPlan(plan: VerifyPlan, useCache: boolean): Promise<number> {
  const totalStart = performance.now();
  const rootDir = process.cwd();
  const cachePath = resolve(rootDir, 'node_modules', '.cache', 'runbook-verify-cache.json');
  const cache: VerifyCacheData = useCache ? readVerifyCache(cachePath) : {};
  const fingerprints = new Map<VerifyStepId, string>();
  if (useCache && plan.steps.length > 0) {
    const workspaceFiles = await listWorkspaceFiles();
    const fileHashes = hashWorkspaceFiles(rootDir, workspaceFiles);
    for (const step of plan.steps) {
      fingerprints.set(step.id, computeStepFingerprint(step, workspaceFiles, fileHashes, process.env));
    }
  }
  let cacheDirty = false;
  const pending = new Map<VerifyStepId, VerifyStep>(plan.steps.map((step) => [step.id, step]));
  const completed = new Set<VerifyStepId>();
  const results = new Map<VerifyStepId, StepResult>();
  const running = new Map<VerifyStepId, Promise<StepResult>>();
  const failed: StepResult[] = [];

  const scheduleReady = (): void => {
    if (failed.length > 0) return;
    let progressed = true;
    while (progressed) {
      progressed = false;
      for (const [id, step] of pending) {
        if (step.dependsOn.every((dep) => completed.has(dep))) {
          pending.delete(id);
          const fp = fingerprints.get(id);
          if (useCache && fp && cache[id] === fp && requiredOutputsExist(id, rootDir, process.env)) {
            completed.add(id);
            results.set(id, { step, exitCode: 0, durationMs: 0, stdout: '', stderr: '', cached: true });
            console.log(`[verify] cache ${step.id} (0.00s)`);
            progressed = true;
            continue;
          }
          console.log(`[verify] start ${step.id}`);
          running.set(id, runStep(step));
        }
      }
    }
  };

  if (plan.fallbackReason) {
    console.log(`[verify] fallback to full: ${plan.fallbackReason}`);
  }
  console.log(`[verify] mode: ${plan.mode} (${plan.steps.length} steps${useCache ? '' : ', no-cache'})`);
  if (plan.steps.length === 0) {
    console.log('[verify] no impacted verification steps');
    printSummary(plan, results, performance.now() - totalStart);
    return 0;
  }
  scheduleReady();

  while (running.size > 0) {
    const finished = await Promise.race(running.values());
    running.delete(finished.step.id);
    results.set(finished.step.id, finished);

    if (finished.exitCode === 0) {
      completed.add(finished.step.id);
      const fp = fingerprints.get(finished.step.id);
      if (useCache && fp) {
        cache[finished.step.id] = fp;
        cacheDirty = true;
      }
      console.log(`[verify] pass  ${finished.step.id} (${formatDuration(finished.durationMs)})`);
      scheduleReady();
    } else {
      failed.push(finished);
      console.error(
        `[verify] fail  ${finished.step.id} (${formatDuration(finished.durationMs)}, exit ${finished.exitCode})`
      );
    }
  }

  if (cacheDirty) {
    writeVerifyCache(cachePath, cache);
  }

  const totalMs = performance.now() - totalStart;

  for (const failure of failed) {
    printFailureOutput(failure);
  }

  printSummary(plan, results, totalMs);

  if (failed.length > 0) {
    const names = failed.map((item) => item.step.id).join(', ');
    console.error(`\nVerify failed: ${names}`);
    return failed[0].exitCode || 1;
  }

  if (pending.size > 0) {
    const stuck = [...pending.keys()].join(', ');
    console.error(`\nVerify aborted: unresolvable step dependencies (${stuck})`);
    return 1;
  }

  return 0;
}

const argv = process.argv.slice(2);
const requestedMode = parseMode(argv);
const useCache = isCacheEnabled(argv);
const plan =
  requestedMode === 'changed'
    ? await (async () => {
        const { files, reason } = await resolveChangedFiles();
        return buildVerifyPlan({
          mode: 'changed',
          changedFiles: files,
          baseUnavailableReason: reason,
        });
      })()
    : buildVerifyPlan({ mode: 'full' });

const exitCode = await executeVerifyPlan(plan, useCache);
process.exit(exitCode);
