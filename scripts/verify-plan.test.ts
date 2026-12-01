import { expect, test } from 'bun:test';
import { buildVerifyPlan, type VerifyStep } from './verify-plan';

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

