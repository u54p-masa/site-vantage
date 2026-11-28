// 出力の確かめ(詳細設計 §5.28 の 6・§4.30)。外れた項目を全部集めて返し、投げない(最初の 1 つで打ち切らない)。
// 外側の exe(NSIS)は開かず、exe に詰めた 7z の書庫の写しが exe にバイト列のまま含まれることと、その中身が展開済みフォルダと一致することで、
// 展開済みフォルダに当てた確かめが exe の中身にも当たることを示す(§5.28 の末尾)。
import { closeSync, existsSync, lstatSync, openSync, readdirSync, readFileSync, readSync, statSync } from 'node:fs';
import { createReadStream } from 'node:fs';
import { join, relative, sep } from 'node:path';
import { crc32 } from 'node:zlib';
import { parseBuildInfo, type BuildInfo } from '../../src/shared/build-info.ts';
import { PackageError, parseShasums, sha256File, zipEntrySha256 } from './fetch.ts';
import type { RunLike } from './stage.ts';

// ---- 実行形式の見分け ----

export type PeMachine = 'x64' | 'x86' | 'arm64' | 'other';

/** 先頭の MZ・e_lfanew の先の PE\0\0・machine を読む。PE でなければ null。 */
export function readPeMachine(head: Uint8Array): PeMachine | null {
  if (head.length < 0x40 || head[0] !== 0x4d || head[1] !== 0x5a) return null;
  const view = new DataView(head.buffer, head.byteOffset, head.byteLength);
  const lfanew = view.getInt32(0x3c, true);
  if (lfanew < 0 || lfanew + 6 > head.length) return null;
  if (head[lfanew] !== 0x50 || head[lfanew + 1] !== 0x45 || head[lfanew + 2] !== 0 || head[lfanew + 3] !== 0) return null;
  const machine = view.getUint16(lfanew + 4, true);
  return machine === 0x8664 ? 'x64' : machine === 0x14c ? 'x86' : machine === 0xaa64 ? 'arm64' : 'other';
}

/** Mach-O の magic(32/64 の両エンディアンと fat)。 */
const MACHO_MAGICS = new Set([0xfeedface, 0xcefaedfe, 0xfeedfacf, 0xcffaedfe, 0xcafebabe, 0xbebafeca]);

/** 先頭のバイトで ELF・Mach-O を見分ける。どちらでもなければ null。 */
export function nativeKind(head: Uint8Array): 'elf' | 'macho' | null {
  if (head.length < 4) return null;
  if (head[0] === 0x7f && head[1] === 0x45 && head[2] === 0x4c && head[3] === 0x46) return 'elf';
  const magic = new DataView(head.buffer, head.byteOffset, 4).getUint32(0, false);
  return MACHO_MAGICS.has(magic) ? 'macho' : null;
}

/** ファイルの先頭 n バイト。 */
export function readHead(path: string, n = 4096): Buffer {
  const fd = openSync(path, 'r');
  try {
    const buf = Buffer.alloc(n);
    const read = readSync(fd, buf, 0, n, 0);
    return buf.subarray(0, read);
  } finally {
    closeSync(fd);
  }
}

// ---- 期待する依存の集合 ----

interface LockEntry {
  readonly dependencies?: Readonly<Record<string, string>>;
  readonly optionalDependencies?: Readonly<Record<string, string>>;
  readonly dev?: boolean;
  readonly os?: readonly string[];
  readonly cpu?: readonly string[];
  readonly link?: boolean;
  readonly resolved?: string;
}

/** npm の os・cpu の指定(否定の ! を含む)が value に合うか。指定が無ければ合う。 */
function matchesPlatform(list: readonly string[] | undefined, value: string): boolean {
  if (list === undefined || list.length === 0) return true;
  if (list.includes(`!${value}`)) return false;
  const positive = list.filter((v) => !v.startsWith('!'));
  return positive.length === 0 || positive.includes(value);
}

/** location から name を Node の解決と同じく親へ辿って探す。 */
function resolveIn(packages: Readonly<Record<string, LockEntry>>, location: string, name: string): string | null {
  const parts = location === '' ? [] : location.split('/');
  for (let k = parts.length; k >= 0; k--) {
    const prefix = parts.slice(0, k).join('/');
    if (k > 0 && parts[k - 1] === 'node_modules') continue;
    const candidate = prefix === '' ? `node_modules/${name}` : `${prefix}/node_modules/${name}`;
    if (packages[candidate] !== undefined) return candidate;
  }
  return null;
}

