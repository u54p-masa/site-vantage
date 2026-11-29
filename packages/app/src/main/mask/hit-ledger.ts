// 数え上げの台帳(詳細設計 §73.12.2。bundle-editor の reader/hit-ledger.ts を移し、地点を imageId にしたもの)。
// (地点の imageId, maskShapeKey) → 当たった / 当たらない / 読めない を、bundle を開いている間持つ。
// ヘルパーを起こし直しても数え終えた分を失わないよう、ヘルパーではなくホスト(MaskServiceHost.ledger)に置く。純粋(Node・Electron に依存しない)。

export type HitResult = 'hit' | 'miss' | 'unreadable';

export interface KeyStatus {
  /** 数えた地点の数(読めない地点を含む)。 */
  readonly done: number;
  /** 数える地点の全数(.nvr を持つ全地点。隠した地点を含む)。 */
  readonly total: number;
  /** 写る地点の imageId(数える地点の順)。 */
  readonly found: readonly number[];
  /** 数えた地点のうち、ヘルパーが読めなかった地点の数(done に含む。当たらないと区別して見せるため)。 */
  readonly unreadable: number;
}

export class HitLedger {
  /** 数える地点の imageId(順に意味がある)。 */
  readonly panos: readonly number[];
  /** 鍵 → 地点 → 結果。 */
  readonly #byKey = new Map<string, Map<number, HitResult>>();

  constructor(panos: readonly number[]) {
    this.panos = panos;
  }

  record(pano: number, key: string, result: HitResult): void {
    let byPano = this.#byKey.get(key);
    if (byPano === undefined) {
      byPano = new Map();
      this.#byKey.set(key, byPano);
    }
    byPano.set(pano, result);
  }

  has(pano: number, key: string): boolean {
    return this.#byKey.get(key)?.has(pano) === true;
  }

  /** 数えていない (地点, 鍵) の組(地点の順、地点の中は渡した鍵の順)。 */
  remaining(keys: Iterable<string>): { readonly pano: number; readonly key: string }[] {
    const list = [...new Set(keys)];
    const out: { pano: number; key: string }[] = [];
    for (const pano of this.panos) for (const key of list) if (!this.has(pano, key)) out.push({ pano, key });
    return out;
  }

  /** 鍵の数えた数・全数・写る地点・読めなかった地点の数。 */
  status(key: string): KeyStatus {
    const byPano = this.#byKey.get(key);
    let done = 0;
    let unreadable = 0;
    const found: number[] = [];
    for (const pano of this.panos) {
      const result = byPano?.get(pano);
      if (result === undefined) continue;
      done++;
      if (result === 'hit') found.push(pano);
      else if (result === 'unreadable') unreadable++;
    }
    return { done, total: this.panos.length, found, unreadable };
  }
}
