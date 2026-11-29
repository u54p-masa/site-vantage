// マスクの書き出しに使う Node と CLI の入口の見つけ方(詳細設計 §73.7。bundle-editor の node-locator.ts を移したもの)。
// sharp は Electron の中で読めないので、書き出しは Electron の外の Node で CLI を起こす(統合の設計 §5.4)。
// Node: 配布物は <resourcesPath>/bundle-tools/node/node(win32 は node.exe)だけを見る(SITE_VANTAGE_NODE も見ない)。
// ソースからは SITE_VANTAGE_NODE があればそれだけ、無ければ PATH を順に探す(win32 は PATHEXT を付ける)。シェルの which・where は使わない。版は --version で起こして 22.18 以上を要る(5 秒で打ち切る)。
// CLI の入口: 配布物は <resourcesPath>/bundle-tools/cli/dist/main.js、ソースからは <appRoot>/../cli/dist/main.js。
import { spawn, type StdioOptions } from 'node:child_process';
import { statSync } from 'node:fs';
import path from 'node:path';

/** Node を指す環境変数。 */
export const MASK_NODE_ENV = 'SITE_VANTAGE_NODE';
/** 使える版の下限(22.18)。 */
export const MASK_NODE_MIN_VERSION = [22, 18] as const;
/** 配布物の resources の下の、書き出しの道具の置き場。 */
export const MASK_TOOLS_DIR = 'bundle-tools';
/** --version を待つ時間。 */
export const VERSION_TIMEOUT_MS = 5000;
/** PATHEXT が無いときの拡張子(Windows の既定)。 */
const DEFAULT_PATHEXT = '.COM;.EXE;.BAT;.CMD';

/** 起こした子の使う口(child_process の ChildProcess が満たす形。試験は偽物)。ExportHost も同じ口を使う。 */
export interface ChildLike {
  readonly pid?: number | undefined;
  readonly stdin: { write(chunk: string): boolean; end(): unknown; on(event: 'error', listener: (error: Error) => void): unknown } | null;
  readonly stdout: { setEncoding(encoding: BufferEncoding): unknown; on(event: 'data', listener: (chunk: string) => void): unknown } | null;
  readonly stderr: { setEncoding(encoding: BufferEncoding): unknown; on(event: 'data', listener: (chunk: string) => void): unknown } | null;
  on(event: 'close', listener: (code: number | null, signal: NodeJS.Signals | null) => void): unknown;
  on(event: 'error', listener: (error: Error) => void): unknown;
  kill(signal?: NodeJS.Signals): boolean;
}

/** spawn の任意指定のうち使うもの。shell は常に偽(§73.7)。 */
export interface SpawnOptionsLike {
  readonly windowsHide: boolean;
  readonly shell: false;
  readonly stdio: readonly ('pipe' | 'ignore')[];
  readonly env?: NodeJS.ProcessEnv;
}
export type SpawnLike = (command: string, args: readonly string[], options: SpawnOptionsLike) => ChildLike;

/** child_process の spawn を SpawnLike の形で呼ぶ(戻りの ChildProcess が ChildLike を満たすことを型で確かめる)。 */
export const spawnChild: SpawnLike = (command, args, options) => spawn(command, [...args], { ...options, stdio: [...options.stdio] as StdioOptions });

/** 見つけた結果(§73.7)。node・cliEntry は main の中だけで使い、レンダラへは reason だけを渡す。 */
export type MaskToolsLocation =
  | { readonly ok: true; readonly node: string; readonly cliEntry: string }
  | { readonly ok: false; readonly reason: 'nodeNotFound' | 'nodeTooOld' | 'cliNotFound' };

export interface MaskToolsDeps {
  readonly env: NodeJS.ProcessEnv;
  readonly platform: NodeJS.Platform;
  /** app.isPackaged(配布物から起こしたか)。 */
  readonly packaged: boolean;
  /** process.resourcesPath。 */
  readonly resourcesPath: string;
  /** packages/app(ソースから起こしたときの CLI の入口は ../cli/dist/main.js)。 */
  readonly appRoot: string;
  readonly spawn: SpawnLike;
  /** 在るファイルか(既定は statSync)。 */
  isFile?(path: string): boolean;
}

const defaultIsFile = (p: string): boolean => {
  try {
    return statSync(p).isFile();
  } catch {
    return false;
  }
};

/** 版の文字列(v22.18.0)を数の組にする。読めなければ null。 */
export function parseNodeVersion(text: string): readonly [number, number, number] | null {
  const m = /^v?(\d+)\.(\d+)\.(\d+)/.exec(text.trim());
  return m === null ? null : [Number(m[1]), Number(m[2]), Number(m[3])];
}

