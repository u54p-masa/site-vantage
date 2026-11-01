// 点群の準備とノード(詳細設計 §4.21)。準備は octree.bin を作業領域へ解凍し、根の箱・実ノード・色の倍率を返す。
// ノードは「整数 × scale + offset − ノードの箱の最小の角」の float32 と、floor(値 ÷ 倍率) を 255 で頭打ちにした uint8 の RGB。
import { join } from 'node:path';
import { BundleEditorError, ERROR_CODES, decodeNode, type Bundle, type PotreeCloud } from '@bundle-editor/core';
import { nodeBox, type Box3 } from '../shared/node-box.ts';
import { APP_WARNING_CODES, type CloudNodeData, type CloudOverlapMarks, type CloudPrepared } from '../shared/protocol.ts';
import type { Vec3 } from '../shared/pano-geometry.ts';
import { NO_OVERLAP_JUDGE, type OverlapJudge } from './overlap-marks.ts';
import type { WorkDir } from './work-dir.ts';

interface Prepared {
  readonly cloud: PotreeCloud;
  readonly box: Box3;
  readonly colorDivisor: number;
  readonly spacing: number;
}

type JsonRecord = { readonly [key: string]: unknown };
const isRecord = (v: unknown): v is JsonRecord => typeof v === 'object' && v !== null && !Array.isArray(v);
const vec3 = (v: unknown): Vec3 | null =>
  Array.isArray(v) && v.length === 3 && v.every((n) => typeof n === 'number' && Number.isFinite(n)) ? (v as unknown as Vec3) : null;

/** 根の段の点の間隔が無いときの割り(PotreeConverter 2.0 の spacing = 根の箱の最長の辺 ÷ 128。§3.10)。 */
export const SPACING_DIVISOR = 128;

/**
 * metadata.json の boundingBox と色の倍率(rgb の max の最大が 255 以下なら 1、それ以外・無ければ 256)と、
 * 根の段の点の間隔(spacing が正の数でなければ根の箱の最長の辺 ÷ 128)。
 */
export function readCloudExtras(metadataText: string, entry: string): { readonly box: Box3; readonly colorDivisor: number; readonly spacing: number } {
  const json: unknown = JSON.parse(metadataText);
  const bb = isRecord(json) ? json['boundingBox'] : undefined;
  const min = isRecord(bb) ? vec3(bb['min']) : null;
  const max = isRecord(bb) ? vec3(bb['max']) : null;
  if (min === null || max === null) throw new BundleEditorError(ERROR_CODES.POTREE_FORMAT, { entry, reason: 'boundingBox' });
  const attributes = isRecord(json) && Array.isArray(json['attributes']) ? (json['attributes'] as unknown[]) : [];
  const rgb = attributes.find((a) => isRecord(a) && a['name'] === 'rgb');
  const rgbMax = isRecord(rgb) ? vec3(rgb['max']) : null;
  const colorDivisor = rgbMax !== null && Math.max(...rgbMax) <= 255 ? 1 : 256;
  // 箱が読めたので json はオブジェクト。
  const raw = (json as JsonRecord)['spacing'];
  const spacing =
    typeof raw === 'number' && Number.isFinite(raw) && raw > 0 ? raw : Math.max(max[0] - min[0], max[1] - min[1], max[2] - min[2]) / SPACING_DIVISOR;
  return { box: { min, max }, colorDivisor, spacing };
}

export class CloudStore {
  readonly #bundle: Bundle;
  readonly #workDir: WorkDir;
  readonly #warn: (code: string, params: Record<string, unknown>) => void;
  readonly #prepared = new Map<number, Promise<Prepared>>();
  readonly #warned = new Set<number>();

  constructor(bundle: Bundle, workDir: WorkDir, warn: (code: string, params: Record<string, unknown>) => void) {
    this.#bundle = bundle;
    this.#workDir = workDir;
    this.#warn = warn;
  }

  async prepare(dataset: number): Promise<CloudPrepared> {
    const p = await this.#prepare(dataset);
    return {
      box: p.box,
      nodes: p.cloud.nodes.map((n) => ({ name: n.name, points: n.pointCount })),
      colorDivisor: p.colorDivisor,
      spacing: p.spacing,
    };
  }

  /** 重なりの整理の worker へ渡す材料(詳細設計 §4.73)。worker は自分で octree.bin を開く。 */
  async source(dataset: number): Promise<{ readonly box: Box3; readonly metadataText: string; readonly hierarchyBytes: Uint8Array; readonly octreePath: string }> {
    const p = await this.#prepare(dataset);
    return { box: p.box, metadataText: p.cloud.metadataText, hierarchyBytes: p.cloud.hierarchyBytes, octreePath: p.cloud.octreePath };
  }

