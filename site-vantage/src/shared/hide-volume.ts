// スペースクリアの立体の保存と IPC の形(詳細設計 §62.2)。立体・保存の行・書き込みの操作の型、その検証、行の列へ操作を当てる純関数。
// main(settings-store.ts)と renderer(settings.service.ts)の両方が同じ関数で当てる。shared は Node も electron も import しない。
import { findSiteRow, putSiteRow, readSiteRows, removeSiteRow } from './site-rows.ts';

/** サイト座標の水平の位置(m)。 */
export type HideVertex = readonly [number, number];

/** 立体の形の種類(詳細設計 §62.2)。 */
export type HideVolumeShape = 'rect' | 'polygon';

/** スペースクリアの立体 1 つ(詳細設計 §62.2)。 */
export interface HideVolume {
  readonly id: string;
  readonly name: string;
  /** 形の種類(古い記録で無ければ 'polygon'。'rect' は isHideRect が真の 4 頂点)。 */
  readonly shape: HideVolumeShape;
  /** 多角形の頂点(サイト座標の x・y。3〜64 個。矩形は 4 個)。 */
  readonly vertices: readonly HideVertex[];
  /** 底面・上面の高さ(サイト座標の m。top − bottom ≥ 0.01)。 */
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

export const HIDE_VOLUME_LIMITS = { maxVolumes: 64, minVertices: 3, maxVertices: 64, maxName: 100, maxId: 64, minHeight: 0.01 } as const;

/** 矩形の判定の許し(m。JSON の往復の丸めを許す)。 */
const RECT_EPS = 1e-6;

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
  if (!isRecord(v) || !hasOnly(v, ['id', 'name', 'shape', 'vertices', 'bottom', 'top', 'enabled'])) return null;
  const { id, name, shape, vertices, bottom, top, enabled } = v;
  if (shape !== undefined && shape !== 'rect' && shape !== 'polygon') return null;
  if (typeof id !== 'string' || id.length === 0 || id.length > HIDE_VOLUME_LIMITS.maxId) return null;
  if (typeof name !== 'string' || !isHideVolumeName(name)) return null;
  if (!Array.isArray(vertices) || vertices.length < HIDE_VOLUME_LIMITS.minVertices || vertices.length > HIDE_VOLUME_LIMITS.maxVertices) return null;
  const out: HideVertex[] = [];
  for (const p of vertices) {
    if (!Array.isArray(p) || p.length !== 2 || !finite(p[0]) || !finite(p[1])) return null;
    out.push([p[0], p[1]]);
  }
  // 高さの下限は浮動小数の引き算の誤差を許して比べる(0.01 ちょうどを受ける)。
  if (!finite(bottom) || !finite(top) || !(top - bottom >= HIDE_VOLUME_LIMITS.minHeight - RECT_EPS) || typeof enabled !== 'boolean') return null;
  return { id, name: name.trim(), shape: shape === 'rect' && isHideRect(out) ? 'rect' : 'polygon', vertices: out, bottom, top, enabled };
}

/** 4 頂点で、向かい合う辺のベクトルの和がどちらも 0、隣の辺が直交し、反時計回りか(どれも 1e-6 m の許し)。辺の長さが 0 なら偽。 */
export function isHideRect(vertices: readonly HideVertex[]): boolean {
  if (vertices.length !== 4) return false;
  const [a, b, c, d] = vertices as readonly [HideVertex, HideVertex, HideVertex, HideVertex];
  const ab = [b[0] - a[0], b[1] - a[1]] as const;
  const bc = [c[0] - b[0], c[1] - b[1]] as const;
  const cd = [d[0] - c[0], d[1] - c[1]] as const;
  if (Math.hypot(ab[0], ab[1]) <= RECT_EPS || Math.hypot(bc[0], bc[1]) <= RECT_EPS) return false;
  // 向かい合う辺の和: 4 辺の和はいつも 0 なので、ab + cd が 0 なら bc + da も 0(片方だけ見る)。
  if (Math.abs(ab[0] + cd[0]) > RECT_EPS || Math.abs(ab[1] + cd[1]) > RECT_EPS) return false;
  // 直交は単位ベクトルの内積で見る(辺の長さによらない許し)。
  const lab = Math.hypot(ab[0], ab[1]);
  const lbc = Math.hypot(bc[0], bc[1]);
  if (Math.abs((ab[0] * bc[0] + ab[1] * bc[1]) / (lab * lbc)) > RECT_EPS) return false;
  return ab[0] * bc[1] - ab[1] * bc[0] > 0;
}

/** 矩形の分解(詳細設計 §62.2): 中心(4 頂点の平均)・幅の向き u(頂点 0 → 1)・幅・奥行(頂点 0 → 3)・角(u の atan2、度)。矩形でなければ null。 */
export interface HideRectFrame {
  readonly center: HideVertex;
  readonly u: HideVertex;
  readonly width: number;
  readonly depth: number;
  readonly deg: number;
}

export function hideRectFrame(vertices: readonly HideVertex[]): HideRectFrame | null {
  if (!isHideRect(vertices)) return null;
  const [a, b, , d] = vertices as readonly [HideVertex, HideVertex, HideVertex, HideVertex];
  const cx = (vertices[0]![0] + vertices[1]![0] + vertices[2]![0] + vertices[3]![0]) / 4;
  const cy = (vertices[0]![1] + vertices[1]![1] + vertices[2]![1] + vertices[3]![1]) / 4;
  const width = Math.hypot(b[0] - a[0], b[1] - a[1]);
  const depth = Math.hypot(d[0] - a[0], d[1] - a[1]);
  const u: HideVertex = [(b[0] - a[0]) / width, (b[1] - a[1]) / width];
  return { center: [cx, cy], u, width, depth, deg: (Math.atan2(u[1], u[0]) * 180) / Math.PI };
}

/** hideRectFrame の逆: (−幅/2, −奥行/2) の隅から反時計回りの 4 頂点。 */
export function hideRectVertices(center: HideVertex, width: number, depth: number, deg: number): HideVertex[] {
  const r = (deg * Math.PI) / 180;
  const c = Math.cos(r);
  const s = Math.sin(r);
  const at = (lx: number, ly: number): HideVertex => [center[0] + lx * c - ly * s, center[1] + lx * s + ly * c];
  const w = width / 2;
  const h = depth / 2;
  return [at(-w, -h), at(w, -h), at(w, h), at(-w, h)];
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
