// 前回の異常終了の残りの掃除(詳細設計 §2.10・§4.20)。一時フォルダ直下の bundle-editor-app-<pid>-* のうち pid が生きていないものを消す。
import { promises as fsp } from 'node:fs';
import { join } from 'node:path';
import { APP_WORK_DIR_PREFIX } from '../shared/protocol.ts';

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

/** 生きていない pid の作業領域を消し、消した名前を返す。 */
export async function cleanStaleWorkDirs(root: string, isAlive: (pid: number) => boolean = (pid) => isPidAlive(pid)): Promise<string[]> {
  let names: string[];
  try {
    names = await fsp.readdir(root);
  } catch {
    return [];
  }
  const removed: string[] = [];
  for (const name of names) {
    const pid = pidOfWorkDir(name);
    if (pid === null || isAlive(pid)) continue;
    await fsp.rm(join(root, name), { recursive: true, force: true }).catch(() => undefined);
    removed.push(name);
  }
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
