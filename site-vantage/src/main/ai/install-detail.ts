// 導入の段の中の細かい進み(詳細設計 §15.5.8)。子の標準エラーの 1 行を、子の種類ごとに画面で訳せる種別 + 引数(AiInstallDetail)へ直す純関数と、
// 送りすぎを抑える篩い。原文は画面へ渡さない(パスや token が混じる恐れ。原文は導入のログにだけ書く)。読めない行は null(捨てる)。
import { basename } from 'node:path';
import { AI_INSTALL_DETAIL_NAME_RE, type AiInstallDetail } from '../../shared/ai-api.ts';

/** 子の種類。uv(uv venv・uv pip sync)、curl.exe、tar.exe、wsl.exe の setup-*.sh、それ以外。 */
export type InstallTool = 'uv' | 'curl' | 'tar' | 'script' | 'other';

const SCRIPT_RE = /^setup-[a-z]{1,16}\.sh$/;

/** 起こす子の種類を、コマンドの名前と引数から決める。 */
export function installToolOf(command: string, args: readonly string[]): InstallTool {
  const name = basename(command.replace(/\\/g, '/')).toLowerCase();
  if (name === 'uv' || name === 'uv.exe') return 'uv';
  if (name === 'curl.exe' || name === 'curl') return 'curl';
  if (name === 'tar.exe' || name === 'tar') return 'tar';
  if (name === 'wsl.exe' && args.some((a) => SCRIPT_RE.test(basename(a.replace(/\\/g, '/'))))) return 'script';
  return 'other';
}

/** 子を起こした直後に出す細かい進み(tar は展開、setup-*.sh はスクリプトの名前、curl は 0 %)。他は null。 */
export function startDetail(tool: InstallTool, args: readonly string[]): AiInstallDetail | null {
  if (tool === 'tar') return { kind: 'extract' };
  if (tool === 'curl') return { kind: 'fetchFile', percent: 0 };
  if (tool === 'script') {
    const script = args.map((a) => basename(a.replace(/\\/g, '/'))).find((a) => SCRIPT_RE.test(a));
    return script === undefined ? null : { kind: 'script', name: script };
  }
  return null;
}

/** 色の付け方の印(ESC [ … 文字)。端末の無いときの uv は出さないが、念のため外す。 */
const ANSI_RE = new RegExp(`${String.fromCharCode(27)}\\[[0-9;]*[A-Za-z]`, 'g');
const UNIT_MIB: Readonly<Record<string, number>> = { B: 1 / 1048576, KiB: 1 / 1024, MiB: 1, GiB: 1024, KB: 1 / 1024, MB: 1, GB: 1024 };
const SIZE = String.raw`\(([\d.]{1,12})\s?(B|KiB|MiB|GiB|KB|MB|GB)\)`;
const PYTHON_DL_RE = new RegExp(String.raw`^Downloading (cpython-[A-Za-z0-9._+-]{1,72}) \(download\) ${SIZE}$`);
const PKG_DL_RE = new RegExp(String.raw`^Downloading ([A-Za-z0-9._+-]{1,80}) ${SIZE}$`);
const PKG_DONE_RE = /^Downloaded ([A-Za-z0-9._+-]{1,80})$/;
const RESOLVED_RE = /^Resolved (\d{1,6}) packages? in /;
const PREPARED_RE = /^Prepared (\d{1,6}) packages? in /;
const INSTALLED_RE = /^Installed (\d{1,6}) packages? in /;
const BUILDING_RE = /^Building ([A-Za-z0-9._+-]{1,80})(?: @|$| )/;
const VENV_RE = /^(?:Using CPython [\d.]{1,16}|Creating virtual environment at:)/;

/** 大きさを MiB の小数 1 桁へ。 */
function toMiB(value: string, unit: string): number | undefined {
  const n = Number(value);
  const f = UNIT_MIB[unit];
  if (!Number.isFinite(n) || f === undefined) return undefined;
  return Math.round(n * f * 10) / 10;
}

/** uv の 1 行の出来事。 */
export type UvLine =
  | { readonly kind: 'python'; readonly name: string; readonly sizeMiB: number | undefined }
  | { readonly kind: 'venv' }
  | { readonly kind: 'resolve'; readonly total: number }
  | { readonly kind: 'downloadStart'; readonly name: string; readonly sizeMiB: number | undefined }
  | { readonly kind: 'downloadDone'; readonly name: string }
  | { readonly kind: 'prepare'; readonly name: string }
  | { readonly kind: 'install'; readonly total: number }
  | { readonly kind: 'installDone'; readonly total: number };