/** ロックの置き場を resources/ からの置き場へ写す(§2.13)。 */
function toResourcePath(location: string): string {
  if (location === 'packages/core') return 'node_modules/@bundle-editor/core';
  if (location.startsWith('packages/core/')) return `node_modules/@bundle-editor/core/${location.slice('packages/core/'.length)}`;
  if (location.startsWith('packages/cli/')) return `cli/${location.slice('packages/cli/'.length)}`;
  if (location.startsWith('node_modules/')) return location;
  throw new PackageError(`配布物に置けない依存の置き場です: ${location}`);
}

/**
 * package-lock.json の packages から、CLI の dependencies を起点に dependencies と optionalDependencies を辿った本番の依存の集合
 * (resources/ からの相対パス)。dev は除き、os・cpu は win32・x64 に合うものだけ。workspace のリンクは先を辿る。ロックに無い必須の依存は止める。
 */
export function expectedPackages(lock: unknown): Set<string> {
  const packages = ((lock as { packages?: unknown } | null)?.packages ?? {}) as Readonly<Record<string, LockEntry>>;
  const result = new Set<string>();
  const seen = new Set<string>();
  const visit = (location: string): void => {
    if (seen.has(location)) return;
    seen.add(location);
    const entry = packages[location] as LockEntry;
    const deps: [string, boolean][] = [
      ...Object.keys(entry.dependencies ?? {}).map((n): [string, boolean] => [n, false]),
      ...Object.keys(entry.optionalDependencies ?? {}).map((n): [string, boolean] => [n, true]),
    ];
    for (const [name, optional] of deps) {
      let found = resolveIn(packages, location, name);
      if (found === null) {
        if (optional) continue;
        throw new PackageError(`package-lock.json に ${name}(${location} の依存)がありません`);
      }
      let target = packages[found] as LockEntry;
      if (target.link === true && typeof target.resolved === 'string') {
        found = target.resolved;
        target = packages[found] ?? {};
      }
      if (target.dev === true || !matchesPlatform(target.os, 'win32') || !matchesPlatform(target.cpu, 'x64')) continue;
      result.add(toResourcePath(found));
      visit(found);
    }
  };
  if (packages['packages/cli'] === undefined) throw new PackageError('package-lock.json に packages/cli がありません');
  visit('packages/cli');
  return result;
}

// ---- 書庫 ----

/** 7z の signature。 */
export const SEVEN_Z_SIGNATURE = Buffer.from([0x37, 0x7a, 0xbc, 0xaf, 0x27, 0x1c]);

/** exe のバイト列の中で書庫のバイト列が現れる位置(signature で候補を絞り、全体を比べる)。無ければ null。 */
export function findEmbedded(exe: Buffer, archive: Buffer): number | null {
  if (archive.length < SEVEN_Z_SIGNATURE.length || !archive.subarray(0, SEVEN_Z_SIGNATURE.length).equals(SEVEN_Z_SIGNATURE)) return null;
  let from = 0;
  for (;;) {
    const pos = exe.indexOf(SEVEN_Z_SIGNATURE, from);
    if (pos < 0 || pos + archive.length > exe.length) return null;
    if (exe.subarray(pos, pos + archive.length).equals(archive)) return pos;
    from = pos + 1;
  }
}

/** 書庫・展開済みフォルダのファイル 1 つ(パスは / 区切り)。 */
export interface FileRecord {
  readonly path: string;
  readonly size: number;
  readonly crc: number;
}

