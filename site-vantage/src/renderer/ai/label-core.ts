// ラベルの worker の 1 通の処理と点の保持(詳細設計 §15.7.1・§15.7.4)。worker の入口 label.worker.ts はこれを呼ぶだけ。
// 世代の違う通知は捨てる。上限を超えたら候補は tooBroad、他は memory を返して持つものを全部捨てる。
import type { Vec3Tuple } from '../../shared/ai-api.ts';
import type { AffineMatrix12 } from '../../shared/bridge-api.ts';
import { wrapBitGrid } from '../../shared/bit-grid.ts';
import { EQUIRECT_HEIGHT, EQUIRECT_WIDTH } from '../../shared/pano-geometry.ts';
import { DEPTH_GRID_BYTES } from './depth-grid.ts';
import { Candidates, Tally, firstPass, tallyResult, type HeldPoints } from './label-candidates.ts';
import type { LabelBegin, LabelFailureReason, LabelNeed, LabelNode, LabelNodeRef, LabelPano, LabelPost, LabelRequest } from './label-protocol.ts';
import { CUT_GRID_BYTES, WorkFileError, type WorkFiles } from './work-files.ts';

/** 1 点の保持のバイト数(O からの単精度の位置 12 と元の番号 4)。 */
export const HELD_BYTES_PER_POINT = 16;
/** 1 枚のパノラマの格子と作業のバイト数(奥行きの格子と、受けた和と縁の格子)。 */
export const PANO_WORK_BYTES = DEPTH_GRID_BYTES + CUT_GRID_BYTES * 2;

interface HeldNode extends HeldPoints {
  /** 最後に使ったパノラマの順番(LRU)。 */
  lastUsed: number;
}

interface RunState {
  readonly begin: LabelBegin;
  readonly held: Map<string, HeldNode>;
  heldBytes: number;
  readonly candidates: Candidates;
  /** 済んだパノラマの順番(飛ばしたものは来ない)。 */
  readonly done: number[];
  /** 最後の need の順番。node はこの番号で使ったことにする。 */
  order: number;
  /** 今の作業のバイト数(パノラマの写しと 2 回目の間だけ)。 */
  workBytes: number;
}

class LimitExceeded {
  readonly reason: LabelFailureReason;
  constructor(reason: LabelFailureReason) {
    this.reason = reason;
  }
}

const keyOf = (dataset: number, name: string): string => `${dataset}/${name}`;

export type LabelWorkFiles = Pick<WorkFiles, 'write' | 'read'>;

export class LabelCore {
  readonly #work: LabelWorkFiles;
  readonly #post: LabelPost;
  #generation = -1;
  #state: RunState | null = null;
  #peak = 0;

  constructor(work: LabelWorkFiles, post: LabelPost) {
    this.#work = work;
    this.#post = post;
  }

  /** worker が持つバイト数(保持 + 候補 + 今の作業)。 */
  get heldBytes(): number {
    const s = this.#state;
    return s === null ? 0 : s.heldBytes + s.candidates.bytes + s.workBytes;
  }

  /** 持ったバイト数の最大(試験の読み取りの口 aiRun() の値)。 */
  get peakBytes(): number {
    return this.#peak;
  }

  /** 持っているノードの指し(試験が LRU を見る)。 */
  heldNodes(): LabelNodeRef[] {
    return [...(this.#state?.held.values() ?? [])].map((n) => ({ dataset: n.dataset, name: n.name }));
  }

  /** 持っているノードの点(試験が位置と番号を見る)。 */
  heldNode(dataset: number, name: string): HeldPoints | undefined {
    return this.#state?.held.get(keyOf(dataset, name));
  }

  /** 候補の数。 */
  get candidateCount(): number {
    return this.#state?.candidates.count ?? 0;
  }

  /** 1 通を処理する。呼び手(worker の入口)は 1 通ずつ順に待つ。 */
  async handle(message: LabelRequest): Promise<void> {
    if (message.type === 'begin') {
      this.#generation = message.generation;
      this.#state = { begin: message, held: new Map(), heldBytes: 0, candidates: new Candidates(), done: [], order: -1, workBytes: 0 };
      return;
    }
    const state = this.#state;
    if (message.generation !== this.#generation || state === null) return;
    try {
      switch (message.type) {
        case 'need':
          this.#need(state, message);
          return;
        case 'node':
          this.#node(state, message);
          return;
        case 'pano':
          await this.#pano(state, message);
          return;
        case 'finish':
          await this.#finish(state);
          return;
      }
    } catch (e) {
      if (e instanceof LimitExceeded) return this.#fail(e.reason);
      if (e instanceof WorkFileError) return this.#fail('workFile');
      throw e;
    }
  }

  #fail(reason: LabelFailureReason): void {
    // 持つものを全部捨て、この世代の残りの通知を受けない。
    this.#state = null;
    this.#post({ type: 'failure', generation: this.#generation, reason });
  }

  #notePeak(): void {
    this.#peak = Math.max(this.#peak, this.heldBytes);
  }

  #need(state: RunState, message: LabelNeed): void {
    state.order = message.order;
    const missing: LabelNodeRef[] = [];
    for (const ref of message.nodes) {
      const node = state.held.get(keyOf(ref.dataset, ref.name));
      if (node === undefined) missing.push({ dataset: ref.dataset, name: ref.name });
      else node.lastUsed = message.order;
    }
    this.#post({ type: 'missing', generation: message.generation, order: message.order, nodes: missing });
  }