/** uv の標準エラーの 1 行を読む(uv 0.13 の端末の無いときの形。詳細設計 §15.5.8 の表)。他の行は null。 */
export function parseUvLine(raw: string): UvLine | null {
  const line = raw.replace(ANSI_RE, '').trim();
  let m = PYTHON_DL_RE.exec(line);
  if (m !== null) return { kind: 'python', name: m[1]!, sizeMiB: toMiB(m[2]!, m[3]!) };
  if (line.startsWith('Downloaded cpython-')) return null;
  m = PKG_DL_RE.exec(line);
  if (m !== null) return { kind: 'downloadStart', name: m[1]!, sizeMiB: toMiB(m[2]!, m[3]!) };
  m = PKG_DONE_RE.exec(line);
  if (m !== null) return { kind: 'downloadDone', name: m[1]! };
  if (VENV_RE.test(line)) return { kind: 'venv' };
  m = RESOLVED_RE.exec(line);
  if (m !== null) return { kind: 'resolve', total: Number(m[1]) };
  m = BUILDING_RE.exec(line);
  if (m !== null) return { kind: 'prepare', name: m[1]! };
  m = PREPARED_RE.exec(line);
  if (m !== null) return { kind: 'install', total: Number(m[1]) };
  m = INSTALLED_RE.exec(line);
  if (m !== null) return { kind: 'installDone', total: Number(m[1]) };
  return null;
}

/** curl の進みの 1 区切り(--progress-bar の「#### 12.3%」の形。\r で区切られる)から 0〜100 の percent を読む。他は null。 */
export function parseCurlProgress(raw: string): number | null {
  const m = /(?:^|\s|#)(\d{1,3}(?:[.,]\d{1,2})?)%\s*$/.exec(raw.trim());
  if (m === null) return null;
  const n = Number(m[1]!.replace(',', '.'));
  return Number.isFinite(n) && n >= 0 && n <= 100 ? n : null;
}

const nameOk = (name: string): boolean => AI_INSTALL_DETAIL_NAME_RE.test(name);
const withSize = (sizeMiB: number | undefined): { sizeMiB?: number } => (sizeMiB === undefined ? {} : { sizeMiB });

/** 1 つの子の標準エラーを順に読み、細かい進みにする(取得の始め・終わりを数える)。子ごとに作る。 */
export class InstallDetailReader {
  readonly #tool: InstallTool;
  /** 取り始めたパッケージ(名前 → 大きさ)。取り終えたら消す。 */
  readonly #downloading = new Map<string, number | undefined>();
  #started = 0;
  #finished = 0;

  constructor(tool: InstallTool) {
    this.#tool = tool;
  }

  /** 標準エラーの 1 行(curl は \r で区切った 1 区切り)を読む。細かい進みにならなければ null。 */
  line(raw: string): AiInstallDetail | null {
    if (this.#tool === 'curl') {
      const percent = parseCurlProgress(raw);
      return percent === null ? null : { kind: 'fetchFile', percent: Math.floor(percent) };
    }
    // WSL2 のスクリプトの中の uv の行も同じく読む。
    if (this.#tool !== 'uv' && this.#tool !== 'script') return null;
    const e = parseUvLine(raw);
    if (e === null) return null;
    switch (e.kind) {
      case 'python':
        return nameOk(e.name) ? { kind: 'python', name: e.name, ...withSize(e.sizeMiB) } : { kind: 'python', ...withSize(e.sizeMiB) };
      case 'venv':
        return { kind: 'venv' };
      case 'resolve':
        return { kind: 'resolve', total: e.total };
      case 'prepare':
        return { kind: 'prepare', name: e.name };
      case 'install':
        return { kind: 'install', total: e.total };
      case 'installDone':
        return { kind: 'installDone', done: e.total, total: e.total };
      case 'downloadStart':
        this.#downloading.set(e.name, e.sizeMiB);
        this.#started++;
        return this.#download(e.name, e.sizeMiB);
      case 'downloadDone': {
        if (!this.#downloading.delete(e.name)) return null;
        this.#finished++;
        // 取っている物がまだあれば、いちばん新しく始めた物を出す。
        const rest = [...this.#downloading].at(-1);
        return rest === undefined ? this.#download(e.name, undefined) : this.#download(rest[0], rest[1]);
      }
    }
  }

  #download(name: string, sizeMiB: number | undefined): AiInstallDetail {
    return { kind: 'download', name, ...withSize(sizeMiB), done: this.#finished, total: this.#started };
  }
}

/** 送りすぎの抑え(§15.5.8)。同じ細かい進みは送らない。fetchFile は 1 % 刻み・250 ms 以上の間隔(100 % は必ず送る)。子ごとに作る。 */
export class DetailThrottle {
  static readonly FETCH_INTERVAL_MS = 250;
  readonly #now: () => number;
  #last: string | null = null;
  #lastFetch: { readonly percent: number; readonly at: number } | null = null;

  constructor(now: () => number = Date.now) {
    this.#now = now;
  }

  /** 送るなら真(送ったものとして覚える)。 */
  accept(detail: AiInstallDetail): boolean {
    const key = JSON.stringify(detail);
    if (key === this.#last) return false;
    if (detail.kind === 'fetchFile' && detail.percent !== undefined) {
      const at = this.#now();
      const step = Math.floor(detail.percent);
      const prev = this.#lastFetch;
      if (prev !== null && detail.percent < 100 && (step <= Math.floor(prev.percent) || at - prev.at < DetailThrottle.FETCH_INTERVAL_MS)) return false;
      this.#lastFetch = { percent: detail.percent, at };
    }
    this.#last = key;
    return true;
  }
}
