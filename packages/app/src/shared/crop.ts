// 点群のクロップの箱の保存と IPC の形(詳細設計 §10.2・§10.3)。箱・保存の行・書き込みの操作、その検証、行の列へ操作を当てる純関数。
// main(settings-store.ts)と renderer(settings.service.ts)の両方が同じ関数で当てる。shared は Node も electron も import しない。
import type { Vec3 } from './node-box.ts';
import { PANE_SLOTS, type PaneSlot } from './center-layout.ts';
import { isCropMode, parseCropDepth, parseCropFloor, type CropDepthSetting, type CropFloorSetting, type CropMode } from './crop-mode.ts';
import { MAX_SITE_ROWS, findSiteRow, putSiteRow, readSiteRows, removeSiteRow } from './site-rows.ts';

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
export const MAX_CROP_ROWS = MAX_SITE_ROWS;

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

/** 行の列へ 1 組の操作を当てる: 同じ組の行を除き、書くなら末尾へ足す(末尾ほど新しい)。500 行を超えたら先頭から捨てる(site-rows.ts)。 */
export function applyCropPatch(rows: readonly CropRow[], patch: CropPatch): CropRow[] {
  if (patch.box === null) return removeSiteRow(rows, patch.instanceId, patch.siteId);
  return putSiteRow(rows, { instanceId: patch.instanceId, siteId: patch.siteId, box: patch.box });
}

/** 読んだ値を確かめる: 形・範囲の合わない行と instances に無い行は捨て、同じ組は後ろを残し、後ろの 500 行を残す。配列でなければ空(site-rows.ts)。 */
export function readCropRows(v: unknown, instanceIds: ReadonlySet<string>): CropRow[] {
  return readSiteRows(v, instanceIds, (key, row) => {
    const box = parseCropBox(row['box']);
    return box === null ? null : { ...key, box };
  });
}

/** その組の保存した箱(無ければ null)。 */
export function findCrop(rows: readonly CropRow[], instanceId: string, siteId: number): CropBox | null {
  return findSiteRow(rows, instanceId, siteId)?.box ?? null;
}

/** 立面のペインだけの箱の保存の行(詳細設計 §58.15)。組は (instanceId, siteId, pane)。 */
export interface PaneCropRow extends PaneCropModeFields {
  readonly instanceId: string;
  readonly siteId: number;
  readonly pane: PaneSlot;
  readonly box: CropBox;
}

/** ペインの自分の箱のクロップのモードと、フロア・奥行きの設定(詳細設計 §10.15.8)。無ければ矩形・既定の値(2026-11-07 より前の行は箱だけで、矩形として読む)。mode は box のときは持たない。 */
export interface PaneCropModeFields {
  readonly mode?: Exclude<CropMode, 'box'>;
  readonly floor?: CropFloorSetting;
  readonly depth?: CropDepthSetting;
}

/** settings:update の paneCrop(box が null なら消す)。 */
export interface PaneCropPatch extends PaneCropModeFields {
  readonly instanceId: string;
  readonly siteId: number;
  readonly pane: PaneSlot;
  readonly box: CropBox | null;
}

const isPaneSlot = (v: unknown): v is PaneSlot => (PANE_SLOTS as readonly unknown[]).includes(v);
// site-rows.ts は (instanceId, siteId) の組で見るので、位置まで含めた組の比べは自前で持つ
const samePaneKey = (r: PaneCropRow, instanceId: string, siteId: number, pane: PaneSlot): boolean => r.instanceId === instanceId && r.siteId === siteId && r.pane === pane;
const keepLastRows = <R>(rows: R[]): R[] => (rows.length > MAX_CROP_ROWS ? rows.slice(rows.length - MAX_CROP_ROWS) : rows);

