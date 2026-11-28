// 起動時に 1 度だけ Node を確かめる(詳細設計 §4.29・機能設計 §4.27)。重ね表示・数え上げ・プレビュー・書き出しは Electron の外の Node で
// CLI を起こすので、その Node と CLI の入口をここで決める。
// 見つけ方(§4.31): BUNDLE_EDITOR_NODE があればそれだけを見る(無ければ unlaunchable で PATH へ回らない)。次に配布物から起こしたときだけ同梱の Node を見る
// (在れば PATH より先に使い、使えなければ PATH へ回らない)。無ければ PATH を順に探す(win32 は PATHEXT を付ける)。
// シェルの which・where は使わない(シェルを通さず、OS で振る舞いを変えないため)。版は --version で起こして 22.18 以上を使う(5 秒で打ち切る)。
import { spawn, type StdioOptions } from 'node:child_process';
import { statSync } from 'node:fs';
import path from 'node:path';
import type { MaskServiceLaunch } from '../shared/protocol.ts';
import type { NodeStatus } from '../shared/bridge-api.ts';

/** Node を指す環境変数。 */
export const NODE_ENV = 'BUNDLE_EDITOR_NODE';
/** 使える版の下限(22.18)。 */
export const NODE_MIN_VERSION = [22, 18] as const;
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

/** spawn の任意指定のうち使うもの。 */
export interface SpawnOptionsLike {
  readonly windowsHide: boolean;
  readonly shell: false;
  readonly stdio: readonly ('pipe' | 'ignore')[];
  readonly env?: NodeJS.ProcessEnv;
}
export type SpawnLike = (command: string, args: readonly string[], options: SpawnOptionsLike) => ChildLike;

/** child_process の spawn を SpawnLike の形で呼ぶ(戻りの ChildProcess が ChildLike を満たすことを型で確かめる)。 */
export const spawnChild: SpawnLike = (command, args, options) => spawn(command, [...args], { ...options, stdio: [...options.stdio] as StdioOptions });

export interface NodeLocatorDeps {
  readonly env: NodeJS.ProcessEnv;
  readonly platform: NodeJS.Platform;
  /** app.getAppPath()(packages/bundle-editor-app)。CLI の入口は ../cli/dist/main.js。 */
  readonly appPath: string;
  readonly spawn: SpawnLike;
  /** 在るファイルか(既定は statSync)。 */
  readonly isFile?: (path: string) => boolean;
  /** app.isPackaged(配布物から起こしたか)。真のときだけ同梱の Node を見て、失敗に packaged を付ける。 */
  readonly isPackaged: boolean;
  /** process.resourcesPath。同梱の Node は <resourcesPath>/node/node.exe(win32 以外は node)。 */
  readonly resourcesPath: string;
}

/** 確かめの結果。launch は Node と CLI の入口がどちらも使えるときだけ。 */
export interface NodeLocation {
  readonly status: NodeStatus;
  readonly launch: MaskServiceLaunch | null;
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
  return major > NODE_MIN_VERSION[0] || (major === NODE_MIN_VERSION[0] && minor >= NODE_MIN_VERSION[1]);
}

export class NodeLocator {
  readonly #deps: NodeLocatorDeps;
  #located: Promise<NodeLocation> | null = null;

  constructor(deps: NodeLocatorDeps) {
    this.#deps = deps;
  }

  /** 確かめの結果(1 度だけ確かめ、以後は同じ結果を返す)。 */
  locate(): Promise<NodeLocation> {
    this.#located ??= this.#locate();
    return this.#located;
  }

  /** nodeStatus の口(確かめの終わりを待つ)。 */
  async status(): Promise<NodeStatus> {
    return (await this.locate()).status;
  }

  /** 読み取りプロセスの init に渡す maskService(Node が使えなければ null)。 */
  async launch(): Promise<MaskServiceLaunch | null> {
    return (await this.locate()).launch;
  }

