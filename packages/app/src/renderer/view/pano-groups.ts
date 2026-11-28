// 3D 表示のパノラマの印のグループとサブマーカーの式(詳細設計 §21.4.13、機能設計 §20.5.9)。mmview2 の高さ別表示のパノラマのグルーピング
// (pano-height.service.ts の buildGroups、height-markers.service.ts の pickPriorityPano・showSubMarkersFor の寸法と並び)を写す。
// three のオブジェクトは pano-discs.ts。純関数なので単体試験で分岐を数える。
import type { Vec3 } from './cloud-camera.ts';
import type { FloorRegion, FloorView } from '../../shared/bridge-api.ts';
import { MAP_FIT_PAD_M, floorIndexOf } from './floor-map-geom.ts';
import { type HeightBand, type ScreenDisc, pickDisc } from './height-band.ts';

/** グループにまとめる水平の距離(m。mmview2 の既定 `DEFAULT_GROUPING_RADIUS`)。 */
export const GROUPING_RADIUS_M = 0.3;
/** 3D 表示に印を出す、基準(今のパノラマの撮影位置かカメラ)からの距離の上限(m。mmview2 の `MAIN_VIEW_CLIP_DISTANCE_SQ` の 100 m)と数の上限(機能設計 §20.5.11)。 */
export const MARK_RANGE_M = 100;
export const MARK_MAX_COUNT = 50;
/** グループの円盤の厚み(m。mmview2 の `MARKER_THICKNESS`)。 */
export const GROUP_THICKNESS_M = 0.02;
/** サブマーカーの並び(mmview2 と同じく 高 → 中 → 低)。 */
export const SUB_ORDER: readonly HeightBand[] = ['high', 'medium', 'low'];
/** サブマーカーの半径に対するカメラのアイコンの一辺・球の半径・垂線の半径の比(mmview2 の 1.6・2・0.08)。 */
export const ICON_SIZE_RATIO = 1.6;
export const SPHERE_RADIUS_RATIO = 2;
export const LINE_RADIUS_RATIO = 0.08;

/** 印の 1 つのパノラマ(撮影位置・床の z・帯)。 */
export interface MarkPano {
  readonly imageId: number;
  /** 撮影位置(サイト座標。images の scs_location)。 */
  readonly camera: Vec3;
  /** 床の z(images の scs_floor_location の z。無ければ見積もり)。 */
  readonly floorZ: number;
  readonly band: HeightBand;
}

/** 平面位置の近いパノラマのグループ(帯ごとに 1 枚まで)。base はグループの位置を決める最初のパノラマ。 */
export interface PanoGroup {
  readonly base: MarkPano;
  readonly low?: MarkPano;
  readonly medium?: MarkPano;
  readonly high?: MarkPano;
}

/**
 * 水平の距離が radius 以下のパノラマを 1 つのグループへ貪欲にまとめる(mmview2 の buildGroups と同じ)。並びの順に、まだ入っていない
 * パノラマを base にし、その後ろも含めた全部から、まだ入っておらず同じ帯が空いているものを足す。距離は撮影位置の x・y で測る。
 */
export function buildPanoGroups(panos: readonly MarkPano[], radius: number = GROUPING_RADIUS_M): PanoGroup[] {
  const groups: PanoGroup[] = [];
  const r2 = radius * radius;
  const assigned = new Set<number>();
  for (const base of panos) {
    if (assigned.has(base.imageId)) continue;
    assigned.add(base.imageId);
    const group: { base: MarkPano; low?: MarkPano; medium?: MarkPano; high?: MarkPano } = { base, [base.band]: base };
    for (const other of panos) {
      if (assigned.has(other.imageId) || group[other.band] !== undefined) continue;
      const dx = other.camera[0] - base.camera[0];
      const dy = other.camera[1] - base.camera[1];
      if (dx * dx + dy * dy <= r2) {
        group[other.band] = other;
        assigned.add(other.imageId);
      }
    }
    groups.push(group);
  }
  return groups;
}