/** 7za で書庫を検査(t)し、l -slt の出力からファイルのパス・大きさ・CRC32 を読む(書庫そのものの欄とフォルダは除く)。失敗は止める。 */
export async function listArchive(archive: string, sevenZip: string, run: RunLike, cwd: string): Promise<FileRecord[]> {
  const tested = await run(sevenZip, ['t', archive], { cwd });
  if (tested.status !== 0) throw new PackageError(`7za t が失敗しました(終了コード ${String(tested.status)})`);
  const listed = await run(sevenZip, ['l', '-slt', archive], { cwd });
  if (listed.status !== 0) throw new PackageError(`7za l が失敗しました(終了コード ${String(listed.status)})`);
  const body = listed.stdout.split(/\r?\n----------\r?\n/)[1] ?? '';
  const records: FileRecord[] = [];
  for (const block of body.split(/\r?\n\s*\r?\n/)) {
    const fields = new Map<string, string>();
    for (const line of block.split(/\r?\n/)) {
      const m = /^([^=]+?) = ?(.*)$/.exec(line);
      if (m !== null) fields.set(m[1] as string, m[2] as string);
    }
    const path = fields.get('Path');
    // フォルダは Folder = +(zip など)か、Attributes の先頭の D(7z の書庫は Folder の欄を持たない)。
    if (path === undefined || fields.get('Folder') === '+' || (fields.get('Attributes') ?? '').startsWith('D')) continue;
    const crc = fields.get('CRC') ?? '';
    records.push({ path: path.replaceAll('\\', '/'), size: Number(fields.get('Size') ?? '0'), crc: crc === '' ? 0 : Number.parseInt(crc, 16) });
  }
  return records;
}

// ---- 確かめ ----

/** 外れた項目の箇条(§5.28 の 6)。 */
export type VerifyItem = '外側の exe' | 'bundle-editor.exe' | 'node.exe' | 'app の置き場' | '依存' | 'ELF・Mach-O・リンク' | 'map・d.ts' | '書庫' | '出自の記録';

export interface Problem {
  readonly item: VerifyItem;
  readonly detail: string;
}

export interface VerifyUnpackedInput {
  /** 展開済みフォルダ(win-unpacked)。 */
  readonly unpacked: string;
  /** 照合した Electron の zip(electron.exe とバイト一致を見る)。 */
  readonly electronZip: string;
  /** Node の SHASUMS256 の中身(win-x64/node.exe の行と照合する)。 */
  readonly nodeShasums: string;
  /** expectedPackages の集合。 */
  readonly expectedPackages: ReadonlySet<string>;
  /** 1 で読んだ値(出自の記録と比べる)。 */
  readonly buildInfo: Pick<BuildInfo, 'version' | 'commit' | 'electron' | 'node' | 'target'>;
}

/** フォルダの下の全部(フォルダ・ファイル・リンク)を / 区切りの相対パスで返す。 */
function walk(root: string): { readonly rel: string; readonly abs: string; readonly kind: 'dir' | 'file' | 'link' | 'other' }[] {
  const out: { rel: string; abs: string; kind: 'dir' | 'file' | 'link' | 'other' }[] = [];
  const go = (dir: string): void => {
    for (const entry of readdirSync(dir, { withFileTypes: true })) {
      const abs = join(dir, entry.name);
      const rel = relative(root, abs).split(sep).join('/');
      if (entry.isSymbolicLink()) out.push({ rel, abs, kind: 'link' });
      else if (entry.isDirectory()) {
        out.push({ rel, abs, kind: 'dir' });
        go(abs);
      } else out.push({ rel, abs, kind: entry.isFile() ? 'file' : 'other' });
    }
  };
  if (existsSync(root)) go(root);
  return out;
}

/** resources の下の実際の依存の集合(node_modules の下のパッケージのフォルダ。入れ子も辿る)。 */
function actualPackages(resources: string): Set<string> {
  const result = new Set<string>();
  const scan = (nodeModules: string): void => {
    if (!isDir(nodeModules)) return;
    for (const name of readdirSync(nodeModules)) {
      if (name.startsWith('.')) continue;
      const abs = join(nodeModules, name);
      if (!isDir(abs)) continue;
      const pkgs = name.startsWith('@') ? readdirSync(abs).filter((n) => isDir(join(abs, n))).map((n) => join(abs, n)) : [abs];
      for (const pkg of pkgs) {
        result.add(relative(resources, pkg).split(sep).join('/'));
        scan(join(pkg, 'node_modules'));
      }
    }
  };
  scan(join(resources, 'node_modules'));
  scan(join(resources, 'cli', 'node_modules'));
  return result;
}

function isDir(p: string): boolean {
  try {
    return lstatSync(p).isDirectory();
  } catch {
    return false;
  }
}

/** app の置き場に在るべきファイル(§2.13)。 */
const APP_FILES = ['package.json', 'dist/main/main.mjs', 'dist/preload/preload.cjs', 'dist/reader/reader.mjs', 'dist/reader/overlap-worker.mjs', 'dist/reader/top-view-worker.mjs', 'dist/renderer/browser/index.html'] as const;

