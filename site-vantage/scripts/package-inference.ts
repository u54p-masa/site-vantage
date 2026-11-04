// 推論の部品の配布物 site-vantage-inference-<版>.zip を作る(詳細設計 §15.1.4・§15.5.2)。
// node scripts/package-inference.ts --version <版> --base <manifest の files 以外の JSON> [--source <inference のフォルダ>] [--out <出力のフォルダ>]
// 中身の全ファイルの SHA-256 を manifest.json の files に書き(manifest.json 自身を除く)、manifest.ts の検証に通してから zip にする。
// 試験・キャッシュ・仮想環境は入れず、モデルの重みが混ざっていれば止める(要件 REQ-159)。終了コード: 0 は出力した、1 はそれ以外。
// プレートの読み取りの OCR の子 ocr/(pyproject.toml・src/sv_ocr・requirements-*.lock)と wsl/setup-ocr.sh・samples/plates/ も
// 同じ規則で入る(ocr/tests と ocr/.venv は入れない。詳細設計 §16.4.6)。base の ocr の節は manifest.ts が files と突き合わせる。
// ガイド SETUP.md とインストールスクリプト install/ も入る(install/tests は入れない。詳細設計 §15.5.7)。基の値の正は inference/manifest-base.json。
import { createHash } from 'node:crypto';
import { mkdirSync, readFileSync, readdirSync, writeFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { zipSync } from 'fflate';
import { MANIFEST_FILE, type Manifest, parseManifest } from '../src/main/ai/manifest.ts';

/** 配布物に入れないフォルダ(試験・キャッシュ・仮想環境)。 */
const SKIP_DIRS = new Set(['tests', '__pycache__', '.venv', '.pytest_cache', '.mypy_cache', '.ruff_cache', '.git', 'node_modules', 'dist', 'build']);
/** manifest の基の値(manifest-base.json)は manifest.json の元で、配布物には入れない(詳細設計 §15.5.2)。 */
export const MANIFEST_BASE_FILE = 'manifest-base.json';
const SKIP_FILE = (name: string): boolean => name.endsWith('.pyc') || name === '.DS_Store' || name === MANIFEST_FILE || name === MANIFEST_BASE_FILE;
/** どの深さでも入れないファイル(pytest-cov の控え)。 */
const SKIP_ANY = new Set(['.coverage', '.DS_Store']);
/** モデルの重みの拡張子(入っていれば止める)。 */
const WEIGHT_EXT = ['.safetensors', '.gguf', '.pt', '.pth', '.ckpt', '.onnx', '.bin'];

export class PackageInferenceError extends Error {}

/** 入れるファイルの相対パス('/' 区切り、並べ替え済み)。シンボリックリンクと重みは止める。 */
export function collectFiles(dir: string, prefix = ''): string[] {
  const out: string[] = [];
  for (const e of readdirSync(dir, { withFileTypes: true })) {
    const rel = prefix === '' ? e.name : `${prefix}/${e.name}`;
    if (e.isSymbolicLink()) throw new PackageInferenceError(`シンボリックリンクは配布物に置けません: ${rel}`);
    if (e.isDirectory()) {
      if (!SKIP_DIRS.has(e.name) && !e.name.endsWith('.egg-info')) out.push(...collectFiles(join(dir, e.name), rel));
    } else if (e.isFile() && !(prefix === '' && SKIP_FILE(e.name)) && !e.name.endsWith('.pyc') && !SKIP_ANY.has(e.name)) {
      if (WEIGHT_EXT.some((x) => e.name.toLowerCase().endsWith(x))) throw new PackageInferenceError(`モデルの重みは配布物に入れません: ${rel}`);
      out.push(rel);
    }
  }
  return out.sort();
}

const sha256 = (data: Uint8Array): string => createHash('sha256').update(data).digest('hex');

/** base(files 以外のキー)と版と中身から manifest を作り、検証する。 */
export function buildManifest(dir: string, base: Readonly<Record<string, unknown>>, version: string): { readonly manifest: Manifest; readonly files: readonly string[] } {
  const files = collectFiles(dir);
  if (files.length === 0) throw new PackageInferenceError('入れるファイルがありません');
  const value = { ...base, version, files: Object.fromEntries(files.map((f) => [f, sha256(readFileSync(join(dir, ...f.split('/'))))])) };
  const r = parseManifest(value);
  if (!r.ok) throw new PackageInferenceError('manifest の形が manifest.ts の検証に通りません(base と版を確かめてください)');
  return { manifest: r.manifest, files };
}

export interface PackageInferenceOptions {
  readonly source: string;
  readonly base: Readonly<Record<string, unknown>>;
  readonly version: string;
  readonly out: string;
}

/** zip を書き、そのパスと manifest を返す。manifest.json は zip の最上位に置く(source には書かない)。 */
export function packageInference(options: PackageInferenceOptions): { readonly zipPath: string; readonly manifest: Manifest } {
  const { manifest, files } = buildManifest(options.source, options.base, options.version);
  const entries: Record<string, Uint8Array> = {};
  for (const f of files) entries[f] = readFileSync(join(options.source, ...f.split('/')));
  entries[MANIFEST_FILE] = new TextEncoder().encode(`${JSON.stringify(manifest, null, 2)}\n`);
  mkdirSync(options.out, { recursive: true });
  const zipPath = join(options.out, `site-vantage-inference-${manifest.version}.zip`);
  writeFileSync(zipPath, zipSync(entries, { level: 6 }));
  return { zipPath, manifest };
}

/** 引数の読み。知らない引数・値の無い引数は止める。 */
export function parseArgs(argv: readonly string[], cwd: string): PackageInferenceOptions & { readonly basePath: string } {
  const values = new Map<string, string>();
  for (let i = 0; i < argv.length; i += 2) {
    const key = argv[i]!;
    const value = argv[i + 1];
    if (!['--version', '--base', '--source', '--out'].includes(key) || value === undefined) throw new PackageInferenceError(`引数が違います: ${key}`);
    values.set(key, value);
  }
  const version = values.get('--version');
  const basePath = values.get('--base');
  if (version === undefined || basePath === undefined) throw new PackageInferenceError('--version と --base が要ります');
  const base = JSON.parse(readFileSync(resolve(cwd, basePath), 'utf8')) as unknown;
  if (typeof base !== 'object' || base === null || Array.isArray(base)) throw new PackageInferenceError('--base は JSON のオブジェクトにしてください');
  return {
    version,
    basePath,
    base: base as Record<string, unknown>,
    source: resolve(cwd, values.get('--source') ?? 'inference'),
    out: resolve(cwd, values.get('--out') ?? 'release'),
  };
}

const isMain = process.argv[1] !== undefined && import.meta.url === pathToFileURL(resolve(process.argv[1])).href;
if (isMain) {
  try {
    const root = fileURLToPath(new URL('..', import.meta.url));
    const r = packageInference(parseArgs(process.argv.slice(2), root));
    console.log(`== ${r.zipPath}(${Object.keys(r.manifest.files).length} ファイル)`);
  } catch (error) {
    console.error(error instanceof PackageInferenceError ? error.message : String(error));
    process.exitCode = 1;
  }
}
