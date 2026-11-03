// 配置の記録 ⇄ 変形(位置・姿勢・スケール)の純関数(詳細設計 §14.1.3、§14.8.1)。
// 移植元は MM cad-scene.service.ts の scaleAttributesOf・withoutBaselineAttributes・スケールの読み(applyPoiTransform)と、cad-scale-text.ts の formatScaleText。
// 属性は SiteVantage の記録の形(名前と値の対の列)で持ち、並びと知らない名前を残す。
import type { Object3D } from 'three';
import type { PlacementAttribute, PlacementInput, Point3, Quaternion4 } from '../../../shared/model3d-api.ts';

/** モデルの外側の変形(サイト座標)。 */
export interface ModelTransform {
  readonly position: Point3;
  readonly quaternion: Quaternion4;
  readonly scale: Point3;
}

/** スケールの属性の名前(MM と同じ綴り)。 */
export const SCALE_ATTRIBUTE_KEYS = ['mmviewScaleX', 'mmviewScaleY', 'mmviewScaleZ'] as const;

/** 基準の属性 `ref*` 10 本の名前(MM と同じ綴り)。 */
export const BASELINE_ATTRIBUTE_KEYS: readonly string[] = ['refLocX', 'refLocY', 'refLocZ', 'refRotX', 'refRotY', 'refRotZ', 'refRotW', 'refScaX', 'refScaY', 'refScaZ'];

/** 名前の属性の値(無ければ undefined。同じ名前が複数あれば先のもの)。 */
export function attributeValue(attributes: readonly PlacementAttribute[], name: string): string | undefined {
  return attributes.find((a) => a.name === name)?.value;
}

/** スケールの文字列の読み(MM と同じ `Number(値 ?? '1') || 1`。欠落・数でない・0 は 1)。 */
export function readScale(text: string | undefined): number {
  return Number(text ?? '1') || 1;
}

/** スケールの属性の書式(MM scaleAttributesOf と同じテンプレート文字列。`1` は `'1'`)。 */
export function scaleAttributesOf(scale: Point3): PlacementAttribute[] {
  return [
    { name: 'mmviewScaleX', value: `${scale.x}` },
    { name: 'mmviewScaleY', value: `${scale.y}` },
    { name: 'mmviewScaleZ', value: `${scale.z}` },
  ];
}

/** 基準の属性 `ref*` 10 本(MM baselineAttributes と同じ書式)。 */
export function baselineAttributesOf(baseline: ModelTransform): PlacementAttribute[] {
  const { position: p, quaternion: q, scale: s } = baseline;
  return [
    { name: 'refLocX', value: `${p.x}` },
    { name: 'refLocY', value: `${p.y}` },
    { name: 'refLocZ', value: `${p.z}` },
    { name: 'refRotX', value: `${q.x}` },
    { name: 'refRotY', value: `${q.y}` },
    { name: 'refRotZ', value: `${q.z}` },
    { name: 'refRotW', value: `${q.w}` },
    { name: 'refScaX', value: `${s.x}` },
    { name: 'refScaY', value: `${s.y}` },
    { name: 'refScaZ', value: `${s.z}` },
  ];
}

/** 属性から基準の `ref*` 10 本を除いた写し(MM withoutBaselineAttributes。複製が基準を引き継がないため)。 */
export function withoutBaselineAttributes(attributes: readonly PlacementAttribute[]): PlacementAttribute[] {
  return attributes.filter((a) => !BASELINE_ATTRIBUTE_KEYS.includes(a.name));
}

/** 記録の変形(位置と姿勢は記録の値、スケールは属性の読み)。 */
export function transformOf(record: Pick<PlacementInput, 'position' | 'quaternion' | 'attributes'>): ModelTransform {
  const [x, y, z] = SCALE_ATTRIBUTE_KEYS.map((k) => readScale(attributeValue(record.attributes, k))) as [number, number, number];
  return {
    position: { x: record.position.x, y: record.position.y, z: record.position.z },
    quaternion: { x: record.quaternion.x, y: record.quaternion.y, z: record.quaternion.z, w: record.quaternion.w },
    scale: { x, y, z },
  };
}

/** 名前の属性を置き換える(あれば同じ位置で値を替え、無ければ末尾へ足す)。他の属性の並びを変えない。 */
export function setAttributes(attributes: readonly PlacementAttribute[], updates: readonly PlacementAttribute[]): PlacementAttribute[] {
  const out = attributes.map((a) => ({ ...a }));
  for (const u of updates) {
    const i = out.findIndex((a) => a.name === u.name);
    if (i >= 0) out[i] = { name: u.name, value: u.value };
    else out.push({ name: u.name, value: u.value });
  }
  return out;
}

/** 変形を記録へ写す(位置・姿勢と、スケールの属性。他の項目と属性はそのまま)。 */
export function withTransform<T extends Pick<PlacementInput, 'position' | 'quaternion' | 'attributes'>>(record: T, t: ModelTransform): T {
  return {
    ...record,
    position: { x: t.position.x, y: t.position.y, z: t.position.z },
    quaternion: { x: t.quaternion.x, y: t.quaternion.y, z: t.quaternion.z, w: t.quaternion.w },
    attributes: setAttributes(record.attributes, scaleAttributesOf(t.scale)),
  };
}

/** three のオブジェクトの変形(位置・クォータニオン・スケールの局所の値)。 */
export function transformFromObject(object: Pick<Object3D, 'position' | 'quaternion' | 'scale'>): ModelTransform {
  const { position: p, quaternion: q, scale: s } = object;
  return { position: { x: p.x, y: p.y, z: p.z }, quaternion: { x: q.x, y: q.y, z: q.z, w: q.w }, scale: { x: s.x, y: s.y, z: s.z } };
}

/** 変形を three のオブジェクトへ当てる。 */
export function applyTransform(object: Pick<Object3D, 'position' | 'quaternion' | 'scale'>, t: ModelTransform): void {
  object.position.set(t.position.x, t.position.y, t.position.z);
  object.quaternion.set(t.quaternion.x, t.quaternion.y, t.quaternion.z, t.quaternion.w);
  object.scale.set(t.scale.x, t.scale.y, t.scale.z);
}

/** スケールの欄の表示(MM formatScaleText)。小数点以下を最大 3 桁に丸め、末尾の 0 を落とし、最低 1 桁は残す。 */
export function formatScaleText(value: number): string {
  const text = value.toFixed(3).replace(/0+$/, '');
  return text.endsWith('.') ? `${text}0` : text;
}
