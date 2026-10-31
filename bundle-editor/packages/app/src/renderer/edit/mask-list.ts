// 一覧の項目・左の一覧の「● N」・移り方(詳細設計 §4.26・機能設計 §2.22)。効く範囲と印は、ボリュームの今の鍵で数え上げの結果を引いて作る。
import type { Mask2d, Vec3, Volume } from '@bundle-editor/core/geometry';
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
  readonly name: string;
  readonly process: string;
  readonly range: string;
  /** 行のツールチップ: 処理の表記(ボリュームは「点群: 〜 / パノラマ: 〜」)と、改行で効く範囲の全文(機能設計 §2.22)。 */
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
  const suffix = volume.panorama === 'none' ? t('maskList.notApplied') : '';
  if (result === undefined || result.done < result.total) {
    return t('maskList.counting', { done: result?.done ?? 0, total: result?.total ?? 0 }) + suffix;
  }
  return (result.found.size === 0 ? t('maskList.noPano') : t('maskList.panoCount', { count: result.found.size })) + suffix;
}

/** 属性の写るパノラマの代わりに出す文言(数えられないとき。一覧を出せるときは null)。 */
export function panoramasNote(availability: CountAvailability, t: Translate): string | null {
  return availability === 'available' ? null : t('maskAttr.countUnavailable');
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
    const pointCloud = t(`maskList.pointCloud.${v.pointCloud}`);
    const panorama = t(`maskList.panorama.${v.panorama}`);
    const range = volumeRange(v, counts.get(volumeShapeKey(v, value.export.occlusion)), availability, t);
    return {
      id: v.id,
      kind: 'volume' as const,
      name: v.name,
      process: `${pointCloud}・${panorama}`,
      range,
      tooltip: `${t('maskList.tooltip', { pointCloud, panorama })}\n${range}`,
    };
  });
  value.masks2d.forEach((m, i) => {
    const key = panoKeyOfTarget(summary, m.target);
    const process = t('maskList.panorama.blur');
    const range = key === null ? `${m.target.dataset} / ${m.target.index}` : panoLabel(summary, key);
    items.push({ id: m.id, kind: 'mask2d', name: t('maskList.mask2dName', { n: i + 1 }), process, range, tooltip: `${process}\n${range}` });
  });
  return items;
}

/**
 * 左の一覧の「● N」: その地点を対象にする 2D マスクの数と、パノラマへの処理が「ぼかす」でその地点に写るボリュームの数の和。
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
      if (v.panorama !== 'blur') continue;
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
 * ボリュームへ移るカメラ(機能設計 §2.22 の「画面の 6 割」): 外接球(中心は柱の箱の中心、半径はその対角の半分)が、
 * 画面の縦と横のうち短い方の 6 割に収まる距離 r / sin(atan(0.6 · tan(f / 2)))(f は短い方の画角)に置く。
 * 向きは今のカメラの向き(direction。水平の向きと俯角)のまま、視線が球の中心を通る位置にする。
 */
export function volumeCamera(volume: Volume, direction: Vec3, fovYDeg: number, aspect: number): CameraFit {
  const xs: number[] = [];
  const ys: number[] = [];
  if (volume.shape.type === 'rect') {
    const s = volume.shape;
    const r = (s.rotationDeg * Math.PI) / 180;
    for (const [a, b] of [
      [-1, -1],
      [1, -1],
      [1, 1],
      [-1, 1],
    ] as const) {
      const x = (a * s.width) / 2;
      const y = (b * s.depth) / 2;
      xs.push(s.center[0] + Math.cos(r) * x - Math.sin(r) * y);
      ys.push(s.center[1] + Math.sin(r) * x + Math.cos(r) * y);
    }
  } else {
    for (const p of volume.shape.points) {
      xs.push(p[0]);
      ys.push(p[1]);
    }
  }
  const min: Vec3 = [Math.min(...xs), Math.min(...ys), volume.zBottom];
  const max: Vec3 = [Math.max(...xs), Math.max(...ys), volume.zTop];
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
