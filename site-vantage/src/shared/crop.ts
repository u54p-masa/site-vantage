// 点群のクロップの箱の保存と IPC の形(詳細設計 §10.2・§10.3)。箱・保存の行・書き込みの操作、その検証、行の列へ操作を当てる純関数。
// main(settings-store.ts)と renderer(settings.service.ts)の両方が同じ関数で当てる。shared は Node も electron も import しない。
import type { Vec3 } from './node-box.ts';

/** クロップの箱(詳細設計 §10.2.1)。 */
export interface CropBox {
  /** 中心(サイト座標 m)。 */
  readonly center: Vec3;
  /** 箱の x・y・z の辺の長さ(m)。z は鉛直。 */
  readonly size: Vec3;
  /** 鉛直の軸の周りの角(ラジアン。+z から見て反時計回り、−π より大きく π 以下)。 */
  readonly yaw: number;
}

/** 保存の行(詳細設計 §10.2.2)。 */
export interface CropRow {
  readonly instanceId: string;
  readonly siteId: number;
  readonly box: CropBox;
}

/** settings:update の 1 組の書きか消し(box が null なら消す)。 */
export interface CropPatch {
  readonly instanceId: string;
  readonly siteId: number;
  readonly box: CropBox | null;
}

/** 辺の長さの範囲(m)と、保存する行の上限(詳細設計 §10.9)。 */
export const CROP_MIN_SIZE = 0.1;
export const CROP_MAX_SIZE = 100_000;
export const MAX_CROP_ROWS = 500;

const isRecord = (v: unknown): v is Record<string, unknown> => typeof v === 'object' && v !== null && !Array.isArray(v);
const finite = (v: unknown): v is number => typeof v === 'number' && Number.isFinite(v);
const isSiteId = (v: unknown): v is number => typeof v === 'number' && Number.isSafeInteger(v) && v >= 0;
const hasOnly = (o: Record<string, unknown>, keys: readonly string[]): boolean => Object.keys(o).every((k) => keys.includes(k));

function parseVec3(v: unknown, ok: (n: number) => boolean): Vec3 | null {
  if (!Array.isArray(v) || v.length !== 3 || !v.every((n) => finite(n) && ok(n))) return null;
  return [v[0] as number, v[1] as number, v[2] as number];
}

/** 箱の形と範囲(有限の中心、辺 0.1〜100,000 m、角は (−π, π])。合わなければ null。 */
export function parseCropBox(v: unknown): CropBox | null {
  if (!isRecord(v) || !hasOnly(v, ['center', 'size', 'yaw'])) return null;
  const center = parseVec3(v['center'], () => true);
  const size = parseVec3(v['size'], (n) => n >= CROP_MIN_SIZE && n <= CROP_MAX_SIZE);
  const yaw = v['yaw'];
  if (center === null || size === null || !finite(yaw) || yaw <= -Math.PI || yaw > Math.PI) return null;
  return { center, size, yaw };
}

/** settings:update の crop の形。合わなければ null。インスタンスが登録済みかは ipc.ts が確かめる。 */
export function parseCropPatch(v: unknown): CropPatch | null {
  if (!isRecord(v) || !hasOnly(v, ['instanceId', 'siteId', 'box'])) return null;
  const { instanceId, siteId } = v;
  if (typeof instanceId !== 'string' || instanceId === '' || !isSiteId(siteId) || !('box' in v)) return null;
  if (v['box'] === null) return { instanceId, siteId, box: null };
  const box = parseCropBox(v['box']);
  return box === null ? null : { instanceId, siteId, box };
}

const sameKey = (row: { readonly instanceId: string; readonly siteId: number }, instanceId: string, siteId: number): boolean => row.instanceId === instanceId && row.siteId === siteId;

/** 末尾の max 行を残す。 */
const keepLast = (rows: CropRow[], max: number): CropRow[] => (rows.length > max ? rows.slice(rows.length - max) : rows);

/** 行の列へ 1 組の操作を当てる: 同じ組の行を除き、書くなら末尾へ足す(末尾ほど新しい)。500 行を超えたら先頭から捨てる。 */
export function applyCropPatch(rows: readonly CropRow[], patch: CropPatch): CropRow[] {
  const rest = rows.filter((r) => !sameKey(r, patch.instanceId, patch.siteId));
  if (patch.box === null) return rest;
  return keepLast([...rest, { instanceId: patch.instanceId, siteId: patch.siteId, box: patch.box }], MAX_CROP_ROWS);
}

/** 読んだ値を確かめる: 形・範囲の合わない行と instances に無い行は捨て、同じ組は後ろを残し、後ろの 500 行を残す。配列でなければ空。 */
export function readCropRows(v: unknown, instanceIds: ReadonlySet<string>): CropRow[] {
  if (!Array.isArray(v)) return [];
  let out: CropRow[] = [];
  for (const row of v) {
    if (!isRecord(row)) continue;
    const { instanceId, siteId } = row;
    const box = parseCropBox(row['box']);
    if (typeof instanceId !== 'string' || !instanceIds.has(instanceId) || !isSiteId(siteId) || box === null) continue;
    out = out.filter((r) => !sameKey(r, instanceId, siteId));
    out.push({ instanceId, siteId, box });
  }
  return keepLast(out, MAX_CROP_ROWS);
}

/** その組の保存した箱(無ければ null)。 */
export function findCrop(rows: readonly CropRow[], instanceId: string, siteId: number): CropBox | null {
  return rows.find((r) => sameKey(r, instanceId, siteId))?.box ?? null;
}
