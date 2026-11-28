// 可動モデル(URDF)の関節と寸法(詳細設計 §14.8.6、機能設計 §13.19.4)。Angular を知らない純関数。
// MM `cad/cad-scene.service.ts` の関節と寸法の処理(移植元どおりの系統。MM model3d-cad 詳細設計 §4.21.5・§4.21.6)と、
// `cad/cad-model-panel-base.ts` の関節の行の換算(`jointRows`・`jointPercent`・`onJointInput`・`onJointPercentInput`)を写す。
// 保存で書く値の正は記録の属性(`JN_<関節>`・`rszeScaleX/Y/Z_<名前>`)で、層のロボットはそれを当てた姿勢を持つ。
import type { Object3D } from 'three';
// 型だけを読む(パッケージの入口の型は拡張子の無い相対の参照で、試験の nodenext の解決では辿れない)。
import type { URDFRobot } from 'urdf-loader/src/URDFClasses.js';
import { type UrdfPoiAttributes, isUrdfMimicFollower, urdfMimicFollowers, urdfResizableRows } from './urdf-attributes.ts';

/** 操作パネルに出す関節の種類。 */
export type UrdfJointType = 'revolute' | 'prismatic' | 'continuous';

/** 関節 1 件の定義と今の値(内部の単位: 回転は rad、直動は m)。 */
export interface UrdfJointInfo {
  readonly name: string;
  readonly type: UrdfJointType;
  readonly value: number;
  readonly lower: number;
  readonly upper: number;
}

/** 関節の行(表示の単位へ換算した値)。数値欄は表示の単位、スライダーは内部の単位。 */
export interface UrdfJointRow {
  readonly info: UrdfJointInfo;
  readonly displayValue: number;
  readonly displayMin: number;
  readonly displayMax: number;
  /** 数値欄の刻み(mm 1 / m 0.01 / ° 0.1)。 */
  readonly step: number;
  readonly unit: 'mm' | 'm' | '°';
  readonly sliderValue: number;
  readonly sliderMin: number;
  readonly sliderMax: number;
  /** スライダーの刻み(回転 0.01 rad・直動 0.001 m)。 */
  readonly sliderStep: number;
}

/** 範囲外の知らせ(上限を超えた・下限を下回った)。 */
export type UrdfJointNotice = 'above' | 'below';

export type Axis = 'x' | 'y' | 'z';

const RAD_TO_DEG = 180 / Math.PI;
const JOINT_TYPES: readonly string[] = ['revolute', 'prismatic', 'continuous'];
const JOINT_PREFIX = 'JN_';
const RESIZE_PREFIXES = ['rszeScaleX_', 'rszeScaleY_', 'rszeScaleZ_'] as const;

/** ロボットごとの、初めて当てたときの関節の値(属性に値が無い関節を戻す先)。 */
const initialAngles = new WeakMap<URDFRobot, ReadonlyMap<string, number>>();

/** 属性の配列を名前 → 値の表にする。 */
export function attributeMap(attributes: readonly { readonly name: string; readonly value: string }[]): Record<string, string> {
  return Object.fromEntries(attributes.map((a) => [a.name, a.value]));
}

/** 関節の値と寸法の属性だけを、名前の順に並べた控え(当て直すかの判定に使う)。 */
export function urdfPoseSignature(attributes: UrdfPoiAttributes): string {
  return Object.keys(attributes)
    .filter((k) => k.startsWith(JOINT_PREFIX) || RESIZE_PREFIXES.some((p) => k.startsWith(p)))
    .sort()
    .map((k) => `${k}=${attributes[k] ?? ''}`)
    .join('\n');
}

/** 中身を辿って URDF のロボットを探す(無ければ null)。 */
export function findUrdfRobot(root: Object3D): URDFRobot | null {
  let found: URDFRobot | null = null;
  root.traverse((node) => {
    if (found === null && (node as Partial<URDFRobot>).isURDFRobot === true) found = node as URDFRobot;
  });
  return found;
}

