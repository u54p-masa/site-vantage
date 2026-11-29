// 配布物の取得物(Electron の win32-x64・linux-x64 の zip)の取得と照合(詳細設計 §1.6・§29.1)。
// 取得物は版ごとのフォルダにキャッシュし、組み立てのたびに公式の SHASUMS256 で照合し直す。合わないキャッシュは取り直さずに止める
// (壊れた・すり替えられたのを黙って取り直して隠さないため)。取得の途中は <名前>.part に書き、照合が合ってから改名する。
import { createHash } from 'node:crypto';
import { createReadStream, createWriteStream, existsSync, mkdirSync, readFileSync, renameSync, rmSync } from 'node:fs';
import { join } from 'node:path';
import { Readable } from 'node:stream';
import { pipeline } from 'node:stream/promises';
import yauzl from 'yauzl';

export const SHASUMS_FILE = 'SHASUMS256.txt';

/** 組み立てを止める誤り(標準エラーに message を出して終了コード 1)。 */
export class PackageError extends Error {
  override readonly name = 'PackageError';
}

/** 取得の口(既定は globalThis.fetch。試験は偽物)。 */
export type FetchLike = (url: string) => Promise<{ readonly ok: boolean; readonly status: number; readonly body: ReadableStream<Uint8Array> | null }>;

/** 取得するもの 1 つ(版のフォルダ・取得元・名前)。 */
export interface Artifact {
  /** 版のフォルダ(.package/cache/electron/v<版>/)。 */
  readonly dir: string;
  /** SHASUMS256.txt と zip の取得元(末尾の / を含む)。 */
  readonly baseUrl: string;
  readonly fileName: string;
}

/** 取得する Electron の OS(Windows の exe と Ubuntu の AppImage・.deb。詳細設計 §29.1)。 */
export type ElectronPlatform = 'win32' | 'linux';

export const electronArtifact = (cacheRoot: string, version: string, platform: ElectronPlatform = 'win32'): Artifact => ({
  dir: join(cacheRoot, 'electron', `v${version}`),
  baseUrl: `https://github.com/electron/electron/releases/download/v${version}/`,
  fileName: `electron-v${version}-${platform}-x64.zip`,
});

/** package.json の devDependencies の electron の版(完全一致の x.y.z でなければ止める)。 */
export function readElectronVersion(appPackageJson: unknown): string {
  const v = (appPackageJson as { devDependencies?: Record<string, unknown> } | null)?.devDependencies?.['electron'];
  if (typeof v !== 'string' || !/^\d+\.\d+\.\d+$/.test(v)) throw new PackageError(`package.json の devDependencies.electron が完全一致の版(x.y.z)ではありません: ${String(v)}`);
  return v;
}

/** SHASUMS256 の行(`<64 桁> <名前>` と `<64 桁> *<名前>` の両方)から name の hash を引く。無ければ null(同梱の Node の確かめも使う。詳細設計 §73.10)。 */
export function findShasum(text: string, name: string): string | null {
  for (const line of text.split(/\r?\n/)) {
    const m = /^([0-9a-fA-F]{64}) [ *]?(.+)$/.exec(line.trim());
    if (m !== null && m[2] === name) return (m[1] as string).toLowerCase();
  }
  return null;
}

/** findShasum の、無ければ止める形。 */
export function parseShasums(text: string, name: string): string {
  const found = findShasum(text, name);
  if (found === null) throw new PackageError(`${SHASUMS_FILE} に ${name} の行がありません`);
  return found;
}

/** ファイルの sha256(ストリームで取る。zip は 100 MB を超えるので全体を 1 度に読まない)。 */
export async function sha256File(path: string): Promise<string> {
  const hash = createHash('sha256');
  await pipeline(createReadStream(path), hash);
  return hash.digest('hex');
}

/** url を dest へ書く(失敗は止める)。 */
async function download(fetchFn: FetchLike, url: string, dest: string): Promise<void> {
  let res;
  try {
    res = await fetchFn(url);
  } catch (error) {
    throw new PackageError(`取得できません: ${url}(${error instanceof Error ? error.message : String(error)})`);
  }
  if (!res.ok || res.body === null) throw new PackageError(`取得できません: ${url}(HTTP ${res.status})`);
  await pipeline(Readable.fromWeb(res.body as import('node:stream/web').ReadableStream<Uint8Array>), createWriteStream(dest));
}

