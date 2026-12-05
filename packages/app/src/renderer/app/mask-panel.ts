// 右パネル「マスク」の区画(詳細設計 §73.5、統合の手順 4 の設計 §5.5)。作りはスペースクリアの区画(hide-volume-panel.ts。詳細設計 §62.10)に合わせる:
// 上から 見出し(題・名前の絞り込み欄)・コマンドバー・書き出しの進み具合と結果の行(§73.9)・状態の行・一覧(3D の区画の後にパノラマのマスク。§73.24)・埋め込みの操作パネル(客が mask で埋め込みの姿のとき。§62.28.4)・知らせの行。
// コマンドバーの「追加 ▾」は区画(3D)とパノラマに描く(矩形・多角形)のメニュー(§73.24.2)。
// 行の 3 行目に写るパノラマの数を出し、ヘルパーがあきらめた後は知らせと「もう一度試す」を出す(数は MaskPreviewService。§73.13.3)。
// コマンドバーの下にプレビューの入切の行と待ちの印を出す(§73.14.4)。
// 一覧の状態は MaskService が持ち、この部品はチェック・名前の絞り込み・並べ替え・埋め込みの高さのドラッグの暫定値だけを持つ。
// 押せないボタンは aria-disabled で淡く描き、押下はハンドラの先頭で捨てる(スペースクリアの区画と同じ)。
import { ChangeDetectionStrategy, Component, DestroyRef, ElementRef, computed, inject, linkedSignal, signal, type Signal } from '@angular/core';
import { HideVolumeService } from '../services/hide-volume.service.ts';
import { I18nService } from '../services/i18n.service.ts';
import { MaskPreviewService } from '../services/mask-preview.service.ts';
import { MaskService, type MaskExportState, type MaskRow } from '../services/mask.service.ts';
import { PanoViewService } from '../services/pano-view.service.ts';
import { SettingsService } from '../services/settings.service.ts';
import { SiteService } from '../services/site.service.ts';
import { HideVolumeEmbed } from './hide-volume-embed.ts';
import { HIDE_SORT_ICONS, HIDE_SORT_LABEL_KEYS, HIDE_VOLUME_ICONS, NEXT_TITLE_SORT, bulkDeleteTargets, checkedHideIds, toggleChecked, visibleHideVolumes, type TitleSort } from './hide-volume-ui.ts';
import { maskCountNotes, maskCountText } from './mask-count-ui.ts';
import { maskPanoPlaceText, maskPanoRows, type MaskPanoRow } from './mask-pano-rows.ts';
import { MASK_EXPORT_PHASE_KEYS, elapsedParts, maskExportErrorKey, maskExportWarningKey, maskRowSummary } from './mask-ui.ts';
import { SvTooltip } from './tooltip.ts';

/** 区画の入切の行のプレビュー(§73.14.4・§73.15.2・§73.16.2)。 */
type MaskPreviewToggle = 'panoPreview' | 'overlay' | 'cloudPreview';

