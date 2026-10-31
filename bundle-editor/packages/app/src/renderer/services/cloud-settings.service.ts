// 点群の表示の設定(機能設計 §2.10・詳細設計 §4.22)。点の大きさ(固定 / アダプティブの別と固定の px)・上限。起動ごとに既定へ戻す(保存しない)。
import { signal } from '@angular/core';

/** 点の大きさの別(固定 = 画面の px、アダプティブ = 点の間隔を画面へ投影した px)。 */
export const POINT_SIZE_MODES = ['fixed', 'adaptive'] as const;
export type PointSizeMode = (typeof POINT_SIZE_MODES)[number];
export const POINT_SIZE_MODE_DEFAULT: PointSizeMode = 'fixed';
export const POINT_SIZE_OPTIONS = [1, 2, 3, 4, 5] as const;
export const POINT_SIZE_DEFAULT = 2;
/** 表示点数の上限の選び口(既定は IVION の Balanced の 800 万点。機能設計 §4.11)。 */
export const BUDGET_OPTIONS = [2_000_000, 4_000_000, 8_000_000, 16_000_000, 24_000_000, 40_000_000, 60_000_000, 100_000_000] as const;
export const BUDGET_DEFAULT = 8_000_000;

/** 上限の選び口の表示: 1 億の倍数は億の単位(1 億点)、ほかは万の単位を桁区切りで(1,600 万点)。 */
export function budgetLabel(budget: number): { readonly key: 'cloud.budgetOption' | 'cloud.budgetOptionOku'; readonly count: string } {
  return budget % 100_000_000 === 0
    ? { key: 'cloud.budgetOptionOku', count: (budget / 100_000_000).toLocaleString('ja-JP') }
    : { key: 'cloud.budgetOption', count: (budget / 10_000).toLocaleString('ja-JP') };
}

/** GPU のメモリが足りないときに下げる先: 今の値より小さい選び口のうち最も大きいもの(無ければ null。機能設計 §4.11)。 */
export function lowerBudget(budget: number): number | null {
  let next: number | null = null;
  for (const b of BUDGET_OPTIONS) if (b < budget && (next === null || b > next)) next = b;
  return next;
}

export class CloudSettings {
  readonly pointSizeModes = POINT_SIZE_MODES;
  readonly pointSizeOptions = POINT_SIZE_OPTIONS;
  /** 点の大きさの別。 */
  readonly sizeMode = signal<PointSizeMode>(POINT_SIZE_MODE_DEFAULT);
  readonly budgetOptions = BUDGET_OPTIONS;
  /** 固定の px。 */
  readonly pointSize = signal<number>(POINT_SIZE_DEFAULT);
  readonly budget = signal<number>(BUDGET_DEFAULT);
  /** 描いている点数。 */
  readonly drawn = signal(0);
  /** 読み込み中のノード数。 */
  readonly loading = signal(0);
  /** 準備の済んだデータセット数 / 全数。 */
  readonly prepared = signal<{ done: number; total: number } | null>(null);
  /** GPU のメモリが足りないので下げた上限(null は知らせ無し)。 */
  readonly gpuLowered = signal<number | null>(null);
  /** 点群を描けない理由(文言)。 */
  readonly unavailable = signal<string | null>(null);

  setSizeMode(mode: string): void {
    if ((POINT_SIZE_MODES as readonly string[]).includes(mode)) this.sizeMode.set(mode as PointSizeMode);
  }

  setPointSize(size: number): void {
    if ((POINT_SIZE_OPTIONS as readonly number[]).includes(size)) this.pointSize.set(size);
  }

  setBudget(budget: number): void {
    if (!(BUDGET_OPTIONS as readonly number[]).includes(budget)) return;
    this.budget.set(budget);
    this.gpuLowered.set(null);
  }

  /** GPU のメモリが足りない: 上限を 1 段下げて知らせを出す。下げられなければ何もせず false。 */
  lowerForGpu(): boolean {
    const next = lowerBudget(this.budget());
    if (next === null) return false;
    this.budget.set(next);
    this.gpuLowered.set(next);
    return true;
  }
}