  async node(dataset: number, name: string, judge: OverlapJudge = NO_OVERLAP_JUDGE): Promise<CloudNodeData> {
    const p = await this.#prepare(dataset);
    try {
      const node = p.cloud.node(name);
      const raw = await p.cloud.readDecompressed(node);
      const decoded = decodeNode(raw, p.cloud.metadata.attributes, node.pointCount, name);
      const box = nodeBox(p.box, name);
      const [sx, sy, sz] = p.cloud.metadata.scale;
      const [ox, oy, oz] = p.cloud.metadata.offset;
      const n = decoded.pointCount;
      const positions = new Float32Array(n * 3);
      const ints = decoded.positions;
      for (let i = 0; i < n; i++) {
        positions[i * 3] = ints[i * 3]! * sx + ox - box.min[0];
        positions[i * 3 + 1] = ints[i * 3 + 1]! * sy + oy - box.min[1];
        positions[i * 3 + 2] = ints[i * 3 + 2]! * sz + oz - box.min[2];
      }
      const colors = new Uint8Array(n * 3);
      if (decoded.colors === null) colors.fill(255);
      else for (let i = 0; i < n * 3; i++) colors[i] = Math.min(255, Math.floor(decoded.colors[i]! / p.colorDivisor));
      const overlapGeneration = judge.generation;
      const overlapMarks = judge.empty ? null : judge.marks(dataset, ints, p.cloud.metadata.scale, p.cloud.metadata.offset);
      return { points: n, positions, colors, overlapGeneration, overlapMarks };
    } catch (error) {
      this.#warnOnce(dataset, error);
      throw error;
    }
  }

  /** 読み込み済みのノードの印を求め直す(§4.73)。消す相手のある格子が無ければ点を読まない。 */
  async overlapMarks(dataset: number, name: string, judge: OverlapJudge): Promise<CloudOverlapMarks> {
    if (judge.empty) return { generation: judge.generation, marks: null };
    const p = await this.#prepare(dataset);
    try {
      const node = p.cloud.node(name);
      const decoded = decodeNode(await p.cloud.readDecompressed(node), p.cloud.metadata.attributes, node.pointCount, name);
      return { generation: judge.generation, marks: judge.marks(dataset, decoded.positions, p.cloud.metadata.scale, p.cloud.metadata.offset) };
    } catch (error) {
      this.#warnOnce(dataset, error);
      throw error;
    }
  }

  #prepare(dataset: number): Promise<Prepared> {
    let p = this.#prepared.get(dataset);
    if (p === undefined) {
      p = this.#open(dataset);
      this.#prepared.set(dataset, p);
      p.catch((error: unknown) => {
        this.#prepared.delete(dataset);
        this.#warnOnce(dataset, error);
      });
    }
    return p;
  }

  async #open(dataset: number): Promise<Prepared> {
    const ds = this.#bundle.datasets[dataset];
    if (ds === undefined || ds.cloud === null) {
      throw new BundleEditorError(ERROR_CODES.INTERNAL, { message: `点群の無いデータセット: ${dataset}` });
    }
    const metadataText = (await this.#bundle.reader.readBuffer(ds.cloud.metadata)).toString('utf8');
    const extras = readCloudExtras(metadataText, ds.cloud.metadata.name);
    const dir = await this.#workDir.get();
    // openCloud が null を返すのは ds.cloud が null のときだけで、それは上で弾いている。
    const cloud = (await this.#bundle.openCloud(ds, dir)) as PotreeCloud;
    return { cloud, box: extras.box, colorDivisor: extras.colorDivisor, spacing: extras.spacing };
  }

  /** 開いた点群の octree.bin の記述子をすべて閉じる(作業領域を消す前に呼ぶ)。準備中のものは済むのを待って閉じ、失敗したものは飛ばす。 */
  async close(): Promise<void> {
    const pending = [...this.#prepared.values()];
    this.#prepared.clear();
    await Promise.all(pending.map((p) => p.then((prepared) => prepared.cloud.close(), () => undefined)));
  }

  /** POTREE 系の失敗だけを、1 データセット 1 回だけ警告にする。 */
  #warnOnce(dataset: number, error: unknown): void {
    if (!(error instanceof BundleEditorError)) return;
    if (error.code !== ERROR_CODES.POTREE_FORMAT && error.code !== ERROR_CODES.POTREE_NODE) return;
    if (this.#warned.has(dataset)) return;
    this.#warned.add(dataset);
    // POTREE 系の失敗は点群を持つデータセットでしか起きない(無いデータセットは #open が INTERNAL で弾く)。
    this.#warn(APP_WARNING_CODES.CLOUD_UNREADABLE, { dataset: this.#bundle.datasets[dataset]!.folder, code: error.code });
  }
}

/** 作業領域の下の点群のフォルダ(試験用)。 */
export function cloudDir(workDir: string, dataset: number): string {
  return join(workDir, `cloud-${dataset}`);
}
