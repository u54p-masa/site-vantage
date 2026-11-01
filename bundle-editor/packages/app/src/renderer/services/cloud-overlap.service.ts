// 点群の重なりの整理の ON / OFF と進み具合(機能設計 §2.32.6・詳細設計 §4.73)。起動をまたいでレンダラの localStorage へ覚える(背景色と同じ扱い)。
// 読めない・書けないときはメモリの値だけで続ける。ProjectStore・EditHistory・書き出しへ渡さない。
import { signal } from '@angular/core';

/** 既定は ON。 */
export const OVERLAP_ENABLED_DEFAULT = true;
/** 覚える localStorage のキー。 */
export const OVERLAP_STORAGE_KEY = 'bundle-editor:cloud-overlap';

/** 覚えた文字列を読む(壊れていれば既定)。 */
export function parseStoredOverlap(text: string | null): boolean {
  if (text === null) return OVERLAP_ENABLED_DEFAULT;
  try {
    const o = JSON.parse(text) as { version?: unknown; enabled?: unknown } | null;
    return o !== null && o.version === 1 && typeof o.enabled === 'boolean' ? o.enabled : OVERLAP_ENABLED_DEFAULT;
  } catch {
    return OVERLAP_ENABLED_DEFAULT;
  }
}

export interface CloudOverlapDeps {
  readonly storage: Pick<Storage, 'getItem' | 'setItem'>;
}

export class CloudOverlapService {
  readonly #deps: CloudOverlapDeps;
  /** 重なりの整理を当てるか。 */
  readonly enabled = signal<boolean>(OVERLAP_ENABLED_DEFAULT);
  /** 数えている間の進み具合(数えていなければ null)。 */
  readonly progress = signal<{ readonly done: number; readonly total: number } | null>(null);

  constructor(deps: CloudOverlapDeps) {
    this.#deps = deps;
    try {
      this.enabled.set(parseStoredOverlap(deps.storage.getItem(OVERLAP_STORAGE_KEY)));
    } catch {
      // 読めなければ既定のまま。
    }
  }

  setEnabled(on: boolean): void {
    if (on === this.enabled()) return;
    this.enabled.set(on);
    try {
      this.#deps.storage.setItem(OVERLAP_STORAGE_KEY, JSON.stringify({ version: 1, enabled: on }));
    } catch {
      // 書けなくても今の起動の間は選んだ値で続ける。
    }
  }
}