/** グループの円盤のクリックで移るパノラマ(中 > 高 > 低。mmview2 の pickPriorityPano)。 */
export function priorityPano(group: PanoGroup): MarkPano {
  return group.medium ?? group.high ?? group.low ?? group.base;
}

/** グループのサブマーカーの列(高 → 中 → 低、在る帯だけ)。 */
export function subEntries(group: PanoGroup): MarkPano[] {
  return SUB_ORDER.map((b) => group[b]).filter((p): p is MarkPano => p !== undefined);
}

/** グループの中に imageId があるか。 */
export const groupHas = (group: PanoGroup, imageId: number): boolean => SUB_ORDER.some((b) => group[b]?.imageId === imageId);

/**
 * 基準 from から range 以内(3 次元)で、floor が null でなければグループの階(base の撮影位置の高さの floorIndexOf)が floor のものを、
 * 近い順に count 個まで(等しい距離は並びの先。機能設計 §20.5.11)。
 */
export function selectGroups(groups: readonly PanoGroup[], from: Vec3, floor: number | null, floors: readonly FloorView[], range: number = MARK_RANGE_M, count: number = MARK_MAX_COUNT): PanoGroup[] {
  const r2 = range * range;
  const near: { g: PanoGroup; d: number; i: number }[] = [];
  groups.forEach((g, i) => {
    const c = g.base.camera;
    const d = (c[0] - from[0]) ** 2 + (c[1] - from[1]) ** 2 + (c[2] - from[2]) ** 2;
    if (d > r2) return;
    if (floor !== null && floorIndexOf(floors, c[2]) !== floor) return;
    near.push({ g, d, i });
  });
  near.sort((a, b) => a.d - b.d || a.i - b.i);
  return near.slice(0, Math.max(0, count)).map((x) => x.g);
}

/** 選んだ組の鍵(base の画像 ID の並び)。 */
export const groupsKey = (groups: readonly PanoGroup[]): string => groups.map((g) => g.base.imageId).join(',');

/** 階ごとの区画: region があればそれ、無ければその階のパノラマの撮影位置を囲む矩形に MAP_FIT_PAD_M を足したもの、パノラマも無ければ null。 */
export function floorAreas(floors: readonly FloorView[], panos: readonly MarkPano[]): (FloorRegion | null)[] {
  const boxes: (FloorRegion | null)[] = floors.map(() => null);
  for (const p of panos) {
    const i = floorIndexOf(floors, p.camera[2]);
    if (i === null) continue;
    const [x, y] = p.camera;
    const b = boxes[i] ?? null;
    boxes[i] = b === null ? { xMin: x, yMin: y, xMax: x, yMax: y } : { xMin: Math.min(b.xMin, x), yMin: Math.min(b.yMin, y), xMax: Math.max(b.xMax, x), yMax: Math.max(b.yMax, y) };
  }
  return floors.map((f, i) => {
    if (f.region !== null) return f.region;
    const b = boxes[i] ?? null;
    return b === null ? null : { xMin: b.xMin - MAP_FIT_PAD_M, yMin: b.yMin - MAP_FIT_PAD_M, xMax: b.xMax + MAP_FIT_PAD_M, yMax: b.yMax + MAP_FIT_PAD_M };
  });
}

/** 位置 p が入っている階の区画の階の番号(高さが床 ≤ z < 上端(上端が無ければ床 ≤ z)、平面が区画の中(縁を含む))。無ければ null。 */
export function cameraFloor(floors: readonly FloorView[], p: Vec3, areas: readonly (FloorRegion | null)[]): number | null {
  const [x, y, z] = p;
  for (let i = 0; i < floors.length; i++) {
    const f = floors[i]!;
    const a = areas[i] ?? null;
    if (a === null || z < f.floor || (f.top !== null && z >= f.top)) continue;
    if (x >= a.xMin && x <= a.xMax && y >= a.yMin && y <= a.yMax) return i;
  }
  return null;
}

