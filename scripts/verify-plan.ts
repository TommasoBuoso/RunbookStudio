export type VerifyStepId =
  | 'lint:comments'
  | 'test:unit'
  | 'build'
  | 'lint:rust'
  | 'build:examples'
  | 'test:rust'
  | 'test:ui';

export type VerifyLane = 'frontend' | 'cargo' | 'ui';

export interface VerifyStep {
  id: VerifyStepId;
  label: string;
  lane: VerifyLane;
  command: string[];
  dependsOn: VerifyStepId[];
}

export interface VerifyPlan {
  mode: 'full';
  steps: VerifyStep[];
}

export function buildVerifyPlan(): VerifyPlan {
  return {
    mode: 'full',
    steps: [
      {
        id: 'lint:comments',
        label: 'lint:comments',
        lane: 'frontend',
        command: ['bun', 'run', 'lint:comments'],
        dependsOn: [],
      },
      {
        id: 'test:unit',
        label: 'test:unit',
        lane: 'frontend',
        command: ['bun', 'run', 'test:unit'],
        dependsOn: [],
      },
      {
        id: 'build',
        label: 'build',
        lane: 'frontend',
        command: ['bun', 'run', 'build'],
        dependsOn: [],
      },
      {
        id: 'lint:rust',
        label: 'lint:rust',
        lane: 'cargo',
        command: ['bun', 'run', 'lint:rust'],
        dependsOn: [],
      },
      {
        id: 'build:examples',
        label: 'build:examples',
        lane: 'cargo',
        command: ['cargo', 'build', '--locked', '-p', 'runbook-publisher', '--examples'],
        dependsOn: ['lint:rust'],
      },
      {
        id: 'test:rust',
        label: 'test:rust',
        lane: 'cargo',
        command: ['cargo', 'test', '--locked', '--workspace'],
        dependsOn: ['build:examples'],
      },
      {
        id: 'test:ui',
        label: 'test:ui',
        lane: 'ui',
        command: ['bun', './node_modules/@playwright/test/cli.js', 'test'],
        dependsOn: ['build', 'build:examples'],
      },
    ],
  };
}
