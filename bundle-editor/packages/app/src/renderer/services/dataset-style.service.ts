// データセットのマーカーの色と、番号を出すデータセット(「#」)(詳細設計 §4.36・§2.17・§5.33)。
// 状態は要約ごとに持ち(要約が替われば「#」は全部 OFF、色は覚えた色から解決し直す)、色は serial ごとに localStorage へ覚える。
// 覚えた色は要約が替わった時点でキーを 1 回だけ読み、その要約の間はメモリの写しを正にする。
// 色と「#」は ProjectStore・EditHistory・書き出しへ渡さない(未保存の印・取り消し・書き出しに関わらない)。
import { computed, linkedSignal, type Signal, type WritableSignal } from '@angular/core';
import type { BundleSummary } from '../../shared/summary.ts';
import { colorsKey, normalizeColor, parseStoredColors, resolveDatasetColors, storedColorsText } from './dataset-style.ts';

export interface DatasetStyleDeps {
  readonly summary: Signal<BundleSummary | null>;
  /** 色を覚える置き場(レンダラの localStorage)。 */
  readonly storage: Pick<Storage, 'getItem' | 'setItem' | 'removeItem'>;
}

/** 1 つの要約の間の状態。 */
interface StyleState {
  /** この状態を決めた要約。 */
  readonly summary: BundleSummary | null;
  /** 覚えた色のメモリの写し(フォルダ名 → 色)。 */
  readonly stored: ReadonlyMap<string, string>;
  /** 「#」を ON にしたデータセットの位置。 */
  readonly numbered: ReadonlySet<number>;
}

export class DatasetStyleService {
  readonly #deps: DatasetStyleDeps;
  readonly #state: WritableSignal<StyleState>;
  /** データセットの位置 → 色の表。 */
  readonly colors: Signal<ReadonlyMap<number, string>>;
  /** 「#」を ON にしたデータセットの位置。 */
  readonly numbered: Signal<ReadonlySet<number>>;

  constructor(deps: DatasetStyleDeps) {
    this.#deps = deps;
    // 要約が替わった直後に古い状態を読む窓を作らないよう、effect で消さずに要約から初期の値を作る。
    this.#state = linkedSignal<BundleSummary | null, StyleState>({
      source: deps.summary,
      computation: (summary) => ({ summary, stored: this.#read(summary), numbered: new Set() }),
    });
    this.colors = computed(() => {
      const s = this.#state();
      return s.summary === null ? new Map() : resolveDatasetColors(s.summary.datasets, s.stored);
    });
    this.numbered = computed(() => this.#state().numbered);
  }

  /** データセットの色を選ぶ(正規化できない値は無視する)。 */
  setColor(position: number, color: string): void {
    const c = normalizeColor(color);
    const folder = this.#folderOf(position);
    if (c === null || folder === null) return;
    this.#state.update((s) => ({ ...s, stored: new Map([...s.stored, [folder, c]]) }));
    this.#write(folder, c);
  }

  /** データセットの色を既定に戻す(覚えた項を消す)。 */
  resetColor(position: number): void {
    const folder = this.#folderOf(position);
    if (folder === null) return;
    this.#state.update((s) => {
      const stored = new Map(s.stored);
      stored.delete(folder);
      return { ...s, stored };
    });
    this.#write(folder, null);
  }

  /** 「#」を入れ替える。 */
  toggleNumbers(position: number): void {
    if (this.#state().summary === null) return;
    this.#state.update((s) => {
      const numbered = new Set(s.numbered);
      if (numbered.has(position)) numbered.delete(position);
      else numbered.add(position);
      return { ...s, numbered };
    });
  }

  /** 今の要約のデータセットのフォルダ名(要約が無い・位置が無ければ null)。 */
  #folderOf(position: number): string | null {
    return this.#state().summary?.datasets.find((d) => d.position === position)?.folder ?? null;
  }

  /** 要約の serial のキーを読む(serial が空・読めない・例外は空)。 */
  #read(summary: BundleSummary | null): ReadonlyMap<string, string> {
    const serial = summary?.bundle.serial ?? '';
    if (serial === '') return new Map();
    try {
      return parseStoredColors(this.#deps.storage.getItem(colorsKey(serial)));
    } catch {
      return new Map();
    }
  }

  /** その時点のキーを読み直して 1 項だけ差し替えて書く(color が null なら項を消し、空になればキーごと消す)。 */
  #write(folder: string, color: string | null): void {
    const serial = this.#state().summary?.bundle.serial ?? '';
    if (serial === '') return;
    const key = colorsKey(serial);
    const storage = this.#deps.storage;
    try {
      const stored = parseStoredColors(storage.getItem(key));
      if (color === null) stored.delete(folder);
      else stored.set(folder, color);
      if (stored.size === 0) storage.removeItem(key);
      else storage.setItem(key, storedColorsText(stored));
    } catch {
      // 容量・アクセスの拒否: 選んだ色はメモリの写しでこの要約の間だけ当てる。
    }
  }
}
