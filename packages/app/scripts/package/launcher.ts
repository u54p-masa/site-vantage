// 外側の exe の組み立て(詳細設計 §1.6)。展開済みフォルダを 7z の書庫にして、launcher.nsi を makensis で exe にする。
// electron-builder の portable は起動のたびに展開するテンプレートを差し替えられないので、electron-builder には展開済みフォルダまでを作らせる。
import { lstatSync, mkdirSync, readdirSync, existsSync } from 'node:fs';
import { join } from 'node:path';
import { PackageError, sha256File } from './fetch.ts';
import type { RunLike } from './stage.ts';

/** exe に詰める書庫の名前。 */
export const archiveName = (version: string): string => `site-vantage-${version}-x64.nsis.7z`;

/** 外側の exe の名前。 */
export const exeName = (version: string): string => `site-vantage-${version}-win-x64.exe`;

/** 書庫を作る口の形(electron-builder の archive)。 */
export type ArchiveLike = (format: '7z', outFile: string, dirToArchive: string, options: ArchiveOptions) => Promise<unknown>;

export interface ArchiveOptions {
  readonly withoutDir: true;
  readonly compression: 'normal';
  /** Nsis7z は BCJ2 などのフィルタを黙って飛ばし、exe・DLL が展開されなくなるので、読める形に固定する。 */
  readonly installTimeDecodable: true;
}

export const ARCHIVE_OPTIONS: ArchiveOptions = { withoutDir: true, compression: 'normal', installTimeDecodable: true };

/** 展開済みフォルダを check/ の書庫にし、そのパスを返す(確かめと exe の両方がこの 1 つを使う)。書庫ができなければ止める。 */
export async function packArchive(archive: ArchiveLike, unpacked: string, check: string, version: string): Promise<string> {
  mkdirSync(check, { recursive: true });
  const out = join(check, archiveName(version));
  await archive('7z', out, unpacked, ARCHIVE_OPTIONS);
  if (!existsSync(out)) throw new PackageError(`書庫ができませんでした: ${out}`);
  return out;
}

/** 版の識別(展開先 app-<識別> の名前)。書庫の sha256 の先頭 16 桁で、中身が違えば別のフォルダになる。 */
export async function launcherId(archivePath: string): Promise<string> {
  return (await sha256File(archivePath)).slice(0, 16);
}

export interface PayloadStats {
  readonly files: number;
  readonly bytes: number;
}

/** フォルダの下のファイルの数と大きさの合計(exe が展開の後に同じ値で確かめる)。 */
export function payloadStats(dir: string): PayloadStats {
  let files = 0;
  let bytes = 0;
  const go = (d: string): void => {
    for (const name of readdirSync(d)) {
      const abs = join(d, name);
      const st = lstatSync(abs);
      if (st.isDirectory()) go(abs);
      else {
        files += 1;
        bytes += st.size;
      }
    }
  };
  go(dir);
  return { files, bytes };
}

/** VIProductVersion が求める 4 つの数の形(0.1.0 → 0.1.0.0)。プレリリースの印は落とす。 */
export function version4(version: string): string {
  const parts = /^\d+(?:\.\d+)*/.exec(version)?.[0].split('.') ?? [];
  if (parts.length === 0) throw new PackageError(`版の形が読めません: ${version}`);
  return [...parts, '0', '0', '0'].slice(0, 4).join('.');
}

export interface LauncherInput {
  /** launcher.nsi のパス。 */
  readonly script: string;
  readonly id: string;
  readonly version: string;
  readonly archive: string;
  readonly stats: PayloadStats;
  /** 展開の間の画像(BgImage の 24 ビットの BMP)と、そのピクセルごとのアルファ(premultiplied BGRA。詳細設計 §1.6)。 */
  readonly splashImage: string;
  readonly splashAlpha: string;
  readonly outFile: string;
  /** electron-builder が同梱する StdUtils.nsh と、NSIS の追加のプラグインのフォルダ(x86-unicode の親)。 */
  readonly stdUtilsNsh: string;
  readonly pluginsDir: string;
}

/** makensis の引数。警告は誤りとして止める(electron-builder と同じ)。 */
export function makensisArgs(input: LauncherInput): string[] {
  const defines: Record<string, string> = {
    APP_ID: input.id,
    APP_VERSION: input.version,
    APP_VERSION4: version4(input.version),
    APP_ARCHIVE: input.archive,
    APP_FILE_COUNT: String(input.stats.files),
    APP_BYTES: String(input.stats.bytes),
    SPLASH_IMAGE: input.splashImage,
    SPLASH_ALPHA: input.splashAlpha,
    OUT_FILE: input.outFile,
    STDUTILS_NSH: input.stdUtilsNsh,
  };
  return [
    '-WX',
    '-INPUTCHARSET',
    'UTF8',
    ...Object.entries(defines).map(([k, v]) => `-D${k}=${v}`),
    `-X!addplugindir /x86-unicode "${join(input.pluginsDir, 'x86-unicode')}"`,
    input.script,
  ];
}

/** makensis で外側の exe を作る。0 以外なら止める。 */
export async function buildLauncher(makensis: string, input: LauncherInput, run: RunLike, cwd: string): Promise<void> {
  const result = await run(makensis, makensisArgs(input), { cwd });
  if (result.status !== 0) throw new PackageError(`makensis が失敗しました(終了コード ${String(result.status)})\n${result.stdout}`);
  if (!existsSync(input.outFile)) throw new PackageError(`makensis が exe を出しませんでした: ${input.outFile}`);
}
