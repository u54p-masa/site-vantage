// 右パネル「スペースクリア」の区画(機能設計 §62.3、詳細設計 §62.10)。移植元 MM `pc-hide-volume/pc-hide-volume-panel.html`・`.scss`(と共有の `right-panel/poi-list-panel.scss`)と、
// `app.html` の右パネルの見出し(題・名前の絞り込み欄)。上から 見出し・コマンドバー・一覧・埋め込みの作成 / 編集の欄(下書きの間だけ)を置く。
// 見た目は MM の同じ class の CSS の値を写す。押せないボタンは aria-disabled で淡く描き、押下はハンドラの先頭で捨てる(MM と同じ)。
// 一覧の状態は HideVolumeService が持ち、この部品はチェック・名前の絞り込み・並べ替えだけを持つ(右パネルは区画を隠すだけで部品を作り直さない)。
import { ChangeDetectionStrategy, Component, computed, inject, signal } from '@angular/core';
import type { HideVolume } from '../../shared/hide-volume.ts';
import { HideVolumeService } from '../services/hide-volume.service.ts';
import { I18nService } from '../services/i18n.service.ts';
import { HIDE_SORT_ICONS, HIDE_SORT_LABEL_KEYS, HIDE_VOLUME_ICONS, NEXT_TITLE_SORT, checkedHideIds, toggleChecked, visibleHideVolumes, type TitleSort } from './hide-volume-ui.ts';

