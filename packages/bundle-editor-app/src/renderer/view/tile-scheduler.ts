// 段と区画の純粋な判定(詳細設計 §4.23・§5.13)。今の段と、最上段で求める区画。
import { LEVEL_COUNT } from '../../shared/pano-geometry.ts';

export class TileScheduler {
  /** 区画 → 貼った段の最大。 */
  readonly #levels = new Map<number, number>();
  /** 最上段を求めた区画(地点にいる間は捨てない)。 */
  readonly #topRequested = new Set<number>();
  readonly topLevel: number;

  constructor(levelCount = LEVEL_COUNT) {
    this.topLevel = levelCount - 1;
  }

  /** 区画 region に段 level のタイルを貼った。 */
  applied(region: number, level: number): void {
    this.#levels.set(region, Math.max(level, this.#levels.get(region) ?? -1));
  }

  levelOf(region: number): number {
    return this.#levels.get(region) ?? -1;
  }

  /** 今の段: 視野の全区画が段 L 以上のタイルを持つ最大の L(どれかが無ければ −1)。 */
  currentLevel(visible: readonly number[]): number {
    if (visible.length === 0) return -1;
    return Math.min(...visible.map((r) => this.levelOf(r)));
  }

  /** 最上段でまだ求めていない視野の区画を返し、求めた印を付ける。 */
  takeTopRequests(visible: readonly number[]): number[] {
    const out = visible.filter((r) => !this.#topRequested.has(r));
    for (const r of out) this.#topRequested.add(r);
    return out;
  }

  /** 求めたのに届かなかった区画の印を外す(取り消し・失敗)。 */
  forgetTop(regions: readonly number[]): void {
    for (const r of regions) this.#topRequested.delete(r);
  }

  /** 最上段を求めた区画。 */
  topRegions(): ReadonlySet<number> {
    return this.#topRequested;
  }

  /** 別の地点へ移った。 */
  reset(): void {
    this.#levels.clear();
    this.#topRequested.clear();
  }
}
