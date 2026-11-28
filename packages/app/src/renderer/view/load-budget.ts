// 読み込み途中と保持のバイトの予算(詳細設計 §4.1)。

export const IN_FLIGHT_BUDGET_BYTES = 1024 ** 3;
export const RETAINED_BUDGET_BYTES = 4 * 1024 ** 3;

/** 復号後の 1 点のバイト数(位置 12・色 3)。 */
const DECODED_BYTES_PER_POINT = 15;
/** 保持の 1 点のバイト数(CPU の配列と GPU の写し)。 */
const RETAINED_BYTES_PER_POINT = 30;
/** 階層の木の 1 ノードのバイト数。 */
const TREE_BYTES_PER_NODE = 128;

/** ノードの読み込み途中の見積もり: size + expectedBytes + 点数 × 15。 */
export function nodeLoadBytes(size: number, expectedBytes: number, points: number): number {
  return size + expectedBytes + points * DECODED_BYTES_PER_POINT;
}

/** 階層の塊の読み込み途中の見積もり: size × 2(解析の結果を含む)。 */
export function chunkLoadBytes(size: number): number {
  return size * 2;
}

export function retainedNodeBytes(points: number): number {
  return points * RETAINED_BYTES_PER_POINT;
}

export function retainedTreeBytes(nodes: number): number {
  return nodes * TREE_BYTES_PER_NODE;
}

/** 読み込み途中の予算。要求の前に予約し、取り消し・失敗・破棄・GPU へ載せた時点で返す。 */
export class LoadBudget {
  readonly #limit: number;
  #used = 0;

  constructor(limit: number = IN_FLIGHT_BUDGET_BYTES) {
    this.#limit = limit;
  }

  get used(): number {
    return this.#used;
  }

  /** 予約できたら真。 */
  reserve(bytes: number): boolean {
    if (this.#used + bytes > this.#limit) return false;
    this.#used += bytes;
    return true;
  }

  release(bytes: number): void {
    this.#used = Math.max(0, this.#used - bytes);
  }
}
