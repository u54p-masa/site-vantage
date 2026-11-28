// プレートの worker との受け渡し(詳細設計 §16.5.1)。型と形の確かめだけを持ち、1 通の処理は plate-core.ts。
// begin・need・node は §15.7.4 と同じ形(§15.16.1 の決めごと: begin の runId、need の order、どの応答にも generation)。
// どの通知も世代を持ち、worker は今の世代(最後の begin)と違う通知と、形の違う通知を捨てる。応答も世代を持ち、PlateRun は古い世代の応答を捨てる。
import type { AffineMatrix12 } from '../../shared/bridge-api.ts';
import type { ClusterResult, CropInfo, PlaceResult, PlateShape, QuatTuple, Reading, Sighting, Vec3Tuple } from '../../shared/plate-api.ts';
import type { DirectionKind, PlaceRule } from '../../shared/plate-group.ts';
import { DEFAULT_LABEL_LIMITS, type LabelLimits, type LabelMissing, type LabelNeed, type LabelNode, type LabelNodeRef } from '../ai/label-protocol.ts';

/** worker が持つものの上限。heldBytes は点の保持、workBytes は 1 枚のパノラマの奥行きの格子。candidates は使わない(ラベルの形に合わせて持つ)。 */
export type PlateLimits = LabelLimits;
export const DEFAULT_PLATE_LIMITS: PlateLimits = DEFAULT_LABEL_LIMITS;

export type PlateNodeRef = LabelNodeRef;

export interface PlateBegin {
  readonly type: 'begin';
  readonly generation: number;
  /** 実行の ID(ラベルの begin と同じ形のため持つ。作業の置き場は使わない)。 */
  readonly runId: string;
  /** 計算の原点 O(サイト座標。最初のパノラマの位置を 1 m に丸めた点)。 */
  readonly origin: Vec3Tuple;
  /** データセットの ID(10 進の文字列)→ データセット座標からサイト座標への行列 12 項。 */
  readonly matrices: Readonly<Record<string, AffineMatrix12>>;
  readonly limits: PlateLimits;
  /** 実行の対象のパノラマ(飛ばしたものを含む)。読めない記録の nearPanos に使う。 */
  readonly panos: readonly { readonly imageId: number; readonly position: Vec3Tuple }[];
}

/** §15.7.4 の need(パノラマの順番 order で、持っているノードを使ったことにする)。← missing。 */
export type PlateNeed = LabelNeed;
/** §15.7.4 の node(transfer)。 */
export type PlateNode = LabelNode;

/** 選んだグループの場所の規則(選んだ順に並べる。同じ確からしさの候補はこの順で当てる)。 */
export interface PlateGroupRules {
  readonly groupId: string;
  readonly rev: number;
  readonly direction: DirectionKind;
  readonly place: readonly PlaceRule[];
}

/** 写りのうち worker が使うもの。 */
export type PlateSightingInput = Pick<Sighting, 'sightingId' | 'extentRle' | 'angularBox' | 'candidates'>;

export interface PlatePano {
  readonly type: 'platePano';
  readonly generation: number;
  /** need の order と同じ番号。この順番の need で挙げたノードの点を使う。 */
  readonly order: number;
  readonly imageId: number;
  /** パノラマの位置(サイト座標)。 */
  readonly position: Vec3Tuple;
  /** [w, x, y, z]。局所 → サイトの回転。 */
  readonly quaternion: QuatTuple;
  /** 読む距離 r(m)。 */
  readonly radius: number;
  readonly sightings: readonly PlateSightingInput[];
  readonly groups: readonly PlateGroupRules[];
}

export interface PlateCrops {
  readonly type: 'plateCrops';
  readonly generation: number;
  readonly crops: readonly CropInfo[];
}

export interface PlateCluster {
  readonly type: 'cluster';
  readonly generation: number;
  /** まとめる距離(m)。 */
  readonly maxDistance: number;
}

/** まとめ 1 つの読み(clusters で返した写りの番号の列と、読んだ Reading。両方の読み手が失敗した読みを含めてよい)。 */
export interface PlateDecideCluster {
  readonly sightingIds: readonly number[];
  readonly readings: readonly Reading[];
}

export interface PlateDecide {
  readonly type: 'decide';
  readonly generation: number;
  readonly clusters: readonly PlateDecideCluster[];
}

export type PlateRequest = PlateBegin | PlateNeed | PlateNode | PlatePano | PlateCrops | PlateCluster | PlateDecide;

/** 写り 1 つの形と場所の判定。groupId が null なら捨てた(reason に理由)。 */
export interface PlateShapeResult {
  readonly sightingId: number;
  /** サイト座標。 */
  readonly shape: PlateShape;
  readonly place: PlaceResult;
  readonly groupId: string | null;
  readonly reason: 'placeMismatch' | null;
}

export interface PlateShapes {
  readonly type: 'plateShapes';
  readonly generation: number;
  readonly order: number;
  readonly imageId: number;
  readonly shapes: readonly PlateShapeResult[];
  /** worker が持つバイト数(点の保持)。 */
  readonly heldBytes: number;
}

