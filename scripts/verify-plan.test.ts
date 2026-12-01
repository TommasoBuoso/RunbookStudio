import { expect, test } from 'bun:test';
import { buildVerifyPlan, mergeChangedFileSources, type VerifyStep } from './verify-plan';

function stepById(steps: VerifyStep[], id: string): VerifyStep {
  const step = steps.find((candidate) => candidate.id === id);
  if (!step) throw new Error(`Missing step ${id}`);
  return step;
}

test('full verify plan includes all verification steps', () => {
  const plan = buildVerifyPlan();

  expect(plan.mode).toBe('full');
  expect(plan.steps.map((step) => step.id)).toEqual([
    'lint:comments',
    'test:unit',
    'build',
    'lint:rust',
    'build:examples',
    'test:rust',
    'test:ui',
  ]);
});

test('cargo steps are strictly serialized while frontend runs in parallel', () => {
  const plan = buildVerifyPlan();

  const lintRust = stepById(plan.steps, 'lint:rust');
  const buildExamples = stepById(plan.steps, 'build:examples');
  const testRust = stepById(plan.steps, 'test:rust');

  expect(lintRust.lane).toBe('cargo');
  expect(lintRust.dependsOn).toEqual([]);
  expect(buildExamples.lane).toBe('cargo');
  expect(buildExamples.dependsOn).toEqual(['lint:rust']);
  expect(testRust.lane).toBe('cargo');
  expect(testRust.dependsOn).toEqual(['build:examples']);

  const frontendSteps = plan.steps.filter((step) => step.lane === 'frontend');
  expect(frontendSteps.map((step) => step.id)).toEqual(['lint:comments', 'test:unit', 'build']);
  for (const step of frontendSteps) {
    expect(step.dependsOn).toEqual([]);
  }
});

test('playwright UI suite waits only for frontend build and publisher examples so it runs in parallel with cargo test', () => {
  const plan = buildVerifyPlan();

  const testUi = stepById(plan.steps, 'test:ui');
  const testRust = stepById(plan.steps, 'test:rust');

  expect(testUi.dependsOn).toEqual(['build', 'build:examples']);
  expect(testUi.dependsOn).not.toContain('test:rust');
  expect(testRust.dependsOn).not.toContain('test:ui');
});

test('buildVerifyPlan is pure and returns independent copies with valid dependency edges', () => {
  const first = buildVerifyPlan();
  const second = buildVerifyPlan();

  first.steps[0].dependsOn.push('lint:rust');
  expect(second.steps[0].dependsOn).toEqual([]);

  const ids = new Set(second.steps.map((step) => step.id));
  for (const step of second.steps) {
    expect(step.command.length).toBeGreaterThan(0);
    for (const dep of step.dependsOn) {
      expect(ids.has(dep)).toBe(true);
      expect(dep).not.toBe(step.id);
    }
  }
});

test('changed mode runs only frontend lane steps for frontend-only changes', () => {
  const plan = buildVerifyPlan({
    mode: 'changed',
    changedFiles: ['src/App.svelte', 'src/annotations.test.ts', 'vite.config.ts'],
  });

  expect(plan.mode).toBe('changed');
  expect(plan.fallbackReason).toBeUndefined();
  expect(plan.steps.map((step) => step.id)).toEqual(['lint:comments', 'test:unit', 'build']);
  for (const step of plan.steps) {
    expect(step.dependsOn).toEqual([]);
  }
});

test('changed mode runs frontend and UI steps when UI tests or Playwright config change', () => {
  for (const changedFiles of [
    ['tests/ui/projects.spec.ts'],
    ['playwright.config.ts'],
    ['src/App.svelte', 'tests/ui/projects.spec.ts'],
  ]) {
    const plan = buildVerifyPlan({
      mode: 'changed',
      changedFiles,
    });

    expect(plan.mode).toBe('changed');
    expect(plan.fallbackReason).toBeUndefined();
    expect(plan.steps.map((step) => step.id)).toEqual([
      'lint:comments',
      'test:unit',
      'build',
      'build:examples',
      'test:ui',
    ]);
    expect(stepById(plan.steps, 'lint:comments').dependsOn).toEqual([]);
    expect(stepById(plan.steps, 'test:unit').dependsOn).toEqual([]);
    expect(stepById(plan.steps, 'build').dependsOn).toEqual([]);
    expect(stepById(plan.steps, 'build:examples').dependsOn).toEqual([]);
    expect(stepById(plan.steps, 'test:ui').dependsOn).toEqual(['build', 'build:examples']);
  }
});

