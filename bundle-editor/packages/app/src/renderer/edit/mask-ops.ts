// 値の操作(詳細設計 §2.11・§4.26)。値を書き換えず新しい値を返す。変わらないマスクと source・export は同じ参照のまま渡し、
// オブジェクトのキーの順と知らない項目を保つ(未保存の印は文字列の比較なので、キーの順が変わると中身が同じでも印が立つため)。
// 丸め(座標と高さ 0.001 m、角度 1° / 15°)と下限は確定の時点でここが当てる。ドラッグ中の下書きにも同じ関数を当てる。
import { rectPolygon, type Mask2d, type Mask2dShape, type Point2, type ProjectExport, type Volume, type VolumeShape } from '@bundle-editor/core/geometry';

/** プロジェクトの値(.mask.json と同じ形。知らない項目を持つ)。 */
export interface ProjectValue {
  readonly volumes: readonly Volume[];
  readonly masks2d: readonly Mask2d[];
  readonly export: ProjectExport;
  readonly [key: string]: unknown;
}

/** 履歴の前後の組で持つ部分。 */
export interface MaskSet {
  readonly volumes: readonly Volume[];
  readonly masks2d: readonly Mask2d[];
}

/** 矩形の幅・奥行きの下限(m)。 */
export const MIN_RECT_SIDE = 0.05;
/** 高さ(上面 − 底面)の下限(m)。 */
export const MIN_HEIGHT = 0.01;
/** 新しいボリュームの底面・上面の床の点からの高さ(m。仮の値。機能設計 §2.18)。 */
export const NEW_VOLUME_BELOW = 0.1;
export const NEW_VOLUME_ABOVE = 2.0;

/** 0.001 の格子の最も近い値(−0 は 0)。 */
export function round3(n: number): number {
  const r = Math.round(n * 1000) / 1000;
  return r === 0 ? 0 : r;
}

/** 角度の丸め(1°、Shift で 15°。−0 は 0)。 */
export function roundAngle(deg: number, shift = false): number {
  const step = shift ? 15 : 1;
  const r = Math.round(deg / step) * step;
  return r === 0 ? 0 : r;
}

/** ボリュームの形と高さに丸めと下限を当てる(キーの順と知らない項目を保つ)。shift は回転を 15° に丸める。 */
export function finalizeVolume(volume: Volume, options: { readonly shift?: boolean } = {}): Volume {
  const shape = volume.shape;
  let next: VolumeShape;
  if (shape.type === 'rect') {
    next = {
      ...shape,
      center: [round3(shape.center[0]), round3(shape.center[1])],
      width: Math.max(MIN_RECT_SIDE, round3(shape.width)),
      depth: Math.max(MIN_RECT_SIDE, round3(shape.depth)),
      rotationDeg: roundAngle(shape.rotationDeg, options.shift === true),
    };
  } else {
    next = { ...shape, points: shape.points.map((p) => [round3(p[0]), round3(p[1])] as const) };
  }
  const zBottom = round3(volume.zBottom);
  const zTop = Math.max(round3(zBottom + MIN_HEIGHT), round3(volume.zTop));
  return { ...volume, shape: next, zBottom, zTop };
}

/** 「ボリューム N」の次の既定の名前(既存の「<label> 数字」の最大 + 1。無ければ 1)。label は置いた時点の辞書の文言。 */
export function nextVolumeName(volumes: readonly Pick<Volume, 'name'>[], label: string): string {
  const pattern = new RegExp(`^${label.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')} (\\d+)$`);
  let max = 0;
  for (const v of volumes) {
    const m = pattern.exec(v.name);
    if (m !== null) max = Math.max(max, Number(m[1]));
  }
  return `${label} ${max + 1}`;
}

/** 置き終えたボリュームの既定(切り取り・ぼかす・床の点 −0.1 m〜+2.0 m)。 */
export function newVolume(input: { readonly id: string; readonly name: string; readonly shape: VolumeShape; readonly floorZ: number }): Volume {
  return finalizeVolume({
    id: input.id,
    name: input.name,
    shape: input.shape,
    zBottom: input.floorZ - NEW_VOLUME_BELOW,
    zTop: input.floorZ + NEW_VOLUME_ABOVE,
    pointCloud: 'cut',
    panorama: 'blur',
  });
}