@Component({
  selector: 'sv-mask-panel',
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [HideVolumeEmbed, SvTooltip],
  host: { '(document:pointerdown)': 'onDocumentPointer($event)', '(document:keydown.escape)': 'addMenu.set(false)' },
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

        <!-- まとめての削除は一覧に行(3D の区画かパノラマのマスク)があるときだけ出し、選んだ行があり書き込めるときに押せる(直している行は対象から外す) -->
        @if (hasAny()) {
          <span class="group-gap"></span>
          <button type="button" class="cmd-btn" data-testid="mask-delete-selected" [svTooltip]="i18n.t('mask.command.deleteSelected')" [attr.aria-label]="i18n.t('mask.command.deleteSelected')" [attr.aria-disabled]="deleteDisabled() || null" (click)="bulkDelete()">
            <svg class="icon" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" aria-hidden="true">@for (d of icons.trash; track $index) {<path [attr.d]="d" />}</svg>
          </button>
        }

        <!-- 追加 ▾(§73.24.2): 押すとメニューを開く。区画(3D)は今の追加(置く前のセッションを始め、次に点群をクリックした点を中心に矩形を置く。§73.5.2)、
             パノラマに描く(矩形・多角形)はパノラマのマスクの追加のセッション(§73.21.1)。メニューの作りは計測の区画の書き出しのドロップダウン(measure-panel.ts)と同じ -->
        <span class="group-gap"></span>
        <span class="add-menu-wrap">
          <button type="button" class="cmd-btn add-btn" data-testid="mask-add" aria-haspopup="menu" [attr.aria-expanded]="addMenu()" [svTooltip]="i18n.t('hideVolume.command.add')" [attr.aria-label]="i18n.t('hideVolume.command.add')" [attr.aria-disabled]="!mask.canEdit() || null" (click)="toggleAddMenu()">
            <svg class="icon" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" aria-hidden="true">@for (d of icons.add; track $index) {<path [attr.d]="d" />}</svg><span class="caret" aria-hidden="true">▾</span>
          </button>
          @if (addMenu()) {
            <div class="add-menu" role="menu" data-testid="mask-add-menu">
              <button type="button" role="menuitem" data-testid="mask-add-volume" [attr.aria-disabled]="!mask.canEdit() || null" (click)="add()">{{ i18n.t('mask.add.volume') }}</button>
              <button type="button" role="menuitem" data-testid="mask-add-pano-rect" [attr.aria-disabled]="panoAddDisabled() || null" [svTooltip]="panoAddTip()" svTooltipPosition="left" (click)="addPano('rect')">{{ i18n.t('mask.add.panoRect') }}</button>
              <button type="button" role="menuitem" data-testid="mask-add-pano-polygon" [attr.aria-disabled]="panoAddDisabled() || null" [svTooltip]="panoAddTip()" svTooltipPosition="left" (click)="addPano('polygon')">{{ i18n.t('mask.add.panoPolygon') }}</button>
            </div>
          }
        </span>
        <!-- 書き出し(押せないときは理由をツールチップに出す。§73.9.3) -->
        <span class="group-gap"></span>
        <button type="button" class="cmd-btn text" data-testid="mask-export" [svTooltip]="exportBlockText()" [attr.aria-disabled]="mask.exportBlock() !== null || null" (click)="runExport()">{{ i18n.t('mask.export.button') }}</button>
      </div>

      <!-- プレビューの入切の行(§73.14.4)。使えないときは押せない姿で、理由をツールチップに出す。入切は 1 行に 1 つ(足すときは行と previewToggles を 1 つずつ足す) -->
      <div class="preview-row" data-testid="mask-preview-row">
        <button type="button" class="toggle-btn" data-testid="mask-toggle-pano-preview" [class.on]="previewToggles.panoPreview.on()" [attr.aria-pressed]="previewToggles.panoPreview.on()" [attr.aria-disabled]="preview.block() !== null || null" [svTooltip]="previewTip('panoPreview')" (click)="togglePreview('panoPreview')">{{ i18n.t('mask.preview.toggle.panoPreview') }}</button>
        <button type="button" class="toggle-btn" data-testid="mask-toggle-overlay" [class.on]="previewToggles.overlay.on()" [attr.aria-pressed]="previewToggles.overlay.on()" [attr.aria-disabled]="preview.block() !== null || null" [svTooltip]="previewTip('overlay')" (click)="togglePreview('overlay')">{{ i18n.t('mask.preview.toggle.overlay') }}</button>
        <button type="button" class="toggle-btn" data-testid="mask-toggle-cloud-preview" [class.on]="previewToggles.cloudPreview.on()" [attr.aria-pressed]="previewToggles.cloudPreview.on()" [attr.aria-disabled]="preview.block() !== null || null" [svTooltip]="previewTip('cloudPreview')" (click)="togglePreview('cloudPreview')">{{ i18n.t('mask.preview.toggle.cloudPreview') }}</button>
        <span class="spacer"></span>
        @if (preview.panoPreviewBusy() || preview.cloudPreviewBusy()) {
          <span class="preview-busy" role="status" data-testid="mask-preview-busy">{{ i18n.t('mask.preview.busy') }}</span>
        } @else if (preview.panoPreviewFailed()) {
          <span class="preview-failed" role="status" data-testid="mask-preview-failed">{{ i18n.t('mask.preview.failed') }}</span>
        }
        <!-- 重ね表示・点群のプレビューの失敗の印(パノラマのプレビューと同じ姿。§73.15.2・§73.16.2) -->
        @if (preview.overlayFailed()) {
          <span class="preview-failed" role="status" data-testid="mask-overlay-failed">{{ i18n.t('mask.preview.overlayFailed') }}</span>
        }
        @if (preview.cloudPreviewFailed()) {
          <span class="preview-failed" role="status" data-testid="mask-cloud-preview-failed">{{ i18n.t('mask.preview.cloudFailed') }}</span>
        }
      </div>

      <!-- 書き出しの進み具合(段の名前・棒・取り消し。total が 0 なら不定の棒)と結果の行(§73.9.3) -->
      @switch (exportState().kind) {
        @case ('running') {
          @if (running(); as r) {
            <div class="export-row" role="status" data-testid="mask-export-progress">
              <span class="export-phase" data-testid="mask-export-phase">{{ phaseText(r) }}</span>
              <div class="bar" [class.indeterminate]="r.total === 0"><div class="fill" [style.width.%]="r.total === 0 ? null : (r.done / r.total) * 100"></div></div>
              @if (r.total > 0) {
                <span class="export-count" data-testid="mask-export-count">{{ i18n.t('mask.export.count', { done: r.done, total: r.total }) }}</span>
              }
              <button type="button" class="btn" data-testid="mask-export-abort" [disabled]="r.aborting" (click)="mask.exportAbort()">{{ i18n.t('mask.export.abort') }}</button>
            </div>
          }
        }
        @case ('idle') {}
        @default {
          <div class="export-row result" role="status" data-testid="mask-export-result" [attr.data-kind]="exportState().kind" [class.problem]="exportState().kind === 'failed'">
            <div class="export-result-line">
              <span class="export-message" data-testid="mask-export-message">{{ resultText() }}</span>
              <button type="button" class="head-search-clear" data-testid="mask-export-dismiss" [svTooltip]="i18n.t('mask.export.dismiss')" [attr.aria-label]="i18n.t('mask.export.dismiss')" (click)="mask.exportDismiss()">
                <svg class="icon" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" aria-hidden="true">@for (d of icons.close; track $index) {<path [attr.d]="d" />}</svg>
              </button>
            </div>
            @if (exportState().kind === 'done') {
              <!-- NVD の書き出しの注記(上面の図は元のまま写した)。書き出した入力が NVD のときだけ出す(詳細設計 §75.2) -->
              @if (exportNvd()) {
                <p class="export-nvd-note" data-testid="mask-export-nvd-note">{{ i18n.t('mask.export.nvdNote') }}</p>
              }
              <div class="state-actions">
                <button type="button" class="btn" data-testid="mask-export-reveal" (click)="mask.exportReveal()">{{ i18n.t('mask.export.reveal') }}</button>
                <button type="button" class="btn" data-testid="mask-export-open" (click)="openExport()">{{ i18n.t(exportNvd() ? 'mask.export.openNvd' : 'mask.export.open') }}</button>
              </div>
              <!-- 「この bundle を開く」(NVD は「この NVD を開く」)が失敗した(reject・Result の失敗・足せない)ときの知らせ。この結果の行の間だけ出す -->
              @if (openFailed()) {
                <p class="export-open-failed" data-testid="mask-export-open-failed">{{ i18n.t(exportNvd() ? 'mask.export.openFailedNvd' : 'mask.export.openFailed') }}</p>
              }
            }
            @if (warningLines().length > 0) {
              <details class="export-warnings" data-testid="mask-export-warnings">
                <summary>{{ i18n.t('mask.export.warnings', { count: warningLines().length }) }}</summary>
                <ul>
                  @for (w of warningLines(); track $index) {
                    <li>{{ w }}</li>
                  }
                </ul>
              </details>
            }
          </div>
        }
      }

      <!-- 状態の行(読み込み中・別の bundle・読めない・失敗。§73.5.3)。「新しく始める」は別の bundle・読めないときだけ(失敗は一時のことがあるので「読み直す」だけ) -->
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
              <button type="button" class="btn" data-testid="mask-reset" (click)="resetProject()">{{ i18n.t('mask.panel.reset') }}</button>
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
              <button type="button" class="btn" data-testid="mask-reset" (click)="resetProject()">{{ i18n.t('mask.panel.reset') }}</button>
            </div>
          </div>
        }
        @case ('error') {
          <div class="state problem" role="alert" data-testid="mask-error">
            <p>{{ i18n.t('mask.panel.error') }}</p>
            <div class="state-actions">
              <button type="button" class="btn" data-testid="mask-reload" (click)="mask.reload()">{{ i18n.t('mask.panel.reload') }}</button>
            </div>
          </div>
        }
      }

      <!-- ヘルパーがあきらめた(続けて落ちた)・使えない(道具の確かめの失敗・起こせない)ときの知らせと「もう一度試す」(§73.13.3) -->
      @if (preview.block() === 'stopped' || preview.block() === 'unavailable') {
        <div class="state problem" role="alert" data-testid="mask-service-notice">
          <p>{{ i18n.t(preview.block() === 'stopped' ? 'mask.service.stopped' : 'mask.service.unavailable') }}</p>
          <div class="state-actions">
            <button type="button" class="btn" data-testid="mask-service-retry" (click)="preview.retry()">{{ i18n.t('mask.service.retry') }}</button>
          </div>
        </div>
      }

      <!-- 一覧の場所(行が 0 件でも残りの高さを取り、埋め込みの宿を区画の下端へ押し下げる。§62.21.3 と同じ) -->
      <div class="list-area" data-testid="mask-list-area">
        @if (listed()) {
          @if (!hasAny()) {
            <p class="empty" data-testid="mask-empty">{{ i18n.t('mask.panel.empty') }}</p>
          } @else if (rows().length === 0 && visiblePanoRows().length === 0) {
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
                      <!-- 3 行目: 写るパノラマの数(§73.13.3)。形の読めない区画は数えない。使えないときは「—」で、理由をツールチップに出す -->
                      @if (v.shape !== null) {
                        <span class="volume-meta volume-count" data-testid="mask-count" [svTooltip]="countBlockText()" svTooltipPosition="left">{{ countText(v) }}</span>
                      }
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
              <!-- パノラマのマスク(§73.24.1): 見出しは見せる行が 1 件以上のときだけ。行のダブルクリックで描いたパノラマへ移り形の中心を向く(開けない行は捨てる)。
                   描いたパノラマが見つからない・表示していない行はダブルクリックと編集を押せない(チェックと削除はできる) -->
              @if (visiblePanoRows().length > 0) {
                <li class="pano-heading" data-testid="mask-pano-heading" role="presentation">{{ i18n.t('mask.panoRow.heading') }}</li>
              }
              @for (p of visiblePanoRows(); track p.id) {
                @let editing = panoEditingId() === p.id;
                @let outlined = mask.outlined().has(p.id);
                <li class="volume-row" data-testid="mask-pano-row" [attr.data-id]="p.id" [attr.data-can-open]="p.canOpen" [class.editing]="editing" [class.selected]="checked().has(p.id)" (dblclick)="onPanoRowDblclick(p, $event)" (mouseenter)="mask.setHover(p.id)" (mouseleave)="mask.setHover(null)">
                  <div class="volume-row-top">
                    <input type="checkbox" class="row-check" data-testid="mask-pano-row-check" [checked]="checked().has(p.id)" [attr.aria-label]="i18n.t('hideVolume.row.select')" (change)="checked.set(toggle(checked(), p.id))" />
                    <div class="volume-info">
                      <div class="volume-title-line">
                        <span class="volume-name" data-testid="mask-pano-name">{{ p.name }}</span>
                        @if (editing) {
                          <span class="editing-mark" data-testid="mask-pano-editing">{{ i18n.t('hideVolume.row.editing') }}</span>
                        }
                      </div>
                      <!-- 2 行目: 処理の要約(パノラマだけ)。3 行目: 描いたパノラマ -->
                      <span class="volume-meta" data-testid="mask-pano-summary">{{ p.summary }}</span>
                      <span class="volume-meta" data-testid="mask-pano-place" [class.problem]="!p.canOpen">{{ panoPlace(p) }}</span>
                    </div>
                    <div class="row-actions">
                      <button type="button" class="status-icon outline-toggle" data-testid="mask-pano-outline-toggle" [class.on]="outlined" [attr.aria-pressed]="outlined" [attr.aria-disabled]="editing || null" [svTooltip]="i18n.t(outlined ? 'hideVolume.row.hideOutline' : 'hideVolume.row.showOutline')" svTooltipPosition="left" [attr.aria-label]="i18n.t(outlined ? 'hideVolume.row.hideOutline' : 'hideVolume.row.showOutline')" (click)="!editing && mask.setOutlined(p.id, !outlined)">
                        <svg class="icon" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" aria-hidden="true">@for (d of outlined ? icons.eye : icons.eyeOff; track $index) {<path [attr.d]="d" />}</svg>
                      </button>
                      <button type="button" class="status-icon edit" data-testid="mask-pano-edit" [attr.aria-disabled]="panoEditDisabled(p) || null" [svTooltip]="i18n.t(p.canOpen ? 'hideVolume.row.edit' : 'mask.panoRow.cannotOpen')" svTooltipPosition="left" [attr.aria-label]="i18n.t('hideVolume.row.edit')" (click)="editPano(p)">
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

      <!-- 埋め込みの操作パネル(客が mask で、埋め込みの姿のとき。枠はスペースクリアと共有の sv-hide-volume-embed で、高さの設定も共有する。§62.28.4) -->
      @if (embedShown()) {
        <sv-hide-volume-embed [heading]="embedTitle()" [bodyHeight]="bodyHeight()" />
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
    /* プレビューの入切の行(§73.14.4)。入はアクセントの色で縁取る */
    .preview-row { flex: none; display: flex; flex-wrap: wrap; align-items: center; gap: 4px; margin: 0 8px 6px; font-size: 12px; }
    .toggle-btn { height: 24px; padding: 0 8px; font-size: 12px; color: var(--muted); background: none; border: 1px solid var(--border); border-radius: 12px; cursor: pointer; }
    .toggle-btn.on { color: var(--accent); border-color: var(--accent); background: color-mix(in srgb, var(--accent) 12%, transparent); }
    .toggle-btn:hover:not([aria-disabled='true']) { background: var(--hover-bg); }
    .toggle-btn[aria-disabled='true'] { opacity: 0.4; cursor: default; }
    .toggle-btn:focus-visible { box-shadow: inset 0 0 0 2px var(--accent); outline: none; }
    .preview-busy, .preview-failed { flex: none; color: var(--muted); }
    .preview-failed { color: var(--state-danger-text); }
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
    /* パノラマのマスクの見出し(§73.24.1)と、開けないパノラマの欄 */
    .pano-heading { padding: 6px 8px 4px; font-size: 11px; font-weight: 600; color: var(--muted); border-bottom: 1px solid var(--border); }
    .volume-meta.problem { color: var(--state-danger-text); }
    /* 追加 ▾ のメニュー(計測の区画の書き出しのドロップダウン .export-menu と同じ値。右寄せのコマンドバーなので右端に揃える。§73.24.2) */
    .add-menu-wrap { position: relative; display: flex; }
    .cmd-btn.add-btn { width: auto; padding: 0 3px 0 5px; gap: 1px; }
    .cmd-btn.add-btn .caret { font-size: 9px; line-height: 1; }
    .add-menu { position: absolute; top: 100%; right: 0; z-index: 5; display: flex; flex-direction: column; min-width: 96px; margin-top: 2px; padding: 2px 0; background: var(--panel-bg); border: 1px solid var(--control-border); border-radius: 4px; box-shadow: 0 2px 8px rgba(0, 0, 0, 0.2); }
    .add-menu button { padding: 4px 10px; font-size: 12px; text-align: left; white-space: nowrap; color: var(--app-fg); background: none; border: 0; cursor: pointer; }
    .add-menu button:hover:not([aria-disabled='true']), .add-menu button:focus-visible { background: var(--hover-bg); }
    .add-menu button[aria-disabled='true'] { opacity: 0.4; cursor: default; }
    .cmd-btn.text { width: auto; padding: 0 8px; font-size: 12px; }
    .export-row { flex: none; display: flex; align-items: center; gap: 6px; margin: 0 8px 6px; font-size: 12px; }
    .export-row.result { flex-direction: column; align-items: stretch; gap: 4px; }
    .export-row.problem .export-message { color: var(--state-danger-text); }
    .export-phase { flex: none; }
    .export-count { flex: none; color: var(--muted); font-variant-numeric: tabular-nums; }
    .export-result-line { display: flex; align-items: flex-start; gap: 4px; }
    .export-message { flex: 1; min-width: 0; overflow-wrap: anywhere; }
    .export-open-failed { margin: 0; color: var(--state-danger-text); }
    /* NVD の注記は注意の見出し(.export-warnings summary)と同じ色(詳細設計 §75.2) */
    .export-nvd-note { margin: 0; color: var(--muted); }
    .export-warnings summary { cursor: pointer; color: var(--muted); }
    .export-warnings ul { margin: 4px 0 0; padding-left: 16px; }
    /* 進み具合の棒は AI のラベル付けの区画(ai-label-section.ts)と同じ値。total が 0 のときは不定の棒 */
    .bar { flex: 1; min-width: 40px; height: 8px; background: var(--surface); border: 1px solid var(--border); border-radius: 4px; overflow: hidden; }
    .bar .fill { height: 100%; background: var(--accent); }
    .bar.indeterminate .fill { width: 30%; animation: mask-export-indeterminate 1.2s ease-in-out infinite; }
    @keyframes mask-export-indeterminate { from { transform: translateX(-100%); } to { transform: translateX(340%); } }
    .notice { flex: none; margin: 0; padding: 6px 8px; font-size: 12px; color: var(--app-fg); border-top: 1px solid var(--border); }
  `,
})
export class MaskPanel {
  protected readonly i18n = inject(I18nService);
  protected readonly mask = inject(MaskService);
  protected readonly preview = inject(MaskPreviewService);
  protected readonly hide = inject(HideVolumeService);
  readonly #settings = inject(SettingsService);
  readonly #panoView = inject(PanoViewService);
  readonly #site = inject(SiteService);
  readonly #host = inject<ElementRef<HTMLElement>>(ElementRef).nativeElement;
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
  /** パノラマのマスクの行(MaskService.masks2d の順。§73.24.1)。 */
  protected readonly panoRows = computed(() =>
    maskPanoRows(this.mask.masks2d(), { shown: new Set(this.#panoView.panos().map((p) => p.imageId)), datasets: this.#site.datasets(), t: (k, p) => this.i18n.t(k, p) }),
  );
  /** 見せるパノラマのマスクの行(名前の絞り込みと並びは 3D の区画と同じ。§73.24.3)。 */
  protected readonly visiblePanoRows = computed(() => visibleHideVolumes(this.panoRows(), this.query(), this.sort()));
  /** 一覧に行(3D の区画かパノラマのマスク)があるか。 */
  protected readonly hasAny = computed(() => this.mask.rows().length > 0 || this.mask.masks2d().length > 0);
  /** チェックを付けた行の ID(3D の区画、続けてパノラマのマスク。一覧から消えた ID は数えない)。 */
  protected readonly checkedIds = computed(() => [...checkedHideIds(this.mask.rows(), this.checked()), ...checkedHideIds(this.panoRows(), this.checked())]);
  protected readonly noneChecked = computed(() => this.checkedIds().length === 0);
  /** まとめての削除が押せないか(選んだ行が無い・書き出しの間)。 */
  protected readonly deleteDisabled = computed(() => this.noneChecked() || this.mask.locked());
  /** 直している区画の ID(客が mask の編集のセッションのときだけ)。 */
  protected readonly editingId = computed(() => (this.mask.editing() ? (this.hide.session()?.targetId ?? null) : null));
  /** セッションで直しているパノラマのマスクの ID(追加・セッション無しは null)。 */
  protected readonly panoEditingId = computed(() => this.mask.panoSession()?.start.id ?? null);
  /** 「追加 ▾」のメニューを開いているか。始められる・始められないが替わったら閉じる(開いたまま押せない項目を残さない。§73.24.2)。 */
  protected readonly addMenu = linkedSignal({ source: () => this.mask.canEdit(), computation: () => false });
  /** パノラマに描く(矩形・多角形)を押せないか(3D の区画と同じ条件に加え、パノラマの表示でないとき。§73.24.2)。 */
  protected readonly panoAddDisabled = computed(() => !this.mask.canEdit() || this.#panoView.kind() !== 'pano');
  /** パノラマに描くのツールチップ(点群の表示では「パノラマの表示で使えます」。ほかは出さない)。 */
  protected readonly panoAddTip = computed(() => (this.#panoView.kind() !== 'pano' ? this.i18n.t('mask.add.panoOnly') : null));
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
  /** 埋め込みの見出しの題(客の文言の鍵。§62.28.2。よそのセッションならその title。§62.28.7)。 */
  protected readonly embedTitle = computed(() => this.hide.foreign()?.title() ?? this.i18n.t(this.hide.textKey(this.hide.session()?.kind === 'edit' ? 'titleEdit' : 'titleCreate')));
  /** 埋め込みの操作パネルを出すか(客が mask か、よそのセッションの区画が mask で、埋め込みの姿。§62.28.4・§62.28.7)。 */
  protected readonly embedShown = computed(
    () => ((this.hide.session() !== null && this.hide.guest()?.key === 'mask') || this.hide.foreign()?.section === 'mask') && this.#settings.settings().panels.hideVolume.dock === 'embed',
  );
  protected readonly exportState = this.mask.exportState;
  /** running の書き出しの状態(running でなければ null)。 */
  protected readonly running = computed(() => {
    const s = this.mask.exportState();
    return s.kind === 'running' ? s : null;
  });
  /** 「書き出し…」を押せない理由の文(押せれば null でツールチップを出さない)。 */
  protected readonly exportBlockText = computed(() => {
    const block = this.mask.exportBlock();
    return block === null ? null : this.i18n.t(`mask.export.block.${block}`);
  });
  /** 結果の行の文(done はファイル名と掛かった時間、aborted は取りやめ、failed は誤りの符号の訳。§73.9.3)。 */
  protected readonly resultText = computed(() => {
    const s = this.mask.exportState();
    switch (s.kind) {
      case 'done': {
        const { minutes, seconds } = elapsedParts(s.elapsedMs);
        return this.i18n.t('mask.export.done', { name: s.outputName, elapsed: this.i18n.t('mask.export.elapsed', { minutes, seconds }) });
      }
      case 'aborted':
        return this.i18n.t('mask.export.aborted');
      case 'failed':
        return this.i18n.t(maskExportErrorKey(s.code), { code: s.code });
      default:
        return '';
    }
  });
  /** 結果の行の注意の文(届いた順)。 */
  protected readonly warningLines = computed(() => {
    const s = this.mask.exportState();
    const codes = s.kind === 'done' || s.kind === 'failed' ? s.warnings : [];
    return codes.map((code) => this.i18n.t(maskExportWarningKey(code), { code }));
  });
  /** 結果の行が NVD の書き出しか(開くボタンの文言と注記を替える。詳細設計 §75.2)。 */
  protected readonly exportNvd = computed(() => {
    const s = this.mask.exportState();
    return s.kind === 'done' && s.format === 'nvd';
  });
  /** 「この bundle を開く」が失敗した結果の行の状態(その状態の間だけ知らせを出す。状態が替われば消える)。 */
  readonly #openFailedFor = signal<MaskExportState | null>(null);
  protected readonly openFailed = computed(() => this.#openFailedFor() !== null && this.#openFailedFor() === this.mask.exportState());
  /** 区画の本体の高さ(ResizeObserver で読む。埋め込みの枠 sv-hide-volume-embed が高さを決めるのに使う)。 */
  protected readonly bodyHeight = signal(0);

  constructor() {
    const host = this.#host;
    const read = (): void => this.bodyHeight.set(host.getBoundingClientRect().height);
    const observer = typeof ResizeObserver === 'undefined' ? null : new ResizeObserver(read);
    observer?.observe(host);
    read();
    inject(DestroyRef).onDestroy(() => observer?.disconnect());
  }

  /** 進み具合の行の段の文(段がまだ届いていなければ「書き出し中」だけ)。 */
  protected phaseText(r: Extract<MaskExportState, { kind: 'running' }>): string {
    return r.phase === null ? this.i18n.t('mask.export.running') : this.i18n.t('mask.export.runningPhase', { phase: this.i18n.t(MASK_EXPORT_PHASE_KEYS[r.phase]) });
  }

  /** 「新しく始める」(§73.5.3)。失敗は MaskService が知らせの行に出すので、ここでは約束の失敗を捨てるだけ。 */
  protected resetProject(): void {
    void this.mask.reset().catch(() => undefined);
  }

  /** 「この bundle を開く」(§73.9.3)。開けなかった(reject・Result の失敗・足せない null)ら、押したときの結果の行に知らせを出す。 */
  protected openExport(): void {
    const state = this.mask.exportState();
    this.#openFailedFor.set(null);
    const failed = (): void => this.#openFailedFor.set(state);
    void this.mask.exportOpen().then((row) => {
      if (row === null) failed();
    }, failed);
  }

  /** 「書き出し…」: 押せないときは捨てる(§73.9.2)。 */
  protected runExport(): void {
    if (this.mask.exportBlock() !== null) return;
    void this.mask.exportRun();
  }

  /** 行の処理の要約(パノラマ / 点群)。 */
  protected summary(row: MaskRow): string {
    return maskRowSummary(row)
      .map((k) => this.i18n.t(k))
      .join(' / ');
  }

  /** 行の写るパノラマの数と添え書き(§73.13.3)。 */
  protected countText(row: MaskRow): string {
    const count = this.preview.counts().get(row.id);
    const block = this.preview.block();
    const failed = this.preview.countFailed();
    return [maskCountText(count, block, failed, this.preview.countRunning()), ...maskCountNotes(count, block, failed, row.panorama)].map((t) => this.i18n.t(t.key, t.params)).join(' ');
  }

  /** 数を出せない理由(ツールチップ。使えるなら null)。 */
  protected readonly countBlockText = computed(() => {
    const block = this.preview.block();
    return block === null ? null : this.i18n.t(`mask.count.block.${block}`);
  });

  /** プレビューの入切(§73.14.4)。鍵ごとに今の値と書き方。 */
  protected readonly previewToggles: Readonly<Record<MaskPreviewToggle, { readonly on: Signal<boolean>; set(on: boolean): void }>> = {
    panoPreview: { on: this.preview.panoPreview, set: (on) => this.preview.setPanoPreview(on) },
    overlay: { on: this.preview.overlay, set: (on) => this.preview.setOverlay(on) },
    cloudPreview: { on: this.preview.cloudPreview, set: (on) => this.preview.setCloudPreview(on) },
  };

  /** 入切のツールチップ: 使えないときは理由(mask.preview.block.<理由>)、使えるときは入切の説明。 */
  protected previewTip(key: MaskPreviewToggle): string {
    const block = this.preview.block();
    return block === null ? this.i18n.t(`mask.preview.tip.${key}`) : this.i18n.t(`mask.preview.block.${block}`);
  }

  /** 入切を押す: 使えないときは捨てる(設定の値は残したまま、頼まない。Review Focus 3)。 */
  protected togglePreview(key: MaskPreviewToggle): void {
    if (this.preview.block() !== null) return;
    const t = this.previewToggles[key];
    t.set(!t.on());
  }

  /** 行の編集が押せないか(始められない・読めない形・直している行)。 */
  protected editDisabled(row: MaskRow, editing: boolean): boolean {
    return editing || row.shape === null || !this.mask.canEdit();
  }

  /** 「追加 ▾」: メニューを開け閉めする(押せないときは開かない。§73.24.2)。 */
  protected toggleAddMenu(): void {
    this.addMenu.set(!this.addMenu() && this.mask.canEdit());
  }

  /** 外の押下でメニューを閉じる(計測の区画のドロップダウンと同じ)。 */
  protected onDocumentPointer(e: Event): void {
    if (this.addMenu() && !this.#host.querySelector('.add-menu-wrap')?.contains(e.target as Node)) this.addMenu.set(false);
  }

  /** メニューの「区画(3D)」: 置く前のセッションを始める(押せないときは捨てる)。 */
  protected add(): void {
    if (!this.mask.canEdit()) return;
    this.addMenu.set(false);
    this.mask.startCreate(null);
  }

  /** メニューの「パノラマに描く」: パノラマのマスクの追加のセッションを始める(押せないときは捨てる。§73.24.2)。 */
  protected addPano(kind: 'rect' | 'polygon'): void {
    if (this.panoAddDisabled()) return;
    this.addMenu.set(false);
    if (this.mask.startPanoCreate(kind)) this.#showEmbedded();
  }

  /**
   * パノラマのマスクのセッションを始めた後、埋め込みの姿なら右パネルの区画「マスク」を開いたままにする(§73.24.4)。
   * 区画から始めるので普通は開いているが、行の編集はパノラマへ移るのを待つ間に区画が替わることがある。開いていれば書かない。
   */
  #showEmbedded(): void {
    const panels = this.#settings.settings().panels;
    if (panels.hideVolume.dock !== 'embed' || (panels.right.open && panels.right.section === 'mask')) return;
    void this.#settings.patch({ panels: { right: { open: true, section: 'mask' } } });
  }

  /** 描いたパノラマの欄の文。 */
  protected panoPlace(row: MaskPanoRow): string {
    return maskPanoPlaceText(row.pano, (k, p) => this.i18n.t(k, p));
  }

  /** パノラマのマスクの行の編集が押せないか(描いたパノラマを開けない・始められない・直している行)。 */
  protected panoEditDisabled(row: MaskPanoRow): boolean {
    return !row.canOpen || !this.mask.canEdit() || this.panoEditingId() === row.id;
  }

  /** パノラマのマスクの行の編集: 描いたパノラマへ移ってから編集のセッションを始める(押せないときは捨てる)。 */
  protected editPano(row: MaskPanoRow): void {
    if (this.panoEditDisabled(row)) return;
    void this.mask.startPanoEdit(row.id).then((started) => {
      if (started) this.#showEmbedded();
    });
  }

  /** パノラマのマスクの行のダブルクリック: 描いたパノラマへ移り形の中心を向く。開けない行・チェックボックス・行のボタンの上は捨てる。 */
  protected onPanoRowDblclick(row: MaskPanoRow, event: Event): void {
    const target = event.target as { closest?: (selector: string) => unknown } | null;
    if (typeof target?.closest === 'function' && target.closest('button, input, select, textarea') !== null) return;
    if (!row.canOpen) return;
    void this.mask.viewPano(row.id);
  }

  /** 行の編集: 編集のセッションを始める(押せないときは捨てる)。 */
  protected edit(row: MaskRow, editing: boolean): void {
    if (this.editDisabled(row, editing)) return;
    this.mask.startEdit(row.id);
  }

  /** すべて選択: 見せている行(3D の区画とパノラマのマスク)を全部チェックする。 */
  protected selectAll(): void {
    this.checked.set(new Set([...this.checked(), ...this.rows().map((v) => v.id), ...this.visiblePanoRows().map((p) => p.id)]));
  }

  /** 選択した輪郭を表示 / 非表示(選んだ行が無ければ捨てる)。 */
  protected bulkOutline(on: boolean): void {
    if (this.noneChecked()) return;
    this.mask.setOutlinedMany(this.checkedIds(), on);
  }

  /**
   * 選択したマスクを削除: 見せている行(3D の区画とパノラマのマスク)のうちチェックした行で直している行を除いたものを、確認の後に除く(消えた ID のチェックは外す)。
   * 確認の数と保存は MaskService.removeMany が両方を合わせて 1 回で行う(§73.24.3)。
   */
  protected bulkDelete(): void {
    if (this.deleteDisabled()) return;
    const checked = new Set(this.checkedIds());
    const ids = [...bulkDeleteTargets(this.rows(), checked, this.editingId()).ids, ...bulkDeleteTargets(this.visiblePanoRows(), checked, this.panoEditingId()).ids];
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
}