test('changed mode runs only Rust lane steps with serialized cargo commands for Rust-only changes', () => {
  const plan = buildVerifyPlan({
    mode: 'changed',
    changedFiles: ['publisher/src/lib.rs', 'recorder/src/lib.rs', 'Cargo.lock'],
  });

  expect(plan.mode).toBe('changed');
  expect(plan.fallbackReason).toBeUndefined();
  expect(plan.steps.map((step) => step.id)).toEqual(['lint:comments', 'lint:rust', 'test:rust']);
  expect(stepById(plan.steps, 'lint:comments').dependsOn).toEqual([]);
  expect(stepById(plan.steps, 'lint:rust').dependsOn).toEqual([]);
  expect(stepById(plan.steps, 'test:rust').dependsOn).toEqual(['lint:rust']);
});

test('changed mode falls back to full verification with a reason for mixed, shared, or global files', () => {
  const mixed = buildVerifyPlan({
    mode: 'changed',
    changedFiles: ['src/App.svelte', 'src-tauri/src/main.rs'],
  });
  expect(mixed.mode).toBe('full');
  expect(mixed.steps).toHaveLength(7);
  expect(mixed.fallbackReason).toContain('frontend');
  expect(mixed.fallbackReason).toContain('Rust');

  for (const sharedFile of [
    'package.json',
    'scripts/lint-comments.ts',
    'scripts/comment-baseline.json',
    'scripts/verify.ts',
    'scripts/verify-plan.ts',
    '.github/workflows/ci.yml',
  ]) {
    const plan = buildVerifyPlan({
      mode: 'changed',
      changedFiles: ['src/App.svelte', sharedFile],
    });
    expect(plan.mode).toBe('full');
    expect(plan.steps).toHaveLength(7);
    expect(plan.fallbackReason).toContain(sharedFile);
  }

  for (const globalFile of ['.github/workflows/windows-sample.yml', 'rust-toolchain.toml']) {
    const plan = buildVerifyPlan({
      mode: 'changed',
      changedFiles: [globalFile],
    });
    expect(plan.mode).toBe('full');
    expect(plan.steps).toHaveLength(7);
    expect(plan.fallbackReason).toContain(globalFile);
  }
});

test('changed mode combines committed, working tree, and untracked files including Windows paths', () => {
  const onlyUntrackedFrontend = mergeChangedFileSources({
    committed: [],
    workingTree: ['./src\\annotations.ts'],
    untracked: ['src\\new-panel.svelte', 'src/annotations.ts'],
  });
  expect(onlyUntrackedFrontend).toEqual(['src/annotations.ts', 'src/new-panel.svelte']);

  const frontendPlan = buildVerifyPlan({
    mode: 'changed',
    changedFiles: onlyUntrackedFrontend,
  });
  expect(frontendPlan.mode).toBe('changed');
  expect(frontendPlan.steps.map((step) => step.id)).toEqual(['lint:comments', 'test:unit', 'build']);

  const committedFrontendPlusUntrackedRust = mergeChangedFileSources({
    committed: ['src/App.svelte'],
    workingTree: [],
    untracked: ['recorder\\src\\draft.rs'],
  });
  const mixedPlan = buildVerifyPlan({
    mode: 'changed',
    changedFiles: committedFrontendPlusUntrackedRust,
  });
  expect(mixedPlan.mode).toBe('full');
  expect(mixedPlan.fallbackReason).toContain('frontend');
  expect(mixedPlan.fallbackReason).toContain('Rust');
});

test('changed mode falls back to full verification when main cannot be resolved', () => {
  const defaultReasonPlan = buildVerifyPlan({
    mode: 'changed',
    changedFiles: null,
  });
  expect(defaultReasonPlan.mode).toBe('full');
  expect(defaultReasonPlan.steps).toHaveLength(7);
  expect(defaultReasonPlan.fallbackReason).toContain('main');

  const customReasonPlan = buildVerifyPlan({
    mode: 'changed',
    changedFiles: null,
    baseUnavailableReason: 'git merge-base main HEAD failed',
  });
  expect(customReasonPlan.mode).toBe('full');
  expect(customReasonPlan.fallbackReason).toBe('git merge-base main HEAD failed');
});

test('changed mode runs no code steps for empty or docs-only changes', () => {
  const emptyPlan = buildVerifyPlan({
    mode: 'changed',
    changedFiles: [],
  });
  expect(emptyPlan.mode).toBe('changed');
  expect(emptyPlan.fallbackReason).toBeUndefined();
  expect(emptyPlan.steps).toEqual([]);

  const docsPlan = buildVerifyPlan({
    mode: 'changed',
    changedFiles: ['AGENTS.md', 'docs/agents/issue-tracker.md', 'README.md'],
  });
  expect(docsPlan.mode).toBe('changed');
  expect(docsPlan.fallbackReason).toBeUndefined();
  expect(docsPlan.steps).toEqual([]);

  const docsPlusFrontendPlan = buildVerifyPlan({
    mode: 'changed',
    changedFiles: ['AGENTS.md', 'src/App.svelte'],
  });
  expect(docsPlusFrontendPlan.mode).toBe('changed');
  expect(docsPlusFrontendPlan.steps.map((step) => step.id)).toEqual(['lint:comments', 'test:unit', 'build']);
});


