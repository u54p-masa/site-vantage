// 値の操作(詳細設計 §2.11・§4.26)。値を書き換えず新しい値を返す。変わらないマスクと source・export は同じ参照のまま渡し、
// オブジェクトのキーの順と知らない項目を保つ(未保存の印は文字列の比較なので、キーの順が変わると中身が同じでも印が立つため)。
// 丸め(座標と高さ 0.001 m、角度 1° / 15°)と下限は確定の時点でここが当てる。ドラッグ中の下書きにも同じ関数を当てる。
import {
  defaultStrengthDeg,
  newMaskPanorama,
  newVolumeProcesses,
  rectPolygon,
  type Mask2d,
  type Mask2dPanorama,
  type Mask2dShape,
  type Point2,
  type ProjectExport,
  type Volume,
  type VolumePanorama,
  type VolumeFreePlane,
  type VolumePlane,
  type VolumePointCloud,
  type VolumeShape,
} from '@bundle-editor/core/geometry';
import { foldDeg } from './edit-look.ts';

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
/** 新しいボリュームの底面・上面の、始めにクリックした点の高さからの差(m。厚み 0.2 m で点の高さの面を中央にする。機能設計 §2.18)。 */
export const NEW_VOLUME_BELOW = 0.1;
export const NEW_VOLUME_ABOVE = 0.1;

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

/**
 * ボリュームの形と高さに丸めと下限を当てる(キーの順と知らない項目を保つ)。shift は回転を 15° に丸める。
 * 面(plane)があれば origin を 0.001 m に、向きを −180〜180 に畳んで 0.001° に丸める(詳細設計 §4.57)。面の無いボリュームには足さない。
 */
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
  const plane = volume.plane;
  if (plane === undefined) return { ...volume, shape: next, zBottom, zTop };
  // 自由の面は origin だけ丸める(軸は単位長さと直交を崩さないよう丸めない。詳細設計 §2.31)。
  const roundedPlane: VolumePlane | VolumeFreePlane =
    plane.headingDeg === undefined
      ? { ...plane, origin: [round3(plane.origin[0]), round3(plane.origin[1]), round3(plane.origin[2])] }
      : { ...plane, origin: [round3(plane.origin[0]), round3(plane.origin[1])], headingDeg: round3(foldDeg(plane.headingDeg)) };
  return { ...volume, plane: roundedPlane, shape: next, zBottom, zTop };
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

/** 「Panoマスク N」の次の既定の名前(名前の無いマスクは一覧の表示と同じ並びの番号で数える。REQ-46)。 */
export function nextMask2dName(masks: readonly Pick<Mask2d, 'name'>[], label: string): string {
  return nextVolumeName(
    masks.map((m, i) => ({ name: m.name ?? `${label} ${i + 1}` })),
    label,
  );
}

/** 2D マスクの名前を変えた値(変わらなければ同じ参照)。 */
export function setMask2dName(value: ProjectValue, id: string, name: string): ProjectValue {
  const m = value.masks2d.find((x) => x.id === id);
  return m === undefined || m.name === name ? value : replaceMask2d(value, { ...m, name });
}

/** 自由の面の入力(§2.31)。 */
export type FreePlaneInput = Pick<VolumeFreePlane, 'origin' | 'u' | 'w'>;

/**
 * 置き終えたボリュームの既定(機能設計 §2.18・§2.29.1・§2.30.2): 水平は高さが点の高さ −0.1 m〜+0.1 m、面(plane)を渡せば垂直で厚みが面の奥 0.1 m〜手前 0.1 m。
 * 処理は固定の既定(パノラマは EXPORT_DEFAULTS の方式・強さと #808080、点群は切り取りで 5 cm・#808080。core の newVolumeProcesses)。向き・方式・強さ・色は省かずに書き、キーの並びは id・name・orientation・plane(垂直・自由だけ)・shape・zBottom・zTop・
 * pointCloud・panorama(詳細設計 §2.22)。
 */
export function newVolume(input: {
  readonly id: string;
  readonly name: string;
  readonly shape: VolumeShape;
  /** 水平の始めにクリックした点の高さ(垂直では使わない)。 */
  readonly floorZ?: number;
  /** 垂直か自由の面。渡せばその向きのボリュームにする。 */
  readonly plane?: Pick<VolumePlane, 'origin' | 'headingDeg'> | FreePlaneInput;
}): Volume {
  const processes = newVolumeProcesses();
  const floorZ = input.plane === undefined ? (input.floorZ ?? 0) : 0;
  const head =
    input.plane === undefined
      ? { id: input.id, name: input.name, orientation: 'horizontal' as const }
      : 'u' in input.plane
        ? { id: input.id, name: input.name, orientation: 'free' as const, plane: { origin: input.plane.origin, u: input.plane.u, w: input.plane.w } }
        : { id: input.id, name: input.name, orientation: 'vertical' as const, plane: { origin: input.plane.origin, headingDeg: input.plane.headingDeg } };
  return finalizeVolume({
    ...head,
    shape: input.shape,
    zBottom: floorZ - NEW_VOLUME_BELOW,
    zTop: floorZ + NEW_VOLUME_ABOVE,
    pointCloud: { ...processes.pointCloud },
    panorama: { ...processes.panorama },
  });
}

/**
 * 垂直のボリュームの厚みの入力を属性の変更にする(詳細設計 §4.59): 手前は zTop、奥は符号を反転した zBottom(0 は −0 にしない)。
 * 厚みの合計の下限で戻す判定は EditStore.setAttrs の高さの検査が持つ。
 */
