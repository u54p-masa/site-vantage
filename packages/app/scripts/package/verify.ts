// 出力の確かめ(詳細設計 §1.6)。外れた項目を全部集めて返し、投げない(最初の 1 つで打ち切らない)。
// 外側の exe(NSIS)は開かず、exe に詰めた 7z の書庫の写しが exe にバイト列のまま含まれることと、その中身が展開済みフォルダと一致することで、
// 展開済みフォルダに当てた確かめが exe の中身にも当たることを示す。
import { closeSync, existsSync, mkdirSync, openSync, readdirSync, readFileSync, readSync, rmSync, statSync } from 'node:fs';
import { createReadStream } from 'node:fs';
import { join, relative, sep } from 'node:path';
import { createHash } from 'node:crypto';
import { crc32 } from 'node:zlib';
import { unzipSync } from 'fflate';
import { MANIFEST_FILE, parseManifest } from '../../src/main/ai/manifest.ts';
import { MESH_SAMPLE_REFERENCE } from '../package-inference.ts';
import { parseBuildInfo, type BuildInfo } from '../../src/shared/build-info.ts';
import { PackageError, sha256File, zipEntrySha256 } from './fetch.ts';
import { CAD_BUNDLE_FILES, type RunLike } from './stage.ts';
import { readBundledCadVersion } from '../../src/main/cad/cad-paths.ts';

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

export type ElfMachine = 'x64' | 'other';

