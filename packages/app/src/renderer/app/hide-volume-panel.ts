// 右パネル「スペースクリア」の区画(機能設計 §62.3、詳細設計 §62.10)。移植元 MM `pc-hide-volume/pc-hide-volume-panel.html`・`.scss`(と共有の `right-panel/poi-list-panel.scss`)と、
// `app.html` の右パネルの見出し(題・名前の絞り込み欄)。上から 見出し・コマンドバー・一覧・埋め込みの操作パネル(セッションがあり埋め込みの姿のとき。分割ハンドル付き。§62.21.3)・知らせの行を置く。
// 見た目は MM の同じ class の CSS の値を写す。押せないボタンは aria-disabled で淡く描き、押下はハンドラの先頭で捨てる(MM と同じ)。ボタンの名前は aria-label、吹き出しは svTooltip(§62.10.2)。
// 一覧の状態は HideVolumeService が持ち、この部品はチェック・名前の絞り込み・並べ替え・埋め込みの高さのドラッグの暫定値だけを持つ(右パネルは区画を隠すだけで部品を作り直さない)。
import { ChangeDetectionStrategy, Component, DestroyRef, ElementRef, computed, inject, signal } from '@angular/core';
import { HIDE_VOLUME_LIMITS, type HideVolume } from '../../shared/hide-volume.ts';
import { HideVolumeService } from '../services/hide-volume.service.ts';
import { I18nService } from '../services/i18n.service.ts';
import { SettingsService } from '../services/settings.service.ts';
import { HideVolumeOpsPanel } from './hide-volume-ops-panel.ts';
import { Model3dIcon } from './model3d/model3d-icon.ts';
import { SvTooltip } from './tooltip.ts';
import { HIDE_EMBED_SPLIT, HIDE_SORT_ICONS, HIDE_SORT_LABEL_KEYS, HIDE_VOLUME_ICONS, NEXT_TITLE_SORT, bulkDeleteTargets, checkedHideIds, resolveHideEmbedHeight, toggleChecked, visibleHideVolumes, type TitleSort } from './hide-volume-ui.ts';