export interface PlateClusters {
  readonly type: 'clusters';
  readonly generation: number;
  /** まとめごとの写りの番号の列(中は良さの高い順)。 */
  readonly clusters: readonly (readonly number[])[];
}

export interface PlateDecided {
  readonly type: 'decided';
  readonly generation: number;
  readonly results: readonly ClusterResult[];
  /** 両方の読み手の失敗だけで尽き、記録にしなかったまとめ(分けた後)の数(§16.12.3 の readFailed)。 */
  readonly readFailed: number;
}

export type PlateFailureReason = 'memory';

export interface PlateFailure {
  readonly type: 'failure';
  readonly generation: number;
  readonly reason: PlateFailureReason;
}

export type PlateMissing = LabelMissing;

export type PlateResponse = PlateMissing | PlateShapes | PlateClusters | PlateDecided | PlateFailure;

/** 応答と、transfer する ArrayBuffer の列。 */
export type PlatePost = (message: PlateResponse, transfer?: Transferable[]) => void;

// ---- 形の確かめ(形の違う通知は捨てる) ----

const isObject = (v: unknown): v is Record<string, unknown> => typeof v === 'object' && v !== null && !Array.isArray(v);
const isNum = (v: unknown): v is number => typeof v === 'number' && Number.isFinite(v);
const isVec3 = (v: unknown): boolean => Array.isArray(v) && v.length === 3 && v.every(isNum);
const isArray = Array.isArray;

function isRle(v: unknown): boolean {
  return isObject(v) && isNum(v['y0']) && isArray(v['rows']) && (v['rows'] as unknown[]).every((r) => isArray(r) && (r as unknown[]).every(isNum));
}

function isSighting(v: unknown): boolean {
  return (
    isObject(v) &&
    isNum(v['sightingId']) &&
    isRle(v['extentRle']) &&
    isObject(v['angularBox']) &&
    isArray(v['candidates']) &&
    (v['candidates'] as unknown[]).every((c) => isObject(c) && typeof c['groupId'] === 'string' && isNum(c['score']))
  );
}

function isGroupRules(v: unknown): boolean {
  return isObject(v) && typeof v['groupId'] === 'string' && isNum(v['rev']) && typeof v['direction'] === 'string' && isArray(v['place']);
}

/** 通知の形を確かめる。種類が無い・キーが欠けた・型の違う通知は null。中身の値(規則の値・Reading の中身)は main と PlateRun が確かめたものを信じる。 */
export function parsePlateRequest(v: unknown): PlateRequest | null {
  if (!isObject(v) || !isNum(v['generation'])) return null;
  switch (v['type']) {
    case 'begin':
      return typeof v['runId'] === 'string' && isVec3(v['origin']) && isObject(v['matrices']) && isObject(v['limits']) && isArray(v['panos']) &&
        (v['panos'] as unknown[]).every((p) => isObject(p) && isNum(p['imageId']) && isVec3(p['position']))
        ? (v as unknown as PlateBegin)
        : null;
    case 'need':
      return isNum(v['order']) && isArray(v['nodes']) && (v['nodes'] as unknown[]).every((n) => isObject(n) && isNum(n['dataset']) && typeof n['name'] === 'string')
        ? (v as unknown as PlateNeed)
        : null;
    case 'node':
      return isNum(v['dataset']) && typeof v['name'] === 'string' && isVec3(v['nodeMin']) && v['positions'] instanceof Float32Array &&
        (v['indices'] === null || v['indices'] instanceof Uint32Array)
        ? (v as unknown as PlateNode)
        : null;
    case 'platePano':
      return isNum(v['order']) && isNum(v['imageId']) && isVec3(v['position']) && isArray(v['quaternion']) && (v['quaternion'] as unknown[]).length === 4 &&
        (v['quaternion'] as unknown[]).every(isNum) && isNum(v['radius']) && isArray(v['sightings']) && (v['sightings'] as unknown[]).every(isSighting) &&
        isArray(v['groups']) && (v['groups'] as unknown[]).every(isGroupRules)
        ? (v as unknown as PlatePano)
        : null;
    case 'plateCrops':
      return isArray(v['crops']) && (v['crops'] as unknown[]).every((c) => isObject(c) && typeof c['cropId'] === 'string' && isNum(c['sightingId']) && isNum(c['quality']) && isObject(c['shape']))
        ? (v as unknown as PlateCrops)
        : null;
    case 'cluster':
      return isNum(v['maxDistance']) ? (v as unknown as PlateCluster) : null;
    case 'decide':
      return isArray(v['clusters']) &&
        (v['clusters'] as unknown[]).every((c) => isObject(c) && isArray(c['sightingIds']) && (c['sightingIds'] as unknown[]).every(isNum) && isArray(c['readings']) &&
          (c['readings'] as unknown[]).every((r) => isObject(r) && typeof r['cropId'] === 'string'))
        ? (v as unknown as PlateDecide)
        : null;
    default:
      return null;
  }
}
