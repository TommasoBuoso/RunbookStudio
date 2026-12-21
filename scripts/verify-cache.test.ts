import { expect, test } from 'bun:test';
import { computeStepFingerprint, stepMatchesInputPath } from './verify-cache';
import { buildVerifyPlan } from './verify-plan';

test('step input matchers scope frontend and rust steps accurately', () => {
  expect(stepMatchesInputPath('lint:rust', 'src/App.svelte')).toBe(false);
  expect(stepMatchesInputPath('lint:rust', 'publisher/src/lib.rs')).toBe(true);
  expect(stepMatchesInputPath('test:rust', 'src/App.svelte')).toBe(false);
  expect(stepMatchesInputPath('test:rust', 'src-tauri/src/main.rs')).toBe(true);
  expect(stepMatchesInputPath('build', 'publisher/src/lib.rs')).toBe(false);
  expect(stepMatchesInputPath('build', 'src/App.svelte')).toBe(true);
  expect(stepMatchesInputPath('test:ui', 'tests/ui/projects-workspace.spec.ts')).toBe(true);
  expect(stepMatchesInputPath('test:ui', 'src-tauri/src/main.rs')).toBe(false);
});

test('step fingerprints change only when inputs for that step change', () => {
  const plan = buildVerifyPlan({ mode: 'full' });
  const testRust = plan.steps.find((step) => step.id === 'test:rust')!;
  const build = plan.steps.find((step) => step.id === 'build')!;
  const files = ['src/App.svelte', 'publisher/src/lib.rs'];

  const baseHashes = new Map([
    ['src/App.svelte', 'aaa'],
    ['publisher/src/lib.rs', 'bbb'],
  ]);
  const frontendEditHashes = new Map([
    ['src/App.svelte', 'ccc'],
    ['publisher/src/lib.rs', 'bbb'],
  ]);

  expect(computeStepFingerprint(testRust, files, baseHashes, {})).toBe(
    computeStepFingerprint(testRust, files, frontendEditHashes, {})
  );
  expect(computeStepFingerprint(build, files, baseHashes, {})).not.toBe(
    computeStepFingerprint(build, files, frontendEditHashes, {})
  );
});