/** 置き終えた 2D マスク(名前を持たない)。 */
export function newMask2d(input: { readonly id: string; readonly target: { readonly dataset: string; readonly index: number }; readonly shape: Mask2dShape }): Mask2d {
  return { id: input.id, target: { dataset: input.target.dataset, index: input.target.index }, shape: input.shape };
}

export function addVolume(value: ProjectValue, volume: Volume): ProjectValue {
  return { ...value, volumes: [...value.volumes, volume] };
}

export function addMask2d(value: ProjectValue, mask: Mask2d): ProjectValue {
  return { ...value, masks2d: [...value.masks2d, mask] };
}

/** id のマスク(ボリュームか 2D マスク)を消す。無ければ同じ値。 */
export function removeMask(value: ProjectValue, id: string): ProjectValue {
  if (value.volumes.some((v) => v.id === id)) return { ...value, volumes: value.volumes.filter((v) => v.id !== id) };
  if (value.masks2d.some((m) => m.id === id)) return { ...value, masks2d: value.masks2d.filter((m) => m.id !== id) };
  return value;
}

/** id のボリュームを置き換える(位置を保つ)。無ければ同じ値。 */
export function replaceVolume(value: ProjectValue, next: Volume): ProjectValue {
  const i = value.volumes.findIndex((v) => v.id === next.id);
  if (i < 0) return value;
  const volumes = [...value.volumes];
  volumes[i] = next;
  return { ...value, volumes };
}

export function replaceMask2d(value: ProjectValue, next: Mask2d): ProjectValue {
  const i = value.masks2d.findIndex((m) => m.id === next.id);
  if (i < 0) return value;
  const masks2d = [...value.masks2d];
  masks2d[i] = next;
  return { ...value, masks2d };
}

/** ボリュームの形を置き換える(丸めと下限を当てる)。 */
export function replaceVolumeShape(value: ProjectValue, id: string, shape: VolumeShape): ProjectValue {
  const v = value.volumes.find((x) => x.id === id);
  return v === undefined ? value : replaceVolume(value, finalizeVolume({ ...v, shape }));
}

/** 属性の変更(名前・高さ・処理)。値の検査は呼ぶ側(EditStore)が行う。 */
export type VolumeAttrs = Partial<Pick<Volume, 'name' | 'zBottom' | 'zTop' | 'pointCloud' | 'panorama'>>;

export function setVolumeAttrs(value: ProjectValue, id: string, attrs: VolumeAttrs): ProjectValue {
  const v = value.volumes.find((x) => x.id === id);
  if (v === undefined) return value;
  const merged: Volume = { ...v, ...attrs };
  return replaceVolume(value, attrs.zBottom === undefined && attrs.zTop === undefined ? merged : { ...merged, zBottom: round3(merged.zBottom), zTop: round3(merged.zTop) });
}

/** 多角形にする: 矩形の 4 隅を反時計回りの頂点にする。多角形なら同じ値。 */
export function toPolygon(value: ProjectValue, id: string): ProjectValue {
  const v = value.volumes.find((x) => x.id === id);
  if (v === undefined || v.shape.type !== 'rect') return value;
  const s = v.shape;
  const points = rectPolygon([s.center[0], s.center[1]], s.width, s.depth, s.rotationDeg).map((p): Point2 => [round3(p[0]), round3(p[1])]);
  return replaceVolume(value, { ...v, shape: { type: 'polygon', points } });
}

/** 値の中のマスク(id で引く)。 */
export function findMask(value: ProjectValue, id: string): { readonly kind: 'volume'; readonly mask: Volume } | { readonly kind: 'mask2d'; readonly mask: Mask2d } | null {
  const v = value.volumes.find((x) => x.id === id);
  if (v !== undefined) return { kind: 'volume', mask: v };
  const m = value.masks2d.find((x) => x.id === id);
  return m === undefined ? null : { kind: 'mask2d', mask: m };
}
