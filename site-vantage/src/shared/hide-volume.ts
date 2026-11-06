// スペースクリアの立体の保存と IPC の形(詳細設計 §62.2)。立体・保存の行・書き込みの操作の型、その検証、行の列へ操作を当てる純関数。
// main(settings-store.ts)と renderer(settings.service.ts)の両方が同じ関数で当てる。shared は Node も electron も import しない。
import { findSiteRow, putSiteRow, readSiteRows, removeSiteRow } from './site-rows.ts';

/** サイト座標の水平の位置(m)。 */
export type HideVertex = readonly [number, number];

/** スペースクリアの立体 1 つ(詳細設計 §62.2)。 */
export interface HideVolume {
  readonly id: string;
  readonly name: string;
  /** 多角形の頂点(サイト座標の x・y。3〜64 個)。 */
  readonly vertices: readonly HideVertex[];
  /** 底面・上面の高さ(サイト座標の m。top > bottom)。 */
  readonly bottom: number;
  readonly top: number;
  readonly enabled: boolean;
}

/** 保存の行(組ごとの立体の列)。 */
export interface HideVolumeRow {
  readonly instanceId: string;
  readonly siteId: number;
  readonly volumes: readonly HideVolume[];
}

/** settings:update の hideVolume(volumes が空ならその組の行を消す)。 */
export interface HideVolumePatch {
  readonly instanceId: string;
  readonly siteId: number;
  readonly volumes: readonly HideVolume[];
}

export const HIDE_VOLUME_LIMITS = { maxVolumes: 64, minVertices: 3, maxVertices: 64, maxName: 100, maxId: 64 } as const;

const isRecord = (v: unknown): v is Record<string, unknown> => typeof v === 'object' && v !== null && !Array.isArray(v);
const finite = (v: unknown): v is number => typeof v === 'number' && Number.isFinite(v);
const isSiteId = (v: unknown): v is number => typeof v === 'number' && Number.isSafeInteger(v) && v >= 0;
const hasOnly = (o: Record<string, unknown>, keys: readonly string[]): boolean => Object.keys(o).every((k) => keys.includes(k));

/** 名前の前後の空白を除いて 1〜100 文字(コードポイント)か。 */
export function isHideVolumeName(name: string): boolean {
  const n = [...name.trim()].length;
  return n >= 1 && n <= HIDE_VOLUME_LIMITS.maxName;
}

/** 立体の形と範囲。合わなければ null。名前は前後の空白を除いた値にする。 */
export function parseHideVolume(v: unknown): HideVolume | null {
  if (!isRecord(v) || !hasOnly(v, ['id', 'name', 'vertices', 'bottom', 'top', 'enabled'])) return null;
  const { id, name, vertices, bottom, top, enabled } = v;
  if (typeof id !== 'string' || id.length === 0 || id.length > HIDE_VOLUME_LIMITS.maxId) return null;
  if (typeof name !== 'string' || !isHideVolumeName(name)) return null;
  if (!Array.isArray(vertices) || vertices.length < HIDE_VOLUME_LIMITS.minVertices || vertices.length > HIDE_VOLUME_LIMITS.maxVertices) return null;
  const out: HideVertex[] = [];
  for (const p of vertices) {
    if (!Array.isArray(p) || p.length !== 2 || !finite(p[0]) || !finite(p[1])) return null;
    out.push([p[0], p[1]]);
  }
  if (!finite(bottom) || !finite(top) || !(top > bottom) || typeof enabled !== 'boolean') return null;
  return { id, name: name.trim(), vertices: out, bottom, top, enabled };
}

/** 立体の列(0〜64 個、ID は重ならない)。どれかが合わなければ null。 */
function parseVolumes(v: unknown): HideVolume[] | null {
  if (!Array.isArray(v) || v.length > HIDE_VOLUME_LIMITS.maxVolumes) return null;
  const out: HideVolume[] = [];
  const ids = new Set<string>();
  for (const item of v) {
    const volume = parseHideVolume(item);
    if (volume === null || ids.has(volume.id)) return null;
    ids.add(volume.id);
    out.push(volume);
  }
  return out;
}

/** settings:update の hideVolume の形。合わなければ null。インスタンスが登録済みかは ipc.ts が確かめる。 */
export function parseHideVolumePatch(v: unknown): HideVolumePatch | null {
  if (!isRecord(v) || !hasOnly(v, ['instanceId', 'siteId', 'volumes'])) return null;
  const { instanceId, siteId } = v;
  if (typeof instanceId !== 'string' || instanceId === '' || !isSiteId(siteId)) return null;
  const volumes = parseVolumes(v['volumes']);
  return volumes === null ? null : { instanceId, siteId, volumes };
}

/** 行の列へ 1 組の操作を当てる: 同じ組の行を除き、空でなければ末尾へ足す(site-rows.ts の上限も同じ)。 */
export function applyHideVolumePatch(rows: readonly HideVolumeRow[], patch: HideVolumePatch): HideVolumeRow[] {
  if (patch.volumes.length === 0) return removeSiteRow(rows, patch.instanceId, patch.siteId);
  return putSiteRow(rows, { instanceId: patch.instanceId, siteId: patch.siteId, volumes: patch.volumes });
}

/** 読んだ値を確かめる: 行の中の合わない立体・重なる ID・上限を超える分だけを捨て、残りが空の行は捨てる。他は readSiteRows の規則。 */
export function readHideVolumeRows(v: unknown, instanceIds: ReadonlySet<string>): HideVolumeRow[] {
  return readSiteRows(v, instanceIds, (key, row) => {
    const list = row['volumes'];
    if (!Array.isArray(list)) return null;
    const volumes: HideVolume[] = [];
    const ids = new Set<string>();
    for (const item of list) {
      const volume = parseHideVolume(item);
      if (volume === null || ids.has(volume.id) || volumes.length >= HIDE_VOLUME_LIMITS.maxVolumes) continue;
      ids.add(volume.id);
      volumes.push(volume);
    }
    return volumes.length === 0 ? null : { ...key, volumes };
  });
}

/** その組の立体の列(無ければ空の列)。 */
export function findHideVolumes(rows: readonly HideVolumeRow[], instanceId: string, siteId: number): readonly HideVolume[] {
  return findSiteRow(rows, instanceId, siteId)?.volumes ?? [];
}
