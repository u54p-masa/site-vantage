// urdf-joints.ts(詳細設計 §14.8.6、機能設計 §13.19.4)。ロボットは実物の urdf-loader で URDF の文字列から作る(Node に無い DOMParser は xmldom)。
import { Group } from 'three';
import URDFLoader from 'urdf-loader';
import type { URDFRobot } from 'urdf-loader/src/URDFClasses.js';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import {
  applyUrdfPose,
  findUrdfRobot,
  parseFiniteInput,
  setUrdfJoint,
  urdfJointFromInput,
  urdfJointFromPercent,
  urdfJointInfos,
  urdfJointPercent,
  urdfJointRow,
  urdfPoseSignature,
  urdfResizePatch,
} from '../../../../src/renderer/view/model3d/urdf-joints.ts';
import { installDomParser } from './model3d-fakes.ts';

/** 固定・回転・直動・従関節(mimic_ の属性で決まる)・URDF の mimic の関節と、寸法の行の当て先を持つロボット。 */
const URDF = `<?xml version="1.0"?>
<robot name="r">
  <link name="base"/>
  <link name="arm"><visual name="arm_v"><geometry><box size="1 1 1"/></geometry></visual></link>
  <link name="slide"/>
  <link name="follow"/>
  <link name="mim"/>
  <link name="load"><visual name="rsze_load"><geometry><box size="1 1 1"/></geometry></visual></link>
  <joint name="fix" type="fixed"><parent link="base"/><child link="load"/></joint>
  <joint name="rot" type="revolute"><parent link="base"/><child link="arm"/><axis xyz="0 0 1"/><limit lower="-1" upper="1"/></joint>
  <joint name="lin" type="prismatic"><parent link="base"/><child link="slide"/><axis xyz="1 0 0"/><limit lower="0" upper="0.5"/></joint>
  <joint name="fol" type="revolute"><parent link="base"/><child link="follow"/><axis xyz="0 0 1"/><limit lower="-3" upper="3"/></joint>
  <joint name="umim" type="revolute"><parent link="base"/><child link="mim"/><axis xyz="0 0 1"/><limit lower="-3" upper="3"/><mimic joint="rot" multiplier="2" offset="0"/></joint>
</robot>`;

let restore: () => void = () => undefined;
beforeAll(() => {
  restore = installDomParser();
});
afterAll(() => restore());

function robot(): URDFRobot {
  return new URDFLoader().parse(URDF);
}

/** 従関節 fol は rot に倍率 0.5・オフセット 0.1 で追従する。 */
const FOLLOW = { mimic_rot_fol: '0.5,0.1' };