  get #path(): path.PlatformPath {
    return this.#deps.platform === 'win32' ? path.win32 : path.posix;
  }

  /** Node の候補(BUNDLE_EDITOR_NODE → 同梱の Node(パッケージのときだけ)→ PATH を順に)。見つからなければ notFound / unlaunchable。 */
  #find(): { readonly node: string } | NodeStatus {
    const isFile = this.#deps.isFile ?? defaultIsFile;
    const explicit = this.#deps.env[NODE_ENV];
    if (explicit !== undefined && explicit !== '') {
      return isFile(explicit) ? { node: explicit } : { ok: false, reason: 'unlaunchable', path: explicit };
    }
    const p = this.#path;
    const win = this.#deps.platform === 'win32';
    if (this.#deps.isPackaged) {
      const bundled = p.join(this.#deps.resourcesPath, 'node', win ? 'node.exe' : 'node');
      if (isFile(bundled)) return { node: bundled };
    }
    const names = win ? (this.#deps.env['PATHEXT'] ?? DEFAULT_PATHEXT).split(';').filter((e) => e !== '').map((e) => `node${e}`) : ['node'];
    const dirs = (this.#deps.env['PATH'] ?? (win ? this.#deps.env['Path'] : undefined) ?? '').split(p.delimiter).filter((d) => d !== '');
    for (const dir of dirs) {
      for (const name of names) {
        const candidate = p.join(dir, name);
        if (isFile(candidate)) return { node: candidate };
      }
    }
    return { ok: false, reason: 'notFound' };
  }

  async #locate(): Promise<NodeLocation> {
    const located = await this.#locateOnce();
    // 配布物から起こしたときの失敗には packaged を付ける(レンダラが配布物向けの文言を選ぶ。§3.19)。
    if (this.#deps.isPackaged && !located.status.ok) return { status: { ...located.status, packaged: true }, launch: null };
    return located;
  }

  async #locateOnce(): Promise<NodeLocation> {
    const found = this.#find();
    if (!('node' in found)) return { status: found, launch: null };
    const checked = await this.#checkVersion(found.node);
    if (!checked.ok) return { status: checked, launch: null };
    const cliEntry = this.#path.resolve(this.#deps.appPath, '..', 'cli', 'dist', 'main.js');
    if (!(this.#deps.isFile ?? defaultIsFile)(cliEntry)) return { status: { ok: false, reason: 'unlaunchable', path: cliEntry }, launch: null };
    return { status: { ok: true }, launch: { node: found.node, cliEntry } };
  }

  /** --version で起こして版を確かめる(起こせない・時間切れ・読めないは unlaunchable、22.18 未満は tooOld)。 */
  #checkVersion(node: string): Promise<NodeStatus> {
    return new Promise((resolve) => {
      let settled = false;
      const settle = (status: NodeStatus): void => {
        if (settled) return;
        settled = true;
        clearTimeout(timer);
        resolve(status);
      };
      const unlaunchable: NodeStatus = { ok: false, reason: 'unlaunchable', path: node };
      let child: ChildLike;
      try {
        child = this.#deps.spawn(node, ['--version'], { windowsHide: true, shell: false, stdio: ['ignore', 'pipe', 'ignore'] });
      } catch {
        resolve(unlaunchable);
        return;
      }
      const timer = setTimeout(() => {
        child.kill();
        settle(unlaunchable);
      }, VERSION_TIMEOUT_MS);
      let output = '';
      child.stdout?.setEncoding('utf8');
      child.stdout?.on('data', (chunk) => {
        output += chunk;
      });
      child.on('error', () => settle(unlaunchable));
      child.on('close', () => {
        const version = parseNodeVersion(output);
        if (version === null) settle(unlaunchable);
        else if (!isSupportedNode(version)) settle({ ok: false, reason: 'tooOld', version: output.trim(), path: node });
        else settle({ ok: true });
      });
    });
  }
}