/** 64 ビット・リトルエンディアンの ELF の e_machine(0x12)が 0x3e なら x64、他の ELF は other、ELF でなければ null(詳細設計 §29.6)。 */
export function readElfMachine(head: Uint8Array): ElfMachine | null {
  if (head.length < 0x14 || nativeKind(head) !== 'elf') return null;
  // EI_CLASS 2 は 64 ビット、EI_DATA 1 はリトルエンディアン。
  if (head[4] !== 2 || head[5] !== 1) return 'other';
  const machine = new DataView(head.buffer, head.byteOffset, head.byteLength).getUint16(0x12, true);
  return machine === 0x3e ? 'x64' : 'other';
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

/** 外れた項目の箇条(詳細設計 §1.6)。 */
export type VerifyItem =
  | '外側の exe'
  | 'site-vantage.exe'
  | 'app の置き場'
  | '依存'
  | 'ELF・Mach-O・リンク'
  | 'map・d.ts'
  | '書庫'
  | '出自の記録'
  | '試験の口'
  | '推論の部品'
  // Ubuntu の組み立て(詳細設計 §29.6)。
  | 'site-vantage'
  | 'PE・Mach-O・リンク'
  | 'AppImage'
  | 'deb'
  // 同梱の uv(詳細設計 §66.5)。
  | 'uv'
  // CAD 変換の部品の同梱の置き場(詳細設計 §67.1.5)。
  | 'CAD 変換の部品'
  // マスクの書き出しの道具の置き場(詳細設計 §73.10。bundle-tools.ts の verifyBundleTools の違反を入口がこの項目で集める)。
  | '書き出しの道具';

export interface Problem {
  readonly item: VerifyItem;
  readonly detail: string;
}

export interface VerifyUnpackedInput {
  /** 展開済みフォルダ(win-unpacked)。 */
  readonly unpacked: string;
  /** 照合した Electron の zip(electron.exe とバイト一致を見る)。 */
  readonly electronZip: string;
  /** 1 で読んだ値(出自の記録と比べる)。 */
  readonly buildInfo: Pick<BuildInfo, 'version' | 'commit' | 'electron' | 'target'>;
  /** 展開済みフォルダの OS(既定 win32。linux は win-unpacked でなく linux-unpacked。詳細設計 §29.6)。 */
  readonly platform?: 'win32' | 'linux';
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

/** app の置き場に在るべきファイル。renderer の 2 つの .wasm は 3D モデルのローダが、main の 2 つはパノラマの worker が読む(詳細設計 §14.1.4・§15.1.4)。bundle-reader.mjs は手元の bundle の読み取りプロセス(§72.6.6)、overlap-worker.mjs・top-view-worker.mjs はその隣で起こす重なりの整理・上面図の worker(§74.2.4・§76.1.3)。 */
export const APP_FILES = [
  'package.json',
  'dist/main/main.mjs',
  'dist/main/pano-worker.mjs',
  'dist/main/bundle-reader.mjs',
  'dist/main/overlap-worker.mjs',
  'dist/main/top-view-worker.mjs',
  'dist/main/wasm/mozjpeg_dec.wasm',
  'dist/main/wasm/webp_dec.wasm',
  'dist/preload/preload.cjs',
  'dist/renderer/browser/index.html',
  'dist/renderer/browser/wasm/web-ifc/web-ifc.wasm',
  'dist/renderer/browser/wasm/occt/occt-import-js.wasm',
] as const;

/** 配布物の main・preload・renderer に現れてはならない試験の口の文字列(詳細設計 §1.6・§3.4)。__siteVantageTest はレンダラの口の名前も含む。 */
export const TEST_HOOK_STRINGS = [
  '__siteVantageTest',
  'SITE_VANTAGE_TEST_HOOKS',
  'SITE_VANTAGE_TEST_USER_DATA',
  'SITE_VANTAGE_TEST_NO_ENCRYPTION',
  'SITE_VANTAGE_TEST_ALLOW_LOOPBACK_HTTP',
  // 推論の部品の置き場と命令(詳細設計 §15.11)。
  'SITE_VANTAGE_TEST_INFERENCE',
  'memoryBudget',
  'tokenStats',
  'ipcLog',
  'secretProbe',
  '[secret:',
  // 3D モデルの試験の口と偽の保存先(詳細設計 §14.10)。
  'storageFault',
  'SITE_VANTAGE_TEST_STORAGE',
  'memory-storage',
  // CAD 変換の部品の導入先(詳細設計 §67.9)。
  'SITE_VANTAGE_TEST_CAD_ROOT',
] as const;

/** resources の下で node_modules を許す唯一の置き場(詳細設計 §73.10)。 */
export const BUNDLE_TOOLS_NODE_MODULES = 'resources/bundle-tools/node_modules';
/** Electron の main の束に在ってはならない文字列(書き出しの道具の依存を読んでいる印。詳細設計 §73.10)。 */
export const ELECTRON_BUNDLE_FORBIDDEN = ['bundle-tools/node_modules', '@img/sharp'] as const;

/** 推論の部品の Python とモデルの重み(展開して置かない。要件 REQ-159・詳細設計 §15.1.3。同梱の zip は §15.5.6 の verifyInferenceBundle が見る)。 */
export const INFERENCE_FILE_RE = /(^|\/)sv_inference(\/|$)|\.(py|pyc|pyd|safetensors|gguf|pt|pth|ckpt|onnx)$/i;

/** 展開済みフォルダの確かめ(site-vantage.exe・app の置き場・依存の不在・混入・出自の記録・試験の口・推論の部品)。 */
export async function verifyUnpacked(input: VerifyUnpackedInput): Promise<Problem[]> {
  const problems: Problem[] = [];
  const add = (item: VerifyItem, detail: string): void => void problems.push({ item, detail });
  const resources = join(input.unpacked, 'resources');
  const entries = walk(input.unpacked);

  const linux = input.platform === 'linux';
  if (linux) {
    // site-vantage: ELF の x64 で、Electron の zip の electron とバイト一致。
    await guard(add, 'site-vantage', async () => {
      const exe = join(input.unpacked, 'site-vantage');
      if (!existsSync(exe)) return add('site-vantage', `${exe} がありません`);
      const machine = readElfMachine(readHead(exe));
      if (machine !== 'x64') add('site-vantage', `${exe} が ELF の x86-64 ではありません(${String(machine)})`);
      const [actual, expected] = await Promise.all([sha256File(exe), zipEntrySha256(input.electronZip, 'electron')]);
      if (actual !== expected) add('site-vantage', `${exe} が Electron の zip の electron と一致しません`);
    });
  } else {
    // site-vantage.exe: PE の x64 で、Electron の zip の electron.exe とバイト一致。
    await guard(add, 'site-vantage.exe', async () => {
      const exe = join(input.unpacked, 'site-vantage.exe');
      if (!existsSync(exe)) return add('site-vantage.exe', `${exe} がありません`);
      const machine = readPeMachine(readHead(exe));
      if (machine !== 'x64') add('site-vantage.exe', `${exe} が PE の x64 ではありません(${String(machine)})`);
      const [actual, expected] = await Promise.all([sha256File(exe), zipEntrySha256(input.electronZip, 'electron.exe')]);
      if (actual !== expected) add('site-vantage.exe', `${exe} が Electron の zip の electron.exe と一致しません`);
    });
  }

  // app の置き場: ファイルが在る。
  for (const f of APP_FILES) if (!existsSync(join(resources, 'app', f))) add('app の置き場', `resources/app/${f} がありません`);

  // 依存: アプリは束ねるので resources の下に node_modules を置かない。許すのは書き出しの道具の resources/bundle-tools/node_modules の 1 か所
  // (その中の入れ子を含む。中身の集合は verifyBundleTools が見る。詳細設計 §73.10)。
  for (const e of entries) {
    if (!e.rel.startsWith('resources/') || e.kind !== 'dir' || !e.rel.endsWith('node_modules')) continue;
    if (e.rel === BUNDLE_TOOLS_NODE_MODULES || e.rel.startsWith(`${BUNDLE_TOOLS_NODE_MODULES}/`)) continue;
    add('依存', `${e.rel} は置きません`);
  }
  // 依存: Electron の main の束が書き出しの道具の依存(sharp ほか)を読まない(子プロセスの引数にパスを渡すだけ。詳細設計 §73.10)。
  // bundle-tools の中を指す文字列と、sharp の作り済みの部品(@img/sharp-*)の名前のどちらかがあれば外れ。
  for (const e of entries) {
    if (e.kind !== 'file' || !/^resources\/app\/dist\/main\/[^/]+\.mjs$/.test(e.rel)) continue;
    const text = readFileSync(e.abs, 'utf8');
    for (const marker of ELECTRON_BUNDLE_FORBIDDEN) if (text.includes(marker)) add('依存', `${e.rel} に ${marker} があります(Electron のプロセスは書き出しの道具の依存を読みません)`);
  }

  // 混入: Windows は ELF・Mach-O・シンボリックリンク、Linux は PE・Mach-O・シンボリックリンクが無い(Linux の ELF は在ってよい)。
  for (const e of entries) {
    if (linux) {
      if (e.kind === 'link') add('PE・Mach-O・リンク', `${e.rel} はシンボリックリンクです`);
      else if (e.kind === 'file') {
        const head = readHead(e.abs, 512);
        if (readPeMachine(head) !== null) add('PE・Mach-O・リンク', `${e.rel} は PE です`);
        else if (nativeKind(head) === 'macho') add('PE・Mach-O・リンク', `${e.rel} は Mach-O です`);
      }
      continue;
    }
    if (e.kind === 'link') add('ELF・Mach-O・リンク', `${e.rel} はシンボリックリンクです`);
    else if (e.kind === 'file') {
      const kind = nativeKind(readHead(e.abs, 4));
      if (kind !== null) add('ELF・Mach-O・リンク', `${e.rel} は ${kind === 'elf' ? 'ELF' : 'Mach-O'} です`);
    }
  }

  // 推論の部品: Python のパッケージとモデルの重みが無い(CAD 変換の部品の置き場の .py は下の項目で見る)。
  for (const e of entries) if (e.kind !== 'dir' && !e.rel.startsWith('resources/cad/') && INFERENCE_FILE_RE.test(e.rel)) add('推論の部品', `${e.rel} は配布物に入れません`);

  // map・d.ts: resources/ の下に無い。
  for (const e of entries) {
    if (e.kind !== 'file' || !e.rel.startsWith('resources/')) continue;
    if (e.rel.endsWith('.map') || e.rel.endsWith('.d.ts')) add('map・d.ts', `${e.rel} は置きません`);
  }

  // 試験の口: 束に文字列が無い(§3.4 の定数が偽で分岐ごと落ちていること)。
  for (const e of entries) {
    if (e.kind !== 'file' || !/^resources\/app\/dist\/(main|preload|renderer)\//.test(e.rel)) continue;
    // wasm は同梱の依存のバイナリで、束のコードではない。
    if (e.rel.endsWith('.wasm')) continue;
    const text = readFileSync(e.abs, 'utf8');
    for (const s of TEST_HOOK_STRINGS) if (text.includes(s)) add('試験の口', `${e.rel} に ${s} が残っています`);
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
    for (const k of ['version', 'commit', 'electron', 'target'] as const) {
      if (info[k] !== input.buildInfo[k]) add('出自の記録', `build-info.json の ${k} が ${info[k]} です(期待 ${input.buildInfo[k]})`);
    }
  }
  return problems;
}

/**
 * CAD 変換の部品の同梱の置き場の確かめ(詳細設計 §67.1.5)。pyproject.toml・2 つの lock・src/sv_cad/ の .py だけがあり、
 * pyproject.toml の version が readBundledCadVersion で読める。外れは項目「CAD 変換の部品」で集める。
 * 入口(package-win.ts・package-linux.ts)が展開済みフォルダの resources/cad に当てる(verifyUvBundle と同じ置き方)。
 */
export function verifyCadBundle(dir: string): Problem[] {
  const problems: Problem[] = [];
  const add = (detail: string): void => void problems.push({ item: 'CAD 変換の部品', detail });
  if (!existsSync(dir)) return [{ item: 'CAD 変換の部品', detail: `${dir} がありません` }];
  const allowed = new Set<string>([...CAD_BUNDLE_FILES, 'src', 'src/sv_cad']);
  for (const e of walk(dir)) {
    if (e.kind === 'link' || e.kind === 'other') add(`cad/${e.rel} はファイルでもフォルダでもありません`);
    else if (allowed.has(e.rel)) continue;
    else if (e.kind === 'file' && /^src\/sv_cad\/[^/]+\.py$/.test(e.rel)) continue;
    else add(`cad/${e.rel} は置きません`);
  }
  for (const f of CAD_BUNDLE_FILES) if (!existsSync(join(dir, f))) add(`cad/${f} がありません`);
  if (!existsSync(join(dir, 'src', 'sv_cad', '__main__.py'))) add('cad/src/sv_cad/__main__.py がありません');
  if (readBundledCadVersion(dir) === null) add('cad/pyproject.toml の version を読めません');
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

// ---- 同梱の推論の部品(詳細設計 §15.5.6) ----

/** zip の中で見るモデルの重みの拡張子(package-inference.ts の WEIGHT_EXT と同じ)。 */
const BUNDLE_WEIGHT_RE = /\.(safetensors|gguf|pt|pth|ckpt|onnx|bin)$/i;
const BUNDLE_GUIDE = 'SETUP.md';

export interface VerifyInferenceBundleInput {
  /** resources/inference。 */
  readonly dir: string;
  /** inference/pyproject.toml の版。 */
  readonly version: string;
}

const sha256Of = (data: Uint8Array): string => createHash('sha256').update(data).digest('hex');

/** 同梱の配布物とガイドを確かめる(項目 推論の部品)。外れを全部返し、投げない。 */
export function verifyInferenceBundle(input: VerifyInferenceBundleInput): Problem[] {
  const problems: Problem[] = [];
  const add = (detail: string): void => void problems.push({ item: '推論の部品', detail });
  const zipName = `site-vantage-inference-${input.version}.zip`;
  let names: string[];
  try {
    names = readdirSync(input.dir).sort();
  } catch {
    add(`${input.dir} がありません`);
    return problems;
  }
  for (const n of names) if (n !== zipName && n !== BUNDLE_GUIDE) add(`resources/inference/${n} は置きません`);
  if (!names.includes(zipName)) add(`resources/inference/${zipName} がありません`);
  if (!names.includes(BUNDLE_GUIDE)) add(`resources/inference/${BUNDLE_GUIDE} がありません`);
  if (!names.includes(zipName)) return problems;
  let entries: Record<string, Uint8Array>;
  try {
    entries = unzipSync(readFileSync(join(input.dir, zipName)));
  } catch {
    add(`${zipName} を zip として読めません`);
    return problems;
  }
  const manifestBytes = entries[MANIFEST_FILE];
  const read = manifestBytes === undefined ? null : parseManifest(safeJson(new TextDecoder().decode(manifestBytes)));
  if (read === null || !read.ok) {
    add(`${zipName} の ${MANIFEST_FILE} が検証に通りません`);
    return problems;
  }
  const { manifest } = read;
  if (manifest.version !== input.version) add(`${zipName} の版が ${manifest.version} です(期待 ${input.version})`);
  // フォルダの項目(名前が / で終わる)は数えない。
  const files = Object.keys(entries).filter((k) => !k.endsWith('/') && k !== MANIFEST_FILE);
  for (const f of files) {
    if (BUNDLE_WEIGHT_RE.test(f)) add(`${zipName} にモデルの重み ${f} があります`);
    const expected = manifest.files[f];
    if (expected === undefined) add(`${zipName} の ${f} が manifest の files にありません`);
    else if (sha256Of(entries[f]!) !== expected) add(`${zipName} の ${f} の SHA-256 が manifest と合いません`);
  }
  for (const f of Object.keys(manifest.files)) if (!Object.hasOwn(entries, f)) add(`${zipName} に manifest の ${f} がありません`);
  // 面張りの見本の基準(導入先の verify mesh-sample が使う。詳細設計 §17.7.12)。
  if (!Object.hasOwn(entries, MESH_SAMPLE_REFERENCE)) add(`${zipName} に面張りの見本の基準 ${MESH_SAMPLE_REFERENCE} がありません`);
  if (names.includes(BUNDLE_GUIDE)) {
    const inner = entries[BUNDLE_GUIDE];
    if (inner === undefined || sha256Of(readFileSync(join(input.dir, BUNDLE_GUIDE))) !== sha256Of(inner)) add(`resources/inference/${BUNDLE_GUIDE} が ${zipName} の中の ${BUNDLE_GUIDE} と一致しません`);
  }
  return problems;
}

function safeJson(text: string): unknown {
  try {
    return JSON.parse(text);
  } catch {
    return null;
  }
}


// ---- Ubuntu の AppImage と .deb(詳細設計 §29.6) ----

export interface VerifyAppImageInput {
  readonly appImage: string;
  readonly maxBytes: number;
  /** 起動の包みを入れた、AppImage の元のフォルダ。 */
  readonly appDir: string;
  /** --appimage-extract を流すフォルダ(squashfs-root がここにできる)。 */
  readonly checkDir: string;
  /** 起動の包みの原本(scripts/package/site-vantage-launcher.sh)。 */
  readonly launcher: string;
  /** AppImage の中で元のフォルダに無くてよいもの(linux-config.ts の LINUX_ARTIFACT_EXTRAS)。 */
  readonly extras: readonly RegExp[];
  readonly run: RunLike;
}

/** AppImage の確かめ(項目 AppImage)。外れを全部返し、投げない。 */
export async function verifyAppImage(input: VerifyAppImageInput): Promise<Problem[]> {
  const problems: Problem[] = [];
  const add = (detail: string): void => void problems.push({ item: 'AppImage', detail });
  if (!existsSync(input.appImage)) {
    add(`${input.appImage} がありません`);
    return problems;
  }
  const machine = readElfMachine(readHead(input.appImage));
  if (machine !== 'x64') add(`${input.appImage} が ELF の x86-64 ではありません(${String(machine)})`);
  const size = statSync(input.appImage).size;
  if (size > input.maxBytes) add(`${input.appImage} の大きさ ${size} バイトが上限 ${input.maxBytes} バイトを超えています`);
  const extracted = join(input.checkDir, 'squashfs-root');
  await guard((_i, d) => add(d), 'AppImage', async () => {
    rmSync(extracted, { recursive: true, force: true });
    mkdirSync(input.checkDir, { recursive: true });
    const r = await input.run(input.appImage, ['--appimage-extract'], { cwd: input.checkDir });
    if (r.status !== 0) return add(`--appimage-extract が失敗しました(終了コード ${String(r.status)})`);
    if (!existsSync(extracted)) return add(`--appimage-extract が ${extracted} を作りませんでした`);
    const isExtra = (rel: string): boolean => input.extras.some((re) => re.test(rel));
    const inside = new Set((await unpackedRecords(extracted)).filter((r) => !isExtra(r.path)).map(recordKey));
    const local = new Set((await unpackedRecords(input.appDir)).map(recordKey));
    for (const k of inside) if (!local.has(k)) add(`AppImage にだけ在るか違うもの: ${k}`);
    for (const k of local) if (!inside.has(k)) add(`元のフォルダにだけ在るか違うもの: ${k}`);
    for (const e of walk(extracted)) if (e.kind === 'link' && !isExtra(e.rel)) add(`${e.rel} はシンボリックリンクです`);
    const wrapper = join(extracted, 'site-vantage');
    if (!existsSync(wrapper) || !readFileSync(wrapper).equals(readFileSync(input.launcher))) add('site-vantage が起動の包みと一致しません');
    else if ((statSync(wrapper).mode & 0o111) === 0) add('site-vantage に実行の権限がありません');
    if (!existsSync(join(extracted, 'site-vantage-bin'))) add('site-vantage-bin がありません');
  });
  rmSync(extracted, { recursive: true, force: true });
  return problems;
}

export interface VerifyDebInput {
  readonly deb: string;
  readonly maxBytes: number;
  /** .deb の元の展開済みフォルダ(linux-unpacked)。 */
  readonly unpacked: string;
  readonly version: string;
  readonly run: RunLike;
  readonly cwd: string;
}

/** .deb の中で /opt/site-vantage/ の下に置く場所の接頭辞と、在るべき .desktop。 */
const DEB_PREFIX = './opt/site-vantage/';
const DEB_DESKTOP = './usr/share/applications/site-vantage.desktop';

/** dpkg-deb -c の 1 行(種類・大きさ・パス)。読めなければ null。 */
export function parseDebListLine(line: string): { readonly type: string; readonly size: number; readonly path: string } | null {
  const m = /^(\S)\S*\s+\S+\s+(\d+)\s+\S+\s+\S+\s+(.+)$/.exec(line.trim());
  if (m === null) return null;
  const path = (m[3] as string).replace(/ -> .*$/, '');
  return { type: m[1] as string, size: Number(m[2]), path };
}

/** .deb の確かめ(項目 deb)。外れを全部返し、投げない。 */
export async function verifyDeb(input: VerifyDebInput): Promise<Problem[]> {
  const problems: Problem[] = [];
  const add = (detail: string): void => void problems.push({ item: 'deb', detail });
  if (!existsSync(input.deb)) {
    add(`${input.deb} がありません`);
    return problems;
  }
  const size = statSync(input.deb).size;
  if (size > input.maxBytes) add(`${input.deb} の大きさ ${size} バイトが上限 ${input.maxBytes} バイトを超えています`);
  await guard((_i, d) => add(d), 'deb', async () => {
    const f = await input.run('dpkg-deb', ['-f', input.deb, 'Package', 'Version', 'Architecture'], { cwd: input.cwd });
    if (f.status !== 0) return add(`dpkg-deb -f が失敗しました(終了コード ${String(f.status)})`);
    const fields = new Map<string, string>();
    for (const line of f.stdout.split(/\r?\n/)) {
      const m = /^([A-Za-z-]+):\s*(.*)$/.exec(line);
      if (m !== null) fields.set(m[1] as string, (m[2] as string).trim());
    }
    const want: Record<string, string> = { Package: 'site-vantage', Version: input.version, Architecture: 'amd64' };
    for (const [k, v] of Object.entries(want)) if (fields.get(k) !== v) add(`制御情報の ${k} が ${String(fields.get(k))} です(期待 ${v})`);
    const c = await input.run('dpkg-deb', ['-c', input.deb], { cwd: input.cwd });
    if (c.status !== 0) return add(`dpkg-deb -c が失敗しました(終了コード ${String(c.status)})`);
    const inside = new Set<string>();
    let desktop = false;
    for (const line of c.stdout.split(/\r?\n/)) {
      const e = parseDebListLine(line);
      if (e === null) continue;
      if (e.path === DEB_DESKTOP) desktop = true;
      if (e.type === '-' && e.path.startsWith(DEB_PREFIX)) inside.add(`${e.path.slice(DEB_PREFIX.length)}\t${e.size}`);
    }
    const local = new Set(walk(input.unpacked).filter((e) => e.kind === 'file').map((e) => `${e.rel}\t${statSync(e.abs).size}`));
    for (const k of inside) if (!local.has(k)) add(`.deb にだけ在るか違うもの: ${k}`);
    for (const k of local) if (!inside.has(k)) add(`展開済みフォルダにだけ在るか違うもの: ${k}`);
    if (!desktop) add(`${DEB_DESKTOP} がありません`);
  });
  return problems;
}
