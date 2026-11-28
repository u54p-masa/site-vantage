// 上面図の白黒と実物の色の選択(機能設計 §2.34.10・詳細設計 §2.34.5・§4.75.9)。起動をまたいでレンダラの localStorage へ覚える。
// 読めない・書けないときはメモリの値だけで続ける。ProjectStore・EditHistory・書き出しへ渡さない(未保存の印・取り消し・書き出しに関わらない)。
import { signal, type Signal, type WritableSignal } from '@angular/core';

export type TopViewColorMode = 'gray' | 'color';

/** 覚える localStorage のキー。 */
export const TOP_VIEW_COLOR_STORAGE_KEY = 'bundle-editor:top-view-color';

export interface TopViewColorDeps {
  /** 選択を覚える置き場(レンダラの localStorage)。 */
  readonly storage: Pick<Storage, 'getItem' | 'setItem' | 'removeItem'>;
}

export class TopViewColorService {
  readonly #deps: TopViewColorDeps;
  readonly #mode: WritableSignal<TopViewColorMode>;
  /** 今の選択(既定は白黒)。 */
  readonly mode: Signal<TopViewColorMode>;

  constructor(deps: TopViewColorDeps) {
    this.#deps = deps;
    this.#mode = signal(this.#read());
    this.mode = this.#mode.asReadonly();
  }

  /** 白黒と実物の色を入れ替える。 */
  toggle(): void {
    const next: TopViewColorMode = this.#mode() === 'color' ? 'gray' : 'color';
    this.#mode.set(next);
    try {
      if (next === 'color') this.#deps.storage.setItem(TOP_VIEW_COLOR_STORAGE_KEY, 'color');
      else this.#deps.storage.removeItem(TOP_VIEW_COLOR_STORAGE_KEY);
    } catch {
      // 書けなくても今の起動の間は選んだ版で続ける。
    }
  }

  #read(): TopViewColorMode {
    try {
      return this.#deps.storage.getItem(TOP_VIEW_COLOR_STORAGE_KEY) === 'color' ? 'color' : 'gray';
    } catch {
      return 'gray';
    }
  }
}