/** settings:update の paneCrop の形。位置が無い・知らない位置・形の違いは null。インスタンスが登録済みかは ipc.ts が確かめる。 */
export function parsePaneCropPatch(v: unknown): PaneCropPatch | null {
  if (!isRecord(v) || !hasOnly(v, ['instanceId', 'siteId', 'pane', 'box', 'mode', 'floor', 'depth'])) return null;
  const { instanceId, siteId, pane } = v;
  if (typeof instanceId !== 'string' || instanceId === '' || !isSiteId(siteId) || !isPaneSlot(pane) || !('box' in v)) return null;
  if (v['box'] === null) return v['mode'] === undefined && v['floor'] === undefined && v['depth'] === undefined ? { instanceId, siteId, pane, box: null } : null;
  const box = parseCropBox(v['box']);
  const fields = parsePaneCropModeFields(v, true);
  return box === null || fields === null ? null : { instanceId, siteId, pane, box, ...fields };
}

/**
 * 行・書きのモードの項目(詳細設計 §10.15.8)。strict(書き)は形の違いを null で拒み、そうでなければ(読み)形の違う項目だけを捨てる。
 * mode は floor・depth だけを持ち、box は持たない(書きで box を渡しても省く)。
 */
export function parsePaneCropModeFields(v: Record<string, unknown>, strict: boolean): PaneCropModeFields | null {
  const out: { -readonly [K in keyof PaneCropModeFields]: PaneCropModeFields[K] } = {};
  const mode = v['mode'];
  if (mode !== undefined) {
    if (isCropMode(mode)) {
      if (mode !== 'box') out.mode = mode;
    } else if (strict) return null;
  }
  if (v['floor'] !== undefined) {
    const floor = parseCropFloor(v['floor']);
    if (floor !== null) out.floor = floor;
    else if (strict) return null;
  }
  if (v['depth'] !== undefined) {
    const depth = parseCropDepth(v['depth']);
    if (depth !== null) out.depth = depth;
    else if (strict) return null;
  }
  return out;
}

/** 行の列へ 1 組の操作を当てる: 同じ組の行を除き、書くなら末尾へ足す。上限を超えたら先頭から捨てる。 */
export function applyPaneCropPatch(rows: readonly PaneCropRow[], patch: PaneCropPatch): PaneCropRow[] {
  const rest = rows.filter((r) => !samePaneKey(r, patch.instanceId, patch.siteId, patch.pane));
  if (patch.box === null) return rest;
  return keepLastRows([...rest, { instanceId: patch.instanceId, siteId: patch.siteId, pane: patch.pane, box: patch.box, ...(patch.mode === undefined ? {} : { mode: patch.mode }), ...(patch.floor === undefined ? {} : { floor: patch.floor }), ...(patch.depth === undefined ? {} : { depth: patch.depth }) }]);
}

/** 読んだ値を確かめる: 形・範囲の合わない行・知らない位置・instances に無い行は捨て、同じ組は後ろを残し、後ろの 500 行を残す。配列でなければ空。 */
export function readPaneCropRows(v: unknown, instanceIds: ReadonlySet<string>): PaneCropRow[] {
  if (!Array.isArray(v)) return [];
  let out: PaneCropRow[] = [];
  for (const row of v) {
    if (!isRecord(row)) continue;
    const { instanceId, siteId, pane } = row;
    if (typeof instanceId !== 'string' || !instanceIds.has(instanceId) || !isSiteId(siteId) || !isPaneSlot(pane)) continue;
    const box = parseCropBox(row['box']);
    if (box === null) continue;
    out = out.filter((r) => !samePaneKey(r, instanceId, siteId, pane));
    out.push({ instanceId, siteId, pane, box, ...parsePaneCropModeFields(row, false) });
  }
  return keepLastRows(out);
}

/** その組の保存した箱(無ければ null)。 */
export function findPaneCrop(rows: readonly PaneCropRow[], instanceId: string, siteId: number, pane: PaneSlot): CropBox | null {
  return rows.find((r) => samePaneKey(r, instanceId, siteId, pane))?.box ?? null;
}
