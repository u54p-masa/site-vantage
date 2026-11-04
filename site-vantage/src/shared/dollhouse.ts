// 点群のドールハウス表示・オービット・階の切り取りの状態と保存の形(詳細設計 §12.2.2・§12.2.3・§12.3.2)。状態・保存の行・書き込みの操作、その検証、行の列への操作。
// 行の列への操作は site-rows.ts を使い、main(settings-store.ts)と renderer(settings.service.ts)の両方が同じ関数で当てる。shared は Node も electron も import しない。
import { findSiteRow, putSiteRow, readSiteRows } from './site-rows.ts';

/** 表示の種類(dollhouse = 法線で裏側から見ている点を描かない)。 */
export type ViewMode = 'normal' | 'dollhouse';
export const VIEW_MODES: readonly ViewMode[] = ['normal', 'dollhouse'];
/** カメラの種類(表示の種類と別に入切する)。 */
export type CameraKind = 'firstPerson' | 'orbit';

/**
 * 表示の状態。camera は orbit のときだけ、cut は真のときだけ持つ(以前の形 {mode, ceiling?} の行もそのまま読める)。
 * ceiling は切り取る高さで、無い = 利用者がまだ決めていない(既定を使う)、null = 切らない、数 = 高さ(サイト座標 m)。
 */
export interface DollhouseState {
  readonly mode: ViewMode;
  readonly camera?: 'orbit';
  readonly cut?: true;
  readonly ceiling?: number | null;
}

/** 保存の行。 */
export interface DollhouseRow {
  readonly instanceId: string;
  readonly siteId: number;
  readonly state: DollhouseState;
}

/** settings:update の 1 組の書き(消す操作は持たない。詳細設計 §12.2.3)。 */
export type DollhousePatch = DollhouseRow;

const isRecord = (v: unknown): v is Record<string, unknown> => typeof v === 'object' && v !== null && !Array.isArray(v);
const isSiteId = (v: unknown): v is number => typeof v === 'number' && Number.isSafeInteger(v) && v >= 0;
const hasOnly = (o: Record<string, unknown>, keys: readonly string[]): boolean => Object.keys(o).every((k) => keys.includes(k));

/** 状態の形と範囲(mode は 2 つのどれか、ceiling は無い・null・有限の数)。合わなければ null。未決と切らないを区別して返す。 */
export function parseDollhouseState(v: unknown): DollhouseState | null {
  if (!isRecord(v) || !hasOnly(v, ['mode', 'camera', 'cut', 'ceiling'])) return null;
  const mode = v['mode'];
  if (mode !== 'normal' && mode !== 'dollhouse') return null;
  const camera = v['camera'];
  if (camera !== undefined && camera !== 'orbit' && camera !== 'firstPerson') return null;
  const cut = v['cut'];
  if (cut !== undefined && typeof cut !== 'boolean') return null;
  const ceiling = v['ceiling'];
  if (ceiling !== undefined && ceiling !== null && (typeof ceiling !== 'number' || !Number.isFinite(ceiling))) return null;
  return { mode, ...(camera === 'orbit' ? { camera } : {}), ...(cut === true ? { cut } : {}), ...(ceiling === undefined ? {} : { ceiling }) };
}

/** settings:update の dollhouse の形。合わなければ null。インスタンスが登録済みかは ipc.ts が確かめる。 */
export function parseDollhousePatch(v: unknown): DollhousePatch | null {
  if (!isRecord(v) || !hasOnly(v, ['instanceId', 'siteId', 'state'])) return null;
  const { instanceId, siteId } = v;
  if (typeof instanceId !== 'string' || instanceId === '' || !isSiteId(siteId)) return null;
  const state = parseDollhouseState(v['state']);
  return state === null ? null : { instanceId, siteId, state };
}

/** 行の列へ 1 組の書きを当てる(同じ組の行を除いて末尾へ足し、500 行を超えたら先頭から捨てる)。 */
export function applyDollhousePatch(rows: readonly DollhouseRow[], patch: DollhousePatch): DollhouseRow[] {
  return putSiteRow(rows, { instanceId: patch.instanceId, siteId: patch.siteId, state: patch.state });
}

/** 読んだ値を確かめる: 形の合わない行と instances に無い行は捨て、同じ組は後ろを残し、後ろの 500 行を残す。配列でなければ空。 */
export function readDollhouseRows(v: unknown, instanceIds: ReadonlySet<string>): DollhouseRow[] {
  return readSiteRows(v, instanceIds, (key, row) => {
    const state = parseDollhouseState(row['state']);
    return state === null ? null : { ...key, state };
  });
}

/** その組の保存した状態(無ければ null)。 */
export function findDollhouse(rows: readonly DollhouseRow[], instanceId: string, siteId: number): DollhouseState | null {
  return findSiteRow(rows, instanceId, siteId)?.state ?? null;
}
