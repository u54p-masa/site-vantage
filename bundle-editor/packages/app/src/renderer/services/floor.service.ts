// フロアセレクタ(詳細設計 §4.22・機能設計 §2.7.1)。選択(floors の位置か、全階の null)・選択肢・2D 地図の表示中の階。
// 選び方と追従の判定は shared/floors.ts の純関数。選択は要約が替わるたびに既定へ戻し、プロジェクトには書かない。
import { computed, linkedSignal, type Signal, type WritableSignal } from '@angular/core';
import { displayFloor, floorOptions, followFloor, initialFloor, nearestOnFloor, type FloorOption } from '../../shared/floors.ts';
import type { BundleSummary, SummaryPanorama } from '../../shared/summary.ts';
import type { NavigationService } from './navigation.service.ts';

export interface FloorDeps {
  readonly summary: Signal<BundleSummary | null>;
  readonly nav: Pick<NavigationService, 'mode' | 'current' | 'lastPano' | 'moveTo'>;
}

export class FloorService {
  readonly #deps: FloorDeps;
  /** 選択(floors の位置か、全階の null)。階が 1 つ以下ならいつも null。 */
  readonly selected: WritableSignal<number | null>;
  /** 選択肢(階が 2 つ以上のときだけ。先頭が全階)。 */
  readonly options: Signal<readonly FloorOption[]>;
  /** 2D 地図の表示中の階。 */
  readonly displayFloor: Signal<number | null>;

  constructor(deps: FloorDeps) {
    this.#deps = deps;
    this.selected = linkedSignal<BundleSummary | null, number | null>({
      source: deps.summary,
      computation: (summary) => (summary === null ? null : initialFloor(summary.floors.length, summary.panoramas)),
    });
    this.options = computed(() => {
      const summary = deps.summary();
      return summary === null ? [] : floorOptions(summary.floors.length, summary.panoramas, deps.nav.mode() === 'pano');
    });
    this.displayFloor = computed(() => {
      const summary = deps.summary();
      if (summary === null) return null;
      const key = deps.nav.mode() === 'cloud' ? deps.nav.lastPano() : deps.nav.current();
      const point = key === null ? undefined : summary.panoramas.find((p) => p.key === key);
      return displayFloor(this.selected(), point?.floor ?? null, summary.floors.length);
    });
  }

  /**
   * 階を選ぶ。選べない選択肢(階が 1 つ以下・範囲の外・パノラマ表示で移れる地点の無い階)は無視する。
   * パノラマ表示で 1 つの階を選び、今の地点の階と違えば、その階の最も近い移れる地点へ移る(点群表示では移らない)。
   */
  select(floor: number | null): void {
    const option = this.options().find((o) => o.floor === floor);
    if (option === undefined || option.disabled) return;
    this.selected.set(floor);
    const summary = this.#deps.summary();
    const nav = this.#deps.nav;
    const key = nav.current();
    if (floor === null || summary === null || nav.mode() !== 'pano' || key === null) return;
    const current = summary.panoramas.find((p) => p.key === key);
    if (current === undefined || current.floor === floor) return;
    // パノラマ表示で選べる階(選択肢が灰色でない階)は移れる地点を持つので、移動先は必ずある。
    nav.moveTo(nearestOnFloor(current.footprint, summary.panoramas, floor)!.key);
  }

  /** 地点の移動のフェードの始めに、移動先の地点の階へ選択を合わせる(選択が全階なら変えない。§5.12)。 */
  follow(destination: Pick<SummaryPanorama, 'floor'>): void {
    this.selected.set(followFloor(this.selected(), destination.floor));
  }
}
