// 右パネル「スペースクリア」の区画(機能設計 §62.3、詳細設計 §62.10)。移植元 MM `pc-hide-volume/pc-hide-volume-panel.html`・`.scss`(と共有の `right-panel/poi-list-panel.scss`)と、
// `app.html` の右パネルの見出し(題・名前の絞り込み欄)。上から 見出し・コマンドバー・一覧・埋め込みの操作パネル(セッションがあり埋め込みの姿のとき。分割ハンドル付き。§62.21.3)を置く。
// 見た目は MM の同じ class の CSS の値を写す。押せないボタンは aria-disabled で淡く描き、押下はハンドラの先頭で捨てる(MM と同じ)。
// 一覧の状態は HideVolumeService が持ち、この部品はチェック・名前の絞り込み・並べ替え・埋め込みの高さのドラッグの暫定値だけを持つ(右パネルは区画を隠すだけで部品を作り直さない)。
import { ChangeDetectionStrategy, Component, DestroyRef, ElementRef, computed, inject, signal } from '@angular/core';
import type { HideVolume } from '../../shared/hide-volume.ts';
import { HideVolumeService } from '../services/hide-volume.service.ts';
import { I18nService } from '../services/i18n.service.ts';
import { SettingsService } from '../services/settings.service.ts';
import { HideVolumeOpsPanel } from './hide-volume-ops-panel.ts';
import { HIDE_EMBED_SPLIT, HIDE_SORT_ICONS, HIDE_SORT_LABEL_KEYS, HIDE_VOLUME_ICONS, NEXT_TITLE_SORT, checkedHideIds, resolveHideEmbedHeight, toggleChecked, visibleHideVolumes, type TitleSort } from './hide-volume-ui.ts';