export function thicknessToAttrs(which: 'front' | 'back', value: number): Pick<VolumeAttrs, 'zBottom' | 'zTop'> {
  return which === 'front' ? { zTop: value } : { zBottom: value === 0 ? 0 : -value };
}

/** 2D マスクのパノラマへの処理の変更(どれか 1 つ以上。無し は持たない)。 */
export type Mask2dPanoramaPatch = Partial<Pick<Mask2dPanorama, 'method' | 'strengthDeg' | 'fillColor'>>;
/** パノラマへの処理の変更(どれか 1 つ以上)。 */
export type PanoramaPatch = Partial<Pick<VolumePanorama, 'method' | 'strengthDeg' | 'fillColor'>>;
/** 点群への処理の変更(どれか 1 つ以上)。 */
export type PointCloudPatch = Partial<Pick<VolumePointCloud, 'method' | 'strengthCm' | 'fillColor'>>;

/**
 * パノラマへの処理を変えた値(機能設計 §2.23)。キーの順と知らない項目を保ち、変わらなければ同じ参照を返す。
 * 方式を変えたとき、強さが前の方式の既定値のままなら新しい方式の既定値に替える(core の defaultStrengthDeg。§2.21.1 と同じ規則)。
 * 色は小文字にそろえる。使わなくなった強さ・色は消さない。
 */
export function patchPanorama(current: VolumePanorama, patch: PanoramaPatch): VolumePanorama {
  let next: VolumePanorama = current;
  const set = (key: keyof PanoramaPatch, value: unknown): void => {
    if (next[key] !== value) next = { ...next, [key]: value };
  };
  if (patch.method !== undefined && patch.method !== current.method) {
    const strength = current.strengthDeg ?? defaultStrengthDeg(current.method);
    set('method', patch.method);
    if (patch.strengthDeg === undefined && strength === defaultStrengthDeg(current.method)) set('strengthDeg', defaultStrengthDeg(patch.method));
  }
  if (patch.strengthDeg !== undefined) set('strengthDeg', patch.strengthDeg);
  if (patch.fillColor !== undefined) set('fillColor', patch.fillColor.toLowerCase());
  return next;
}

/** 点群への処理を変えた値(機能設計 §2.23)。キーの順と知らない項目を保ち、変わらなければ同じ参照を返す。色は小文字にそろえる。 */
export function patchPointCloud(current: VolumePointCloud, patch: PointCloudPatch): VolumePointCloud {
  let next: VolumePointCloud = current;
  const set = (key: keyof PointCloudPatch, value: unknown): void => {
    if (next[key] !== value) next = { ...next, [key]: value };
  };
  if (patch.method !== undefined) set('method', patch.method);
  if (patch.strengthCm !== undefined) set('strengthCm', patch.strengthCm);
  if (patch.fillColor !== undefined) set('fillColor', patch.fillColor.toLowerCase());
  return next;
}

/** 置き終えた 2D マスク。処理は固定の既定(core の newMaskPanorama)。 */
export function newMask2d(input: { readonly id: string; readonly name: string; readonly target: { readonly dataset: string; readonly index: number }; readonly shape: Mask2dShape }): Mask2d {
  return { id: input.id, name: input.name, target: { dataset: input.target.dataset, index: input.target.index }, shape: input.shape, panorama: { ...newMaskPanorama() } };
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

/**
 * 属性の変更(名前・高さ・処理)。処理は変える項目だけを渡し、patchPanorama・patchPointCloud で今の値に重ねる。
 * 値の検査は呼ぶ側(EditStore)が行う。
 */
export interface VolumeAttrs {
  readonly name?: string;
  readonly zBottom?: number;
  readonly zTop?: number;
  readonly panorama?: PanoramaPatch;
  readonly pointCloud?: PointCloudPatch;
}

/** 属性を変えた値。どの項目も変わらなければ同じ値(履歴に入れない)。 */
export function setVolumeAttrs(value: ProjectValue, id: string, attrs: VolumeAttrs): ProjectValue {
  const v = value.volumes.find((x) => x.id === id);
  if (v === undefined) return value;
  const { panorama, pointCloud, ...plain } = attrs;
  const nextPanorama = panorama === undefined ? v.panorama : patchPanorama(v.panorama, panorama);
  const nextPointCloud = pointCloud === undefined ? v.pointCloud : patchPointCloud(v.pointCloud, pointCloud);
  const plainChanged = (Object.keys(plain) as (keyof typeof plain)[]).some((k) => plain[k] !== undefined && plain[k] !== v[k]);
  if (!plainChanged && nextPanorama === v.panorama && nextPointCloud === v.pointCloud) return value;
  const merged: Volume = {
    ...v,
    ...Object.fromEntries(Object.entries(plain).filter(([, x]) => x !== undefined)),
    ...(nextPanorama === v.panorama ? {} : { panorama: nextPanorama }),
    ...(nextPointCloud === v.pointCloud ? {} : { pointCloud: nextPointCloud }),
  };
  return replaceVolume(value, attrs.zBottom === undefined && attrs.zTop === undefined ? merged : { ...merged, zBottom: round3(merged.zBottom), zTop: round3(merged.zTop) });
}

/** 2D マスクのパノラマへの処理を変えた値(規則は patchPanorama)。変わらなければ同じ値(履歴に入れない)。 */
export function setMask2dPanorama(value: ProjectValue, id: string, patch: Mask2dPanoramaPatch): ProjectValue {
  const m = value.masks2d.find((x) => x.id === id);
  if (m === undefined) return value;
  // patch の方式に none は無いので、結果の方式も 2D マスクの方式のまま。
  const panorama = patchPanorama(m.panorama, patch) as Mask2dPanorama;
  return panorama === m.panorama ? value : replaceMask2d(value, { ...m, panorama });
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