/** 展開済みフォルダの確かめ(bundle-editor.exe・node.exe・app の置き場・依存・混入・出自の記録)。 */
export async function verifyUnpacked(input: VerifyUnpackedInput): Promise<Problem[]> {
  const problems: Problem[] = [];
  const add = (item: VerifyItem, detail: string): void => void problems.push({ item, detail });
  const resources = join(input.unpacked, 'resources');
  const entries = walk(input.unpacked);

  // bundle-editor.exe: PE の x64 で、Electron の zip の electron.exe とバイト一致。
  await guard(add, 'bundle-editor.exe', async () => {
    const exe = join(input.unpacked, 'bundle-editor.exe');
    if (!existsSync(exe)) return add('bundle-editor.exe', `${exe} がありません`);
    const machine = readPeMachine(readHead(exe));
    if (machine !== 'x64') add('bundle-editor.exe', `${exe} が PE の x64 ではありません(${String(machine)})`);
    const [actual, expected] = await Promise.all([sha256File(exe), zipEntrySha256(input.electronZip, 'electron.exe')]);
    if (actual !== expected) add('bundle-editor.exe', `${exe} が Electron の zip の electron.exe と一致しません`);
  });

  // node.exe: PE の x64 で、sha256 が SHASUMS256 の win-x64/node.exe と一致。
  await guard(add, 'node.exe', async () => {
    const node = join(resources, 'node', 'node.exe');
    if (!existsSync(node)) return add('node.exe', `${node} がありません`);
    const machine = readPeMachine(readHead(node));
    if (machine !== 'x64') add('node.exe', `${node} が PE の x64 ではありません(${String(machine)})`);
    if ((await sha256File(node)) !== parseShasums(input.nodeShasums, 'win-x64/node.exe')) add('node.exe', `${node} の sha256 が SHASUMS256 の win-x64/node.exe と一致しません`);
  });

  // app の置き場: §2.13 のファイルが在り、node_modules が無い。CLI の入口が在る。
  for (const f of APP_FILES) if (!existsSync(join(resources, 'app', f))) add('app の置き場', `resources/app/${f} がありません`);
  for (const e of entries) if (e.rel.startsWith('resources/app/') && e.rel.split('/').includes('node_modules')) add('app の置き場', `${e.rel} は置きません`);
  if (!existsSync(join(resources, 'cli', 'dist', 'main.js'))) add('app の置き場', 'resources/cli/dist/main.js がありません');

  // 依存: 集合の完全一致、@img の sharp-* は win32-x64 だけ、.node・.dll は PE の x64。
  const actual = actualPackages(resources);
  for (const p of input.expectedPackages) if (!actual.has(p)) add('依存', `resources/${p} がありません`);
  for (const p of actual) if (!input.expectedPackages.has(p)) add('依存', `resources/${p} は期待する依存にありません`);
  for (const p of actual) {
    const m = /(?:^|\/)@img\/(sharp-[^/]+)$/.exec(p);
    if (m !== null && m[1] !== 'sharp-win32-x64') add('依存', `resources/${p} は Windows x64 用の sharp ではありません`);
  }
  for (const e of entries) {
    if (e.kind !== 'file' || !/^resources\/(node_modules|cli\/node_modules)\//.test(e.rel) || !/\.(node|dll)$/i.test(e.rel)) continue;
    const machine = readPeMachine(readHead(e.abs));
    if (machine !== 'x64') add('依存', `${e.rel} が PE の x64 ではありません(${String(machine)})`);
  }

  // 混入: ELF・Mach-O・シンボリックリンクが無い。
  for (const e of entries) {
    if (e.kind === 'link') add('ELF・Mach-O・リンク', `${e.rel} はシンボリックリンクです`);
    else if (e.kind === 'file') {
      const kind = nativeKind(readHead(e.abs, 4));
      if (kind !== null) add('ELF・Mach-O・リンク', `${e.rel} は ${kind === 'elf' ? 'ELF' : 'Mach-O'} です`);
    }
  }

  // map・d.ts: resources/ の下(依存を含む)に無い。
  for (const e of entries) {
    if (e.kind !== 'file' || !e.rel.startsWith('resources/')) continue;
    if (e.rel.endsWith('.map') || e.rel.endsWith('.d.ts')) add('map・d.ts', `${e.rel} は置きません`);
  }

  // 出自の記録: parseBuildInfo で読め、1 で読んだ値と一致する。
  const infoPath = join(resources, 'build-info.json');
  let info: BuildInfo | null = null;
  try {
    info = parseBuildInfo(JSON.parse(readFileSync(infoPath, 'utf8')));
  } catch {
    info = null;
  }
  if (info === null) add('出自の記録', `${infoPath} を読めません`);
  else {
    for (const k of ['version', 'commit', 'electron', 'node', 'target'] as const) {
      if (info[k] !== input.buildInfo[k]) add('出自の記録', `build-info.json の ${k} が ${info[k]} です(期待 ${input.buildInfo[k]})`);
    }
  }
  return problems;
}

export interface VerifyArtifactInput {
  /** 外側の exe。 */
  readonly exe: string;
  readonly maxBytes: number;
  /** 書庫の写しを置いたフォルダ(.package/work/check)。 */
  readonly checkDir: string;
  readonly unpacked: string;
  /** 7za の実行ファイル。 */
  readonly sevenZip: string;
  readonly run: RunLike;
}

/** 展開済みフォルダのファイルの集合(パス・大きさ・CRC32)。 */
async function unpackedRecords(unpacked: string): Promise<FileRecord[]> {
  const records: FileRecord[] = [];
  for (const e of walk(unpacked)) {
    if (e.kind !== 'file') continue;
    let crc = 0;
    for await (const chunk of createReadStream(e.abs)) crc = crc32(chunk as Buffer, crc);
    records.push({ path: e.rel, size: statSync(e.abs).size, crc });
  }
  return records;
}

const recordKey = (r: FileRecord): string => `${r.path}\t${r.size}\t${r.crc.toString(16).padStart(8, '0')}`;

/** 外側の exe と書庫の確かめ。 */
export async function verifyArtifact(input: VerifyArtifactInput): Promise<Problem[]> {
  const problems: Problem[] = [];
  const add = (item: VerifyItem, detail: string): void => void problems.push({ item, detail });

  // 外側の exe: 在り、PE(x86 か x64)で、大きさが上限以下。
  const exeExists = existsSync(input.exe);
  if (!exeExists) add('外側の exe', `${input.exe} がありません`);
  else {
    const machine = readPeMachine(readHead(input.exe));
    if (machine !== 'x86' && machine !== 'x64') add('外側の exe', `${input.exe} が PE の x86・x64 ではありません(${String(machine)})`);
    const size = statSync(input.exe).size;
    if (size > input.maxBytes) add('外側の exe', `${input.exe} の大きさ ${size} バイトが上限 ${input.maxBytes} バイトを超えています`);
  }

  // 書庫: 写しがちょうど 1 つで、exe の中に在り、7za t が通り、中身が展開済みフォルダと一致する。
  await guard(add, '書庫', async () => {
    const copies = existsSync(input.checkDir) ? readdirSync(input.checkDir).filter((n) => n.endsWith('.nsis.7z')) : [];
    if (copies.length !== 1) return add('書庫', `${input.checkDir} に書庫の写しがちょうど 1 つありません(${copies.length} 個)`);
    const archive = join(input.checkDir, copies[0] as string);
    if (exeExists && findEmbedded(readFileSync(input.exe), readFileSync(archive)) === null) add('書庫', `${archive} が外側の exe の中に見つかりません`);
    const listed = new Set((await listArchive(archive, input.sevenZip, input.run, input.checkDir)).map(recordKey));
    const local = new Set((await unpackedRecords(input.unpacked)).map(recordKey));
    for (const k of listed) if (!local.has(k)) add('書庫', `書庫にだけ在るか違うもの: ${k}`);
    for (const k of local) if (!listed.has(k)) add('書庫', `展開済みフォルダにだけ在るか違うもの: ${k}`);
  });
  return problems;
}

/** 確かめの中の例外を、その箇条の外れとして受ける(投げない)。 */
async function guard(add: (item: VerifyItem, detail: string) => void, item: VerifyItem, fn: () => Promise<void>): Promise<void> {
  try {
    await fn();
  } catch (error) {
    add(item, error instanceof Error ? error.message : String(error));
  }
}
