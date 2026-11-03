// 知らせの重複の抑止(詳細設計 §5.7)。(対象, 種別)を鍵に 1 件へまとめ、同じ組の失敗では件数だけを更新する。同じ対象が次に成功したら消す。
import { computed, signal } from '@angular/core';

export interface Notice {
  readonly target: string;
  readonly kind: string;
  readonly count: number;
}

/** 上端の帯に出す対象の接頭辞(機能設計 §2.10。他は各節の中に出す)。 */
export const APP_TARGET_PREFIX = 'app:';
/** 利用者へ知らせない種別(機能設計 §2.10)。 */
const SILENT_KINDS: readonly string[] = ['aborted', 'busy'];

export class NoticeService {
  readonly notices = signal<readonly Notice[]>([]);
  /** 上端の帯に出す知らせ。 */
  readonly appNotices = computed(() => this.notices().filter((n) => n.target.startsWith(APP_TARGET_PREFIX)));

  /** 知らせる。count を渡さなければ同じ組の件数を 1 足す。同じ対象の別の種別は置き換えない。 */
  report(target: string, kind: string, count?: number): void {
    if (SILENT_KINDS.includes(kind)) return;
    this.notices.update((list) => {
      const i = list.findIndex((n) => n.target === target && n.kind === kind);
      if (i < 0) return [...list, { target, kind, count: count ?? 1 }];
      const next = [...list];
      next[i] = { target, kind, count: count ?? list[i]!.count + 1 };
      return next;
    });
  }

  /** 対象の知らせを消す。 */
  clear(target: string): void {
    this.notices.update((list) => (list.some((n) => n.target === target) ? list.filter((n) => n.target !== target) : list));
  }

  /** 接頭辞で消す(サイトを閉じたとき)。 */
  clearPrefix(prefix: string): void {
    this.notices.update((list) => list.filter((n) => !n.target.startsWith(prefix)));
  }

  of(target: string): Notice | null {
    return this.notices().find((n) => n.target === target) ?? null;
  }
}
