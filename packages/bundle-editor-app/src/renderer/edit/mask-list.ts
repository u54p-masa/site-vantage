// 一覧の項目・左の一覧の「● N」・移り方(詳細設計 §4.26・機能設計 §2.22)。効く範囲と印は、ボリュームの今の鍵で数え上げの結果を引いて作る。
import {
  resolveVolumePanorama,
  resolveVolumePointCloud,
  volumeCorners,
  volumeOrientation,
  type CloudProcessValues,
  type Mask2d,
  type PanoramaProcess,
  type Vec3,
  type Volume,
  type VolumeOrientation,
} from '@bundle-editor/core/geometry';
import { panoKeyOfTarget, volumeShapeKey } from '../../shared/edit-keys.ts';
import type { BundleSummary } from '../../shared/summary.ts';
import type { ProjectValue } from './mask-ops.ts';
import { wrapLon } from './placement.ts';

/** 鍵ごとの数え上げの結果。 */
export interface CountResult {
  readonly done: number;
  readonly total: number;
  /** 写る地点の鍵。 */
  readonly found: ReadonlySet<string>;
}

/** 数え上げの状態(サービスの状態で変わる)。 */
export type CountAvailability = 'available' | 'unavailable' | 'failed';

export type Translate = (key: string, params?: Readonly<Record<string, unknown>>) => string;

export interface MaskListItem {
  readonly id: string;
  readonly kind: 'volume' | 'mask2d';
  /** ボリュームの向き(2D マスクは null。一覧の印の見分け。詳細設計 §4.59)。 */
  readonly orientation: VolumeOrientation | null;
  readonly name: string;
  readonly process: string;
  readonly range: string;
  /** 行のツールチップ: 処理と値の表記(ボリュームは「点群: 〜 / パノラマ: 〜」、2D マスクは「パノラマ: 〜」)と、改行で効く範囲の全文(機能設計 §2.22)。 */
  readonly tooltip: string;
}

type Summary = Pick<BundleSummary, 'datasets' | 'panoramas'>;

/** 地点の鍵 → 「データセットの表示名 / 番号」。 */
export function panoLabel(summary: Summary, key: string): string {
  const pano = summary.panoramas.find((p) => p.key === key);
  if (pano === undefined) return key;
  const ds = summary.datasets.find((d) => d.position === pano.dataset);
  return `${ds?.displayName ?? ''} / ${pano.name}`;
}

/** ボリュームの効く範囲の文言。 */
export function volumeRange(volume: Volume, result: CountResult | undefined, availability: CountAvailability, t: Translate): string {
  if (availability === 'unavailable') return t('maskList.rangeUnavailable');
  if (availability === 'failed') return t('maskList.rangeFailed');
  const suffix = volume.panorama.method === 'none' ? t('maskList.notApplied') : '';
  if (result === undefined || result.done < result.total) {
    return t('maskList.counting', { done: result?.done ?? 0, total: result?.total ?? 0 }) + suffix;
  }
  return (result.found.size === 0 ? t('maskList.noPano') : t('maskList.panoCount', { count: result.found.size })) + suffix;
}

/** 属性の写るパノラマの代わりに出す文言(数えられないとき。一覧を出せるときは null)。 */
export function panoramasNote(availability: CountAvailability, t: Translate): string | null {
  return availability === 'available' ? null : t('maskAttr.countUnavailable');
}

/** べた塗りの色の表記(average は「平均色」)。 */
function colorText(fillColor: string, t: Translate): string {
  return fillColor === 'average' ? t('edit.fillAverage') : fillColor === 'secret' ? t('edit.fillSecret') : fillColor;
}

/** パノラマへの処理の値の表記: ぼかす・モザイクは強さ(度、小数 1 桁)、べた塗りは色、無しは方式だけ(機能設計 §2.22)。 */
export function panoramaValueText(p: PanoramaProcess, t: Translate): string {
  const method = t(`maskList.panorama.${p.method}`);
  if (p.method === 'gaussian' || p.method === 'mosaic') return t('maskList.withDeg', { method, value: p.strengthDeg.toFixed(1) });
  if (p.method === 'fill') return t('maskList.withColor', { method, color: colorText(p.fillColor, t) });
  return method;
}

/** 点群への処理の値の表記: ぼかす・モザイクは強さ(cm)、べた塗りは色、切り取りは方式だけ(機能設計 §2.22)。 */
export function cloudValueText(p: CloudProcessValues, t: Translate): string {
  const method = t(`maskList.pointCloud.${p.method}`);
  if (p.method === 'blur' || p.method === 'mosaic') return t('maskList.withCm', { method, value: p.strengthCm });
  if (p.method === 'fill') return t('maskList.withColor', { method, color: colorText(p.fillColor, t) });
  return method;
}

/** 2D マスクの表示名: 名前が無ければ並びの番号の「Panoマスク N」(REQ-46)。 */
export function mask2dDisplayName(mask: Pick<Mask2d, 'name'>, index: number, t: Translate): string {
  return mask.name ?? t('maskList.mask2dName', { n: index + 1 });
}

