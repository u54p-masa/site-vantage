// 知らせの重複の抑止(詳細設計 §5.7)。(対象, 種別)を鍵に 1 件へまとめ、同じ組の失敗では件数だけを更新する。同じ対象が次に成功したら消す。
import { computed, signal } from '@angular/core';
import type { ErrorKind, ResultError } from '../../shared/result.ts';

/** 文言へ差し込む値。パス・保存先の原文は入れない(機能設計 §13.24)。 */
export type NoticeParams = Readonly<Record<string, string | number>>;

export interface Notice {
  readonly target: string;
  readonly kind: string;
  readonly count: number;
  readonly params?: NoticeParams;
}

/** 上端の帯に出す対象の接頭辞(機能設計 §2.10。他は各節の中に出す)。 */
export const APP_TARGET_PREFIX = 'app:';
/** 利用者へ知らせない種別(機能設計 §2.10)。 */
const SILENT_KINDS: readonly string[] = ['aborted', 'busy'];
/** 帯に「再試行」を出す保存先の失敗の種別(機能設計 §13.24)。 */
const RETRY_KINDS: readonly string[] = ['network', 'rateLimited'];

/** 帯のボタン(詳細設計 §14.9.4)。retry は失敗した操作のやり直し、login は保存先の認証(認証の後に待っていた操作が続く)。 */
export type NoticeAction = 'retry' | 'login';

/** オフラインの間は出さずに印へまとめる種別(機能設計 §7.15.6)。 */
export const OFFLINE_FOLDED_KINDS: readonly string[] = ['network', 'offline'];

export class NoticeService {
  readonly notices = signal<readonly Notice[]>([]);
  #offline = false;
  /** 上端の帯に出す知らせ。 */
  readonly appNotices = computed(() => this.notices().filter((n) => n.target.startsWith(APP_TARGET_PREFIX)));
  /** 対象ごとのやり直しの関数(保存先の失敗の知らせに添える。詳細設計 §14.9.4)。 */
  readonly #retries = new Map<string, () => void>();

