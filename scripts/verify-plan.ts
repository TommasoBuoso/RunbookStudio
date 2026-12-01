export type VerifyStepId =
  | 'lint:comments'
  | 'test:unit'
  | 'build'
  | 'lint:rust'
  | 'build:examples'
  | 'test:rust'
  | 'test:ui';

export type VerifyLane = 'frontend' | 'cargo' | 'ui';

export type VerifyMode = 'full' | 'changed';

export interface VerifyPlanInput {
  mode?: VerifyMode;
  changedFiles?: readonly string[] | null;
  baseUnavailableReason?: string;
}

export interface ChangedFileSources {
  committed?: readonly string[];
  workingTree?: readonly string[];
  untracked?: readonly string[];
}

export interface VerifyStep {
  id: VerifyStepId;
  label: string;
  lane: VerifyLane;
  command: string[];
  dependsOn: VerifyStepId[];
}

export interface VerifyPlan {
  mode: VerifyMode;
  steps: VerifyStep[];
  fallbackReason?: string;
}

function fullSteps(): VerifyStep[] {
  return [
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
  ];
}

function normalizePath(rawPath: string): string {
  const normalized = rawPath.trim().replaceAll('\\', '/');
  return normalized.startsWith('./') ? normalized.slice(2) : normalized;
}

export function mergeChangedFileSources(sources: ChangedFileSources): string[] {
  const combined = [
    ...(sources.committed ?? []),
    ...(sources.workingTree ?? []),
    ...(sources.untracked ?? []),
  ];
  return [...new Set(combined.map(normalizePath).filter((item) => item.length > 0))];
}

function matchesFrontendFilter(path: string): boolean {
  return (
    path.startsWith('src/') ||
    path.startsWith('public/') ||
    path.startsWith('tests/') ||
    path.startsWith('scripts/') ||
    path === 'index.html' ||
    path === 'package.json' ||
    path === 'bun.lock' ||
    /^vite\.config\.[^/]+$/.test(path) ||
    /^tsconfig[^/]*\.json$/.test(path) ||
    /^playwright\.config\.[^/]+$/.test(path) ||
    path === '.github/workflows/ci.yml'
  );
}

function matchesRustFilter(path: string): boolean {
  return (
    path.startsWith('publisher/') ||
    path.startsWith('recorder/') ||
    path.startsWith('src-tauri/') ||
    path.startsWith('fixtures/') ||
    path === 'Cargo.toml' ||
    path === 'Cargo.lock' ||
    path === 'package.json' ||
    path === 'scripts/lint-comments.ts' ||
    path === 'scripts/comment-baseline.json' ||
    path.startsWith('.github/actions/') ||
    path === '.github/workflows/ci.yml'
  );
}

function rustOnlySteps(): VerifyStep[] {
  const all = fullSteps();
  const lintComments = all.find((step) => step.id === 'lint:comments')!;
  const lintRust = all.find((step) => step.id === 'lint:rust')!;
  const testRust = all.find((step) => step.id === 'test:rust')!;
  return [
    lintComments,
    lintRust,
    {
      ...testRust,
      dependsOn: ['lint:rust'],
    },
  ];
}

function isDocsOnlyPath(path: string): boolean {
  return path.startsWith('docs/') || path.startsWith('.agents/') || /^[^/]+\.md$/i.test(path);
}

function fullFallback(fallbackReason: string): VerifyPlan {
  return {
    mode: 'full',
    steps: fullSteps(),
    fallbackReason,
  };
}

export function buildVerifyPlan(input: VerifyPlanInput = {}): VerifyPlan {
  const mode = input.mode ?? 'full';
  if (mode === 'full') {
    return {
      mode: 'full',
      steps: fullSteps(),
    };
  }

  if (input.changedFiles == null) {
    return fullFallback(input.baseUnavailableReason ?? 'Unable to resolve base branch main');
  }

  const normalized = [...new Set(input.changedFiles.map(normalizePath).filter((item) => item.length > 0))];
  if (normalized.length === 0) {
    return {
      mode: 'changed',
      steps: [],
    };
  }

  let hasFrontend = false;
  let hasRust = false;

  for (const path of normalized) {
    const isFrontend = matchesFrontendFilter(path);
    const isRust = matchesRustFilter(path);

    if (isFrontend && isRust) {
      return fullFallback(`Shared file changed: ${path}`);
    }
    if (isFrontend) {
      hasFrontend = true;
    } else if (isRust) {
      hasRust = true;
    } else if (!isDocsOnlyPath(path)) {
      return fullFallback(`Global or unclassified file changed: ${path}`);
    }
  }

  if (hasFrontend && hasRust) {
    return fullFallback('Changes span both frontend and Rust lanes');
  }
  if (hasFrontend) {
    return {
      mode: 'changed',
      steps: fullSteps().filter((step) => step.lane === 'frontend'),
    };
  }
  if (hasRust) {
    return {
      mode: 'changed',
      steps: rustOnlySteps(),
    };
  }

  return {
    mode: 'changed',
    steps: [],
  };
}
