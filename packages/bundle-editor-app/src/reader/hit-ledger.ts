// 当たりの控え(詳細設計 §2.12・§4.28)。(地点の鍵, volumeShapeKey) → 当たった / 当たらない / 読めない を、読み取りプロセスが替わるまで持つ。
// ヘルパーを起こし直しても数え終えた分を失わないよう、ヘルパーではなく読み取りプロセスに置く。純粋(Node・Electron に依存しない)。

export type HitResult = 'hit' | 'miss' | 'unreadable';

export interface KeyStatus {
  /** 数えた地点の数(読めない地点を含む)。 */
  readonly done: number;
  /** 数える地点の全数(nvr を持つ全地点。hidden を含む)。 */
  readonly total: number;
  /** 写る地点の鍵(数える地点の順)。 */
  readonly found: readonly string[];
}

export class HitLedger {
  /** 数える地点の鍵(順に意味がある)。 */
  readonly panos: readonly string[];
  /** 鍵 → 地点 → 結果。 */
  readonly #byKey = new Map<string, Map<string, HitResult>>();

  constructor(panos: readonly string[]) {
    this.panos = panos;
  }

  record(pano: string, key: string, result: HitResult): void {
    let byPano = this.#byKey.get(key);
    if (byPano === undefined) {
      byPano = new Map();
      this.#byKey.set(key, byPano);
    }
    byPano.set(pano, result);
  }

  has(pano: string, key: string): boolean {
    return this.#byKey.get(key)?.has(pano) === true;
  }

  /** 数えていない (地点, 鍵) の組(地点の順、地点の中は渡した鍵の順)。 */
  remaining(keys: Iterable<string>): { readonly pano: string; readonly key: string }[] {
    const list = [...new Set(keys)];
    const out: { pano: string; key: string }[] = [];
    for (const pano of this.panos) for (const key of list) if (!this.has(pano, key)) out.push({ pano, key });
    return out;
  }

  /** 鍵の数えた数・全数・写る地点。 */
  status(key: string): KeyStatus {
    const byPano = this.#byKey.get(key);
    let done = 0;
    const found: string[] = [];
    for (const pano of this.panos) {
      const result = byPano?.get(pano);
      if (result === undefined) continue;
      done++;
      if (result === 'hit') found.push(pano);
    }
    return { done, total: this.panos.length, found };
  }
}