describe('urdf-joints', () => {
  it('UT-1390 操作パネルの関節は回転・直動・連続だけで、mimic_ の属性の従関節を除き、範囲は limit のまま', () => {
    const r = robot();
    const infos = urdfJointInfos(r, FOLLOW);
    expect(infos.map((j) => j.name)).toEqual(['rot', 'lin', 'umim']);
    expect(infos[0]).toEqual({ name: 'rot', type: 'revolute', value: 0, lower: -1, upper: 1 });
    expect(infos[1]).toMatchObject({ name: 'lin', type: 'prismatic', lower: 0, upper: 0.5 });
    // 属性が無ければ fol も出る(URDF の mimic は型では除かない)
    expect(urdfJointInfos(r, {}).map((j) => j.name)).toEqual(['rot', 'lin', 'fol', 'umim']);
    // 中身の中のロボットを探す
    const wrap = new Group();
    wrap.add(r);
    expect(findUrdfRobot(wrap)).toBe(r);
    expect(findUrdfRobot(new Group())).toBeNull();
  });

  it('UT-1391 関節を動かすと従関節へ値 × 倍率 + オフセットを入れ、fixed 以外の全関節の JN_ を返す', () => {
    const r = robot();
    const patch = setUrdfJoint(r, FOLLOW, 'rot', 0.4);
    expect(r.joints['rot']!.angle).toBeCloseTo(0.4);
    expect(r.joints['fol']!.angle).toBeCloseTo(0.3);
    // URDF の mimic は urdf-loader が追従させる
    expect(r.joints['umim']!.angle).toBeCloseTo(0.8);
    expect(Object.keys(patch).sort()).toEqual(['JN_fol', 'JN_lin', 'JN_rot', 'JN_umim']);
    expect(Number(patch['JN_rot'])).toBeCloseTo(0.4);
    expect(Number(patch['JN_fol'])).toBeCloseTo(0.3);
    expect(Number(patch['JN_umim'])).toBeCloseTo(0.8);
  });

  it('UT-1392 属性を当てると JN_ を戻し、値の無い関節は初めの値へ戻し、寸法の行の当て先の scale を変える', () => {
    const r = robot();
    const root = new Group();
    root.add(r);
    expect(applyUrdfPose(root, { ...FOLLOW, JN_rot: '0.2', JN_lin: '0.3', JN_fol: '2.5', rszeScaleX_rsze_load: '2', rszeScaleY_rsze_load: '', rszeScaleZ_rsze_load: '0.5' })).toBe(true);
    expect(r.joints['rot']!.angle).toBeCloseTo(0.2);
    expect(r.joints['lin']!.angle).toBeCloseTo(0.3);
    // 従関節の JN_ は読まず、主関節から追従する
    expect(r.joints['fol']!.angle).toBeCloseTo(0.2);
    const load = r.getObjectByName('rsze_load')!;
    expect(load.scale.toArray()).toEqual([2, 1, 0.5]);
    // JN_ が消えた(キャンセルで記録へ戻った)関節は、初めて当てたときの値へ戻る
    applyUrdfPose(root, FOLLOW);
    expect(r.joints['rot']!.angle).toBe(0);
    expect(r.joints['lin']!.angle).toBe(0);
    // 読めない値も初めの値
    setUrdfJoint(r, {}, 'lin', 0.4);
    applyUrdfPose(root, { JN_lin: 'x' });
    expect(r.joints['lin']!.angle).toBe(0);
    // URDF でなければ偽で何もしない
    expect(applyUrdfPose(new Group(), { JN_rot: '1' })).toBe(false);
    // 当て直すかの控えは関節と寸法の属性だけを見る
    expect(urdfPoseSignature({ JN_b: '1', mmviewScaleX: '2', rszeScaleX_a: '3' })).toBe(urdfPoseSignature({ rszeScaleX_a: '3', JN_b: '1' }));
    expect(urdfPoseSignature({ JN_b: '1' })).not.toBe(urdfPoseSignature({ JN_b: '2' }));
  });

  it('UT-1393 寸法の 1 軸の入力は 3 軸の属性を返し、0 と負を受け、行に無い名前と有限でない値は null', () => {
    const attrs = { rszeScaleX_rsze_load: '1', rszeScaleY_rsze_load: '1.5', rszeScaleZ_rsze_load: '2' };
    expect(urdfResizePatch(attrs, 'rsze_load', 'y', 0.8)).toEqual({ rszeScaleX_rsze_load: '1', rszeScaleY_rsze_load: '0.8', rszeScaleZ_rsze_load: '2' });
    expect(urdfResizePatch(attrs, 'rsze_load', 'x', 0)).toMatchObject({ rszeScaleX_rsze_load: '0' });
    expect(urdfResizePatch(attrs, 'rsze_load', 'z', -1)).toMatchObject({ rszeScaleZ_rsze_load: '-1' });
    expect(urdfResizePatch(attrs, 'other', 'x', 1)).toBeNull();
    expect(urdfResizePatch(attrs, 'rsze_load', 'x', Number.NaN)).toBeNull();
    expect(urdfResizePatch(attrs, 'rsze_load', 'x', Number.POSITIVE_INFINITY)).toBeNull();
  });

  it('UT-1394 関節の行は回転を °(0.1)、直動を mm(1)か m(0.01)で出し、スライダーは内部の単位', () => {
    const rot = urdfJointRow({ name: 'rot', type: 'revolute', value: Math.PI / 4, lower: -Math.PI / 2, upper: Math.PI / 2 }, false);
    expect(rot).toMatchObject({ displayValue: 45, displayMin: -90, displayMax: 90, step: 0.1, unit: '°', sliderValue: Math.PI / 4, sliderMin: -Math.PI / 2, sliderMax: Math.PI / 2, sliderStep: 0.01 });
    const mm = urdfJointRow({ name: 'lin', type: 'prismatic', value: 0.1234, lower: 0, upper: 0.5 }, false);
    expect(mm).toMatchObject({ displayValue: 123, displayMin: 0, displayMax: 500, step: 1, unit: 'mm', sliderStep: 0.001 });
    const m = urdfJointRow({ name: 'lin', type: 'prismatic', value: 0.1234, lower: 0, upper: 0.5 }, true);
    expect(m).toMatchObject({ displayValue: 0.12, displayMax: 0.5, step: 0.01, unit: 'm' });
    // スライダーを動かしている間はその値から作る
    expect(urdfJointRow({ name: 'rot', type: 'continuous', value: 0, lower: 0, upper: 0 }, false, Math.PI).displayValue).toBe(180);
    expect(urdfJointPercent(urdfJointRow({ name: 'lin', type: 'prismatic', value: 0.125, lower: 0, upper: 0.5 }, false))).toBe(25);
    expect(urdfJointPercent(urdfJointRow({ name: 'z', type: 'revolute', value: 0, lower: 0, upper: 0 }, false))).toBe(0);
  });

  it('UT-1395 数値欄は範囲を超えたら端へ戻して知らせ、% は 0〜100 へ丸め、空・数でない入力は捨てる', () => {
    const mm = urdfJointRow({ name: 'lin', type: 'prismatic', value: 0, lower: 0, upper: 0.5 }, false);
    expect(urdfJointFromInput(mm, '200')).toEqual({ value: 0.2, notice: null, shown: null });
    expect(urdfJointFromInput(mm, '600')).toEqual({ value: 0.5, notice: 'above', shown: 500 });
    expect(urdfJointFromInput(mm, '-1')).toEqual({ value: 0, notice: 'below', shown: 0 });
    const deg = urdfJointRow({ name: 'rot', type: 'revolute', value: 0, lower: -1, upper: 1 }, false);
    expect(urdfJointFromInput(deg, '30')!.value).toBeCloseTo(Math.PI / 6);
    const m = urdfJointRow({ name: 'lin', type: 'prismatic', value: 0, lower: 0, upper: 0.5 }, true);
    expect(urdfJointFromInput(m, '0.25')!.value).toBe(0.25);
    for (const text of ['', '  ', 'abc', 'Infinity']) expect(urdfJointFromInput(mm, text)).toBeNull();
    expect(urdfJointFromPercent(mm, '50')).toEqual({ value: 0.25, shown: null });
    expect(urdfJointFromPercent(mm, '150')).toEqual({ value: 0.5, shown: 100 });
    expect(urdfJointFromPercent(mm, '-5')).toEqual({ value: 0, shown: 0 });
    const zero = urdfJointRow({ name: 'z', type: 'revolute', value: 0, lower: 0, upper: 0 }, false);
    expect(urdfJointFromPercent(zero, '40')).toEqual({ value: 0, shown: 0 });
    expect(urdfJointFromPercent(mm, 'x')).toBeNull();
    expect(parseFiniteInput(' 12 ')).toBe(12);
  });
});
