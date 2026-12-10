import { describe, expect, test } from 'bun:test';
import {
  extractCargoNotices,
  extractNpmRuntimeNotices,
  renderThirdPartyNotices,
  type NpmPackageManifest,
} from './third-party-notices';

describe('extractCargoNotices', () => {
  test('excludes workspace members, sorts deterministically, and attaches Unicode-3.0 license text', () => {
    const metadata = {
      workspace_members: ['path+file:///repo/src-tauri#0.1.0'],
      packages: [
        {
          id: 'path+file:///repo/src-tauri#0.1.0',
          name: 'runbook-studio',
          version: '0.1.0',
          license: 'MIT',
          license_file: null,
          repository: null,
          homepage: null,
          manifest_path: '/repo/src-tauri/Cargo.toml',
        },
        {
          id: 'registry+https://github.com/rust-lang/crates.io-index#unicode-ident@1.0.27',
          name: 'unicode-ident',
          version: '1.0.27',
          license: '(MIT OR Apache-2.0) AND Unicode-3.0',
          license_file: null,
          repository: 'https://github.com/dtolnay/unicode-ident',
          homepage: null,
          manifest_path: '/cargo/unicode-ident-1.0.27/Cargo.toml',
        },
        {
          id: 'registry+https://github.com/rust-lang/crates.io-index#adler2@2.0.1',
          name: 'adler2',
          version: '2.0.1',
          license: '0BSD OR MIT OR Apache-2.0',
          license_file: null,
          repository: 'https://github.com/oyvindln/adler2',
          homepage: null,
          manifest_path: '/cargo/adler2-2.0.1/Cargo.toml',
        },
      ],
    };

    const entries = extractCargoNotices(metadata, (pkg) => {
      if (pkg.manifest_path.includes('unicode-ident')) {
        return [{ filename: 'LICENSE-UNICODE', text: 'UNICODE LICENSE V3 TEXT' }];
      }
      return [];
    });

    expect(entries).toEqual([
      {
        name: 'adler2',
        version: '2.0.1',
        license: '0BSD OR MIT OR Apache-2.0',
        repository: 'https://github.com/oyvindln/adler2',
        licenseTexts: [],
      },
      {
        name: 'unicode-ident',
        version: '1.0.27',
        license: '(MIT OR Apache-2.0) AND Unicode-3.0',
        repository: 'https://github.com/dtolnay/unicode-ident',
        licenseTexts: [{ filename: 'LICENSE-UNICODE', text: 'UNICODE LICENSE V3 TEXT' }],
      },
    ]);
  });
});

describe('extractNpmRuntimeNotices', () => {
  test('walks transitive runtime dependencies, handles cycles, ignores devDependencies, and normalizes git+ URLs', () => {
    const manifests: Record<string, NpmPackageManifest> = {
      svelte: {
        name: 'svelte',
        version: '5.57.3',
        license: 'MIT',
        repository: { url: 'git+https://github.com/sveltejs/svelte.git' },
        dependencies: { 'esm-env': '^1.0.0' },
        devDependencies: { vitest: '^3.0.0' },
      },
      'esm-env': {
        name: 'esm-env',
        version: '1.2.2',
        license: 'MIT',
        repository: 'https://github.com/benmccann/esm-env',
        dependencies: { svelte: '^5.0.0' },
      },
      vitest: {
        name: 'vitest',
        version: '3.0.0',
        license: 'MIT',
      },
    };

    const entries = extractNpmRuntimeNotices(['svelte'], (pkgName) => manifests[pkgName] ?? null);

    expect(entries).toEqual([
      {
        name: 'esm-env',
        version: '1.2.2',
        license: 'MIT',
        repository: 'https://github.com/benmccann/esm-env',
        licenseTexts: [],
      },
      {
        name: 'svelte',
        version: '5.57.3',
        license: 'MIT',
        repository: 'https://github.com/sveltejs/svelte',
        licenseTexts: [],
      },
    ]);
  });
});

describe('renderThirdPartyNotices', () => {
  test('renders Rust crates, frontend packages, and embedded special license texts', () => {
    const output = renderThirdPartyNotices({
      appName: 'RunbookStudio',
      appVersion: '0.1.0',
      rustEntries: [
        {
          name: 'unicode-ident',
          version: '1.0.27',
          license: '(MIT OR Apache-2.0) AND Unicode-3.0',
          repository: 'https://github.com/dtolnay/unicode-ident',
          licenseTexts: [{ filename: 'LICENSE-UNICODE', text: 'UNICODE LICENSE V3 TEXT' }],
        },
      ],
      npmEntries: [
        {
          name: 'svelte',
          version: '5.57.3',
          license: 'MIT',
          repository: 'https://github.com/sveltejs/svelte',
          licenseTexts: [],
        },
      ],
    });

    expect(output).toContain('RunbookStudio 0.1.0 - Third-Party Software Notices');
    expect(output).toContain('Rust crates (1)');
    expect(output).toContain('- unicode-ident 1.0.27 | (MIT OR Apache-2.0) AND Unicode-3.0 | https://github.com/dtolnay/unicode-ident');
    expect(output).toContain('Frontend runtime packages (1)');
    expect(output).toContain('- svelte 5.57.3 | MIT | https://github.com/sveltejs/svelte');
    expect(output).toContain('=== unicode-ident 1.0.27 (LICENSE-UNICODE) ===');
    expect(output).toContain('UNICODE LICENSE V3 TEXT');
  });
});