@Component({
  selector: 'sv-hide-volume-panel',
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [HideVolumeOpsPanel, Model3dIcon, SvTooltip],
  template: `
    <!-- 見出し(MM app.html の .right-panel-header: 題と名前の文字列絞込の欄。i アイコンと更新ボタンは持たない) -->
    <div class="hide-volume-panel-head" data-testid="hide-volume-panel-head">
      <span class="head-title">{{ i18n.t('rightToolbar.section.hideVolume') }}</span>
      <div class="head-search-wrap">
        <input type="text" class="head-search" data-testid="hide-volume-search" [placeholder]="i18n.t('hideVolume.panel.nameFilterPlaceholder')" [value]="query()" (input)="query.set($any($event.target).value)" />
        @if (query()) {
          <button type="button" class="head-search-clear" data-testid="hide-volume-search-clear" [svTooltip]="i18n.t('model3d.panel.clearSearch')" [attr.aria-label]="i18n.t('model3d.panel.clearSearch')" (click)="query.set('')">
            <svg class="icon" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" aria-hidden="true">@for (d of icons.close; track $index) {<path [attr.d]="d" />}</svg>
          </button>
        }
      </div>
    </div>
    <div class="pc-hide-panel">
      <!-- コマンドバー(MM .command-bar): 選択(全選択・選択解除)と並べ方(並べ替え)は左寄せ、まとめての操作・塗り・削除・追加は右寄せ -->
      <div class="command-bar">
        <button type="button" class="cmd-btn cmd-select-all" data-testid="hide-volume-select-all" [svTooltip]="i18n.t('hideVolume.command.selectAll')" [attr.aria-label]="i18n.t('hideVolume.command.selectAll')" (click)="selectAll()">
          <svg class="icon" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" aria-hidden="true">@for (d of icons.selectAll; track $index) {<path [attr.d]="d" />}</svg>
        </button>
        <button type="button" class="cmd-btn cmd-clear-selection" data-testid="hide-volume-clear-selection" [svTooltip]="i18n.t('hideVolume.command.clearSelection')" [attr.aria-label]="i18n.t('hideVolume.command.clearSelection')" (click)="checked.set(empty)">
          <svg class="icon" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" aria-hidden="true">@for (d of icons.clearSelection; track $index) {<path [attr.d]="d" />}</svg>
        </button>
        <span class="group-gap"></span>
        <button type="button" class="cmd-btn cmd-sort" data-testid="hide-volume-sort" [class.title-sort-active]="sort() !== 'default'" [attr.data-sort]="sort()" [svTooltip]="i18n.t(sortLabelKey())" [attr.aria-label]="i18n.t(sortLabelKey())" (click)="sort.set(nextSort[sort()])">
          <svg class="icon" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" aria-hidden="true">@for (d of icons[sortIcons[sort()]]; track $index) {<path [attr.d]="d" />}</svg>
        </button>

        <span class="spacer"></span>

        <button type="button" class="cmd-btn cmd-hide" data-testid="hide-volume-hide-selected" [svTooltip]="i18n.t('hideVolume.command.hideSelected')" [attr.aria-label]="i18n.t('hideVolume.command.hideSelected')" [attr.aria-disabled]="noneChecked() || null" (click)="bulk(true)">
          <svg class="icon" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" aria-hidden="true">@for (d of icons.hideOn; track $index) {<path [attr.d]="d" />}</svg>
        </button>
        <button type="button" class="cmd-btn cmd-unhide" data-testid="hide-volume-unhide-selected" [svTooltip]="i18n.t('hideVolume.command.unhideSelected')" [attr.aria-label]="i18n.t('hideVolume.command.unhideSelected')" [attr.aria-disabled]="noneChecked() || null" (click)="bulk(false)">
          <svg class="icon" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" aria-hidden="true">@for (d of icons.hideOff; track $index) {<path [attr.d]="d" />}</svg>
        </button>
        <button type="button" class="cmd-btn cmd-show-outline" data-testid="hide-volume-show-outline-selected" [svTooltip]="i18n.t('hideVolume.command.showOutlines')" [attr.aria-label]="i18n.t('hideVolume.command.showOutlines')" [attr.aria-disabled]="noneChecked() || null" (click)="bulkOutline(true)">
          <svg class="icon" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" aria-hidden="true">@for (d of icons.eye; track $index) {<path [attr.d]="d" />}</svg>
        </button>
        <button type="button" class="cmd-btn cmd-hide-outline" data-testid="hide-volume-hide-outline-selected" [svTooltip]="i18n.t('hideVolume.command.hideOutlines')" [attr.aria-label]="i18n.t('hideVolume.command.hideOutlines')" [attr.aria-disabled]="noneChecked() || null" (click)="bulkOutline(false)">
          <svg class="icon" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" aria-hidden="true">@for (d of icons.eyeOff; track $index) {<path [attr.d]="d" />}</svg>
        </button>

        <!-- 塗る範囲(底面だけ / 全面)のトグル。いつも押せる(§62.24.8) -->
        <span class="group-gap"></span>
        <button type="button" class="cmd-btn cmd-fill" data-testid="hide-volume-fill" [class.fill-all-active]="fillAll()" [attr.aria-pressed]="fillAll()" [svTooltip]="i18n.t('hideVolume.command.fillAllFaces')" [attr.aria-label]="i18n.t('hideVolume.command.fillAllFaces')" (click)="toggleFill()">
          <svg class="icon" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" aria-hidden="true">@for (d of icons.fillAll; track $index) {<path [attr.d]="d" />}</svg>
        </button>

        <!-- まとめての削除は一覧に行があるときだけ出し、選んだ行があれば押せる(セッションの間も。直している行は対象から外す) -->
        @if (hide.volumes().length > 0) {
          <span class="group-gap"></span>
          <button type="button" class="cmd-btn cmd-delete" data-testid="hide-volume-delete-selected" [svTooltip]="i18n.t('hideVolume.command.deleteSelected')" [attr.aria-label]="i18n.t('hideVolume.command.deleteSelected')" [attr.aria-disabled]="noneChecked() || null" (click)="bulkDelete()">
            <svg class="icon" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" aria-hidden="true">@for (d of icons.trash; track $index) {<path [attr.d]="d" />}</svg>
          </button>
        }

        <!-- 追加(MM と同じ: 置く前のセッションを始め、次に点群をクリックした点を中心に矩形を置く。§62.10) -->
        <span class="group-gap"></span>
        <button type="button" class="cmd-btn cmd-add" data-testid="hide-volume-add" [svTooltip]="i18n.t('hideVolume.command.add')" [attr.aria-label]="i18n.t('hideVolume.command.add')" [attr.aria-disabled]="!hide.canStart() || null" (click)="add()">
          <svg class="icon" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" aria-hidden="true">@for (d of icons.add; track $index) {<path [attr.d]="d" />}</svg>
        </button>
      </div>

      <!-- 一覧の場所(MM .list-area: 行・空・該当なしのどれでも残りの高さを取る)。行が 0 件でも埋め込みの宿を区画の下端に置き、
           分割ハンドルを動かしたとき埋め込みの上端が動くようにする(§62.21.3) -->
      <div class="list-area" data-testid="hide-volume-list-area">
        @if (hide.volumes().length === 0) {
          <p class="empty" data-testid="hide-volume-empty">{{ i18n.t('hideVolume.panel.empty') }}</p>
        } @else if (rows().length === 0) {
          <p class="empty no-match" data-testid="hide-volume-no-match">{{ i18n.t('hideVolume.panel.noMatch') }}</p>
        } @else {
          <ul class="volume-list" data-testid="hide-volume-list">
            @for (v of rows(); track v.id) {
              @let editing = editingId() === v.id;
              @let outlined = hide.outlined().has(v.id);
              <!-- 行のダブルクリックでその立体を見る視点へ移る(チェックボックス・行のボタンの上は除く。選んだ状態は作らない)。除去 ON の行は背景で強調する(MM と同じ)。
                   ホバーで 3D 表示の枠線をマゼンタにする(直している行は除く) -->
              <li class="volume-row" data-testid="hide-volume-row" [attr.data-id]="v.id" [class.editing]="editing" [class.selected]="checked().has(v.id)" [class.removing]="v.enabled" (dblclick)="onRowDblclick(v, $event)" (mouseenter)="hide.setHover(v.id)" (mouseleave)="hide.setHover(null)">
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
                  <!-- 行のボタン: 除去の入切・形状の表示・編集(MM と同じ並び) -->
                  <div class="row-actions">
                    <button type="button" class="status-icon hide-toggle" data-testid="hide-volume-toggle" [class.on]="v.enabled" [attr.aria-pressed]="v.enabled" [attr.aria-disabled]="editing || null" [svTooltip]="i18n.t(v.enabled ? 'hideVolume.row.hideOff' : 'hideVolume.row.hideOn')" svTooltipPosition="left" [attr.aria-label]="i18n.t(v.enabled ? 'hideVolume.row.hideOff' : 'hideVolume.row.hideOn')" (click)="!editing && hide.toggle(v.id, !v.enabled)">
                      <svg class="icon" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" aria-hidden="true">@for (d of v.enabled ? icons.hideOn : icons.hideOff; track $index) {<path [attr.d]="d" />}</svg>
                    </button>
                    <button type="button" class="status-icon outline-toggle" data-testid="hide-volume-outline-toggle" [class.on]="outlined" [attr.aria-pressed]="outlined" [attr.aria-disabled]="editing || null" [svTooltip]="i18n.t(outlined ? 'hideVolume.row.hideOutline' : 'hideVolume.row.showOutline')" svTooltipPosition="left" [attr.aria-label]="i18n.t(outlined ? 'hideVolume.row.hideOutline' : 'hideVolume.row.showOutline')" (click)="!editing && hide.setOutlined(v.id, !outlined)">
                      <svg class="icon" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" aria-hidden="true">@for (d of outlined ? icons.eye : icons.eyeOff; track $index) {<path [attr.d]="d" />}</svg>
                    </button>
                    <button type="button" class="status-icon edit" data-testid="hide-volume-edit" [attr.aria-disabled]="!hide.canStart() || editing || null" [svTooltip]="i18n.t('hideVolume.row.edit')" svTooltipPosition="left" [attr.aria-label]="i18n.t('hideVolume.row.edit')" (click)="edit(v.id, editing)">
                      <svg class="icon" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" aria-hidden="true">@for (d of icons.edit; track $index) {<path [attr.d]="d" />}</svg>
                    </button>
                  </div>
                </div>
              </li>
            }
          </ul>
        }
      </div>

      <!-- 埋め込みの操作パネル(MM panel-embed-split: 一覧の下に分割ハンドルと箱。見出しの行はスクロールの外。セッションがあり埋め込みの姿のとき。§62.21.3) -->
      @if (embedShown()) {
        @if (embedHeight(); as h) {
          <div class="embed-splitter" data-testid="hide-volume-embed-split" role="separator" aria-orientation="horizontal" (pointerdown)="startSplit($event)"></div>
          <div class="embed-host" data-testid="hide-volume-embed" [style.height.px]="h">
            <div class="embed-header">
              <span class="embed-title" data-testid="hide-volume-ops-title" (dblclick)="hide.viewSession()">{{ embedTitle() }}</span>
              <button type="button" class="embed-pop-btn" data-testid="hide-volume-panel-float" [svTooltip]="i18n.t('model3d.dock.undock')" svTooltipPosition="left" [attr.aria-label]="i18n.t('model3d.dock.undock')" (click)="undock()"><sv-m3d-icon name="undock" /></button>
              <button type="button" class="embed-close-btn" data-testid="hide-volume-ops-close" [svTooltip]="i18n.t('hideVolume.editor.close')" svTooltipPosition="left" [attr.aria-label]="i18n.t('hideVolume.editor.close')" (click)="hide.cancel()">
                <svg class="embed-close-icon" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" aria-hidden="true">@for (d of icons.close; track $index) {<path [attr.d]="d" />}</svg>
              </button>
            </div>
            <div class="embed-body">
              <sv-hide-volume-ops-panel />
            </div>
          </div>
        }
      }

      <!-- 知らせの行(区画の最下段。除去 ON の上限) -->
      @if (hide.notice() === 'hideLimit') {
        <p class="notice" role="status" data-testid="hide-volume-notice">{{ i18n.t('hideVolume.notice.hideLimit', { max: maxEnabled }) }}</p>
      }
    </div>
  `,
  styles: `
    :host { display: flex; flex-direction: column; flex: 1; min-height: 0; }
    /* 見出し(MM app.html の .right-panel-header・.header-title・.header-search-wrap・.header-search・.header-search-clear。3D モデルの区画と同じ値) */
    .hide-volume-panel-head { flex: none; display: flex; align-items: center; height: 34px; padding: 0 6px 0 12px; font-size: 13px; font-weight: 600; border-bottom: 1px solid var(--border); }
    .head-title { flex: none; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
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
    /* 一覧の場所(MM pc-hide-volume-panel.scss の .list-area)。行が 0 件(空・該当なし)でも残りの高さを取り、埋め込みの宿を区画の下端へ押し下げる */
    .list-area { display: flex; flex-direction: column; flex: 1; min-height: 0; }
    /* 一覧(MM .volume-list・.volume-row) */
    .volume-list { list-style: none; margin: 0; padding: 0; border-top: 1px solid var(--border); overflow-y: auto; overflow-anchor: none; flex: 1; min-height: 0; }
    .volume-row { display: flex; flex-direction: column; gap: 4px; padding: 7px 8px; border-bottom: 1px solid var(--border); user-select: none; }
    .volume-row:hover { background: var(--hover-bg); }
    .volume-row.removing { background: var(--active-bg); }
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
    /* 埋め込みの宿(MM panel-embed-split.ts の値。分割ハンドルは当たり 10px・レイアウト上 6px(10 − 2 − 2)で、中央に 1px の線と 24 × 2px の握り) */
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
    /* 知らせの行(MM poi-list-panel.scss の .notice) */
    .notice { flex: none; margin: 0; padding: 6px 8px; font-size: 12px; color: var(--app-fg); border-top: 1px solid var(--border); }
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
  /** 除去 ON の上限(知らせの {max})。 */
  protected readonly maxEnabled = HIDE_VOLUME_LIMITS.maxEnabled;
  /** 埋め込みの見出しの題(追加か編集か)。 */
  protected readonly embedTitle = computed(() => this.i18n.t(this.hide.session()?.kind === 'edit' ? 'hideVolume.editor.titleEdit' : 'hideVolume.editor.titleCreate'));
  /** 埋め込みの操作パネルを出すか(スペースクリアのセッションがあり、埋め込みの姿。客のセッションは客の区画に埋め込む。§62.28.4)。 */
  protected readonly embedShown = computed(() => this.hide.session() !== null && this.hide.guest() === null && this.#settings.settings().panels.hideVolume.dock === 'embed');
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
    if (!this.hide.canStart()) return;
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

  /** 選択した形状を表示 / 非表示(選んだ行が無ければ捨てる。除去の入切は変えない)。 */
  protected bulkOutline(on: boolean): void {
    if (this.noneChecked()) return;
    this.hide.setOutlinedMany(this.checkedIds(), on);
  }

  /** 選択したスペースクリアを削除: 見せている行のうちチェックした行で直している行を除いたものを、確認の後に除く(セッションの間も。消えた ID のチェックは外す)。 */
  protected bulkDelete(): void {
    if (this.noneChecked()) return;
    const { ids, excluded } = bulkDeleteTargets(this.rows(), new Set(this.checkedIds()), this.editingId());
    void this.hide.removeMany(ids, excluded).then((done) => {
      if (done) this.checked.update((c) => new Set([...c].filter((id) => !ids.includes(id))));
    });
  }

  /** 行のダブルクリック: その立体を見る視点へ移る(選択・入切・形状の表示は変えない。セッションの間も移る)。発生元がチェックボックス・行のボタンとその内側なら何もしない(MM isPcHideRowDblclickIgnored)。 */
  protected onRowDblclick(v: HideVolume, event: Event): void {
    if (event.target instanceof Element && event.target.closest('button, input, select, textarea') !== null) return;
    this.hide.viewVolume(v.id);
  }

  /** 埋め込みの「フローティング表示にする」。 */
  protected undock(): void {
    void this.#settings.patch({ panels: { hideVolume: { dock: 'float' } } });
  }
}