  #node(state: RunState, message: LabelNode): void {
    const matrix = state.begin.matrices[String(message.dataset)];
    if (matrix === undefined) return;
    const positions = toOrigin(message.positions, message.nodeMin, matrix, state.begin.origin);
    const points = positions.length / 3;
    const indices = message.indices ?? Uint32Array.from({ length: points }, (_, i) => i);
    if (indices.length !== points) return;
    const key = keyOf(message.dataset, message.name);
    const previous = state.held.get(key);
    if (previous !== undefined) state.heldBytes -= previous.indices.length * HELD_BYTES_PER_POINT;
    state.held.set(key, { dataset: message.dataset, name: message.name, positions, indices, lastUsed: state.order });
    state.heldBytes += points * HELD_BYTES_PER_POINT;
    this.#evict(state);
    this.#notePeak();
  }

  /** 上限を超えたら、今のパノラマで使っていないノードを古い順に捨てる。それでも超えれば memory。 */
  #evict(state: RunState): void {
    const limit = state.begin.limits.heldBytes;
    if (state.heldBytes <= limit) return;
    const old = [...state.held.entries()].filter(([, n]) => n.lastUsed < state.order).sort((a, b) => a[1].lastUsed - b[1].lastUsed);
    for (const [key, node] of old) {
      if (state.heldBytes <= limit) break;
      state.held.delete(key);
      state.heldBytes -= node.indices.length * HELD_BYTES_PER_POINT;
    }
    if (state.heldBytes > limit) throw new LimitExceeded('memory');
  }

  async #pano(state: RunState, message: LabelPano): Promise<void> {
    const union = wrapBitGrid(EQUIRECT_WIDTH, EQUIRECT_HEIGHT, message.union);
    const edge = wrapBitGrid(EQUIRECT_WIDTH, EQUIRECT_HEIGHT, message.edge);
    if (union === null || edge === null) throw new RangeError('union and edge must be 4096 x 2048 bit grids');
    if (PANO_WORK_BYTES > state.begin.limits.workBytes) throw new LimitExceeded('memory');
    state.workBytes = PANO_WORK_BYTES;
    this.#notePeak();
    const o = state.begin.origin;
    const position = [message.position[0] - o[0], message.position[1] - o[1], message.position[2] - o[2]] as const;
    const nodes = [...state.held.values()].filter((n) => n.lastUsed === message.order);
    const { grid, counts } = firstPass(nodes, { position, quaternion: message.quaternion, radius: message.radius, union, edge }, state.candidates);
    this.#notePeak();
    if (state.candidates.count > state.begin.limits.candidates) throw new LimitExceeded('tooBroad');
    await this.#work.write(state.begin.runId, message.order, {
      header: { imageId: message.imageId, position, quaternion: message.quaternion, radius: message.radius },
      union,
      edge,
      near: grid.near,
      unknown: grid.unknown,
    });
    state.workBytes = 0;
    state.done.push(message.order);
    this.#post({ type: 'panoDone', generation: message.generation, order: message.order, counts, candidates: state.candidates.count, heldBytes: this.heldBytes });
  }

  async #finish(state: RunState): Promise<void> {
    const tallyBytes = Tally.bytesFor(state.candidates.count);
    if (tallyBytes > state.begin.limits.workBytes) throw new LimitExceeded('memory');
    // 2 回目は候補だけを使うので、点の保持を先に捨てる。
    state.held.clear();
    state.heldBytes = 0;
    state.workBytes = tallyBytes;
    const tally = new Tally(state.candidates);
    this.#notePeak();
    if (state.candidates.count > 0) {
      for (const order of state.done) {
        const pano = await this.#work.read(state.begin.runId, order);
        tally.addPano({ position: pano.header.position, quaternion: pano.header.quaternion, radius: pano.header.radius, union: pano.union, edge: pano.edge, cells: pano });
      }
    }
    const result = tallyResult(state.candidates, tally, state.begin.ratio, state.begin.origin);
    this.#state = null;
    const transfer = result.points.flatMap((d) => d.nodes.map((n) => n.indices.buffer as ArrayBuffer));
    this.#post({ type: 'result', generation: this.#generation, points: result.points, pointCount: result.pointCount, bounds: result.bounds }, transfer);
  }
}

/** ノードの点を、行列 S を倍精度で当てて O からの単精度の位置にする。 */
export function toOrigin(local: Float32Array, nodeMin: Vec3Tuple, m: AffineMatrix12, origin: Vec3Tuple): Float32Array {
  const n = Math.floor(local.length / 3);
  const out = new Float32Array(n * 3);
  for (let i = 0; i < n; i++) {
    const x = nodeMin[0] + local[i * 3]!;
    const y = nodeMin[1] + local[i * 3 + 1]!;
    const z = nodeMin[2] + local[i * 3 + 2]!;
    out[i * 3] = m[0] * x + m[1] * y + m[2] * z + m[3] - origin[0];
    out[i * 3 + 1] = m[4] * x + m[5] * y + m[6] * z + m[7] - origin[1];
    out[i * 3 + 2] = m[8] * x + m[9] * y + m[10] * z + m[11] - origin[2];
  }
  return out;
}
