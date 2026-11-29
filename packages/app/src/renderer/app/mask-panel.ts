// 右パネル「マスク」の区画(詳細設計 §73.5、統合の手順 4 の設計 §5.5)。作りはスペースクリアの区画(hide-volume-panel.ts。詳細設計 §62.10)に合わせる:
// 上から 見出し(題・名前の絞り込み欄)・コマンドバー・状態の行・一覧・2D のマスクの件数・埋め込みの操作パネル(客が mask で埋め込みの姿のとき。§62.28.4)・知らせの行。
// 一覧の状態は MaskService が持ち、この部品はチェック・名前の絞り込み・並べ替え・埋め込みの高さのドラッグの暫定値だけを持つ。
// 押せないボタンは aria-disabled で淡く描き、押下はハンドラの先頭で捨てる(スペースクリアの区画と同じ)。
import { ChangeDetectionStrategy, Component, DestroyRef, ElementRef, computed, inject, signal } from '@angular/core';
import { HideVolumeService } from '../services/hide-volume.service.ts';
import { I18nService } from '../services/i18n.service.ts';
import { MaskService, type MaskRow } from '../services/mask.service.ts';
import { SettingsService } from '../services/settings.service.ts';
import { HideVolumeOpsPanel } from './hide-volume-ops-panel.ts';
import { HIDE_EMBED_SPLIT, HIDE_SORT_ICONS, HIDE_SORT_LABEL_KEYS, HIDE_VOLUME_ICONS, NEXT_TITLE_SORT, bulkDeleteTargets, checkedHideIds, resolveHideEmbedHeight, toggleChecked, visibleHideVolumes, type TitleSort } from './hide-volume-ui.ts';
import { maskRowSummary } from './mask-ui.ts';
import { Model3dIcon } from './model3d/model3d-icon.ts';
import { SvTooltip } from './tooltip.ts';