@Component({
  selector: 'sv-hide-volume-panel',
  changeDetection: ChangeDetectionStrategy.OnPush,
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

        <!-- まとめての削除は一覧に行があるときだけ出し、選んだ行があり下書きが無いときだけ押せる -->
        @if (hide.volumes().length > 0) {
          <span class="group-gap"></span>
          <button type="button" class="cmd-btn cmd-delete" data-testid="hide-volume-delete-selected" [title]="i18n.t('hideVolume.command.deleteSelected')" [attr.aria-label]="i18n.t('hideVolume.command.deleteSelected')" [attr.aria-disabled]="noneChecked() || hide.editing() || null" (click)="bulkDelete()">
            <svg class="icon" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" aria-hidden="true">@for (d of icons.trash; track $index) {<path [attr.d]="d" />}</svg>
          </button>
        }

        <!-- 追加(MM は点群のクリックで矩形を置く。SiteVantage は平面図の中央に矩形を置く)と、SiteVantage だけの「多角形を描く」 -->
        <span class="group-gap"></span>
        <button type="button" class="cmd-btn cmd-add-polygon" data-testid="hide-volume-new-polygon" [title]="i18n.t('hideVolume.command.addPolygon')" [attr.aria-label]="i18n.t('hideVolume.command.addPolygon')" [attr.aria-disabled]="!hide.canStart() || null" (click)="hide.canStart() && hide.startPolygon()">
          <svg class="icon" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" aria-hidden="true">@for (d of icons.polygon; track $index) {<path [attr.d]="d" />}</svg>
        </button>
        <button type="button" class="cmd-btn cmd-add" data-testid="hide-volume-new-rect" [title]="i18n.t('hideVolume.command.add')" [attr.aria-label]="i18n.t('hideVolume.command.add')" [attr.aria-disabled]="!hide.canStart() || null" (click)="hide.canStart() && hide.startRect()">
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
            <!-- 行のダブルクリックでその立体へ視点を寄せる(チェックボックス・行のボタンの上は除く)。除去 ON の行は背景で強調する(MM と同じ) -->
            <li class="volume-row" data-testid="hide-volume-row" [attr.data-id]="v.id" [class.editing]="editing" [class.selected]="checked().has(v.id)" [class.removing]="v.enabled" [class.current]="hide.selectedId() === v.id" (dblclick)="onRowDblclick(v, $event)">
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
                  <button type="button" class="status-icon edit" data-testid="hide-volume-edit" [attr.aria-disabled]="!hide.canStart() || null" [title]="i18n.t('hideVolume.row.edit')" [attr.aria-label]="i18n.t('hideVolume.row.edit')" (click)="hide.canStart() && hide.startEdit(v.id)">
                    <svg class="icon" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" aria-hidden="true">@for (d of icons.edit; track $index) {<path [attr.d]="d" />}</svg>
                  </button>
                </div>
              </div>
            </li>
          }
        </ul>
      }

      <!-- 埋め込みの作成・編集の欄(MM の埋め込みの宿 panel-embed-split と操作パネルの中身の、SiteVantage に在る部分。一覧の下、下書きの間だけ) -->
      @if (hide.draft(); as d) {
        <div class="embed" data-testid="hide-volume-draft">
          <div class="embed-header">
            <span class="embed-title" data-testid="hide-volume-draft-title">{{ i18n.t(d.id === null ? 'hideVolume.editor.titleCreate' : 'hideVolume.editor.titleEdit') }}</span>
            <button type="button" class="icon-btn ghost close-btn" data-testid="hide-volume-draft-close" [title]="i18n.t('hideVolume.editor.cancel')" [attr.aria-label]="i18n.t('hideVolume.editor.cancel')" (click)="hide.cancel()">
              <svg class="close-icon" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" aria-hidden="true">@for (p of icons.close; track $index) {<path [attr.d]="p" />}</svg>
            </button>
          </div>
          <div class="menu-root">
            <p class="guide">{{ i18n.t(d.editor.closed ? 'hideVolume.guideEdit' : 'hideVolume.guideDraw') }}</p>
            <label class="field name-field">
              <span>{{ i18n.t('hideVolume.editor.nameLabel') }}</span>
              <input type="text" data-testid="hide-volume-draft-name" maxlength="100" [value]="d.name" (input)="hide.setName(value($event))" />
            </label>
            <label class="field name-field">
              <span>{{ i18n.t('hideVolume.bottom') }}</span>
              <input type="number" data-testid="hide-volume-bottom" step="0.01" [value]="d.bottom" (input)="hide.setBottom(num($event))" />
              <span class="unit">{{ i18n.t('hideVolume.unit') }}</span>
            </label>
            <label class="field name-field">
              <span>{{ i18n.t('hideVolume.top') }}</span>
              <input type="number" data-testid="hide-volume-top" step="0.01" [value]="d.top" (input)="hide.setTop(num($event))" />
              <span class="unit">{{ i18n.t('hideVolume.unit') }}</span>
            </label>
            <p class="hint" data-testid="hide-volume-draft-vertices">{{ i18n.t('hideVolume.vertices', { count: d.editor.vertices.length }) }}</p>
            @if (!(d.top > d.bottom)) {
              <p class="problem" data-testid="hide-volume-height-invalid">{{ i18n.t('hideVolume.heightInvalid') }}</p>
            }
            @if (rejectKey(); as k) {
              <p class="notice" role="status" data-testid="hide-volume-rejected">{{ i18n.t(k) }}</p>
            }
            <!-- 下段: [キャンセル](枠だけ)を左、[保存]を右に並べて幅を分け合う(MM .save-row) -->
            <div class="save-row">
              <button type="button" class="save-btn cancel-btn" data-testid="hide-volume-cancel" (click)="hide.cancel()">{{ i18n.t('hideVolume.editor.cancel') }}</button>
              <button type="button" class="save-btn" data-testid="hide-volume-save" [attr.aria-disabled]="!hide.canSave() || null" (click)="hide.canSave() && hide.save()">{{ i18n.t('hideVolume.editor.save') }}</button>
            </div>
          </div>
        </div>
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
    /* 埋め込みの宿(MM panel-embed-split.ts の .embed-header: 26 px、地は --surface、題は 13 px で太字にしない。閉じるはゴースト) */
    .embed { flex: none; max-height: 60%; overflow-y: auto; display: flex; flex-direction: column; border-top: 1px solid var(--border); background: var(--panel-bg); }
    .embed-header { flex: none; display: flex; align-items: center; gap: 2px; height: 26px; box-sizing: border-box; padding: 0 4px 0 6px; border-bottom: 1px solid var(--border); background: var(--surface); }
    .embed-title { flex: 1; min-width: 0; font-size: 13px; font-weight: normal; color: var(--app-fg); overflow: hidden; text-overflow: ellipsis; white-space: nowrap; cursor: default; }
    .icon-btn { flex: none; display: flex; align-items: center; justify-content: center; width: 24px; height: 22px; padding: 0; border: 1px solid var(--border); border-radius: 4px; background: var(--surface); color: var(--muted); cursor: pointer; }
    .icon-btn:hover { border-color: var(--accent); color: var(--accent); }
    .icon-btn.ghost { border-color: transparent; background: transparent; }
    .close-btn { width: 22px; }
    .close-icon { width: 13px; height: 13px; pointer-events: none; }
    /* 中身(MM pc-hide-volume-op-body.scss の .menu-root・.guide・.field・.name-field・.problem・.hint・.notice・.save-row・.save-btn) */
    .menu-root { display: flex; flex-direction: column; gap: 5px; padding: 6px 6px 6px; font-size: 13px; color: var(--app-fg); }
    .menu-root > * { flex: none; }
    .guide { margin: 0; font-size: 12px; color: var(--muted); }
    .field { display: flex; align-items: center; justify-content: space-between; gap: 8px; }
    .name-field input { flex: 1; min-width: 0; padding: 3px 6px; font-size: 13px; color: var(--app-fg); background: var(--surface); border: 1px solid var(--border); border-radius: 4px; }
    .unit { flex: none; color: var(--muted); }
    .problem { margin: 0; font-size: 12px; color: var(--state-danger-text); }
    .hint { margin: 0; font-size: 12px; color: var(--muted); }
    .notice { margin: 0; font-size: 12px; padding: 4px 6px; background: var(--hover-bg); border-radius: 4px; }
    .save-row { display: flex; gap: 6px; padding-top: 6px; border-top: 1px solid var(--border); margin-top: -3px; }
    .save-row .save-btn { flex: 1; min-width: 0; }
    .save-btn { width: 100%; box-sizing: border-box; padding: 5px 0; border: 1px solid var(--accent-emphasis); border-radius: 6px; background: var(--accent-emphasis); color: #fff; font-size: 13px; font-weight: 600; cursor: pointer; transition: transform 0.05s ease, filter 0.1s ease; }
    .save-btn:hover:not([aria-disabled='true']) { background-image: linear-gradient(rgb(0 0 0 / 10%), rgb(0 0 0 / 10%)); }
    .save-btn:active:not([aria-disabled='true']) { transform: scale(0.98); filter: brightness(0.95); }
    .save-btn[aria-disabled='true'] { opacity: 0.6; cursor: default; }
    .save-btn:focus-visible { box-shadow: inset 0 0 0 2px var(--surface); outline: none; }
    .save-btn.cancel-btn { background: var(--surface); color: var(--app-fg); border: 1px solid var(--border); }
    .save-btn.cancel-btn:focus-visible { box-shadow: inset 0 0 0 2px var(--accent); }
  `,
})
export class HideVolumePanel {
  protected readonly i18n = inject(I18nService);
  protected readonly hide = inject(HideVolumeService);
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
  /** 直している立体の ID(新しく描いている間と下書きが無い間は null)。 */
  protected readonly editingId = computed(() => this.hide.draft()?.id ?? null);
  /** 拒否の理由の文言のキー(頂点の上限だけ本機能の文言)。 */
  protected readonly rejectKey = computed(() => {
    const r = this.hide.rejected();
    return r === null ? null : r === 'tooMany' ? 'hideVolume.tooMany' : `volume.reject.${r}`;
  });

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

  /** 行のダブルクリック: その立体を選んで視点を寄せる(入切は変えない)。発生元がチェックボックス・行のボタンとその内側なら何もしない(MM isPcHideRowDblclickIgnored)。 */
  protected onRowDblclick(v: HideVolume, event: Event): void {
    if (event.target instanceof Element && event.target.closest('button, input, select, textarea') !== null) return;
    this.hide.focus(v.id, false);
  }

  protected value(e: Event): string {
    return (e.target as HTMLInputElement).value;
  }

  protected num(e: Event): number {
    const v = (e.target as HTMLInputElement).value;
    return v.trim() === '' ? Number.NaN : Number(v);
  }
}