@Component({
  selector: 'sv-hide-volume-panel',
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [HideVolumeOpsPanel],
  template: `
    <!-- 見出し(MM app.html の .right-panel-header: 題と名前の文字列絞込の欄) -->
    <div class="panel-head hv-head" data-testid="hide-volume-panel-head">
      <span class="head-title">{{ i18n.t('rightToolbar.section.hideVolume') }}</span>
      <div class="head-search-wrap">
        <input type="text" class="head-search" data-testid="hide-volume-search" [placeholder]="i18n.t('hideVolume.panel.nameFilterPlaceholder')" [value]="query()" (input)="query.set($any($event.target).value)" />
        @if (query()) {
          <button type="button" class="head-search-clear" data-testid="hide-volume-search-clear" [title]="i18n.t('model3d.panel.clearSearch')" [attr.aria-label]="i18n.t('model3d.panel.clearSearch')" (click)="query.set('')">
            <svg class="icon" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" aria-hidden="true">@for (d of icons.close; track $index) {<path [attr.d]="d" />}</svg>
          </button>
        }
      </div>
    </div>
    <div class="pc-hide-panel">
      <!-- コマンドバー(MM .command-bar): 選択(全選択・選択解除)と並べ方(並べ替え)は左寄せ、まとめての操作・削除・追加は右寄せ -->
      <div class="command-bar">
        <button type="button" class="cmd-btn cmd-select-all" data-testid="hide-volume-select-all" [title]="i18n.t('hideVolume.command.selectAll')" [attr.aria-label]="i18n.t('hideVolume.command.selectAll')" (click)="selectAll()">
          <svg class="icon" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" aria-hidden="true">@for (d of icons.selectAll; track $index) {<path [attr.d]="d" />}</svg>
        </button>
        <button type="button" class="cmd-btn cmd-clear-selection" data-testid="hide-volume-clear-selection" [title]="i18n.t('hideVolume.command.clearSelection')" [attr.aria-label]="i18n.t('hideVolume.command.clearSelection')" (click)="checked.set(empty)">
          <svg class="icon" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" aria-hidden="true">@for (d of icons.clearSelection; track $index) {<path [attr.d]="d" />}</svg>
        </button>
        <span class="group-gap"></span>
        <button type="button" class="cmd-btn cmd-sort" data-testid="hide-volume-sort" [class.title-sort-active]="sort() !== 'default'" [attr.data-sort]="sort()" [title]="i18n.t(sortLabelKey())" [attr.aria-label]="i18n.t(sortLabelKey())" (click)="sort.set(nextSort[sort()])">
          <svg class="icon" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" aria-hidden="true">@for (d of icons[sortIcons[sort()]]; track $index) {<path [attr.d]="d" />}</svg>
        </button>

        <span class="spacer"></span>

        <button type="button" class="cmd-btn cmd-hide" data-testid="hide-volume-hide-selected" [title]="i18n.t('hideVolume.command.hideSelected')" [attr.aria-label]="i18n.t('hideVolume.command.hideSelected')" [attr.aria-disabled]="noneChecked() || null" (click)="bulk(true)">
          <svg class="icon" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" aria-hidden="true">@for (d of icons.hideOn; track $index) {<path [attr.d]="d" />}</svg>
        </button>
        <button type="button" class="cmd-btn cmd-unhide" data-testid="hide-volume-unhide-selected" [title]="i18n.t('hideVolume.command.unhideSelected')" [attr.aria-label]="i18n.t('hideVolume.command.unhideSelected')" [attr.aria-disabled]="noneChecked() || null" (click)="bulk(false)">
          <svg class="icon" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" aria-hidden="true">@for (d of icons.hideOff; track $index) {<path [attr.d]="d" />}</svg>
        </button>

        <!-- 塗る範囲(底面だけ / 全面)のトグル。いつも押せる(§62.24.8) -->
        <span class="group-gap"></span>
        <button type="button" class="cmd-btn cmd-fill" data-testid="hide-volume-fill" [class.fill-all-active]="fillAll()" [attr.aria-pressed]="fillAll()" [title]="i18n.t('hideVolume.command.fillAllFaces')" [attr.aria-label]="i18n.t('hideVolume.command.fillAllFaces')" (click)="toggleFill()">
          <svg class="icon" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" aria-hidden="true">@for (d of icons.fillAll; track $index) {<path [attr.d]="d" />}</svg>
        </button>

        <!-- まとめての削除は一覧に行があるときだけ出し、選んだ行がありセッションが無いときだけ押せる -->
        @if (hide.volumes().length > 0) {
          <span class="group-gap"></span>
          <button type="button" class="cmd-btn cmd-delete" data-testid="hide-volume-delete-selected" [title]="i18n.t('hideVolume.command.deleteSelected')" [attr.aria-label]="i18n.t('hideVolume.command.deleteSelected')" [attr.aria-disabled]="noneChecked() || hide.editing() || null" (click)="bulkDelete()">
            <svg class="icon" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" aria-hidden="true">@for (d of icons.trash; track $index) {<path [attr.d]="d" />}</svg>
          </button>
        }

        <!-- 追加(MM と同じ: 置く前のセッションを始め、次に点群をクリックした点を中心に矩形を置く。§62.10) -->
        <span class="group-gap"></span>
        <button type="button" class="cmd-btn cmd-add" data-testid="hide-volume-add" [title]="i18n.t('hideVolume.command.add')" [attr.aria-label]="i18n.t('hideVolume.command.add')" [attr.aria-disabled]="!canAdd() || null" (click)="add()">
          <svg class="icon" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" aria-hidden="true">@for (d of icons.add; track $index) {<path [attr.d]="d" />}</svg>
        </button>
      </div>

      @if (hide.volumes().length === 0) {
        <p class="empty" data-testid="hide-volume-empty">{{ i18n.t('hideVolume.panel.empty') }}</p>
      } @else if (rows().length === 0) {
        <p class="empty no-match" data-testid="hide-volume-no-match">{{ i18n.t('hideVolume.panel.noMatch') }}</p>
      } @else {
        <ul class="volume-list" data-testid="hide-volume-list">
          @for (v of rows(); track v.id) {
            @let editing = editingId() === v.id;
            <!-- 行のダブルクリックでその立体へ視点を寄せる(チェックボックス・行のボタンの上は除く)。除去 ON の行は背景で強調する(MM と同じ)。
                 ホバーで 3D 表示の枠線をマゼンタにする(直している行は除く) -->
            <li class="volume-row" data-testid="hide-volume-row" [attr.data-id]="v.id" [class.editing]="editing" [class.selected]="checked().has(v.id)" [class.removing]="v.enabled" [class.current]="hide.selectedId() === v.id" (dblclick)="onRowDblclick(v, $event)" (mouseenter)="!editing && hide.setHover(v.id)" (mouseleave)="!editing && hide.setHover(null)">
              <div class="volume-row-top">
                <input type="checkbox" class="row-check" data-testid="hide-volume-row-check" [checked]="checked().has(v.id)" [attr.aria-label]="i18n.t('hideVolume.row.select')" (change)="checked.set(toggle(checked(), v.id))" />
                <!-- 先頭のアイコン(MM は POI のアイコン。SiteVantage の立体はアイコンを持たないので、MM の代わりの四角を描く) -->
                <span class="poi-icon poi-icon-fallback"></span>
                <div class="volume-info">
                  <div class="volume-title-line">
                    <span class="volume-name" data-testid="hide-volume-name" [class.shown]="v.enabled">{{ v.name }}</span>
                    @if (editing) {
                      <span class="editing-mark" data-testid="hide-volume-editing">{{ i18n.t('hideVolume.row.editing') }}</span>
                    }
                  </div>
                  <!-- 2 行目(MM は POI タイプと場所の階層。SiteVantage は頂点の数) -->
                  <span class="volume-meta">{{ i18n.t('hideVolume.vertices', { count: v.vertices.length }) }}</span>
                </div>
                <!-- 行のボタン: 除去の入切・編集(MM と同じ並び。形状の表示は持たない) -->
                <div class="row-actions">
                  <button type="button" class="status-icon hide-toggle" data-testid="hide-volume-toggle" [class.on]="v.enabled" [attr.aria-pressed]="v.enabled" [attr.aria-disabled]="editing || null" [title]="i18n.t(v.enabled ? 'hideVolume.row.hideOff' : 'hideVolume.row.hideOn')" [attr.aria-label]="i18n.t(v.enabled ? 'hideVolume.row.hideOff' : 'hideVolume.row.hideOn')" (click)="!editing && hide.toggle(v.id, !v.enabled)">
                    <svg class="icon" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" aria-hidden="true">@for (d of v.enabled ? icons.hideOn : icons.hideOff; track $index) {<path [attr.d]="d" />}</svg>
                  </button>
                  <button type="button" class="status-icon edit" data-testid="hide-volume-edit" [attr.aria-disabled]="!hide.canStart() || editing || null" [title]="i18n.t('hideVolume.row.edit')" [attr.aria-label]="i18n.t('hideVolume.row.edit')" (click)="edit(v.id, editing)">
                    <svg class="icon" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" aria-hidden="true">@for (d of icons.edit; track $index) {<path [attr.d]="d" />}</svg>
                  </button>
                </div>
              </div>
            </li>
          }
        </ul>
      }

      <!-- 埋め込みの操作パネル(MM panel-embed-split: 一覧の下に分割ハンドルと箱。セッションがあり埋め込みの姿のとき。§62.21.3) -->
      @if (embedShown()) {
        @if (embedHeight(); as h) {
          <div class="embed-splitter" data-testid="hide-volume-embed-split" role="separator" aria-orientation="horizontal" (pointerdown)="startSplit($event)"></div>
          <div class="embed" data-testid="hide-volume-embed" [style.height.px]="h">
            <sv-hide-volume-ops-panel [floating]="false" />
          </div>
        }
      }
    </div>
  `,
  styles: `
    :host { display: flex; flex-direction: column; flex: 1; min-height: 0; }
    /* 見出し(MM app.html の .right-panel-header・.header-search-wrap・.header-search・.header-search-clear。3D モデルの区画と同じ値) */
    .hv-head { justify-content: flex-start; gap: 0; border-bottom: 1px solid var(--border); }
    .head-title { flex: none; }
    .head-search-wrap { flex: 1; min-width: 40px; display: flex; align-items: center; gap: 2px; margin: 0 6px; }
    .head-search { flex: 1; min-width: 0; height: 24px; box-sizing: border-box; padding: 0 8px; font-size: 12px; font-weight: 400; color: var(--app-fg); background: var(--surface); border: 1px solid var(--border); border-radius: 4px; }
    .head-search-clear { flex: none; display: flex; align-items: center; justify-content: center; width: 20px; height: 20px; padding: 0; color: var(--muted); background: none; border: none; border-radius: 4px; cursor: pointer; }
    .head-search-clear:hover { background: var(--hover-bg); }
    .head-search-clear .icon { width: 13px; height: 13px; pointer-events: none; }
    .pc-hide-panel { display: flex; flex-direction: column; flex: 1; min-height: 0; }
    /* コマンドバー(MM poi-list-panel.scss の .command-bar・.cmd-btn・.group-gap。本パネルは右寄せ) */
    .command-bar { flex: none; display: flex; flex-wrap: wrap; justify-content: flex-end; align-items: center; gap: 2px; margin: 8px 8px 6px; }
    .cmd-btn { display: flex; align-items: center; justify-content: center; width: 26px; height: 26px; padding: 0; color: var(--muted); background: none; border: 1px solid var(--border); border-radius: 4px; cursor: pointer; transition: transform 0.05s ease, background-color 0.1s ease, border-color 0.1s ease, color 0.1s ease; }
    .cmd-btn .icon { width: 15px; height: 15px; pointer-events: none; }
    .cmd-btn:hover:not([aria-disabled='true']) { color: var(--accent); border-color: var(--accent); background: var(--hover-bg); }
    .cmd-btn:active:not([aria-disabled='true']) { transform: scale(0.9); background: var(--active-bg); }
    .cmd-btn.title-sort-active { color: var(--accent); border-color: var(--accent); }
    .cmd-btn.fill-all-active { color: var(--accent); border-color: var(--accent); }
    .cmd-btn[aria-disabled='true'] { opacity: 0.4; cursor: default; }
    .cmd-btn:focus-visible { box-shadow: inset 0 0 0 2px var(--accent); outline: none; }
    .group-gap { flex: none; width: 4px; }
    .spacer { flex: 1; }
    .empty { margin: 8px; font-size: 12px; color: var(--muted); }
    /* 一覧(MM .volume-list・.volume-row) */
    .volume-list { list-style: none; margin: 0; padding: 0; border-top: 1px solid var(--border); overflow-y: auto; overflow-anchor: none; flex: 1; min-height: 0; }
    .volume-row { display: flex; flex-direction: column; gap: 4px; padding: 7px 8px; border-bottom: 1px solid var(--border); user-select: none; }
    .volume-row:hover { background: var(--hover-bg); }
    .volume-row.removing { background: var(--active-bg); }
    /* 2D フロアマップ・プロジェクトエクスプローラーで選んだ立体の行(SiteVantage だけ。3D モデルの行の参照アイテムの帯と同じ描き方) */
    .volume-row.current { box-shadow: inset 3px 0 0 var(--accent); }
    .volume-row-top { display: flex; align-items: center; gap: 6px; min-width: 0; }
    .row-check { flex: none; }
    .poi-icon { flex: none; width: 48px; height: 48px; border-radius: 6px; object-fit: contain; }
    .volume-row-top > .poi-icon { width: 32px; height: 32px; }
    .poi-icon-fallback { background: var(--border); }
    .volume-info { display: flex; flex-direction: column; min-width: 0; flex: 1; }
    .volume-title-line { display: flex; align-items: center; gap: 5px; min-width: 0; }
    .volume-name { min-width: 0; font-size: 13px; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
    .volume-name.shown { color: var(--accent); }
    .editing-mark { flex: none; padding: 0 6px; font-size: 10px; color: var(--accent); background: color-mix(in srgb, var(--accent) 15%, transparent); border-radius: 8px; }
    .volume-meta { display: flex; align-items: center; gap: 10px; font-size: 11px; color: var(--muted); min-width: 0; }
    .row-actions { flex: none; display: flex; align-items: center; gap: 4px; }
    .status-icon { display: flex; align-items: center; justify-content: center; width: 20px; height: 20px; padding: 0; border: none; border-radius: 4px; background: none; color: var(--muted); cursor: pointer; transition: opacity 0.1s ease, background-color 0.1s ease, color 0.1s ease; }
    .status-icon:hover:not([aria-disabled='true']) { color: var(--accent); background: var(--hover-bg); }
    .status-icon:focus-visible { box-shadow: inset 0 0 0 2px var(--accent); outline: none; }
    .status-icon .icon { width: 15px; height: 15px; pointer-events: none; }
    .status-icon[aria-disabled='true'] { opacity: 0.4; cursor: default; }
    .status-icon.on { color: var(--accent); }
    /* 埋め込みの宿(MM panel-embed-split.ts の .embed-splitter: 6 px の分割ハンドル。箱の高さは部品が px で当て、中は縦にスクロールする) */
    .embed-splitter { flex: none; height: 6px; cursor: row-resize; background: var(--border); touch-action: none; }
    .embed-splitter:hover { background: var(--accent); }
    .embed { flex: none; min-height: 0; overflow-y: auto; display: flex; flex-direction: column; background: var(--panel-bg); }
  `,
})
export class HideVolumePanel {
  protected readonly i18n = inject(I18nService);
  protected readonly hide = inject(HideVolumeService);
  readonly #settings = inject(SettingsService);
  protected readonly icons = HIDE_VOLUME_ICONS;
  protected readonly sortIcons = HIDE_SORT_ICONS;
  protected readonly nextSort = NEXT_TITLE_SORT;
  protected readonly toggle = toggleChecked;
  protected readonly empty: ReadonlySet<string> = new Set();
  /** 名前の文字列絞込の欄の値。 */
  protected readonly query = signal('');
  protected readonly sort = signal<TitleSort>('default');
  /** チェックを付けた立体の ID(一覧から消えた ID は数えない)。 */
  protected readonly checked = signal<ReadonlySet<string>>(this.empty);
  protected readonly sortLabelKey = computed(() => HIDE_SORT_LABEL_KEYS[this.sort()]);
  protected readonly rows = computed(() => visibleHideVolumes(this.hide.volumes(), this.query(), this.sort()));
  protected readonly checkedIds = computed(() => checkedHideIds(this.hide.volumes(), this.checked()));
  protected readonly noneChecked = computed(() => this.checkedIds().length === 0);
  /** 直している立体の ID(追加のセッションとセッションが無い間は null)。 */
  protected readonly editingId = computed(() => this.hide.session()?.targetId ?? null);
  /** 塗る範囲が全面か(詳細設計 §62.24.8)。 */
  protected readonly fillAll = computed(() => this.#settings.settings().panels.hideVolume.fill === 'all');
  /** 「追加」を押せるか(始められて、立体が上限に達していない)。 */
  protected readonly canAdd = computed(() => this.hide.canAdd());
  /** 埋め込みの操作パネルを出すか(セッションがあり、埋め込みの姿)。 */
  protected readonly embedShown = computed(() => this.hide.session() !== null && this.#settings.settings().panels.hideVolume.dock === 'embed');
  /** 区画の本体の高さ(ResizeObserver で読む)。 */
  readonly #bodyHeight = signal(0);
  /** 分割ハンドルのドラッグの暫定値(ドラッグしていなければ null)。 */
  readonly #dragHeight = signal<number | null>(null);
  /** 出す高さ(px。出せなければ null)。 */
  protected readonly embedHeight = computed(() => resolveHideEmbedHeight(this.#dragHeight() ?? this.#settings.settings().panels.hideVolume.embedHeight, this.#bodyHeight()));

  constructor() {
    const host = inject<ElementRef<HTMLElement>>(ElementRef).nativeElement;
    const read = (): void => this.#bodyHeight.set(host.getBoundingClientRect().height);
    const observer = typeof ResizeObserver === 'undefined' ? null : new ResizeObserver(read);
    observer?.observe(host);
    read();
    inject(DestroyRef).onDestroy(() => observer?.disconnect());
  }

  /** 追加: 置く前のセッションを始める(押せないときは捨てる)。 */
  protected add(): void {
    if (!this.canAdd()) return;
    this.hide.startCreate(null);
  }

  /** 行の編集: 編集のセッションを始める(押せないとき・直している行は捨てる)。 */
  protected edit(id: string, editing: boolean): void {
    if (editing || !this.hide.canStart()) return;
    this.hide.startEdit(id);
  }

  /** 分割ハンドルのドラッグ(MM PanelEmbedSplit): 左ボタンで捕捉し、移動の間は暫定値だけを替え、離す・取り消し・捕捉を失ったときに 1 回だけ保存する。 */
  protected startSplit(e: PointerEvent): void {
    if (e.button !== 0) return;
    e.preventDefault();
    const handle = e.currentTarget as HTMLElement;
    handle.setPointerCapture?.(e.pointerId);
    const startY = e.clientY;
    const start = this.embedHeight() ?? HIDE_EMBED_SPLIT.min;
    this.#dragHeight.set(start);
    let done = false;
    // 一覧が上、操作パネルが下なので、上へ動かすと高くなる。
    const move = (ev: PointerEvent): void => this.#dragHeight.set(start + (startY - ev.clientY));
    const end = (): void => {
      if (done) return;
      done = true;
      handle.removeEventListener('pointermove', move);
      handle.removeEventListener('pointerup', end);
      handle.removeEventListener('pointercancel', end);
      handle.removeEventListener('lostpointercapture', end);
      const shown = this.embedHeight();
      this.#dragHeight.set(null);
      if (shown !== null) void this.#settings.patch({ panels: { hideVolume: { embedHeight: Math.min(Math.max(Math.round(shown), HIDE_EMBED_SPLIT.min), 20000) } } });
    };
    handle.addEventListener('pointermove', move);
    handle.addEventListener('pointerup', end);
    handle.addEventListener('pointercancel', end);
    handle.addEventListener('lostpointercapture', end);
  }

  /** 塗る範囲のトグル: 底面だけ ⇔ 全面を設定へ書くだけ(チェック・並べ替え・絞り込み・入切・セッションに触れない)。 */
  protected toggleFill(): void {
    void this.#settings.patch({ panels: { hideVolume: { fill: this.fillAll() ? 'bottom' : 'all' } } });
  }

  /** すべて選択: 見せている行(名前で絞った行)を全部チェックする(MM selectAllVisible)。 */
  protected selectAll(): void {
    this.checked.set(new Set([...this.checked(), ...this.rows().map((v) => v.id)]));
  }

  /** 選択した除去を ON / OFF(選んだ行が無ければ捨てる)。 */
  protected bulk(on: boolean): void {
    if (this.noneChecked()) return;
    this.hide.setEnabled(this.checkedIds(), on);
  }

  /** 選択したスペースクリアを削除(確認の後。消えた ID のチェックは外す)。 */
  protected bulkDelete(): void {
    if (this.noneChecked() || this.hide.editing()) return;
    const ids = this.checkedIds();
    void this.hide.removeMany(ids).then((done) => {
      if (done) this.checked.update((c) => new Set([...c].filter((id) => !ids.includes(id))));
    });
  }

  /** 行のダブルクリック: その立体を選んで視点を寄せる(入切は変えない。セッションの間も寄せる)。発生元がチェックボックス・行のボタンとその内側なら何もしない(MM isPcHideRowDblclickIgnored)。 */
  protected onRowDblclick(v: HideVolume, event: Event): void {
    if (event.target instanceof Element && event.target.closest('button, input, select, textarea') !== null) return;
    this.hide.focusRow(v.id);
  }

}