@Component({
  selector: 'sv-mask-panel',
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [HideVolumeOpsPanel, Model3dIcon, SvTooltip],
  template: `
    <!-- 見出し(スペースクリアの区画と同じ: 題と名前の文字列絞込の欄) -->
    <div class="mask-panel-head" data-testid="mask-panel-head">
      <span class="head-title">{{ i18n.t('rightToolbar.section.mask') }}</span>
      <div class="head-search-wrap">
        <input type="text" class="head-search" data-testid="mask-search" [placeholder]="i18n.t('mask.panel.nameFilterPlaceholder')" [value]="query()" (input)="query.set($any($event.target).value)" />
        @if (query()) {
          <button type="button" class="head-search-clear" data-testid="mask-search-clear" [svTooltip]="i18n.t('model3d.panel.clearSearch')" [attr.aria-label]="i18n.t('model3d.panel.clearSearch')" (click)="query.set('')">
            <svg class="icon" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" aria-hidden="true">@for (d of icons.close; track $index) {<path [attr.d]="d" />}</svg>
          </button>
        }
      </div>
    </div>
    <div class="mask-panel">
      <!-- コマンドバー: 選択(全選択・選択解除)と並べ替えは左寄せ、まとめての表示・隠す・削除と追加は右寄せ(スペースクリアの除去の入切と塗りのトグルは持たない) -->
      <div class="command-bar">
        <button type="button" class="cmd-btn" data-testid="mask-select-all" [svTooltip]="i18n.t('hideVolume.command.selectAll')" [attr.aria-label]="i18n.t('hideVolume.command.selectAll')" (click)="selectAll()">
          <svg class="icon" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" aria-hidden="true">@for (d of icons.selectAll; track $index) {<path [attr.d]="d" />}</svg>
        </button>
        <button type="button" class="cmd-btn" data-testid="mask-clear-selection" [svTooltip]="i18n.t('hideVolume.command.clearSelection')" [attr.aria-label]="i18n.t('hideVolume.command.clearSelection')" (click)="checked.set(empty)">
          <svg class="icon" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" aria-hidden="true">@for (d of icons.clearSelection; track $index) {<path [attr.d]="d" />}</svg>
        </button>
        <span class="group-gap"></span>
        <button type="button" class="cmd-btn" data-testid="mask-sort" [class.title-sort-active]="sort() !== 'default'" [attr.data-sort]="sort()" [svTooltip]="i18n.t(sortLabelKey())" [attr.aria-label]="i18n.t(sortLabelKey())" (click)="sort.set(nextSort[sort()])">
          <svg class="icon" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" aria-hidden="true">@for (d of icons[sortIcons[sort()]]; track $index) {<path [attr.d]="d" />}</svg>
        </button>

        <span class="spacer"></span>

        <button type="button" class="cmd-btn" data-testid="mask-show-outline-selected" [svTooltip]="i18n.t('hideVolume.command.showOutlines')" [attr.aria-label]="i18n.t('hideVolume.command.showOutlines')" [attr.aria-disabled]="noneChecked() || null" (click)="bulkOutline(true)">
          <svg class="icon" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" aria-hidden="true">@for (d of icons.eye; track $index) {<path [attr.d]="d" />}</svg>
        </button>
        <button type="button" class="cmd-btn" data-testid="mask-hide-outline-selected" [svTooltip]="i18n.t('hideVolume.command.hideOutlines')" [attr.aria-label]="i18n.t('hideVolume.command.hideOutlines')" [attr.aria-disabled]="noneChecked() || null" (click)="bulkOutline(false)">
          <svg class="icon" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" aria-hidden="true">@for (d of icons.eyeOff; track $index) {<path [attr.d]="d" />}</svg>
        </button>

        <!-- まとめての削除は一覧に行があるときだけ出し、選んだ行があり書き込めるときに押せる(直している行は対象から外す) -->
        @if (mask.rows().length > 0) {
          <span class="group-gap"></span>
          <button type="button" class="cmd-btn" data-testid="mask-delete-selected" [svTooltip]="i18n.t('mask.command.deleteSelected')" [attr.aria-label]="i18n.t('mask.command.deleteSelected')" [attr.aria-disabled]="deleteDisabled() || null" (click)="bulkDelete()">
            <svg class="icon" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" aria-hidden="true">@for (d of icons.trash; track $index) {<path [attr.d]="d" />}</svg>
          </button>
        }

        <!-- 追加(置く前のセッションを始め、次に点群をクリックした点を中心に矩形を置く。スペースクリアと同じ道。§73.5.2) -->
        <span class="group-gap"></span>
        <button type="button" class="cmd-btn" data-testid="mask-add" [svTooltip]="i18n.t('hideVolume.command.add')" [attr.aria-label]="i18n.t('hideVolume.command.add')" [attr.aria-disabled]="!mask.canEdit() || null" (click)="add()">
          <svg class="icon" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" aria-hidden="true">@for (d of icons.add; track $index) {<path [attr.d]="d" />}</svg>
        </button>
      </div>

      <!-- 状態の行(読み込み中・別の bundle・読めない・失敗。§73.5.3) -->
      @switch (mask.status()) {
        @case ('loading') {
          <p class="state" role="status" data-testid="mask-loading">{{ i18n.t('mask.panel.loading') }}</p>
        }
        @case ('mismatch') {
          <div class="state problem" role="alert" data-testid="mask-mismatch">
            <p>{{ i18n.t('mask.panel.mismatch', { fields: mismatchText() }) }}</p>
            @if (mask.path(); as p) {
              <p class="path" data-testid="mask-path">{{ p }}</p>
            }
            <div class="state-actions">
              <button type="button" class="btn" data-testid="mask-reset" (click)="mask.reset()">{{ i18n.t('mask.panel.reset') }}</button>
            </div>
          </div>
        }
        @case ('invalid') {
          <div class="state problem" role="alert" data-testid="mask-invalid">
            <p>{{ i18n.t('mask.panel.invalid', { code: mask.invalidCode() ?? '' }) }}</p>
            @if (mask.path(); as p) {
              <p class="path" data-testid="mask-path">{{ p }}</p>
            }
            <div class="state-actions">
              <button type="button" class="btn" data-testid="mask-reset" (click)="mask.reset()">{{ i18n.t('mask.panel.reset') }}</button>
            </div>
          </div>
        }
        @case ('error') {
          <div class="state problem" role="alert" data-testid="mask-error">
            <p>{{ i18n.t('mask.panel.error') }}</p>
            <div class="state-actions">
              <button type="button" class="btn" data-testid="mask-reload" (click)="mask.reload()">{{ i18n.t('mask.panel.reload') }}</button>
              <button type="button" class="btn" data-testid="mask-reset" (click)="mask.reset()">{{ i18n.t('mask.panel.reset') }}</button>
            </div>
          </div>
        }
      }

      <!-- 一覧の場所(行が 0 件でも残りの高さを取り、埋め込みの宿を区画の下端へ押し下げる。§62.21.3 と同じ) -->
      <div class="list-area" data-testid="mask-list-area">
        @if (listed()) {
          @if (mask.rows().length === 0) {
            <p class="empty" data-testid="mask-empty">{{ i18n.t('mask.panel.empty') }}</p>
          } @else if (rows().length === 0) {
            <p class="empty no-match" data-testid="mask-no-match">{{ i18n.t('mask.panel.noMatch') }}</p>
          } @else {
            <ul class="volume-list" data-testid="mask-list">
              @for (v of rows(); track v.id) {
                @let editing = editingId() === v.id;
                @let outlined = mask.outlined().has(v.id);
                <!-- 行のダブルクリックでその区画を見る視点へ移る(チェックボックス・行のボタンの上は除く)。載せると 3D 表示の輪郭を強調する -->
                <li class="volume-row" data-testid="mask-row" [attr.data-id]="v.id" [class.editing]="editing" [class.selected]="checked().has(v.id)" (dblclick)="onRowDblclick(v, $event)" (mouseenter)="mask.setHover(v.id)" (mouseleave)="mask.setHover(null)">
                  <div class="volume-row-top">
                    <input type="checkbox" class="row-check" data-testid="mask-row-check" [checked]="checked().has(v.id)" [attr.aria-label]="i18n.t('hideVolume.row.select')" (change)="checked.set(toggle(checked(), v.id))" />
                    <div class="volume-info">
                      <div class="volume-title-line">
                        <span class="volume-name" data-testid="mask-name">{{ v.name }}</span>
                        @if (editing) {
                          <span class="editing-mark" data-testid="mask-editing">{{ i18n.t('hideVolume.row.editing') }}</span>
                        }
                      </div>
                      <!-- 2 行目: 処理の要約(パノラマ / 点群) -->
                      <span class="volume-meta" data-testid="mask-summary">{{ summary(v) }}</span>
                    </div>
                    <!-- 行のボタン: 輪郭の目・編集 -->
                    <div class="row-actions">
                      <button type="button" class="status-icon outline-toggle" data-testid="mask-outline-toggle" [class.on]="outlined" [attr.aria-pressed]="outlined" [attr.aria-disabled]="editing || null" [svTooltip]="i18n.t(outlined ? 'hideVolume.row.hideOutline' : 'hideVolume.row.showOutline')" svTooltipPosition="left" [attr.aria-label]="i18n.t(outlined ? 'hideVolume.row.hideOutline' : 'hideVolume.row.showOutline')" (click)="!editing && mask.setOutlined(v.id, !outlined)">
                        <svg class="icon" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" aria-hidden="true">@for (d of outlined ? icons.eye : icons.eyeOff; track $index) {<path [attr.d]="d" />}</svg>
                      </button>
                      <button type="button" class="status-icon edit" data-testid="mask-edit" [attr.aria-disabled]="editDisabled(v, editing) || null" [svTooltip]="i18n.t(v.shape === null ? 'mask.row.unreadable' : 'hideVolume.row.edit')" svTooltipPosition="left" [attr.aria-label]="i18n.t('hideVolume.row.edit')" (click)="edit(v, editing)">
                        <svg class="icon" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" aria-hidden="true">@for (d of icons.edit; track $index) {<path [attr.d]="d" />}</svg>
                      </button>
                    </div>
                  </div>
                </li>
              }
            </ul>
          }
        }
      </div>

      <!-- 2D のマスクの件数(4a では編集しない。書き出しには当たる) -->
      @if (mask.masks2dCount() > 0) {
        <p class="masks2d" data-testid="mask-masks2d">{{ i18n.t('mask.panel.masks2d', { count: mask.masks2dCount() }) }}</p>
      }

      <!-- 埋め込みの操作パネル(客が mask で、埋め込みの姿のとき。高さはスペースクリアと共有の panels.hideVolume.embedHeight。§62.28.4) -->
      @if (embedShown()) {
        @if (embedHeight(); as h) {
          <div class="embed-splitter" data-testid="mask-embed-split" role="separator" aria-orientation="horizontal" (pointerdown)="startSplit($event)"></div>
          <div class="embed-host" data-testid="mask-embed" [style.height.px]="h">
            <div class="embed-header">
              <span class="embed-title" data-testid="mask-ops-title" (dblclick)="hide.viewSession()">{{ embedTitle() }}</span>
              <button type="button" class="embed-pop-btn" data-testid="mask-panel-float" [svTooltip]="i18n.t('model3d.dock.undock')" svTooltipPosition="left" [attr.aria-label]="i18n.t('model3d.dock.undock')" (click)="undock()"><sv-m3d-icon name="undock" /></button>
              <button type="button" class="embed-close-btn" data-testid="mask-ops-close" [svTooltip]="i18n.t('hideVolume.editor.close')" svTooltipPosition="left" [attr.aria-label]="i18n.t('hideVolume.editor.close')" (click)="hide.cancel()">
                <svg class="embed-close-icon" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" aria-hidden="true">@for (d of icons.close; track $index) {<path [attr.d]="d" />}</svg>
              </button>
            </div>
            <div class="embed-body">
              <sv-hide-volume-ops-panel />
            </div>
          </div>
        }
      }

      <!-- 知らせの行(区画の最下段。§73.5.3) -->
      @if (noticeKey(); as n) {
        <p class="notice" role="status" data-testid="mask-notice" [attr.data-kind]="n.kind">{{ i18n.t(n.key, n.params) }}</p>
      }
    </div>
  `,
  styles: `
    :host { display: flex; flex-direction: column; flex: 1; min-height: 0; }
    /* 見出し・コマンドバー・一覧・埋め込みはスペースクリアの区画(hide-volume-panel.ts)と同じ値 */
    .mask-panel-head { flex: none; display: flex; align-items: center; height: 34px; padding: 0 6px 0 12px; font-size: 13px; font-weight: 600; border-bottom: 1px solid var(--border); }
    .head-title { flex: none; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
    .head-search-wrap { flex: 1; min-width: 40px; display: flex; align-items: center; gap: 2px; margin: 0 6px; }
    .head-search { flex: 1; min-width: 0; height: 24px; box-sizing: border-box; padding: 0 8px; font-size: 12px; font-weight: 400; color: var(--app-fg); background: var(--surface); border: 1px solid var(--border); border-radius: 4px; }
    .head-search-clear { flex: none; display: flex; align-items: center; justify-content: center; width: 20px; height: 20px; padding: 0; color: var(--muted); background: none; border: none; border-radius: 4px; cursor: pointer; }
    .head-search-clear:hover { background: var(--hover-bg); }
    .head-search-clear .icon { width: 13px; height: 13px; pointer-events: none; }
    .mask-panel { display: flex; flex-direction: column; flex: 1; min-height: 0; }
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
    .state { flex: none; margin: 0 8px 6px; font-size: 12px; color: var(--muted); }
    .state.problem { color: var(--app-fg); }
    .state p { margin: 0 0 4px; }
    .state .path { font-size: 11px; color: var(--muted); overflow-wrap: anywhere; }
    .state-actions { display: flex; gap: 6px; }
    .empty { margin: 8px; font-size: 12px; color: var(--muted); }
    .list-area { display: flex; flex-direction: column; flex: 1; min-height: 0; }
    .volume-list { list-style: none; margin: 0; padding: 0; border-top: 1px solid var(--border); overflow-y: auto; overflow-anchor: none; flex: 1; min-height: 0; }
    .volume-row { display: flex; flex-direction: column; gap: 4px; padding: 7px 8px; border-bottom: 1px solid var(--border); user-select: none; }
    .volume-row:hover { background: var(--hover-bg); }
    .volume-row-top { display: flex; align-items: center; gap: 6px; min-width: 0; }
    .row-check { flex: none; }
    .volume-info { display: flex; flex-direction: column; min-width: 0; flex: 1; }
    .volume-title-line { display: flex; align-items: center; gap: 5px; min-width: 0; }
    .volume-name { min-width: 0; font-size: 13px; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
    .editing-mark { flex: none; padding: 0 6px; font-size: 10px; color: var(--accent); background: color-mix(in srgb, var(--accent) 15%, transparent); border-radius: 8px; }
    .volume-meta { font-size: 11px; color: var(--muted); min-width: 0; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
    .row-actions { flex: none; display: flex; align-items: center; gap: 4px; }
    .status-icon { display: flex; align-items: center; justify-content: center; width: 20px; height: 20px; padding: 0; border: none; border-radius: 4px; background: none; color: var(--muted); cursor: pointer; transition: opacity 0.1s ease, background-color 0.1s ease, color 0.1s ease; }
    .status-icon:hover:not([aria-disabled='true']) { color: var(--accent); background: var(--hover-bg); }
    .status-icon:focus-visible { box-shadow: inset 0 0 0 2px var(--accent); outline: none; }
    .status-icon .icon { width: 15px; height: 15px; pointer-events: none; }
    .status-icon[aria-disabled='true'] { opacity: 0.4; cursor: default; }
    .status-icon.on { color: var(--accent); }
    .masks2d { flex: none; margin: 0; padding: 6px 8px; font-size: 12px; color: var(--muted); border-top: 1px solid var(--border); }
    .embed-splitter { flex: none; position: relative; height: 10px; margin: -2px 0; cursor: row-resize; touch-action: none; }
    .embed-splitter::before { content: ''; position: absolute; left: 0; right: 0; top: 50%; height: 1px; background: var(--border); }
    .embed-splitter::after { content: ''; position: absolute; left: 50%; top: 50%; width: 24px; height: 2px; margin: -1px 0 0 -12px; border-radius: 1px; background: var(--muted); }
    .embed-splitter:hover::after { background: var(--accent); }
    .embed-host { flex: none; position: relative; display: flex; flex-direction: column; min-height: 0; background: var(--panel-bg); }
    .embed-header { flex: none; display: flex; align-items: center; gap: 2px; height: 26px; padding: 0 4px 0 6px; border-bottom: 1px solid var(--border); background: var(--surface); }
    .embed-title { flex: 1; min-width: 0; margin-right: 56px; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; font-size: 13px; font-weight: normal; color: var(--app-fg); cursor: default; }
    .embed-pop-btn, .embed-close-btn { flex: none; display: flex; align-items: center; justify-content: center; height: 22px; padding: 0; border: 1px solid transparent; border-radius: 4px; background: transparent; color: var(--muted); cursor: pointer; }
    .embed-pop-btn { width: 24px; }
    .embed-close-btn { width: 22px; }
    .embed-pop-btn:hover, .embed-close-btn:hover { border-color: var(--accent); color: var(--accent); }
    .embed-pop-btn:focus-visible, .embed-close-btn:focus-visible { box-shadow: inset 0 0 0 2px var(--accent); outline: none; }
    .embed-pop-btn sv-m3d-icon { width: 14px; height: 14px; }
    .embed-close-icon { width: 13px; height: 13px; pointer-events: none; }
    .embed-body { flex: 1; min-height: 0; padding-top: 4px; overflow-y: auto; display: flex; flex-direction: column; }
    .notice { flex: none; margin: 0; padding: 6px 8px; font-size: 12px; color: var(--app-fg); border-top: 1px solid var(--border); }
  `,
})
export class MaskPanel {
  protected readonly i18n = inject(I18nService);
  protected readonly mask = inject(MaskService);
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
  /** チェックを付けた区画の ID(一覧から消えた ID は数えない)。 */
  protected readonly checked = signal<ReadonlySet<string>>(this.empty);
  protected readonly sortLabelKey = computed(() => HIDE_SORT_LABEL_KEYS[this.sort()]);
  /** 一覧を出す状態か(読めた・ファイルが無い)。 */
  protected readonly listed = computed(() => this.mask.status() === 'none' || this.mask.status() === 'ready');
  protected readonly rows = computed(() => visibleHideVolumes(this.mask.rows(), this.query(), this.sort()));
  protected readonly checkedIds = computed(() => checkedHideIds(this.mask.rows(), this.checked()));
  protected readonly noneChecked = computed(() => this.checkedIds().length === 0);
  /** まとめての削除が押せないか(選んだ行が無い・書き出しの間)。 */
  protected readonly deleteDisabled = computed(() => this.noneChecked() || this.mask.locked());
  /** 直している区画の ID(客が mask の編集のセッションのときだけ)。 */
  protected readonly editingId = computed(() => (this.mask.editing() ? (this.hide.session()?.targetId ?? null) : null));
  /** 合わなかった項目の表示(「ファイル名・大きさ」のように並べる)。 */
  protected readonly mismatchText = computed(() =>
    this.mask
      .mismatch()
      .map((f) => this.i18n.t(`mask.field.${f}`))
      .join(this.i18n.t('mask.field.separator')),
  );
  /** 知らせの行の鍵と値(無ければ null)。 */
  protected readonly noticeKey = computed<{ readonly kind: string; readonly key: string; readonly params?: Readonly<Record<string, number>> } | null>(() => {
    const n = this.mask.notice();
    if (n === null) return null;
    if (n.kind === 'migrated') return { kind: n.kind, key: 'mask.notice.migrated' };
    if (n.kind === 'unreadable') return { kind: n.kind, key: 'mask.notice.unreadable', params: { count: n.count } };
    return { kind: n.kind, key: n.reason === 'denied' ? 'mask.notice.saveDenied' : 'mask.notice.saveFailed' };
  });
  /** 埋め込みの見出しの題(客の文言の鍵。§62.28.2)。 */
  protected readonly embedTitle = computed(() => this.i18n.t(this.hide.textKey(this.hide.session()?.kind === 'edit' ? 'titleEdit' : 'titleCreate')));
  /** 埋め込みの操作パネルを出すか(客が mask で、埋め込みの姿。§62.28.4)。 */
  protected readonly embedShown = computed(() => this.hide.session() !== null && this.hide.guest()?.key === 'mask' && this.#settings.settings().panels.hideVolume.dock === 'embed');
  /** 区画の本体の高さ(ResizeObserver で読む)。 */
  readonly #bodyHeight = signal(0);
  /** 分割ハンドルのドラッグの暫定値(ドラッグしていなければ null)。 */
  readonly #dragHeight = signal<number | null>(null);
  /** 出す高さ(px。出せなければ null)。スペースクリアと同じ panels.hideVolume.embedHeight。 */
  protected readonly embedHeight = computed(() => resolveHideEmbedHeight(this.#dragHeight() ?? this.#settings.settings().panels.hideVolume.embedHeight, this.#bodyHeight()));

  constructor() {
    const host = inject<ElementRef<HTMLElement>>(ElementRef).nativeElement;
    const read = (): void => this.#bodyHeight.set(host.getBoundingClientRect().height);
    const observer = typeof ResizeObserver === 'undefined' ? null : new ResizeObserver(read);
    observer?.observe(host);
    read();
    inject(DestroyRef).onDestroy(() => observer?.disconnect());
  }

  /** 行の処理の要約(パノラマ / 点群)。 */
  protected summary(row: MaskRow): string {
    return maskRowSummary(row)
      .map((k) => this.i18n.t(k))
      .join(' / ');
  }

  /** 行の編集が押せないか(始められない・読めない形・直している行)。 */
  protected editDisabled(row: MaskRow, editing: boolean): boolean {
    return editing || row.shape === null || !this.mask.canEdit();
  }

  /** 追加: 置く前のセッションを始める(押せないときは捨てる)。 */
  protected add(): void {
    if (!this.mask.canEdit()) return;
    this.mask.startCreate(null);
  }

  /** 行の編集: 編集のセッションを始める(押せないときは捨てる)。 */
  protected edit(row: MaskRow, editing: boolean): void {
    if (this.editDisabled(row, editing)) return;
    this.mask.startEdit(row.id);
  }

  /** すべて選択: 見せている行を全部チェックする。 */
  protected selectAll(): void {
    this.checked.set(new Set([...this.checked(), ...this.rows().map((v) => v.id)]));
  }

  /** 選択した輪郭を表示 / 非表示(選んだ行が無ければ捨てる)。 */
  protected bulkOutline(on: boolean): void {
    if (this.noneChecked()) return;
    this.mask.setOutlinedMany(this.checkedIds(), on);
  }

  /** 選択したマスクを削除: 見せている行のうちチェックした行で直している行を除いたものを、確認の後に除く(消えた ID のチェックは外す)。 */
  protected bulkDelete(): void {
    if (this.deleteDisabled()) return;
    const { ids } = bulkDeleteTargets(this.rows(), new Set(this.checkedIds()), this.editingId());
    if (ids.length === 0) return;
    void this.mask.removeMany(ids).then((done) => {
      if (done) this.checked.update((c) => new Set([...c].filter((id) => !ids.includes(id))));
    });
  }

  /** 行のダブルクリック: その区画を見る視点へ移る。発生元がチェックボックス・行のボタンとその内側なら何もしない。 */
  protected onRowDblclick(row: MaskRow, event: Event): void {
    if (event.target instanceof Element && event.target.closest('button, input, select, textarea') !== null) return;
    this.mask.viewVolume(row.id);
  }

  /** 分割ハンドルのドラッグ(スペースクリアの区画と同じ。離す・取り消し・捕捉を失ったときに 1 回だけ保存する)。 */
  protected startSplit(e: PointerEvent): void {
    if (e.button !== 0) return;
    e.preventDefault();
    const handle = e.currentTarget as HTMLElement;
    handle.setPointerCapture?.(e.pointerId);
    const startY = e.clientY;
    const start = this.embedHeight() ?? HIDE_EMBED_SPLIT.min;
    this.#dragHeight.set(start);
    let done = false;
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

  /** 埋め込みの「フローティング表示にする」。 */
  protected undock(): void {
    void this.#settings.patch({ panels: { hideVolume: { dock: 'float' } } });
  }
}
