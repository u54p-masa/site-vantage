// POI の表示の木の入切とグループの折り畳みの signal、サイトの切り替えへの追従、保存と知らせ(詳細設計 §33.4、機能設計 §33.5・§33.6)。
// 木の組み立てと判定は poi-tree.ts の純関数。印の絞り込みは shownPredicate を PoiService.setShown へ渡して行う(app.config.ts)。
import { computed, signal } from '@angular/core';
import type { PoiView } from '../../shared/bridge-api.ts';
import { EMPTY_POI_FILTER, findPoiFilter, findPoiFilterCollapsed, type PoiFilterPatch, type PoiFilterState } from '../../shared/poi-filter.ts';
import { APP_TARGET_PREFIX, type NoticeService } from './notice.service.ts';
import type { PoiService } from './poi.service.ts';
import { buildPoiTree, checkOf, poiShownPredicate, shownCount, toggleKeys, type CheckState, type PoiTreeGroup, type PoiTreeLabels } from './poi-tree.ts';
import type { SettingsService } from './settings.service.ts';

/** 上端の帯の対象と種別。 */
export const NOTICE_POI_FILTER = `${APP_TARGET_PREFIX}poiFilter`;
export const NOTICE_POI_FILTER_SAVE_FAILED = 'poiFilterSaveFailed';

/** 開いているサイトの識別。 */
export interface PoiFilterSiteKey {
  readonly instanceId: string;
  readonly siteId: number;
}

export interface PoiFilterServiceDeps {
  readonly settings: Pick<SettingsService, 'settings' | 'patch'>;
  readonly notices: Pick<NoticeService, 'report' | 'clear'>;
  readonly poi: Pick<PoiService, 'list'>;
  /** アプリの言語(signal を読む)。 */
  language(): string;
  /** 辞書の文字(signal を読む)。 */
  labels(): PoiTreeLabels;
}

export class PoiFilterService {
  readonly #deps: PoiFilterServiceDeps;
  readonly #site = signal<PoiFilterSiteKey | null>(null);
  readonly state = signal<PoiFilterState>(EMPTY_POI_FILTER);
  /** 折り畳んでいるグループの key(昇順)。既定は空(全部開いている)。入切とは別に持ち、入切を変えない。 */
  readonly collapsed = signal<readonly string[]>([]);
  readonly tree = computed<readonly PoiTreeGroup[]>(() => {
    const list = this.#deps.poi.list();
    return list === null ? [] : buildPoiTree(list, this.#deps.language(), this.#deps.labels());
  });
  readonly allKeys = computed(() => this.tree().flatMap((g) => g.types.map((t) => t.key)));
  readonly allCheck = computed<CheckState>(() => checkOf(this.allKeys(), this.state()));
  readonly total = computed(() => this.#deps.poi.list()?.pois.length ?? 0);
  readonly shown = computed(() => shownCount(this.tree(), this.state()));
  /** 印を出すかの判定(一覧が無い間は出さない)。 */
  readonly shownPredicate = computed<(poi: PoiView) => boolean>(() => {
    const list = this.#deps.poi.list();
    return list === null ? () => false : poiShownPredicate(list, this.state());
  });

  constructor(deps: PoiFilterServiceDeps) {
    this.#deps = deps;
  }

  /** 開いているサイトが変わった(null は閉じた)。組が変わった時だけ、保存した入切(無ければ全部外れ)に替える。 */
  follow(key: PoiFilterSiteKey | null): void {
    const cur = this.#site();
    if (cur === key || (cur !== null && key !== null && cur.instanceId === key.instanceId && cur.siteId === key.siteId)) return;
    this.#site.set(key);
    const rows = this.#deps.settings.settings().poiFilters;
    this.state.set((key === null ? null : findPoiFilter(rows, key.instanceId, key.siteId)) ?? EMPTY_POI_FILTER);
    this.collapsed.set(key === null ? [] : findPoiFilterCollapsed(rows, key.instanceId, key.siteId));
  }

  isCollapsed(group: PoiTreeGroup): boolean {
    return this.collapsed().includes(group.key);
  }

  /** グループを開く / 畳む。入切は変えず、入切と同じ行に保存する。サイトが無ければ何もしない。 */
  toggleCollapsed(group: PoiTreeGroup): void {
    if (this.#site() === null) return;
    const cur = this.collapsed();
    this.collapsed.set(cur.includes(group.key) ? cur.filter((k) => k !== group.key) : [...cur, group.key].sort());
    this.#save();
  }

  /** 全部のグループを畳む / 開く(見出しの「すべて折り畳む」「すべて展開」)。入切は変えない。サイトが無ければ何もしない。 */
  setAllCollapsed(collapse: boolean): void {
    if (this.#site() === null) return;
    const next = collapse ? this.tree().map((g) => g.key).sort() : [];
    const cur = this.collapsed();
    if (next.length === cur.length && next.every((k, i) => k === cur[i])) return;
    this.collapsed.set(next);
    this.#save();
  }

  /** 「全て選択」: 全部の種類(「種類なし」を含む)を入れる。すでに全部入っていれば何もしない。 */
  selectAll(): void {
    if (this.allCheck() === 'on') return;
    this.#toggle(this.allKeys());
  }

  /** 「全て非選択」: 全部外す。すでに全部外れていれば何もしない。 */
  selectNone(): void {
    if (this.#site() === null || this.allCheck() === 'off') return;
    this.state.set(EMPTY_POI_FILTER);
    this.#save();
  }

  checkOfGroup(group: PoiTreeGroup): CheckState {
    return checkOf(
      group.types.map((t) => t.key),
      this.state(),
    );
  }

  isOn(key: string): boolean {
    return checkOf([key], this.state()) === 'on';
  }

  toggleType(key: string): void {
    this.#toggle([key]);
  }

  toggleGroup(group: PoiTreeGroup): void {
    this.#toggle(group.types.map((t) => t.key));
  }

  toggleAll(): void {
    this.#toggle(this.allKeys());
  }

  #toggle(keys: readonly string[]): void {
    if (this.#site() === null || keys.length === 0) return;
    this.state.set(toggleKeys(this.state(), keys));
    this.#save();
  }

  #save(): void {
    const site = this.#site();
    if (site === null) return;
    const collapsed = this.collapsed();
    const poiFilter: PoiFilterPatch = { instanceId: site.instanceId, siteId: site.siteId, state: this.state(), ...(collapsed.length > 0 ? { collapsed } : {}) };
    void this.#deps.settings.patch({ poiFilter }).then(
      (saved) => {
        if (saved) this.#deps.notices.clear(NOTICE_POI_FILTER);
        else this.#deps.notices.report(NOTICE_POI_FILTER, NOTICE_POI_FILTER_SAVE_FAILED);
      },
      () => this.#deps.notices.report(NOTICE_POI_FILTER, NOTICE_POI_FILTER_SAVE_FAILED),
    );
  }
}