/** 一覧の項目(ボリュームの後に 2D マスク)。 */
export function maskListItems(
  value: ProjectValue,
  counts: ReadonlyMap<string, CountResult>,
  summary: Summary,
  availability: CountAvailability,
  t: Translate,
): MaskListItem[] {
  const items: MaskListItem[] = value.volumes.map((v) => {
    const cloud = resolveVolumePointCloud(v.pointCloud);
    const pano = resolveVolumePanorama(v.panorama);
    const range = volumeRange(v, counts.get(volumeShapeKey(v, value.export.occlusion)), availability, t);
    const tooltip = t('maskList.tooltip', { pointCloud: cloudValueText(cloud, t), panorama: panoramaValueText(pano, t) });
    return {
      id: v.id,
      kind: 'volume' as const,
      orientation: volumeOrientation(v),
      name: v.name,
      process: `${t(`maskList.pointCloud.${cloud.method}`)}・${t(`maskList.panorama.${pano.method}`)}`,
      range,
      tooltip: `${tooltip}\n${range}`,
    };
  });
  value.masks2d.forEach((m, i) => {
    const key = panoKeyOfTarget(summary, m.target);
    const pano = resolveVolumePanorama(m.panorama);
    const process = t(`maskList.panorama.${pano.method}`);
    const range = key === null ? `${m.target.dataset} / ${m.target.index}` : panoLabel(summary, key);
    const tooltip = t('maskList.mask2dTooltip', { panorama: panoramaValueText(pano, t) });
    items.push({ id: m.id, kind: 'mask2d', orientation: null, name: mask2dDisplayName(m, i, t), process, range, tooltip: `${tooltip}\n${range}` });
  });
  return items;
}

/**
 * 左の一覧の「● N」: その地点を対象にする 2D マスクの数と、パノラマへの処理が「無し」以外でその地点に写るボリュームの数の和。
 * 数え上げが使えないときは 2D マスクの分だけを数える。0 の地点は載せない。
 */
export function panoMarks(value: ProjectValue, counts: ReadonlyMap<string, CountResult>, summary: Summary, availability: CountAvailability): Map<string, number> {
  const marks = new Map<string, number>();
  const add = (key: string): void => {
    marks.set(key, (marks.get(key) ?? 0) + 1);
  };
  for (const m of value.masks2d) {
    const key = panoKeyOfTarget(summary, m.target);
    if (key !== null) add(key);
  }
  if (availability === 'available') {
    for (const v of value.volumes) {
      if (v.panorama.method === 'none') continue;
      for (const key of counts.get(volumeShapeKey(v, value.export.occlusion))?.found ?? []) add(key);
    }
  }
  return marks;
}

/** 写るパノラマの一覧(一覧の順)。 */
export function foundPanoramas(volume: Volume, value: ProjectValue, counts: ReadonlyMap<string, CountResult>, summary: Summary): string[] {
  const found = counts.get(volumeShapeKey(volume, value.export.occlusion))?.found ?? new Set<string>();
  return summary.panoramas.filter((p) => found.has(p.key)).map((p) => p.key);
}

// ---- 移り方 ----

export interface CameraFit {
  /** カメラの位置と注視点(サイト座標)。 */
  readonly position: Vec3;
  readonly target: Vec3;
}

/**
 * ボリュームへ移るカメラ(機能設計 §2.22 の「画面の 6 割」): 外接球(中心は柱の頂点のサイト座標の外接箱の中心、半径はその対角の半分)が、
 * 画面の縦と横のうち短い方の 6 割に収まる距離 r / sin(atan(0.6 · tan(f / 2)))(f は短い方の画角)に置く。外接箱は core の volumeCorners から
 * 求める(垂直の板が斜めでも全体が入る。詳細設計 §4.59)。向きは direction(水平の向きと俯角)のまま、視線が球の中心を通る位置にする。
 */
export function volumeCamera(volume: Volume, direction: Vec3, fovYDeg: number, aspect: number): CameraFit {
  const corners = volumeCorners(volume);
  const min: Vec3 = [0, 1, 2].map((i) => Math.min(...corners.map((p) => p[i] as number))) as unknown as Vec3;
  const max: Vec3 = [0, 1, 2].map((i) => Math.max(...corners.map((p) => p[i] as number))) as unknown as Vec3;
  const center: Vec3 = [(min[0] + max[0]) / 2, (min[1] + max[1]) / 2, (min[2] + max[2]) / 2];
  const radius = Math.hypot(max[0] - min[0], max[1] - min[1], max[2] - min[2]) / 2;
  const halfY = (fovYDeg * Math.PI) / 360;
  const halfX = Math.atan(Math.tan(halfY) * aspect);
  const f = 2 * Math.min(halfX, halfY);
  const distance = radius / Math.sin(Math.atan(0.6 * Math.tan(f / 2)));
  const n = Math.hypot(direction[0], direction[1], direction[2]);
  const d: Vec3 = [direction[0] / n, direction[1] / n, direction[2] / n];
  return { position: [center[0] - d[0] * distance, center[1] - d[1] * distance, center[2] - d[2] * distance], target: center };
}

/** 2D マスクの中心の方向([緯度, 経度])。±180° をまたぐ矩形は継ぎ目の側の中心。 */
export function mask2dCenter(mask: Mask2d): readonly [number, number] {
  const s = mask.shape;
  if (s.type === 'rect') {
    const lonMax = s.lonMin <= s.lonMax ? s.lonMax : s.lonMax + 360;
    return [(s.latMin + s.latMax) / 2, wrapLon((s.lonMin + lonMax) / 2) === -180 ? 180 : wrapLon((s.lonMin + lonMax) / 2)];
  }
  // 経度はほどいてから平均する(継ぎ目をまたぐ多角形の中心を取り違えない)。
  let prev = s.points[0]?.[1] ?? 0;
  let sumLon = 0;
  let sumLat = 0;
  for (const p of s.points) {
    let lon = p[1];
    while (lon - prev > 180) lon -= 360;
    while (lon - prev < -180) lon += 360;
    prev = lon;
    sumLon += lon;
    sumLat += p[0];
  }
  return [sumLat / s.points.length, wrapLon(sumLon / s.points.length)];
}