/** 照合した取得物(zip のパスと、その版の SHASUMS256 の中身)。 */
export interface Verified {
  readonly file: string;
  readonly shasums: string;
}

/**
 * 版のフォルダに SHASUMS256.txt が無ければ取る。zip が在れば照合し、合わなければ止める(取り直さない)。
 * 無ければ .part へ取り、照合が合えば改名、合わなければ .part を消して止める。
 */
export async function ensureVerified(artifact: Artifact, fetchFn: FetchLike, log: (line: string) => void = () => {}): Promise<Verified> {
  mkdirSync(artifact.dir, { recursive: true });
  const shasumsPath = join(artifact.dir, SHASUMS_FILE);
  if (!existsSync(shasumsPath)) {
    log(`取得: ${artifact.baseUrl}${SHASUMS_FILE}`);
    const part = `${shasumsPath}.part`;
    try {
      await download(fetchFn, `${artifact.baseUrl}${SHASUMS_FILE}`, part);
    } catch (error) {
      rmSync(part, { force: true });
      throw error;
    }
    renameSync(part, shasumsPath);
  }
  const shasums = readFileSync(shasumsPath, 'utf8');
  const expected = parseShasums(shasums, artifact.fileName);
  const file = join(artifact.dir, artifact.fileName);
  if (existsSync(file)) {
    const actual = await sha256File(file);
    if (actual !== expected) {
      throw new PackageError(
        `キャッシュの取得物が ${SHASUMS_FILE} と合いません: ${file}(期待 ${expected}・実際 ${actual})。このファイル(か版のフォルダ ${artifact.dir})を消してから流し直してください`,
      );
    }
    log(`キャッシュを照合しました: ${file}`);
    return { file, shasums };
  }
  const part = `${file}.part`;
  log(`取得: ${artifact.baseUrl}${artifact.fileName}`);
  try {
    await download(fetchFn, `${artifact.baseUrl}${artifact.fileName}`, part);
  } catch (error) {
    rmSync(part, { force: true });
    throw error;
  }
  const actual = await sha256File(part);
  if (actual !== expected) {
    rmSync(part, { force: true });
    throw new PackageError(`取得した ${artifact.fileName} が ${SHASUMS_FILE} と合いません(期待 ${expected}・実際 ${actual})`);
  }
  renameSync(part, file);
  return { file, shasums };
}

/** zip を開いてエントリを順に渡す(yauzl。lazyEntries で 1 つずつ)。 */
function walkZip(zipPath: string, onEntry: (entry: yauzl.Entry, zip: yauzl.ZipFile) => Promise<void>): Promise<void> {
  return new Promise((resolve, reject) => {
    yauzl.open(zipPath, { lazyEntries: true }, (error, zip) => {
      if (error !== null) return reject(error);
      zip.on('error', reject);
      zip.on('end', () => resolve());
      zip.on('entry', (entry: yauzl.Entry) => {
        onEntry(entry, zip).then(
          () => zip.readEntry(),
          (e: unknown) => {
            zip.close();
            reject(e);
          },
        );
      });
      zip.readEntry();
    });
  });
}

function openEntry(zip: yauzl.ZipFile, entry: yauzl.Entry): Promise<Readable> {
  return new Promise((resolve, reject) => zip.openReadStream(entry, (error, stream) => (error === null ? resolve(stream) : reject(error))));
}

/** zip から名前の合うエントリを dest へ書き出す(targets: zip の中のパス → 書き出し先)。足りなければ止める。 */
export async function extractZipEntries(zipPath: string, targets: ReadonlyMap<string, string>): Promise<void> {
  const left = new Set(targets.keys());
  await walkZip(zipPath, async (entry, zip) => {
    const dest = targets.get(entry.fileName);
    if (dest === undefined) return;
    await pipeline(await openEntry(zip, entry), createWriteStream(dest));
    left.delete(entry.fileName);
  });
  if (left.size > 0) throw new PackageError(`${zipPath} に ${[...left].join('・')} がありません`);
}

/** zip の中の 1 つのエントリの sha256(無ければ止める)。 */
export async function zipEntrySha256(zipPath: string, name: string): Promise<string> {
  let found: string | null = null;
  await walkZip(zipPath, async (entry, zip) => {
    if (entry.fileName !== name) return;
    const hash = createHash('sha256');
    await pipeline(await openEntry(zip, entry), hash);
    found = hash.digest('hex');
  });
  if (found === null) throw new PackageError(`${zipPath} に ${name} がありません`);
  return found;
}