  /** 知らせる。count を渡さなければ同じ組の件数を 1 足す。同じ対象の別の種別は置き換えない。params は渡したときだけ置き換える。 */
  report(target: string, kind: string, count?: number, params?: NoticeParams): void {
    if (SILENT_KINDS.includes(kind)) return;
    if (this.#offline && OFFLINE_FOLDED_KINDS.includes(kind)) return;
    this.notices.update((list) => {
      const i = list.findIndex((n) => n.target === target && n.kind === kind);
      const extra = params === undefined ? {} : { params };
      if (i < 0) return [...list, { target, kind, count: count ?? 1, ...extra }];
      const next = [...list];
      next[i] = { ...list[i]!, count: count ?? list[i]!.count + 1, ...extra };
      return next;
    });
  }

  /** 選択中のインスタンスのオフラインを写す。オフラインにした通信の失敗の知らせは出さず、今あるものも消す(印へまとめる。詳細設計 §8.10.4)。 */
  setOffline(offline: boolean): void {
    this.#offline = offline;
    if (offline) this.notices.update((list) => (list.some((n) => OFFLINE_FOLDED_KINDS.includes(n.kind)) ? list.filter((n) => !OFFLINE_FOLDED_KINDS.includes(n.kind)) : list));
  }

  /**
   * 保存先の失敗を知らせる(詳細設計 §14.4.3)。対象は app:model3d-* で IVION の知らせとまとめない。aborted は知らせない。
   * retry は同じ操作を同じ引数でもう一度呼ぶ関数で、対象ごとに 1 つ持つ(次の知らせで置き換える。詳細設計 §14.9.4)。
   */
  reportStorage(target: string, error: ResultError, retry?: () => void): void {
    if (!target.startsWith(MODEL3D_TARGET_PREFIX)) throw new Error('保存先の知らせの対象は app:model3d- で始める');
    if (SILENT_KINDS.includes(error.kind)) return;
    if (retry === undefined) this.#retries.delete(target);
    else this.#retries.set(target, retry);
    const params = storageErrorParams(error);
    this.report(target, error.kind, undefined, params ?? undefined);
  }

  /** 帯のボタン。再認証で再開できる失敗は login、通信できない・回数の制限はやり直しの関数があるときだけ retry。 */
  action(n: Pick<Notice, 'target' | 'kind'>): NoticeAction | null {
    if (!n.target.startsWith(MODEL3D_TARGET_PREFIX)) return null;
    if (n.kind === 'reauthResumable') return 'login';
    return RETRY_KINDS.includes(n.kind) && this.#retries.has(n.target) ? 'retry' : null;
  }

  /** 知らせとやり直しの関数を消してから、関数を 1 回呼ぶ。 */
  retry(target: string): void {
    const fn = this.#retries.get(target);
    this.clear(target);
    fn?.();
  }

  /** 対象の知らせを消す。 */
  clear(target: string): void {
    this.#retries.delete(target);
    this.notices.update((list) => (list.some((n) => n.target === target) ? list.filter((n) => n.target !== target) : list));
  }

  /** 接頭辞で消す(サイトを閉じたとき)。 */
  clearPrefix(prefix: string): void {
    for (const target of [...this.#retries.keys()]) if (target.startsWith(prefix)) this.#retries.delete(target);
    this.notices.update((list) => list.filter((n) => !n.target.startsWith(prefix)));
  }

  of(target: string): Notice | null {
    return this.notices().find((n) => n.target === target) ?? null;
  }
}

// ---- 保存先の失敗の文言(機能設計 §13.24) ----

/** 3D モデルの上端の帯の対象の接頭辞。 */
export const MODEL3D_TARGET_PREFIX = `${APP_TARGET_PREFIX}model3d-`;

/** 文言を持つ保存先の種別(StorageErrorKind から aborted を除いた 12)。 */
export const STORAGE_NOTICE_KINDS: readonly ErrorKind[] = ['notFound', 'readOnly', 'forbidden', 'conflict', 'network', 'outcomeUnknown', 'rateLimited', 'noSpace', 'authRequired', 'reauthResumable', 'corrupt', 'storageUnavailable'];

/** 保存先の失敗の文言の鍵。aborted は知らせないので null、他の種別(invalidArgument を含む)は「保存先の処理に失敗した」。 */
export function storageErrorKey(error: Pick<ResultError, 'kind' | 'retryAfterMs'>): string | null {
  if (error.kind === 'aborted' || error.kind === 'busy') return null;
  if (error.kind === 'rateLimited' && error.retryAfterMs !== undefined) return 'model3d.errors.rateLimitedWait';
  return STORAGE_NOTICE_KINDS.includes(error.kind) ? `model3d.errors.${error.kind}` : 'model3d.errors.failed';
}

/** 文言へ差し込む値(待つ時間の秒だけ)。無ければ null。 */
export function storageErrorParams(error: Pick<ResultError, 'kind' | 'retryAfterMs'>): NoticeParams | null {
  return error.kind === 'rateLimited' && error.retryAfterMs !== undefined ? { seconds: Math.ceil(error.retryAfterMs / 1000) } : null;
}

/** 3D モデルの知らせのうち、保存先の失敗でない種別(文言は model3d.notice.*)。後の 4 つは画面の部品が出す(ライブラリの未選択・面の向き・ファイルの選択の拒み)。 */
export const MODEL3D_NOTICE_KINDS: readonly string[] = ['bulkResult', 'saveResult', 'draftRestored', 'conflictRemoved', 'cancelRemoved', 'categoryPartial', 'noTarget', 'noLibraryItem', 'planeFitFailed', 'unsupportedFile', 'fileTooLarge'];

/** 上端の帯の文言の鍵。3D モデルの対象は model3d.notice.* か保存先の失敗の文言、他は notice.<kind>。 */
export function noticeKey(n: Pick<Notice, 'target' | 'kind' | 'params'>): string {
  if (!n.target.startsWith(MODEL3D_TARGET_PREFIX)) return `notice.${n.kind}`;
  if (MODEL3D_NOTICE_KINDS.includes(n.kind)) return `model3d.notice.${n.kind}`;
  const retryAfterMs = typeof n.params?.['seconds'] === 'number' ? n.params['seconds'] * 1000 : undefined;
  return storageErrorKey({ kind: n.kind as ErrorKind, ...(retryAfterMs === undefined ? {} : { retryAfterMs }) }) ?? `model3d.errors.failed`;
}
