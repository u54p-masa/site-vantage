// 点群表示と 2D 地図の背景色(機能設計 §2.13.4・詳細設計 §2.29・§4.69)。起動をまたいでレンダラの localStorage へ覚える。
// 読めない・書けないときはメモリの値だけで続ける。ProjectStore・EditHistory・書き出しへ渡さない(未保存の印・取り消し・書き出しに関わらない)。
import { signal, type Signal, type WritableSignal } from '@angular/core';
import { normalizeColor } from './dataset-style.ts';
import { BACKGROUND_DEFAULTS, BACKGROUND_STORAGE_KEY, CLOUD_BACKGROUND_DEFAULT, MAP_BACKGROUND_DEFAULT, parseStoredBackgrounds, storedBackgroundsText } from './view-background.ts';

export interface ViewBackgroundDeps {
  /** 色を覚える置き場(レンダラの localStorage)。 */
  readonly storage: Pick<Storage, 'getItem' | 'setItem' | 'removeItem'>;
}

export class ViewBackgroundService {
  readonly #deps: ViewBackgroundDeps;
  readonly #cloud: WritableSignal<string>;
  readonly #map: WritableSignal<string>;
  /** 点群表示の背景色(`#rrggbb`)。 */
  readonly cloud: Signal<string>;
  /** 2D 地図の背景色(`#rrggbb`)。 */
  readonly map: Signal<string>;

  constructor(deps: ViewBackgroundDeps) {
    this.#deps = deps;
    const stored = this.#read();
    this.#cloud = signal(stored.cloud);
    this.#map = signal(stored.map);
    this.cloud = this.#cloud.asReadonly();
    this.map = this.#map.asReadonly();
  }

  /** 点群表示の背景色を選ぶ(null は既定に戻す。正規化できない値は無視する)。 */
  setCloud(color: string | null): void {
    this.#set(this.#cloud, color, CLOUD_BACKGROUND_DEFAULT);
  }

  /** 2D 地図の背景色を選ぶ(null は既定に戻す。正規化できない値は無視する)。 */
  setMap(color: string | null): void {
    this.#set(this.#map, color, MAP_BACKGROUND_DEFAULT);
  }

  #set(target: WritableSignal<string>, color: string | null, defaultColor: string): void {
    const next = color === null ? defaultColor : normalizeColor(color);
    if (next === null || next === target()) return;
    target.set(next);
    this.#write();
  }

  #read(): typeof BACKGROUND_DEFAULTS {
    try {
      return parseStoredBackgrounds(this.#deps.storage.getItem(BACKGROUND_STORAGE_KEY));
    } catch {
      return BACKGROUND_DEFAULTS;
    }
  }

  #write(): void {
    try {
      const text = storedBackgroundsText({ cloud: this.#cloud(), map: this.#map() });
      if (text === null) this.#deps.storage.removeItem(BACKGROUND_STORAGE_KEY);
      else this.#deps.storage.setItem(BACKGROUND_STORAGE_KEY, text);
    } catch {
      // 書けなくても今の起動の間は選んだ色で続ける。
    }
  }
}