/** 操作パネルに出す関節(MM `selectedUrdfJoints` の移植元どおりの系統)。`mimic_` の属性で従関節とされるものを除き、範囲は limit のまま。 */
export function urdfJointInfos(robot: URDFRobot, attributes: UrdfPoiAttributes): UrdfJointInfo[] {
  const joints: UrdfJointInfo[] = [];
  for (const [name, joint] of Object.entries(robot.joints)) {
    if (!JOINT_TYPES.includes(joint.jointType) || isUrdfMimicFollower(attributes, name)) continue;
    joints.push({ name, type: joint.jointType as UrdfJointType, value: joint.angle, lower: joint.limit.lower, upper: joint.limit.upper });
  }
  return joints;
}

/** 関節へ値を入れ、従関節へ「値 × 倍率 + オフセット」を入れる(MM `applyUrdfJointValue`)。従関節の従関節へは辿らない。 */
function applyJoint(robot: URDFRobot, attributes: UrdfPoiAttributes, name: string, value: number): void {
  robot.setJointValue(name, value);
  for (const follower of urdfMimicFollowers(attributes, name)) robot.setJointValue(follower.joint, value * follower.multiplier + follower.offset);
}

/** fixed 以外の全関節(従関節と URDF の mimic の関節を含む)の今の値を `JN_` の属性にする(MM `collectUrdfJointAttributes`)。 */
function jointAttributes(robot: URDFRobot): Record<string, string> {
  const out: Record<string, string> = {};
  for (const [name, joint] of Object.entries(robot.joints)) if (joint.jointType !== 'fixed') out[`${JOINT_PREFIX}${name}`] = `${joint.angle}`;
  return out;
}

/** 関節を動かし、確定で写す `JN_` の属性を返す。 */
export function setUrdfJoint(robot: URDFRobot, attributes: UrdfPoiAttributes, name: string, value: number): Record<string, string> {
  rememberInitialAngles(robot);
  applyJoint(robot, attributes, name, value);
  return jointAttributes(robot);
}

function rememberInitialAngles(robot: URDFRobot): ReadonlyMap<string, number> {
  let angles = initialAngles.get(robot);
  if (angles === undefined) {
    angles = new Map(Object.entries(robot.joints).map(([name, joint]) => [name, joint.angle]));
    initialAngles.set(robot, angles);
  }
  return angles;
}

/**
 * 属性の値を層の中身へ当てる(MM `restoreUrdfJointValues`・`setupResizableMeshes`)。URDF でなければ偽。
 * fixed でも従関節でもない関節へ `JN_` の有限の値を入れ(従関節は主関節から追従)、値の無い関節は初めて当てたときの値へ戻す。
 * 寸法の行ごとに、名前を含む最初のオブジェクト(起点を含む traverse の順)の scale を行の値にする。
 */
export function applyUrdfPose(root: Object3D, attributes: UrdfPoiAttributes): boolean {
  const robot = findUrdfRobot(root);
  if (robot === null) return false;
  const initial = rememberInitialAngles(robot);
  for (const [name, joint] of Object.entries(robot.joints)) {
    if (joint.jointType === 'fixed' || isUrdfMimicFollower(attributes, name)) continue;
    const value = parseFloat(attributes[`${JOINT_PREFIX}${name}`] ?? '');
    applyJoint(robot, attributes, name, Number.isFinite(value) ? value : (initial.get(name) ?? joint.angle));
  }
  for (const row of urdfResizableRows(attributes)) findFirstObjectNameIncluding(root, row.name)?.scale.set(row.x, row.y, row.z);
  return true;
}

/** 寸法の行の 1 軸を変えた属性(3 軸とも書く。MM `collectResizableMeshAttributes`)。行に無い名前と有限でない値は null(0 と負は受ける)。 */
export function urdfResizePatch(attributes: UrdfPoiAttributes, name: string, axis: Axis, value: number): Record<string, string> | null {
  const row = urdfResizableRows(attributes).find((r) => r.name === name);
  if (row === undefined || !Number.isFinite(value)) return null;
  const next = { ...row, [axis]: value };
  return { [`rszeScaleX_${name}`]: `${next.x}`, [`rszeScaleY_${name}`]: `${next.y}`, [`rszeScaleZ_${name}`]: `${next.z}` };
}

