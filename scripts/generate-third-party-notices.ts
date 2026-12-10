import { execFileSync } from 'node:child_process';
import { existsSync, readdirSync, readFileSync, writeFileSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import {
  extractCargoNotices,
  extractNpmRuntimeNotices,
  renderThirdPartyNotices,
  type CargoMetadata,
  type CargoMetadataPackage,
  type LicenseTextFile,
  type NpmPackageManifest,
} from './third-party-notices';

function readCrateLicenseTexts(pkg: CargoMetadataPackage): LicenseTextFile[] {
  const crateDir = dirname(pkg.manifest_path);
  if (!existsSync(crateDir)) return [];

  const filenames: string[] = [];
  if (pkg.license_file) {
    filenames.push(pkg.license_file);
  }
  for (const entry of readdirSync(crateDir)) {
    if (/^license.*unicode/i.test(entry) && !filenames.includes(entry)) {
      filenames.push(entry);
    }
  }

  const texts: LicenseTextFile[] = [];
  for (const filename of filenames) {
    const fullPath = join(crateDir, filename);
    if (existsSync(fullPath)) {
      texts.push({ filename, text: readFileSync(fullPath, 'utf8') });
    }
  }
  return texts;
}

function loadNpmManifest(rootDir: string, packageName: string): NpmPackageManifest | null {
  const manifestPath = join(rootDir, 'node_modules', ...packageName.split('/'), 'package.json');
  if (!existsSync(manifestPath)) return null;
  return JSON.parse(readFileSync(manifestPath, 'utf8')) as NpmPackageManifest;
}

function parseFlag(argv: string[], flag: string): string | null {
  const idx = argv.indexOf(flag);
  if (idx === -1) return null;
  const value = argv[idx + 1];
  if (!value) throw new Error(`Missing value for ${flag}`);
  return value;
}

const repoRoot = resolve(import.meta.dir, '..');
const tauriConf = JSON.parse(readFileSync(join(repoRoot, 'src-tauri', 'tauri.conf.json'), 'utf8')) as {
  productName: string;
  version: string;
};
const rootPkg = JSON.parse(readFileSync(join(repoRoot, 'package.json'), 'utf8')) as NpmPackageManifest;
const cliArgs = process.argv.slice(2);
const target = parseFlag(cliArgs, '--target') ?? 'x86_64-pc-windows-msvc';
const rawOutPath = parseFlag(cliArgs, '--out');
const outPath = rawOutPath ? resolve(rawOutPath) : null;
const rawMetadata = execFileSync(
  'cargo',
  ['metadata', '--locked', '--format-version', '1', '--filter-platform', target],
  { cwd: repoRoot, encoding: 'utf8', maxBuffer: 64 * 1024 * 1024 }
);
const metadata = JSON.parse(rawMetadata) as CargoMetadata;

const rustEntries = extractCargoNotices(metadata, readCrateLicenseTexts);
const npmEntries = extractNpmRuntimeNotices(
  Object.keys(rootPkg.dependencies ?? {}),
  (pkgName) => loadNpmManifest(repoRoot, pkgName)
);

const output = renderThirdPartyNotices({
  appName: tauriConf.productName,
  appVersion: tauriConf.version,
  rustEntries,
  npmEntries,
});

if (outPath) {
  writeFileSync(outPath, output, 'utf8');
  console.log(`Wrote ${outPath} (${rustEntries.length} Rust crates, ${npmEntries.length} frontend packages).`);
} else {
  process.stdout.write(output);
}
