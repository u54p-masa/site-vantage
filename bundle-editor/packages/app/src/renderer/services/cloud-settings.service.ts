// 点群の表示の設定(機能設計 §2.10)。起動ごとに既定へ戻す(保存しない)。
import { signal } from '@angular/core';

export const POINT_SIZE_OPTIONS = [1, 2, 3, 4, 5] as const;
export const POINT_SIZE_DEFAULT = 2;
export const BUDGET_OPTIONS = [500_000, 1_000_000, 2_000_000, 3_000_000, 5_000_000] as const;
export const BUDGET_DEFAULT = 1_000_000;

export class CloudSettings {
  readonly pointSizeOptions = POINT_SIZE_OPTIONS;
  readonly budgetOptions = BUDGET_OPTIONS;
  readonly pointSize = signal<number>(POINT_SIZE_DEFAULT);
  readonly budget = signal<number>(BUDGET_DEFAULT);
  /** 描いている点数。 */
  readonly drawn = signal(0);
  /** 読み込み中のノード数。 */
  readonly loading = signal(0);
  /** 準備の済んだデータセット数 / 全数。 */
  readonly prepared = signal<{ done: number; total: number } | null>(null);
  /** 点群を描けない理由(文言)。 */
  readonly unavailable = signal<string | null>(null);

  setPointSize(size: number): void {
    if ((POINT_SIZE_OPTIONS as readonly number[]).includes(size)) this.pointSize.set(size);
  }

  setBudget(budget: number): void {
    if ((BUDGET_OPTIONS as readonly number[]).includes(budget)) this.budget.set(budget);
  }
}
