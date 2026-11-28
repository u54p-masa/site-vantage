// 前回の異常終了の残りの掃除(詳細設計 §2.10・§4.20・§4.29)。作業領域の親の直下の bundle-editor-app-<pid>-*(読み取りプロセス)と、
// OS の一時フォルダの直下の bundle-editor-<pid>-*(書き出しの CLI の作業領域。アプリと CLI の両方が落ちたときの残り)のうち、pid が生きていないものを消す。
import { promises as fsp } from 'node:fs';
import { join } from 'node:path';
import { APP_WORK_DIR_PREFIX } from '../shared/protocol.ts';
import { CLI_WORK_DIR_PREFIX } from './export-cleanup.ts';

const APP_PREFIX = APP_WORK_DIR_PREFIX;

/** pid が生きているか(ESRCH だけを死とみなし、EPERM などは生きているとする)。 */
export function isPidAlive(pid: number, kill: (pid: number, signal: number) => void = (p, s) => process.kill(p, s)): boolean {
  try {
    kill(pid, 0);
    return true;
  } catch (error) {
    return (error as NodeJS.ErrnoException).code !== 'ESRCH';
  }
}

/** 名前から pid を取る(形が違えば null)。 */
export function pidOfWorkDir(name: string): number | null {
  if (!name.startsWith(APP_PREFIX)) return null;
  const m = /^(\d+)-/.exec(name.slice(APP_PREFIX.length));
  return m === null ? null : Number(m[1]);
}

/** CLI の作業領域の名前から pid を取る(bundle-editor-<pid>-。読み取りプロセスの bundle-editor-app- は当たらない)。 */
export function pidOfCliWorkDir(name: string): number | null {
  const m = new RegExp(`^${CLI_WORK_DIR_PREFIX}(\\d+)-`).exec(name);
  return m === null ? null : Number(m[1]);
}

export interface CleanStaleOptions {
  /** CLI の作業領域を探すフォルダ(OS の一時フォルダ)。省けば CLI の作業領域は見ない。 */
  readonly cliRoot?: string;
  readonly isAlive?: (pid: number) => boolean;
}

/** root の下の、名前の規則に当たり pid が生きていないものを消して名前を返す。 */
async function removeDead(root: string, pidOf: (name: string) => number | null, isAlive: (pid: number) => boolean): Promise<string[]> {
  let names: string[];
  try {
    names = await fsp.readdir(root);
  } catch {
    return [];
  }
  const removed: string[] = [];
  for (const name of names) {
    const pid = pidOf(name);
    if (pid === null || isAlive(pid)) continue;
    await fsp.rm(join(root, name), { recursive: true, force: true }).catch(() => undefined);
    removed.push(name);
  }
  return removed;
}

/** 生きていない pid の作業領域を消し、消した名前を返す(読み取りプロセスの分は root、CLI の分は options.cliRoot)。 */
export async function cleanStaleWorkDirs(root: string, options: CleanStaleOptions = {}): Promise<string[]> {
  const isAlive = options.isAlive ?? ((pid: number) => isPidAlive(pid));
  const removed = await removeDead(root, pidOfWorkDir, isAlive);
  if (options.cliRoot !== undefined) removed.push(...(await removeDead(options.cliRoot, pidOfCliWorkDir, isAlive)));
  return removed;
}

/** pid の作業領域を消す(止めた・落ちた読み取りプロセスの分)。 */
export async function removeWorkDirsOf(root: string, pid: number): Promise<void> {
  let names: string[];
  try {
    names = await fsp.readdir(root);
  } catch {
    return;
  }
  for (const name of names) {
    if (pidOfWorkDir(name) === pid) await fsp.rm(join(root, name), { recursive: true, force: true }).catch(() => undefined);
  }
}