/** 22.18 以上か(数で比べる。文字列の比較で v22.9 を通さない)。 */
export function isSupportedNode(version: readonly [number, number, number]): boolean {
  const [major, minor] = version;
  return major > MASK_NODE_MIN_VERSION[0] || (major === MASK_NODE_MIN_VERSION[0] && minor >= MASK_NODE_MIN_VERSION[1]);
}

export class MaskTools {
  readonly #deps: MaskToolsDeps;
  /** 確かめの途中か、成功した結果(失敗は覚えず、次の locate で確かめ直す。§73.7)。 */
  #located: Promise<MaskToolsLocation> | null = null;

  constructor(deps: MaskToolsDeps) {
    this.#deps = deps;
  }

  /** Node と CLI の入口を確かめる。成功だけを覚え、確かめの途中の呼び出しは同じ結果を待つ。 */
  locate(): Promise<MaskToolsLocation> {
    if (this.#located !== null) return this.#located;
    const located = this.#locate().then((result) => {
      if (!result.ok && this.#located === located) this.#located = null;
      return result;
    });
    this.#located = located;
    return located;
  }

  get #path(): path.PlatformPath {
    return this.#deps.platform === 'win32' ? path.win32 : path.posix;
  }

  #isFile(p: string): boolean {
    return (this.#deps.isFile ?? defaultIsFile)(p);
  }

  async #locate(): Promise<MaskToolsLocation> {
    const node = this.#findNode();
    if (node === null) return { ok: false, reason: 'nodeNotFound' };
    const checked = await this.#checkVersion(node);
    if (checked !== null) return { ok: false, reason: checked };
    const p = this.#path;
    const cliEntry = this.#deps.packaged ? p.join(this.#deps.resourcesPath, MASK_TOOLS_DIR, 'cli', 'dist', 'main.js') : p.resolve(this.#deps.appRoot, '..', 'cli', 'dist', 'main.js');
    if (!this.#isFile(cliEntry)) return { ok: false, reason: 'cliNotFound' };
    return { ok: true, node, cliEntry };
  }

  /**
   * Node の候補(配布物は同梱の Node だけ、ソースからは SITE_VANTAGE_NODE → PATH。詳細設計 §73.7)。無ければ null。
   * 配布物で SITE_VANTAGE_NODE を見ないのは、残った変数が同梱の Node を差し置いて書き出しを止めたり、名指しの別の実行ファイルを起こしたりしないため。
   */
  #findNode(): string | null {
    const p = this.#path;
    const win = this.#deps.platform === 'win32';
    if (this.#deps.packaged) {
      const bundled = p.join(this.#deps.resourcesPath, MASK_TOOLS_DIR, 'node', win ? 'node.exe' : 'node');
      return this.#isFile(bundled) ? bundled : null;
    }
    const explicit = this.#deps.env[MASK_NODE_ENV];
    if (explicit !== undefined && explicit !== '') return this.#isFile(explicit) ? explicit : null;
    const names = win ? (this.#deps.env['PATHEXT'] ?? DEFAULT_PATHEXT).split(';').filter((e) => e !== '').map((e) => `node${e}`) : ['node'];
    const dirs = (this.#deps.env['PATH'] ?? (win ? this.#deps.env['Path'] : undefined) ?? '').split(p.delimiter).filter((d) => d !== '');
    for (const dir of dirs) {
      for (const name of names) {
        const candidate = p.join(dir, name);
        if (this.#isFile(candidate)) return candidate;
      }
    }
    return null;
  }

  /** --version で起こして版を確かめる。使えれば null。起こせない・時間切れ・読めないは nodeNotFound、22.18 未満は nodeTooOld。 */
  #checkVersion(node: string): Promise<'nodeNotFound' | 'nodeTooOld' | null> {
    return new Promise((resolve) => {
      let settled = false;
      const settle = (result: 'nodeNotFound' | 'nodeTooOld' | null): void => {
        if (settled) return;
        settled = true;
        clearTimeout(timer);
        resolve(result);
      };
      let child: ChildLike;
      try {
        child = this.#deps.spawn(node, ['--version'], { windowsHide: true, shell: false, stdio: ['ignore', 'pipe', 'ignore'] });
      } catch {
        resolve('nodeNotFound');
        return;
      }
      const timer = setTimeout(() => {
        child.kill();
        settle('nodeNotFound');
      }, VERSION_TIMEOUT_MS);
      let output = '';
      child.stdout?.setEncoding('utf8');
      child.stdout?.on('data', (chunk) => {
        output += chunk;
      });
      child.on('error', () => settle('nodeNotFound'));
      child.on('close', () => {
        const version = parseNodeVersion(output);
        if (version === null) settle('nodeNotFound');
        else settle(isSupportedNode(version) ? null : 'nodeTooOld');
      });
    });
  }
}
