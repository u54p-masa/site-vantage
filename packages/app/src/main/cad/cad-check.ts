// CAD 変換の部品の導入の前の点検(詳細設計 §67.1.1・§67.4.1、機能設計 §67.4.1)。OS(win32・linux の x64)・ディスクの空き・同梱の uv を見て、
// 外れもすべて項目ごとの {item, ok, reason?} の列で返す。導入先がまだ無ければ在る親で空きを測る。例外を外へ出さない。
import { existsSync } from 'node:fs';
import { dirname } from 'node:path';
import { CAD_LIMITS, type CadCheckReason, type CadCheckRow } from '../../shared/cad-api.ts';
import { type UvCheckRun, checkUv } from '../python-env/pyenv-check.ts';

export interface CadCheckDeps {
  readonly platform: NodeJS.Platform;
  readonly arch: string;
  /** 導入先(まだ無くてよい)。 */
  readonly root: string;
  /** そのパスのあるドライブの空き(バイト)。 */
  readonly freeDiskBytes: (path: string) => number | Promise<number>;
  readonly uv: string;
  readonly run: UvCheckRun;
  readonly exists?: (path: string) => boolean;
  readonly uvTimeoutMs?: number;
}

const row = (item: CadCheckRow['item'], reason: CadCheckReason | null): CadCheckRow => (reason === null ? { item, ok: true } : { item, ok: false, reason });

/** 在る一番近い祖先(導入先がまだ無いとき空きを測る所)。 */
function existingAncestor(path: string, exists: (path: string) => boolean): string {
  let p = path;
  while (!exists(p)) {
    const parent = dirname(p);
    if (parent === p) return p;
    p = parent;
  }
  return p;
}

export async function runCadCheck(deps: CadCheckDeps): Promise<CadCheckRow[]> {
  const os = (deps.platform === 'win32' || deps.platform === 'linux') && deps.arch === 'x64';
  let free: number | null;
  try {
    free = await deps.freeDiskBytes(existingAncestor(deps.root, deps.exists ?? existsSync));
  } catch {
    free = null;
  }
  const disk = free !== null && Number.isFinite(free) && free >= CAD_LIMITS.diskBytes;
  const uv = await checkUv({ uv: deps.uv, run: deps.run, ...(deps.uvTimeoutMs === undefined ? {} : { timeoutMs: deps.uvTimeoutMs }) });
  return [row('os', os ? null : 'unsupportedOs'), row('disk', disk ? null : 'noDisk'), row('uv', uv)];
}