/** 関節の行(MM `jointRows`)。回転は °(小数 1 桁)、直動は mm(整数)か `meta_valuesInMeter` のモデルは m(小数 2 桁)。 */
export function urdfJointRow(info: UrdfJointInfo, inMeters: boolean, sliderValue: number = info.value): UrdfJointRow {
  const slider = { sliderValue, sliderMin: info.lower, sliderMax: info.upper, sliderStep: info.type === 'prismatic' ? 0.001 : 0.01 };
  if (info.type === 'prismatic') {
    return inMeters
      ? { info, displayValue: roundTo(sliderValue, 2), displayMin: roundTo(info.lower, 2), displayMax: roundTo(info.upper, 2), step: 0.01, unit: 'm', ...slider }
      : { info, displayValue: roundTo(sliderValue * 1000, 0), displayMin: roundTo(info.lower * 1000, 0), displayMax: roundTo(info.upper * 1000, 0), step: 1, unit: 'mm', ...slider };
  }
  return { info, displayValue: roundTo(sliderValue * RAD_TO_DEG, 1), displayMin: roundTo(info.lower * RAD_TO_DEG, 1), displayMax: roundTo(info.upper * RAD_TO_DEG, 1), step: 0.1, unit: '°', ...slider };
}

/** 範囲の中の位置の %(0〜100、小数 1 桁。MM `jointPercent`)。範囲が 0〜0 なら 0。 */
export function urdfJointPercent(row: UrdfJointRow): number {
  const range = row.info.upper - row.info.lower;
  return range === 0 ? 0 : roundTo(((row.sliderValue - row.info.lower) / range) * 100, 1);
}

/**
 * 実単位の数値欄の入力(MM `onJointInput`)。内部の単位へ換算して範囲と比べ、超えた側の端へ戻して知らせる。
 * 空・数でない入力は null。shown は数値欄へ書き戻す値(端へ戻したときだけ、表示の上下限)。
 */
export function urdfJointFromInput(row: UrdfJointRow, text: string): { readonly value: number; readonly notice: UrdfJointNotice | null; readonly shown: number | null } | null {
  const display = parseFiniteInput(text);
  if (display === null) return null;
  let value = row.info.type !== 'prismatic' ? display / RAD_TO_DEG : row.unit === 'm' ? display : display / 1000;
  if (value > row.info.upper) {
    value = row.info.upper;
    return { value, notice: 'above', shown: row.displayMax };
  }
  if (value < row.info.lower) {
    value = row.info.lower;
    return { value, notice: 'below', shown: row.displayMin };
  }
  return { value, notice: null, shown: null };
}

/** % の数値欄の入力(MM `onJointPercentInput`)。0〜100 へ丸めて範囲の中の位置へ換算する。shown は丸めた・範囲が 0〜0 のときに書き戻す値。 */
export function urdfJointFromPercent(row: UrdfJointRow, text: string): { readonly value: number; readonly shown: number | null } | null {
  const percent = parseFiniteInput(text);
  if (percent === null) return null;
  const range = row.info.upper - row.info.lower;
  const clamped = Math.min(Math.max(percent, 0), 100);
  const value = row.info.lower + (range * clamped) / 100;
  return { value, shown: clamped !== percent || range === 0 ? (range === 0 ? 0 : clamped) : null };
}

/** 数値欄・スライダーの入力の読み(MM `parseFiniteInput`)。前後の空白を除いて空と、有限にならない文字列は null。 */
export function parseFiniteInput(text: string): number | null {
  const trimmed = text.trim();
  if (trimmed === '') return null;
  const value = Number(trimmed);
  return Number.isFinite(value) ? value : null;
}

function roundTo(value: number, decimals: number): number {
  return parseFloat(value.toFixed(decimals));
}

/** 起点を含む traverse の順で、名前に part を含む最初のオブジェクト(MM `findFirstObjectNameIncluding`)。 */
function findFirstObjectNameIncluding(root: Object3D, part: string): Object3D | null {
  let found: Object3D | null = null;
  root.traverse((child) => {
    if (found === null && child.name.includes(part)) found = child;
  });
  return found;
}
