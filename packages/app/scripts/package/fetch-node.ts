// マスクの書き出しが子プロセスで起こす、同梱の Node の取得と照合(詳細設計 §73.10)。
// nodejs.org の版を固定した配布物(win32 は zip、linux は tar.gz)を、Electron と同じ取り方(fetch.ts の ensureVerified)で
// .package/cache/node/v<版>/ に取り、SHASUMS256.txt と比べる。合わないキャッシュは取り直さずに止める。
// 書庫から node(win32 は node.exe)と LICENSE だけを出す。tar.gz は子プロセスを使わずにここで読む(確かめの verifyBundleTools も同じ読み方を使う)。
import { chmodSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { createHash } from 'node:crypto';
import { fileURLToPath } from 'node:url';
import { gunzipSync } from 'node:zlib';
import { PackageError, ensureVerified, extractZipEntries, findShasum, sha256File, zipEntrySha256, type FetchLike } from './fetch.ts';

/** 同梱する Node の版(bundle-editor の配布物と同じ 22 系 LTS。上げるときはここを変えて組み立て直す)。 */
export const BUNDLED_NODE_VERSION = '22.23.4';

/** 同梱の道具を作る OS(x64 だけ)。 */
export type ToolsTarget = 'win32' | 'linux';

/** 配布物の名前・取得元・書庫の中の node と LICENSE のパス。 */
export function nodeArtifact(
  target: ToolsTarget,
  version: string = BUNDLED_NODE_VERSION,
): { readonly url: string; readonly file: string; readonly shasumsUrl: string; readonly entries: { readonly node: string; readonly license: string } } {
  const base = `https://nodejs.org/dist/v${version}/`;
  const stem = target === 'win32' ? `node-v${version}-win-x64` : `node-v${version}-linux-x64`;
  const file = target === 'win32' ? `${stem}.zip` : `${stem}.tar.gz`;
  const node = target === 'win32' ? `${stem}/node.exe` : `${stem}/bin/node`;
  return { url: `${base}${file}`, file, shasumsUrl: `${base}SHASUMS256.txt`, entries: { node, license: `${stem}/LICENSE` } };
}

/** 置き場の node の名前(mask-tools.ts が探す名前)。 */
export const nodeBinaryName = (target: ToolsTarget): string => (target === 'win32' ? 'node.exe' : 'node');

/** win32 の SHASUMS256.txt に在る、node.exe だけの行の名前(linux の bin/node には行が無い)。 */
export const WIN_NODE_SHASUMS_NAME = 'win-x64/node.exe';

/** 取得物のキャッシュの既定(packages/app/.package/cache/node/v<版>。.package/ は .gitignore に入れてある)。 */
export const nodeCacheDir = (version: string = BUNDLED_NODE_VERSION): string => fileURLToPath(new URL(`../../.package/cache/node/v${version}/`, import.meta.url));

/** tar の見出しの数の欄(8 進の文字列か、先頭のビットが立った 256 進)。 */
function tarNumber(field: Buffer): number {
  if (((field[0] as number) & 0x80) !== 0) {
    let n = 0;
    for (let i = 1; i < field.length; i++) n = n * 256 + (field[i] as number);
    return n;
  }
  const text = field.toString('latin1').replace(/\0.*$/s, '').trim();
  return text === '' ? 0 : Number.parseInt(text, 8);
}

/** tar の見出しの文字の欄(NUL まで)。 */
const tarString = (field: Buffer): string => field.toString('utf8').replace(/\0.*$/s, '');

/** pax の拡張の見出し(`<長さ> <鍵>=<値>\n` の並び)から path を引く。 */
function paxPath(body: Buffer): string | null {
  let at = 0;
  while (at < body.length) {
    const space = body.indexOf(0x20, at);
    if (space < 0) break;
    const len = Number.parseInt(body.subarray(at, space).toString('latin1'), 10);
    if (!Number.isFinite(len) || len <= 0) break;
    const record = body.subarray(space + 1, at + len - 1).toString('utf8');
    const eq = record.indexOf('=');
    if (eq > 0 && record.slice(0, eq) === 'path') return record.slice(eq + 1);
    at += len;
  }
  return null;
}

/**
 * tar.gz の中の、names に在る普通のファイルの中身を返す(ustar の prefix・GNU の長い名前 L・pax の path を読む)。
 * 足りなければ止める。Node の配布物(数十 MB)を 1 度に開く。
 */
export function readTarGzEntries(archive: string, names: readonly string[]): Map<string, Buffer> {
  const tar = gunzipSync(readFileSync(archive));
  const wanted = new Set(names);
  const found = new Map<string, Buffer>();
  let at = 0;
  let longName: string | null = null;
  while (at + 512 <= tar.length && found.size < wanted.size) {
    const head = tar.subarray(at, at + 512);
    if (head.every((b) => b === 0)) break;
    const size = tarNumber(head.subarray(124, 136));
    const type = String.fromCharCode(head[156] as number);
    const body = tar.subarray(at + 512, at + 512 + size);
    at += 512 + Math.ceil(size / 512) * 512;
    if (type === 'L') {
      longName = tarString(body);
      continue;
    }
    if (type === 'x') {
      longName = paxPath(body) ?? longName;
      continue;
    }
    if (type === 'g') continue;
    const prefix = tarString(head.subarray(345, 500));
    const short = tarString(head.subarray(0, 100));
    const name = longName ?? (prefix === '' ? short : `${prefix}/${short}`);
    longName = null;
    if ((type === '0' || type === '\0') && wanted.has(name)) found.set(name, Buffer.from(body));
  }
  const missing = names.filter((n) => !found.has(n));
  if (missing.length > 0) throw new PackageError(`${archive} に ${missing.join('・')} がありません`);
  return found;
}

/** 書庫の中の node の sha256(取り出さずに求める。verifyBundleTools が linux の node と比べる)。 */
export async function archiveNodeSha256(target: ToolsTarget, archive: string, version: string = BUNDLED_NODE_VERSION): Promise<string> {
  const { entries } = nodeArtifact(target, version);
  if (target === 'linux') {
    const data = readTarGzEntries(archive, [entries.node]).get(entries.node) as Buffer;
    return createHash('sha256').update(data).digest('hex');
  }
  return zipEntrySha256(archive, entries.node);
}

export interface EnsureNodeOptions {
  /** 取得物のキャッシュ(既定 nodeCacheDir())。 */
  readonly cacheDir?: string;
  /** 取得の口(既定 globalThis.fetch)。 */
  readonly fetchFn?: FetchLike;
  readonly version?: string;
  readonly log?: (line: string) => void;
}

/**
 * 配布物を取って(キャッシュに在ればそれを)sha256 を SHASUMS256.txt と比べ、node と LICENSE を dest へ出す。合わなければ止める(取り直さない)。
 * win32 は node.exe の sha256 も SHASUMS256.txt の win-x64/node.exe の行と比べる。linux の node には実行の印を付ける。
 */
export async function ensureNode(target: ToolsTarget, dest: string, options: EnsureNodeOptions = {}): Promise<{ readonly node: string; readonly license: string; readonly sha256: string }> {
  const version = options.version ?? BUNDLED_NODE_VERSION;
  const a = nodeArtifact(target, version);
  const verified = await ensureVerified(
    { dir: options.cacheDir ?? nodeCacheDir(version), baseUrl: a.url.slice(0, a.url.length - a.file.length), fileName: a.file },
    options.fetchFn ?? (globalThis.fetch as unknown as FetchLike),
    options.log,
  );
  mkdirSync(dest, { recursive: true });
  const node = join(dest, nodeBinaryName(target));
  const license = join(dest, 'LICENSE');
  if (target === 'win32') {
    await extractZipEntries(verified.file, new Map([[a.entries.node, node], [a.entries.license, license]]));
  } else {
    const got = readTarGzEntries(verified.file, [a.entries.node, a.entries.license]);
    writeFileSync(node, got.get(a.entries.node) as Buffer);
    writeFileSync(license, got.get(a.entries.license) as Buffer);
    chmodSync(node, 0o755);
  }
  const sha256 = await sha256File(node);
  if (target === 'win32') {
    const expected = findShasum(verified.shasums, WIN_NODE_SHASUMS_NAME);
    if (expected === null) throw new PackageError(`SHASUMS256.txt に ${WIN_NODE_SHASUMS_NAME} の行がありません`);
    if (expected !== sha256) throw new PackageError(`取り出した node.exe が SHASUMS256.txt の ${WIN_NODE_SHASUMS_NAME} と合いません(期待 ${expected}・実際 ${sha256})`);
  }
  return { node, license, sha256 };
}