/** サブマーカーの寸法(グループの円盤の半径 R に対する m。mmview2 の showSubMarkersFor と同じ式)。 */
export interface SubLayout {
  readonly radius: number;
  readonly thickness: number;
  /** グループの円盤の中心からサブマーカーの中心までの距離。 */
  readonly orbit: number;
  /** グループの円盤の中心からサブマーカーの中心までの高さ。 */
  readonly lift: number;
  readonly iconSize: number;
  readonly sphereRadius: number;
  readonly lineRadius: number;
}

/**
 * 数 n のサブマーカーの寸法: 半径 r = R × (n ≥ 4 で 0.14・3 で 0.16・他 0.18)、厚み t = clamp(r × 0.22, 0.0035, 0.008)、
 * 内寄せ = min(R × 0.1, r × 0.6)、軌道 = max(0, R − r − 内寄せ)、高さ = 0.02 / 2 + t / 2 + min(t × 0.2, R × 0.015)。
 * アイコン r × 1.6・球 r × 2・垂線 r × 0.08。
 */
export function subLayout(n: number, groupRadius: number): SubLayout {
  const ratio = n >= 4 ? 0.14 : n === 3 ? 0.16 : 0.18;
  const radius = groupRadius * ratio;
  const thickness = Math.min(0.008, Math.max(0.0035, radius * 0.22));
  const inset = Math.min(groupRadius * 0.1, radius * 0.6);
  const orbit = Math.max(0, groupRadius - radius - inset);
  const gap = Math.min(thickness * 0.2, groupRadius * 0.015);
  return { radius, thickness, orbit, lift: GROUP_THICKNESS_M / 2 + thickness / 2 + gap, iconSize: radius * ICON_SIZE_RATIO, sphereRadius: radius * SPHERE_RADIUS_RATIO, lineRadius: radius * LINE_RADIUS_RATIO };
}

/** i 番目(0 始まり)/ n 個のサブマーカーの角度(rad): π/2 + (i − (n − 1) / 2) × π/3(グループの円盤の +y の側に扇状)。 */
export function subAngle(i: number, n: number): number {
  return Math.PI / 2 + (i - (n - 1) / 2) * (Math.PI / 3);
}

/** グループの中心 (x, y) と軌道からサブマーカーの中心の x・y。 */
export function subCenter(x: number, y: number, orbit: number, angle: number): [number, number] {
  return [x + orbit * Math.cos(angle), y + orbit * Math.sin(angle)];
}

/**
 * 垂線の両端: 撮影位置(球の中心)から真下のグループの円盤の面の z まで、始まりを球の半径だけ面の側へ寄せる(mmview2 の createSubMarkerLine)。
 * 長さは 0.0001 m 以上。撮影位置が面より下なら上へ向かう。
 */
export function lineSpan(cameraZ: number, planeZ: number, sphereRadius: number): { readonly from: number; readonly to: number } {
  const full = Math.abs(planeZ - cameraZ);
  const dir = planeZ >= cameraZ ? 1 : -1;
  const from = cameraZ + dir * Math.min(sphereRadius, full);
  return Math.abs(planeZ - from) < 0.0001 ? { from: planeZ - dir * 0.0001, to: planeZ } : { from, to: planeZ };
}

/** 画面に写した印の当たり: 展開中のサブマーカー(手前に描く)を先に見て、無ければ円盤の pickDisc と同じ規則(入っているうち最も手前)。 */
export function pickMark(subs: readonly ScreenDisc[], groups: readonly ScreenDisc[], x: number, y: number): { readonly kind: 'sub' | 'group'; readonly imageId: number } | null {
  const s = pickDisc(subs, x, y);
  if (s !== null) return { kind: 'sub', imageId: s };
  const g = pickDisc(groups, x, y);
  return g === null ? null : { kind: 'group', imageId: g };
}
