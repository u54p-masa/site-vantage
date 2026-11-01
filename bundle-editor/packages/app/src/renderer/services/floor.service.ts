// フロアセレクタ(詳細設計 §2.23・§4.60・機能設計 §2.7.1)。選択は階名(全階は null)で、使う側には階の位置の配列を渡す。
// 選び方と追従の判定は shared/floors.ts の純関数。選択は要約が替わるたびに既定へ戻し、プロジェクトには書かない。
import { computed, linkedSignal, type Signal, type WritableSignal } from '@angular/core';
import { displayFloor, floorOptions, floorsNamed, followFloor, initialFloor, nearestOnFloor, type FloorOption } from '../../shared/floors.ts';
import type { BundleSummary, SummaryPanorama } from '../../shared/summary.ts';
import type { NavigationService } from './navigation.service.ts';

export interface FloorDeps {
  readonly summary: Signal<BundleSummary | null>;
  readonly nav: Pick<NavigationService, 'mode' | 'current' | 'lastPano' | 'moveTo'>;
}

export class FloorService {
  readonly #deps: FloorDeps;
  /** 選択(階名か、全階の null。階名は空文字がありうるので全階の判定は === null)。階が 1 つ以下ならいつも null。 */
  readonly selected: WritableSignal<string | null>;
  /** 選択肢(階が 2 つ以上のときだけ。先頭が全階)。 */
  readonly options: Signal<readonly FloorOption[]>;
  /** selected の名の階の位置の配列(昇順)か null。要約か selected が替わった時だけ別の配列になる。 */
  readonly selectedFloors: Signal<readonly number[] | null>;
  /** 表示中の階名か null(階の無い bundle)。 */
  readonly displayFloorName: Signal<string | null>;
  /** displayFloorName の名の階の位置の配列か null。配列の同一性が「表示中の階名が変わった」の印になる(§5.46)。 */
  readonly displayFloors: Signal<readonly number[] | null>;

  constructor(deps: FloorDeps) {
    this.#deps = deps;
    this.selected = linkedSignal<BundleSummary | null, string | null>({
      source: deps.summary,
      computation: (summary) => (summary === null ? null : initialFloor(summary.floors, summary.panoramas)),
    });
    this.options = computed(() => {
      const summary = deps.summary();
      return summary === null ? [] : floorOptions(summary.floors, summary.panoramas, deps.nav.mode() === 'pano');
    });
    this.selectedFloors = computed(() => this.#named(this.selected()));
    this.displayFloorName = computed(() => {
      const summary = deps.summary();
      if (summary === null) return null;
      const key = deps.nav.mode() === 'cloud' ? deps.nav.lastPano() : deps.nav.current();
      const point = key === null ? undefined : summary.panoramas.find((p) => p.key === key);
      return displayFloor(this.selected(), point?.floor ?? null, summary.floors);
    });
    this.displayFloors = computed(() => this.#named(this.displayFloorName()));
  }

  #named(name: string | null): readonly number[] | null {
    const summary = this.#deps.summary();
    return summary === null || name === null ? null : floorsNamed(summary.floors, name);
  }

  /**
   * 階名を選ぶ。選べない選択肢(階が 1 つ以下・無い名前・パノラマ表示で移れる地点の無い名前)は無視する。
   * パノラマ表示で名前を選び、今の地点がその名の階に無ければ、その名の階の最も近い移れる地点へ移る(点群表示では移らない)。
   */
  select(name: string | null): void {
    const option = this.options().find((o) => o.name === name);
    if (option === undefined || option.disabled) return;
    this.selected.set(name);
    const summary = this.#deps.summary();
    const nav = this.#deps.nav;
    const key = nav.current();
    const positions = this.selectedFloors();
    if (positions === null || summary === null || nav.mode() !== 'pano' || key === null) return;
    const current = summary.panoramas.find((p) => p.key === key);
    if (current === undefined || (current.floor !== null && positions.includes(current.floor))) return;
    // パノラマ表示で選べる名前(選択肢が灰色でない名前)は移れる地点を持つので、移動先は必ずある。
    nav.moveTo(nearestOnFloor(current.footprint, summary.panoramas, positions)!.key);
  }

  /** 地点の移動のフェードの始めに、移動先の地点の階の名前へ選択を合わせる(選択が全階なら変えない。同じ名の別の建物へ移っても通知しない。§4.60)。 */
  follow(destination: Pick<SummaryPanorama, 'floor'>): void {
    const floor = destination.floor;
    const name = floor === null ? null : (this.#deps.summary()?.floors[floor]?.name ?? null);
    this.selected.set(followFloor(this.selected(), name));
  }
}
