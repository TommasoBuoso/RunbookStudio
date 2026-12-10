export interface LicenseTextFile {
  filename: string;
  text: string;
}

export interface NoticeEntry {
  name: string;
  version: string;
  license: string;
  repository: string | null;
  licenseTexts: LicenseTextFile[];
}

export interface CargoMetadataPackage {
  id: string;
  name: string;
  version: string;
  license: string | null;
  license_file: string | null;
  repository: string | null;
  homepage: string | null;
  manifest_path: string;
}

export interface CargoMetadata {
  workspace_members: string[];
  packages: CargoMetadataPackage[];
}

export interface NpmPackageManifest {
  name?: string;
  version?: string;
  license?: string | { type?: string };
  repository?: string | { url?: string };
  homepage?: string;
  dependencies?: Record<string, string>;
  optionalDependencies?: Record<string, string>;
  devDependencies?: Record<string, string>;
}

function normalizeRepository(
  repository: string | { url?: string } | null | undefined,
  homepage?: string | null
): string | null {
  const raw = typeof repository === 'string' ? repository : repository?.url ?? homepage ?? null;
  if (!raw) return null;
  return raw.replace(/^git\+/, '').replace(/\.git$/, '');
}

function resolveNpmLicense(license: NpmPackageManifest['license']): string {
  if (typeof license === 'string' && license.trim().length > 0) return license.trim();
  if (license && typeof license === 'object' && license.type) return license.type.trim();
  return 'UNKNOWN';
}

function compareEntries(a: NoticeEntry, b: NoticeEntry): number {
  const byName = a.name.localeCompare(b.name);
  if (byName !== 0) return byName;
  return a.version.localeCompare(b.version);
}

export function extractCargoNotices(
  metadata: CargoMetadata,
  readLicenseTexts?: (pkg: CargoMetadataPackage) => LicenseTextFile[]
): NoticeEntry[] {
  const workspaceMembers = new Set(metadata.workspace_members);
  const seen = new Map<string, NoticeEntry>();

  for (const pkg of metadata.packages) {
    if (workspaceMembers.has(pkg.id)) continue;
    const key = `${pkg.name}@${pkg.version}`;
    if (seen.has(key)) continue;

    const license = pkg.license ?? (pkg.license_file ? `SEE FILE ${pkg.license_file}` : 'UNKNOWN');
    const needsExtraText = Boolean(pkg.license_file) || /unicode/i.test(license);
    const licenseTexts = needsExtraText && readLicenseTexts ? readLicenseTexts(pkg) : [];

    seen.set(key, {
      name: pkg.name,
      version: pkg.version,
      license,
      repository: normalizeRepository(pkg.repository, pkg.homepage),
      licenseTexts,
    });
  }

  return [...seen.values()].sort(compareEntries);
}

export function extractNpmRuntimeNotices(
  rootDependencies: string[],
  loadManifest: (packageName: string) => NpmPackageManifest | null
): NoticeEntry[] {
  const visited = new Set<string>();
  const queue = [...rootDependencies];
  const entries = new Map<string, NoticeEntry>();

  while (queue.length > 0) {
    const pkgName = queue.shift()!;
    if (visited.has(pkgName)) continue;
    visited.add(pkgName);

    const manifest = loadManifest(pkgName);
    if (!manifest) continue;

    const name = manifest.name ?? pkgName;
    const version = manifest.version ?? '0.0.0';
    const key = `${name}@${version}`;
    if (!entries.has(key)) {
      entries.set(key, {
        name,
        version,
        license: resolveNpmLicense(manifest.license),
        repository: normalizeRepository(manifest.repository, manifest.homepage),
        licenseTexts: [],
      });
    }

    const childNames = [
      ...Object.keys(manifest.dependencies ?? {}),
      ...Object.keys(manifest.optionalDependencies ?? {}),
    ];
    for (const child of childNames) {
      if (!visited.has(child)) {
        queue.push(child);
      }
    }
  }

  return [...entries.values()].sort(compareEntries);
}

export interface RenderNoticesInput {
  appName: string;
  appVersion: string;
  rustEntries: NoticeEntry[];
  npmEntries: NoticeEntry[];
}

function formatEntryLine(entry: NoticeEntry): string {
  const suffix = entry.repository ? ` | ${entry.repository}` : '';
  return `- ${entry.name} ${entry.version} | ${entry.license}${suffix}`;
}

export function renderThirdPartyNotices(input: RenderNoticesInput): string {
  const lines: string[] = [
    `${input.appName} ${input.appVersion} - Third-Party Software Notices`,
    'Generated from locked dependency manifests (Cargo.lock and bun.lock / node_modules).',
    '',
    `Rust crates (${input.rustEntries.length})`,
    ...input.rustEntries.map(formatEntryLine),
    '',
    `Frontend runtime packages (${input.npmEntries.length})`,
    ...input.npmEntries.map(formatEntryLine),
  ];

  const allEntries = [...input.rustEntries, ...input.npmEntries];
  const extras = allEntries.flatMap((entry) =>
    entry.licenseTexts.map((file) => ({
      header: `=== ${entry.name} ${entry.version} (${file.filename}) ===`,
      text: file.text.trim(),
    }))
  );

  if (extras.length > 0) {
    lines.push('', 'Included third-party license texts');
    for (const extra of extras) {
      lines.push('', extra.header, extra.text);
    }
  }

  lines.push('');
  return lines.join('\n');
}
