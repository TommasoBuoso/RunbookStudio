import { availableParallelism } from 'node:os';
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
}

interface GitOutput {
  exitCode: number;
  stdout: string;
}

async function runGit(args: string[]): Promise<GitOutput> {
  const proc = Bun.spawn(['git', ...args], {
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
    runGit(['-c', 'core.quotepath=false', 'diff', '--name-only', '--no-renames', `${baseCommit}..HEAD`]),
    runGit(['-c', 'core.quotepath=false', 'diff', '--name-only', '--no-renames', 'HEAD']),
    runGit(['-c', 'core.quotepath=false', 'ls-files', '--others', '--exclude-standard']),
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

function formatDuration(durationMs: number): string {
  return `${(durationMs / 1000).toFixed(2)}s`;
}

function stepEnv(step: VerifyStep): Record<string, string | undefined> {
  if (step.id === 'test:rust' && !process.env.RUST_TEST_THREADS) {
    return {
      ...process.env,
      RUST_TEST_THREADS: String(Math.max(2, Math.floor(availableParallelism() / 2))),
    };
  }
  return process.env;
}

async function runStep(step: VerifyStep): Promise<StepResult> {
  const startedAt = performance.now();
  const proc = Bun.spawn(step.command, {
    env: stepEnv(step),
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

function printFailureOutput(result: StepResult): void {
  console.error(`\n--- ${result.step.label} failed (exit ${result.exitCode}) ---`);
  if (result.stdout.trim().length > 0) {
    console.error(result.stdout.trimEnd());
  }
  if (result.stderr.trim().length > 0) {
    console.error(result.stderr.trimEnd());
  }
}

function printSummary(plan: VerifyPlan, results: Map<VerifyStepId, StepResult>, totalMs: number): void {
  const maxLabel = plan.steps.length > 0 ? Math.max(...plan.steps.map((step) => step.label.length)) : 0;
  console.log('\nVerify summary:');
  for (const step of plan.steps) {
    const result = results.get(step.id);
    const label = step.label.padEnd(maxLabel);
    if (!result) {
      console.log(`  SKIP  ${label}  -`);
    } else if (result.exitCode === 0) {
      console.log(`  PASS  ${label}  ${formatDuration(result.durationMs)}`);
    } else {
      console.log(`  FAIL  ${label}  ${formatDuration(result.durationMs)} (exit ${result.exitCode})`);
    }
  }
  console.log(`Total: ${formatDuration(totalMs)}`);
}

async function executeVerifyPlan(plan: VerifyPlan): Promise<number> {
  const totalStart = performance.now();
  const pending = new Map<VerifyStepId, VerifyStep>(plan.steps.map((step) => [step.id, step]));
  const completed = new Set<VerifyStepId>();
  const results = new Map<VerifyStepId, StepResult>();
  const running = new Map<VerifyStepId, Promise<StepResult>>();
  const failed: StepResult[] = [];

  const scheduleReady = (): void => {
    if (failed.length > 0) return;
    for (const [id, step] of pending) {
      if (step.dependsOn.every((dep) => completed.has(dep))) {
        pending.delete(id);
        console.log(`[verify] start ${step.label}`);
        running.set(id, runStep(step));
      }
    }
  };

  if (plan.fallbackReason) {
    console.log(`[verify] fallback to full: ${plan.fallbackReason}`);
  }
  console.log(`[verify] mode: ${plan.mode} (${plan.steps.length} steps)`);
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
      console.log(`[verify] pass  ${finished.step.label} (${formatDuration(finished.durationMs)})`);
      scheduleReady();
    } else {
      failed.push(finished);
      console.error(
        `[verify] fail  ${finished.step.label} (${formatDuration(finished.durationMs)}, exit ${finished.exitCode})`
      );
    }
  }

  const totalMs = performance.now() - totalStart;

  for (const failure of failed) {
    printFailureOutput(failure);
  }

  printSummary(plan, results, totalMs);

  if (failed.length > 0) {
    const names = failed.map((item) => item.step.label).join(', ');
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

const requestedMode = parseMode(process.argv.slice(2));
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

const exitCode = await executeVerifyPlan(plan);
process.exit(exitCode);
