// CAD 変換の部品の導入の記録 install.json と、進行中のジョブの控え job.json(詳細設計 §67.2.2・§67.2.3)。
// 書き換えは json-file.ts の一時ファイルと rename の 1 回。壊れた記録は recordBroken にして触れない(書き換えるのは入れ直しと取り除きだけ)。
import { existsSync, readFileSync } from 'node:fs';
import type { CadInstallOp } from '../../shared/cad-api.ts';
import { writeJsonAtomic } from '../json-file.ts';
import { cadVersionPaths, isCadVersion, isCadVersionDirName } from './cad-paths.ts';

export const CAD_RECORD_VERSION = 1;

export interface CadInstallRecord {
  readonly version: 1;
  readonly current: {
    readonly version: string;
    readonly pythonVersion: string;
    readonly ocpVersion: string;
    readonly installedAt: string;
  };
  readonly verification: { readonly at: string; readonly triangles: number; readonly ms: number } | null;
}

export type CadRecordRead = { readonly kind: 'none' } | { readonly kind: 'ok'; readonly record: CadInstallRecord } | { readonly kind: 'broken' };

export interface CadJobRecord {
  readonly op: CadInstallOp;
  /** ジョブが入れる版(取り除きは記録の版か null)。 */
  readonly version: string | null;
  readonly startedAt: string;
  /** ジョブが作る版のフォルダの名前(versions/ の下。版か <版>.new)。作る前に書き足す。 */
  readonly created: readonly string[];
}

const isPlain = (v: unknown): v is Record<string, unknown> => typeof v === 'object' && v !== null && !Array.isArray(v);
const isText = (v: unknown): v is string => typeof v === 'string' && v.length > 0 && v.length <= 64;
const isCount = (v: unknown): v is number => typeof v === 'number' && Number.isFinite(v) && v >= 0;

function parseRecord(v: unknown): CadInstallRecord | null {
  if (!isPlain(v) || v['version'] !== CAD_RECORD_VERSION) return null;
  const c = v['current'];
  if (!isPlain(c) || !isCadVersion(c['version']) || !isText(c['pythonVersion']) || !isText(c['ocpVersion']) || !isText(c['installedAt'])) return null;
  const w = v['verification'];
  let verification: CadInstallRecord['verification'] = null;
  if (w !== undefined && w !== null) {
    if (!isPlain(w) || !isText(w['at']) || !isCount(w['triangles']) || !isCount(w['ms'])) return null;
    verification = { at: w['at'], triangles: w['triangles'], ms: w['ms'] };
  }
  return { version: 1, current: { version: c['version'], pythonVersion: c['pythonVersion'], ocpVersion: c['ocpVersion'], installedAt: c['installedAt'] }, verification };
}

/**
 * install.json を読む。無ければ none。読めない・形が違う・version が 1 でない・current の版の .venv の Python が無いときは broken
 * (ファイルに触れない)。
 */
export function readCadRecord(path: string, root: string, platform: NodeJS.Platform = process.platform, exists: (path: string) => boolean = existsSync): CadRecordRead {
  if (!exists(path)) return { kind: 'none' };
  let raw: unknown;
  try {
    raw = JSON.parse(readFileSync(path, 'utf8'));
  } catch {
    return { kind: 'broken' };
  }
  const record = parseRecord(raw);
  if (record === null) return { kind: 'broken' };
  const python = cadVersionPaths(root, record.current.version, platform)?.python;
  if (python === undefined || !exists(python)) return { kind: 'broken' };
  return { kind: 'ok', record };
}

export function writeCadRecord(path: string, record: CadInstallRecord): void {
  writeJsonAtomic(path, record);
}

/** job.json を読む。無い・形が違えば null。 */
export function readCadJob(path: string): CadJobRecord | null {
  let v: unknown;
  try {
    v = JSON.parse(readFileSync(path, 'utf8'));
  } catch {
    return null;
  }
  if (!isPlain(v)) return null;
  const op = v['op'];
  if (op !== 'install' && op !== 'update' && op !== 'remove') return null;
  if (!(v['version'] === null || isCadVersion(v['version'])) || !isText(v['startedAt'])) return null;
  const created = v['created'];
  if (!Array.isArray(created) || !created.every(isCadVersionDirName)) return null;
  return { op, version: v['version'] as string | null, startedAt: v['startedAt'], created: created as string[] };
}

export function writeCadJob(path: string, job: CadJobRecord): void {
  writeJsonAtomic(path, job);
}
