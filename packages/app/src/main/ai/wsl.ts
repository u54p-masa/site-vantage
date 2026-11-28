// WSL2 の形の起動の wsl.exe の引数の組み立てと出力の読み(詳細設計 §15.4、機能設計 §14.2.6)。
// 引数は決まった文字列と、検証した版と段とポートだけ。シェルを通さず、環境には WSL_UTF8=1 を付け WSLENV を付けない。
// 鍵はここで扱わない(InferenceProcess が serve の wsl.exe の標準入力へ書く)。
import { type ListenRow, type OuterJudgement, judgeMirrored, judgeNat } from './listen-check.ts';
import { WSL_DISTRO, WSL_HOME, WSL_INFERENCE_DIR, isInferenceVersion } from './inference-paths.ts';

export const WSL_EXE = 'wsl.exe';
const BIN = `${WSL_INFERENCE_DIR}/bin`;

export type WslNetworkMode = 'nat' | 'mirrored';

/** wsl.exe の 1 回の起動。command は呼び手が System32 の wsl.exe へ解決してよい。 */
export interface WslCommand {
  readonly command: string;
  readonly args: readonly string[];
  /** アプリの環境へ足す値。WSLENV は持たない。 */
  readonly env: { readonly WSL_UTF8: '1' };
}

const ENV = { WSL_UTF8: '1' } as const;
const command = (args: readonly string[], exe: string): WslCommand => ({ command: exe, args, env: ENV });

const isTier = (v: unknown): v is number => typeof v === 'number' && Number.isInteger(v) && v >= 1 && v <= 4;
const isPort = (v: unknown): v is number => typeof v === 'number' && Number.isInteger(v) && v >= 1024 && v <= 65535;

/** 段 1. 形の判定。 */
export function networkingModeCommand(exe = WSL_EXE): WslCommand {
  return command(['-d', WSL_DISTRO, '--exec', 'wslinfo', '--networking-mode'], exe);
}

/** 段 2. 起動。版の形・段の範囲が合わなければ null(起こさない)。 */
export function serveCommand(version: unknown, tier: unknown, exe = WSL_EXE): WslCommand | null {
  if (!isInferenceVersion(version) || !isTier(tier)) return null;
  return command(['-d', WSL_DISTRO, '--cd', WSL_HOME, '--exec', `${BIN}/serve`, version, String(tier)], exe);
}

/** 段 3. 中の待ち受け。 */
export function checkListenCommand(port: unknown, exe = WSL_EXE): WslCommand | null {
  if (!isPort(port)) return null;
  return command(['-d', WSL_DISTRO, '--exec', `${BIN}/check-listen`, String(port)], exe);
}

/** 残りの片付け。 */
export function stopLeftoverCommand(exe = WSL_EXE): WslCommand {
  return command(['-d', WSL_DISTRO, '--exec', `${BIN}/stop-leftover`], exe);
}

/** wslinfo --networking-mode の出力。nat・mirrored の小文字だけを受け、他と失敗は null(理由 wslNetwork)。 */
export function parseNetworkingMode(code: number | null, stdout: string): WslNetworkMode | null {
  if (code !== 0) return null;
  const v = stdout.trim();
  return v === 'nat' || v === 'mirrored' ? v : null;
}

/** check-listen の出力が 127.0.0.1:<ポート> の 1 行だけか。 */
export function parseCheckListen(code: number | null, stdout: string, port: number): boolean {
  if (code !== 0) return false;
  const lines = stdout.split(/\r?\n/).map((l) => l.trim()).filter((l) => l !== '');
  return lines.length === 1 && lines[0] === `127.0.0.1:${port}`;
}

/** 外の待ち受けの読み直し(§15.12)。 */
export const OUTER_RETRY_MS = 500;
export const OUTER_LIMIT_MS = 5_000;
/** ポートの競合のやり直しの回数(serve を起こす回数の上限)。 */
export const PORT_ATTEMPTS = 3;

export interface OuterWaitDeps {
  /** Windows の待ち受けの表のそのポートの行。読めなければ null。 */
  readonly read: (port: number) => Promise<readonly ListenRow[] | null>;
  readonly sleep: (ms: number) => Promise<void>;
  readonly now: () => number;
  /** 待つのをやめる(子の終わり・取り消し)。 */
  readonly cancelled?: () => boolean;
}

/**
 * 段 4. 外の待ち受け。NAT は転送の待ち受けが現れるまで 0.5 秒ごとに 5 秒まで読み直す。ミラーは 1 回だけ読む。
 * 読めない表・5 秒で現れない転送は bad(起動の失敗)、他のプロセスの待ち受けは conflict(段 2 からやり直す)。
 */
export async function waitOuterListen(mode: WslNetworkMode, port: number, deps: OuterWaitDeps): Promise<Exclude<OuterJudgement, 'pending'>> {
  const start = deps.now();
  for (;;) {
    if (deps.cancelled?.() === true) return 'bad';
    const rows = await deps.read(port);
    if (rows === null) return 'bad';
    const j = mode === 'nat' ? judgeNat(rows) : judgeMirrored(rows);
    if (j !== 'pending') return j;
    if (deps.now() - start + OUTER_RETRY_MS > OUTER_LIMIT_MS) return 'bad';
    await deps.sleep(OUTER_RETRY_MS);
  }
}
