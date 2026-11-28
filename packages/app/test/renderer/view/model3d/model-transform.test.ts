// model-transform.ts(詳細設計 §14.1.3)。記録 ⇄ 変形の往復と、移植元(MM scaleAttributesOf・withoutBaselineAttributes・スケールの読み・formatScaleText)と同じ読み書き。
import { Group } from 'three';
import { describe, expect, it } from 'vitest';
import type { PlacementInput } from '../../../../src/shared/model3d-api.ts';
import {
  BASELINE_ATTRIBUTE_KEYS,
  applyTransform,
  baselineAttributesOf,
  formatScaleText,
  readScale,
  scaleAttributesOf,
  transformFromObject,
  transformOf,
  withTransform,
  withoutBaselineAttributes,
} from '../../../../src/renderer/view/model3d/model-transform.ts';

const RECORD: PlacementInput = {
  title: 't',
  description: 'd',
  position: { x: 1.25, y: -2000.5, z: 3e5 },
  quaternion: { x: 0, y: 0, z: Math.SQRT1_2, w: Math.SQRT1_2 },
  attributes: [
    { name: 'RvcPoiModel', value: 'a.glb' },
    { name: 'mmviewScaleX', value: '2' },
    { name: 'rszeScaleX_door', value: '1.5' },
    { name: 'rszeScaleY_door', value: '0.5' },
    { name: 'refLocX', value: '1' },
    { name: 'refRotW', value: '1' },
    { name: 'refScaZ', value: '1' },
    { name: 'mmviewScaleY', value: '0.5' },
    { name: 'unknownName', value: 'keep me' },
    { name: 'mmviewScaleZ', value: '1e-3' },
  ],
  held: { poiType: 7 },
};

describe('model-transform', () => {
  it('UT-1490 記録 ⇄ 変形の往復で値と属性が変わらない', () => {
    // 1. 位置・クォータニオン・スケールが往復で同じ(three のオブジェクトを通しても同じ)。
    const t = transformOf(RECORD);
    expect(t).toEqual({ position: RECORD.position, quaternion: RECORD.quaternion, scale: { x: 2, y: 0.5, z: 0.001 } });
    const outer = new Group();
    applyTransform(outer, t);
    const back = withTransform(RECORD, transformFromObject(outer));
    expect(transformOf(back)).toEqual(t);
    expect(back.position).toEqual(RECORD.position);
    expect(back.quaternion).toEqual(RECORD.quaternion);
    // スケールの属性は MM と同じテンプレート文字列で、同じ位置に書く。他の属性(rszeScale*・基準・知らない名前)は並びごと残る。
    expect(back.attributes.map((a) => a.name)).toEqual(RECORD.attributes.map((a) => a.name));
    expect(back.attributes.find((a) => a.name === 'mmviewScaleZ')!.value).toBe('0.001');
    expect(back.attributes.filter((a) => !a.name.startsWith('mmviewScale'))).toEqual(RECORD.attributes.filter((a) => !a.name.startsWith('mmviewScale')));
    expect(back.held).toBe(RECORD.held);
    expect(back.title).toBe('t');
    expect(scaleAttributesOf({ x: 1, y: 1.5, z: 1e-7 })).toEqual([
      { name: 'mmviewScaleX', value: '1' },
      { name: 'mmviewScaleY', value: '1.5' },
      { name: 'mmviewScaleZ', value: '1e-7' },
    ]);
    // スケールの属性が無い記録は 1 で読み、書くと末尾へ足す。
    const bare = { ...RECORD, attributes: [{ name: 'x', value: 'y' }] };
    expect(transformOf(bare).scale).toEqual({ x: 1, y: 1, z: 1 });
    expect(withTransform(bare, transformOf(bare)).attributes.map((a) => a.name)).toEqual(['x', 'mmviewScaleX', 'mmviewScaleY', 'mmviewScaleZ']);

    // 2. 基準の属性は withoutBaselineAttributes の規則どおり外れ、使わない属性は残る。
    expect(BASELINE_ATTRIBUTE_KEYS).toEqual(['refLocX', 'refLocY', 'refLocZ', 'refRotX', 'refRotY', 'refRotZ', 'refRotW', 'refScaX', 'refScaY', 'refScaZ']);
    const stripped = withoutBaselineAttributes(RECORD.attributes);
    expect(stripped.map((a) => a.name)).toEqual(['RvcPoiModel', 'mmviewScaleX', 'rszeScaleX_door', 'rszeScaleY_door', 'mmviewScaleY', 'unknownName', 'mmviewScaleZ']);
    expect(withoutBaselineAttributes(baselineAttributesOf(t))).toEqual([]);
    expect(baselineAttributesOf(t).map((a) => [a.name, a.value])).toEqual([
      ['refLocX', '1.25'],
      ['refLocY', '-2000.5'],
      ['refLocZ', '300000'],
      ['refRotX', '0'],
      ['refRotY', '0'],
      ['refRotZ', `${Math.SQRT1_2}`],
      ['refRotW', `${Math.SQRT1_2}`],
      ['refScaX', '2'],
      ['refScaY', '0.5'],
      ['refScaZ', '0.001'],
    ]);

    // 3. スケールの文字列の読みが移植元(`Number(値 ?? '1') || 1`)と同じ。
    for (const [text, value] of [
      ['1', 1],
      ['1.0', 1],
      ['1e-3', 0.001],
      ['', 1],
      ['abc', 1],
      ['0', 1],
      [undefined, 1],
      [' 2 ', 2],
      ['-3', -3],
    ] as const) {
      expect(readScale(text), String(text)).toBe(Number(text ?? '1') || 1);
      expect(readScale(text), String(text)).toBe(value);
    }
    // スケールの欄の表示(MM formatScaleText と同じ)。
    expect([1, 0.5, 1.25, 1.23456, 0, 1000].map(formatScaleText)).toEqual(['1.0', '0.5', '1.25', '1.235', '0.0', '1000.0']);
  });
});
