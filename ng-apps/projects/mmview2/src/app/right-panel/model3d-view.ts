import {
  Component,
  ElementRef,
  DestroyRef,
  EnvironmentInjector,
  Signal,
  afterNextRender,
  computed,
  effect,
  inject,
  signal,
  untracked,
} from '@angular/core';
import { isAdminAppUser, LibTooltip } from 'lib';
import { takeUntilDestroyed } from '@angular/core/rxjs-interop';
import { TranslocoPipe, TranslocoService } from '@jsverse/transloco';
import { PoiInterface } from '@navvis/ivion';
import { CadModelFloatMenu } from '../floating-panel/cad-model-float-menu';
import { Model3dDockService } from './model3d-dock.service';
import { PanelEmbedSplit } from './panel-embed-split';
import { CadLoadErrorDialog } from '../cad/cad-load-error-dialog';
import {
  CadGroupService,
  CadSiteSwitchedError,
  GroupMemberInput,
} from '../cad/cad-group.service';
import { groupErrorReasonKey } from '../cad/group-error-reason';
import { CadLibraryService } from '../cad/cad-library.service';
import { CadPoiParseStore } from '../cad/cad-poi-parse-store';
import { CadSceneService } from '../cad/cad-scene.service';
import { isParsingStatus, parseErrorTipText } from '../cad/cad-server-mesh';
import { activeTranslationSignal } from '../active-translation';
import { compareSiteCadModels } from '../cad/cad-model-list-order';
import {
  CadDuplicateProgress,
  CadSiteModelsService,
  SiteCadModel,
  isCadOrphanPoiError,
} from '../cad/cad-site-models.service';
import { createProcessingOwner, formatUploadMegabytes } from '../cad/cad-upload-progress';
import { isMalformedCadFileError, openBulkCadLoadFeedback } from '../cad/cad-load-feedback';
import { cadStorageScanErrorOf } from '../cad/cad-storage-scan.service';
import { DialogHostService } from '../shared/dialog-host.service';
import {
  CreateGroupDialog,
  CreateGroupResult,
  GroupDialogMember,
  GroupDialogPoiType,
} from '../cad/create-group-dialog';
import { parseGroupManifest } from '../cad/group-manifest';
import { CadGroupEditModeOps } from '../cad/cad-group-edit-mode-ops';
import { canWriteCadPoi } from '../cad/cad-permission';
import { CadPermissionService } from '../cad/cad-permission.service';
import { buildPoiTypeLabel } from '../poi/poi-display.util';
import { PoiFilterTreesService } from '../poi/poi-filter-trees.service';
import { PoiIconZoom } from '../poi/poi-icon-zoom';
import {
  PoiTitleSortOrder,
  nextPoiTitleSortOrder,
  sortPoiListByTitle,
} from '../poi/poi-list-order';
import { TenantDefaultPoiTypeService } from '../poi/tenant-default-poi-type.service';
import { matchDefaultPoiTypeId } from '../poi/tenant-poi-defaults';
import {
  PoiWithEntityLike,
  matchesAreaFilter,
  matchesCategoryFilter,
} from '../poi/poi-filter-trees.util';
import { UserService } from '../user/user.service';
import { IvionEmbService } from '../ivion/ivion-emb.service';
import { Model3dHeaderService } from './model3d-header.service';
import { watchResidentView } from './resident-view';
import { POI_FILTER_TOGGLE_LABEL_KEYS, PoiFilterPanel, poiFilterAppliedCounts } from './poi-filter-panel';
import { FeatureProfileService } from '../features/feature-profile.service';
import { FeatureSlot } from '../features/feature-slot.directive';

/** 絞り込みの区画の要素の `id`(ボタンの `aria-controls`。POIツールのパネルとは別の値。model3d-cad 詳細設計 §4.40.1)。 */
const MODEL3D_FILTER_REGION_ID = 'model3d-filter-region';

/**
 * 一覧のタイトル順の並べ替えのボタンのツールチップ・読み上げ名のキー(状態ごとに1つ。model3d-cad 詳細設計 §4.38.2)。
 * 対応は poi-tools-view.ts の同名の定数と同じ(別パネルのモジュールを引き込まないよう写しを持つ。§4.38.6)。
 */
const TITLE_SORT_LABEL_KEYS: Readonly<Record<PoiTitleSortOrder, string>> = {
  default: 'poiTk.sortByTitleDefault',
  asc: 'poiTk.sortByTitleAsc',
  desc: 'poiTk.sortByTitleDesc',
};

/**
 * 行のダブルクリックを無視するか(REQ-145。詳細設計 §4.8)。発生元がボタン・入力欄・読込エラーの表示
 * (`.row-error-overlay`)とそれらの内側なら真(その要素自身の操作に任せる)。タイトルと行の余白では偽。
 */
export function isRowDblclickIgnored(target: EventTarget | null): boolean {
  if (!(target instanceof Element)) {
    return false;
  }
  return target.closest('button, input, select, textarea, .row-error-overlay') !== null;
}

/**
 * 3Dモデルパネル。
 * アクティブサイトの3D-CADモデルの一覧・追加・削除と、
 * 表示/エッジ/透過/ロックの切替・フォーカス・変更の保存を行う。
 */
@Component({
  selector: 'app-model3d-view',
  imports: [
    LibTooltip,
    TranslocoPipe,
    CadLoadErrorDialog,
    CreateGroupDialog,
    CadModelFloatMenu,
    PanelEmbedSplit,
    PoiFilterPanel,
    FeatureSlot,
  ],
  template: `
    @if (!ivionReady()) {
      <span class="status center">{{ 'panel.waitingIvion' | transloco }}</span>
    } @else if (!hasActiveSite()) {
      <span class="status center">{{ 'cad.noActiveSite' | transloco }}</span>
    } @else {
      <div class="site-models">
        <!-- 保存バー(kepco準拠)。編集の役割 B を満たさなければ描かない(model3d-cad 詳細設計 §4.25.4) -->
        @if (editRoleSatisfied()) {
          <button
            type="button"
            class="save-bar"
            [class.need-save]="sceneService.hasDirty()"
            [attr.aria-disabled]="saveDisabled() || null"
            (click)="onClickSaveAll()"
          >
            {{ (sceneService.hasDirty() ? 'cad.saveBarDirty' : 'cad.saveBarClean') | transloco }}
          </button>
        }

        <!-- コマンドバー: 全て選択/選択解除と(空きを挟んで)タイトル順の並べ替え・絞り込みは左寄せ、表示/非表示等は右寄せ(kepco準拠) -->
        <div class="command-bar">
          <button
            type="button"
            class="cmd-btn"
            [libTooltip]="'cad.selectAll' | transloco"
            (click)="selectAll()"
            [attr.aria-label]="'cad.selectAll' | transloco"
          >
            <svg class="icon" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8">
              <rect x="4" y="4" width="16" height="16" rx="2" />
              <path d="M8 12l3 3 5-6" />
            </svg>
          </button>
          <button
            type="button"
            class="cmd-btn"
            [libTooltip]="'cad.clearSelection' | transloco"
            [attr.aria-disabled]="noneChecked() || null"
            (click)="onClickClearChecked()"
            [attr.aria-label]="'cad.clearSelection' | transloco"
          >
            <svg class="icon" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8">
              <rect x="4" y="4" width="16" height="16" rx="2" />
              <path d="M9 9l6 6M15 9l-6 6" />
            </svg>
          </button>
          <span class="group-gap"></span>
          <!-- タイトル順の並べ替え(model3d-cad 詳細設計 §4.38.3)。権限の出し分けの外に置き、常に押せる(aria-disabled・aria-pressed を
               持たない)。状態はツールチップと読み上げ名(同じキー)で伝え、昇順・降順のあいだは --accent にする。
               アイコンは poi-tools-view.ts のボタンの3つと同じ文字列の写し -->
          <button
            type="button"
            class="cmd-btn"
            [class.title-sort-active]="titleSortOrder() !== 'default'"
            [libTooltip]="titleSortLabelKey() | transloco"
            (click)="onClickTitleSort()"
            [attr.aria-label]="titleSortLabelKey() | transloco"
          >
            @switch (titleSortOrder()) {
              @case ('asc') {
                <!-- 上向きの矢印 + 上から「A」「Z」(文字は線画。言語で変えない) -->
                <svg class="icon" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8">
                  <path d="M6 20V4M3 7l3-3 3 3" />
                  <path d="M13.5 10.5 16.5 3l3 7.5M14.6 7.8h3.8" />
                  <path d="M13.5 13.5h6l-6 7.5h6" />
                </svg>
              }
              @case ('desc') {
                <!-- 下向きの矢印 + 上から「Z」「A」 -->
                <svg class="icon" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8">
                  <path d="M6 4v16M3 17l3 3 3-3" />
                  <path d="M13.5 3h6l-6 7.5h6" />
                  <path d="M13.5 21l3-7.5 3 7.5M14.6 18.3h3.8" />
                </svg>
              }
              @default {
                <!-- 元の並び: 上向きの矢印と下向きの矢印を左右に並べる -->
                <svg class="icon" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8">
                  <path d="M8 19V5M4.5 8.5 8 5l3.5 3.5" />
                  <path d="M16 5v14M12.5 15.5 16 19l3.5-3.5" />
                </svg>
              }
            }
          </button>
          <!-- 絞り込み(model3d-cad 詳細設計 §4.40.3)。並べ替えのボタンの直後に空きを挟まず置き、権限の出し分けの外で役割によらず描く。
               区画の開閉を aria-expanded で伝え、常に押せる(aria-disabled・aria-pressed を持たない)。
               絞り込み中は --accent にし、ツールチップと読み上げ名を絞り込み中のキーにする。アイコンは poi-tools-view.ts と同じ文字列 -->
          <button
            #filterToggle
            type="button"
            class="cmd-btn"
            [class.filter-active]="filterActive()"
            [attr.aria-expanded]="filterOpen()"
            [attr.aria-controls]="filterRegionId"
            [libTooltip]="filterToggleLabelKey() | transloco"
            (click)="onClickFilterToggle()"
            [attr.aria-label]="filterToggleLabelKey() | transloco"
          >
            <svg class="icon" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8">
              <path d="M4 5h16l-6 7.5V19l-4 1.5v-8L4 5Z" />
            </svg>
          </button>

          <span class="spacer"></span>

          <button
            type="button"
            class="cmd-btn"
            [libTooltip]="'cad.showSelected' | transloco"
            [attr.aria-disabled]="noneChecked() || null"
            (click)="onClickSetCheckedShown(true)"
            [attr.aria-label]="'cad.showSelected' | transloco"
          >
            <svg class="icon" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8">
              <path d="M2 12s3.5-6.5 10-6.5S22 12 22 12s-3.5 6.5-10 6.5S2 12 2 12Z" />
              <circle cx="12" cy="12" r="2.6" />
            </svg>
          </button>
          <button
            type="button"
            class="cmd-btn"
            [libTooltip]="'cad.hideSelected' | transloco"
            [attr.aria-disabled]="noneChecked() || null"
            (click)="onClickSetCheckedShown(false)"
            [attr.aria-label]="'cad.hideSelected' | transloco"
          >
            <svg class="icon" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8">
              <path d="M3 3l18 18M10.6 5.1A10 10 0 0 1 22 12a15 15 0 0 1-3.2 3.8M6.6 6.6A14 14 0 0 0 2 12s3.5 6.5 10 6.5c1.4 0 2.7-.3 3.9-.8" />
            </svg>
          </button>

          <!-- 書き込みの操作(一括アンロック・一括ロック・複製・グループ化・削除)は編集の役割 B を満たさなければ
               間の区切りごと描かない(空の区切りを残さない。model3d-cad 詳細設計 §4.25.4) -->
          @if (editRoleSatisfied()) {
            <span class="group-gap"></span>

            <button
              type="button"
              class="cmd-btn"
              [libTooltip]="'cad.unlockSelected' | transloco"
              [attr.aria-disabled]="noneChecked() || null"
              (click)="onClickSetCheckedLocked(false)"
              [attr.aria-label]="'cad.unlockSelected' | transloco"
            >
              <svg class="icon" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8">
                <rect x="5" y="11" width="14" height="9" rx="1.5" />
                <path d="M8.5 11V7.5a3.5 3.5 0 0 1 6.8-1.2" />
              </svg>
            </button>
            <button
              type="button"
              class="cmd-btn"
              [libTooltip]="'cad.lockSelected' | transloco"
              [attr.aria-disabled]="noneChecked() || null"
              (click)="onClickSetCheckedLocked(true)"
              [attr.aria-label]="'cad.lockSelected' | transloco"
            >
              <svg class="icon" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8">
                <rect x="5" y="11" width="14" height="9" rx="1.5" />
                <path d="M8.5 11V7.5a3.5 3.5 0 0 1 7 0V11" />
              </svg>
            </button>

            <span class="group-gap"></span>

            <button
              type="button"
              class="cmd-btn"
              [libTooltip]="'cad.duplicateSelected' | transloco"
              [attr.aria-disabled]="checkedBusy() || null"
              (click)="onClickDuplicateChecked()"
              [attr.aria-label]="'cad.duplicateSelected' | transloco"
            >
              <svg class="icon" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8">
                <rect x="8" y="8" width="12" height="12" rx="2" />
                <path d="M16 8V6a2 2 0 0 0-2-2H6a2 2 0 0 0-2 2v8a2 2 0 0 0 2 2h2" />
              </svg>
            </button>

            <span class="group-gap"></span>

            <!-- 「グループ化」ボタンと直後の区切りは、グループ化を出すビルドでだけ描く(口の offered。model3d-group 詳細設計 §4.13)。
                 偽のビルドでは複製と削除のあいだの区切りが1つだけ残る -->
            @if (groupEditMode.offered) {
              <button
                type="button"
                class="cmd-btn"
                [libTooltip]="'cadGroup.groupSelected' | transloco"
                [attr.aria-disabled]="groupDisabled() || null"
                (click)="onClickCreateGroupButton()"
                [attr.aria-label]="'cadGroup.groupSelected' | transloco"
              >
                <!-- 一覧のグループの行のタイトルの先頭と同じグループのアイコン(2026-10-31 利用者の指示) -->
                <svg class="icon" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linejoin="round">
                  <rect x="2.5" y="2.5" width="19" height="19" rx="2" stroke-dasharray="3 2.4" />
                  <rect x="6" y="6" width="6" height="6" rx="1" />
                  <rect x="12" y="12" width="6" height="6" rx="1" />
                </svg>
              </button>

              <span class="group-gap"></span>
            }

            <button
              type="button"
              class="cmd-btn"
              [libTooltip]="'cad.deleteSelected' | transloco"
              [attr.aria-disabled]="checkedBusy() || null"
              (click)="onClickRemoveChecked()"
              [attr.aria-label]="'cad.deleteSelected' | transloco"
            >
              <svg class="icon" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8">
                <path d="M4 7h16M9 7V5h6v2M6.5 7l1 13h9l1-13M10 11v6M14 11v6" />
              </svg>
            </button>
          }
        </div>

        <!-- カテゴリ絞込・エリア絞込の区画と絞り込み中の帯・クリア(両パネル共通の部品。model3d-cad 詳細設計 §4.40.4)。
             コマンドバーの直後に置き、一覧更新エラー帯・参照アイテム未設定の注意バーはこの下に来る -->
        <app-poi-filter-panel
          [open]="filterOpen()"
          [regionId]="filterRegionId"
          [toggleButton]="filterToggle"
        />

        @if (groupDialog(); as gd) {
          <app-create-group-dialog
            [members]="gd.members"
            [categories]="gd.categories"
            [poiTypes]="gd.poiTypes"
            [defaultCategory]="gd.defaultCategory"
            [defaultPoiTypeId]="gd.defaultPoiTypeId"
            [canWriteLibrary]="gd.canWriteLibrary"
            (confirmed)="onGroupConfirmed($event)"
            (cancelled)="closeGroupDialog()"
          />
        }

        <!-- 一覧更新エラー帯: 再取得に失敗している間だけ出る(閉じるボタンは持たず、
             次に成功した再取得で消える)。一覧は直前の内容を保持したままである。 -->
        @if (siteModelsService.refreshFailed()) {
          <div class="list-error-bar" role="status">
            {{ 'cad.errorRefreshListFailed' | transloco }}
          </div>
        }

        <!-- 参照アイテム未設定の注意バー(REQ-56)。閉じるボタンを持たず、解除は3つの契機だけ。
             一覧更新エラー帯と同時に出るときは縦に積み上がる(どちらも通常フローの要素) -->
        @if (sceneService.referenceMissing()) {
          <div class="list-warn-bar" role="status">
            {{ 'cad.warnNoReferenceItem' | transloco }}
          </div>
        }

        <!-- 一覧の読み込み中(初回・取り直し)。行があれば残したまま上に出す(スペースクリアの一覧と同じ見た目。
             2026-10-31 利用者の指示) -->
        @if (siteModelsService.listLoading()) {
          <p class="loading-band" role="status">
            <svg class="icon spinner" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" aria-hidden="true">
              <path d="M20 11a8 8 0 1 0-2.3 6.3" />
            </svg>
            {{ 'cad.loading' | transloco }}
          </p>
        }

        <!-- 一覧の場所(行があってもなくても残りの高さをすべて取る)。0件・絞り込みで全部外れたときも埋め込みの宿を
             パネルの下端に置き、分割ハンドルを動かしたとき埋め込みの上端が動くようにする -->
        <div class="list-area">
          @if (displayedModels().length === 0) {
            @if (!siteModelsService.listLoading()) {
              <p class="status">{{ 'cad.noSiteModels' | transloco }}</p>
            }
          } @else {
            <ul class="model-list" (scroll)="iconZoom.hide()">
              @for (model of displayedModels(); track model.poiId) {
                <li
                  class="model-row"
                  [class.selected]="sceneService.selectedPoiId() === model.poiId"
                  [class.loading]="sceneService.state(model.poiId).loading"
                  [class.multi-target]="
                    sceneService.transformUnlockedTogether() &&
                    !sceneService.state(model.poiId).locked
                  "
                  (click)="select(model)"
                  (dblclick)="onRowDblclick(model, $event)"
                >
                  <div class="model-row-top">
                    <input
                      type="checkbox"
                      class="row-check"
                      [checked]="checkedIds().has(model.poiId)"
                      [disabled]="sceneService.state(model.poiId).loading"
                      (change)="toggleChecked(model.poiId)"
                      (click)="$event.stopPropagation()"
                    />
                    <!-- マウスで 1 秒指すと、元の大きさが 64px より大きければ元の大きさで拡大表示(スペースクリアの一覧と同じ部品。
                         2026-10-31 利用者の指示) -->
                    @if (model.iconUrl) {
                      <img
                        class="poi-icon"
                        [src]="model.iconUrl"
                        alt=""
                        (pointerenter)="iconZoom.enter($event, model.iconUrl)"
                        (pointerleave)="iconZoom.hide()"
                      />
                    } @else {
                      <span class="poi-icon poi-icon-fallback"></span>
                    }
                    <div class="model-info">
                      <!-- 未保存のドットはタイトルの文字列の外に置く(長いタイトルが省略表示になっても隠れない) -->
                      <div class="model-title-line">
                        <span class="model-title" [class.shown]="sceneService.state(model.poiId).shown">
                          <!-- グループはタイトルの先頭にグループのアイコン(文字の「グループ: 」は出さない。2026-10-31 利用者の指示) -->
                          @if (isGroup(model)) {
                            <svg
                              class="group-icon"
                              role="img"
                              [attr.aria-label]="'cadGroup.groupIcon' | transloco"
                              viewBox="0 0 24 24"
                              fill="none"
                              stroke="currentColor"
                              stroke-width="1.8"
                              stroke-linejoin="round"
                            >
                              <!-- 破線の囲み + 中の2つの図形(よくあるグループ化の印) -->
                              <rect x="2.5" y="2.5" width="19" height="19" rx="2" stroke-dasharray="3 2.4" />
                              <rect x="6" y="6" width="6" height="6" rx="1" />
                              <rect x="12" y="12" width="6" height="6" rx="1" />
                            </svg>
                          }
                          {{ model.title }}
                          @if (isGroup(model)) {
                            <span class="member-badge">{{ 'cadGroup.memberCount' | transloco: { count: memberCount(model) } }}</span>
                          }
                        </span>
                        @if (sceneService.state(model.poiId).dirty) {
                          <!-- 未保存の印(文字を持たない円。REQ-40) -->
                          <span
                            class="dirty-mark"
                            role="img"
                            [attr.aria-label]="'cad.unsaved' | transloco"
                            [title]="'cad.unsaved' | transloco"
                          ></span>
                        }
                        <!-- 直接読込の解析のバッジ(未保存の印の後ろ・省略表示の題の外。見た目はライブラリのパネルと同じ。
                             model3d-library 詳細設計 §4.16.5) -->
                        @let parseStatus = poiParseStore.statusOf(model.poiId);
                        @if (isParsingStatus(parseStatus)) {
                          <span class="parse-badge parse-badge-running">{{ 'cad.parseBadgeRunning' | transloco }}</span>
                        } @else if (parseStatus === 'failed') {
                          <span class="parse-badge parse-badge-failed" [libTooltip]="parseFailedTip(model.poiId)">{{ 'cad.parseBadgeFailed' | transloco }}</span>
                        }
                      </div>
                      <!-- POIツール一覧と同じ: [ピン]タイプ + [エリア]エンティティ -->
                      @if (model.typeLabel || model.entityPath) {
                        <span class="model-meta">
                          @if (model.typeLabel) {
                            <span class="meta-item meta-type">
                              <svg class="meta-icon" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.6">
                                <path d="M12 21s6-5.2 6-10a6 6 0 0 0-12 0c0 4.8 6 10 6 10Z" />
                                <circle cx="12" cy="10.5" r="2" />
                              </svg>
                              <span class="meta-text">{{ model.typeLabel }}</span>
                            </span>
                          }
                          @if (model.entityPath) {
                            <span class="meta-item meta-entity">
                              <svg class="meta-icon" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.6">
                                <rect x="5" y="5" width="14" height="14" rx="1" />
                                <rect x="2.5" y="2.5" width="3" height="3" fill="currentColor" stroke="none" />
                                <rect x="18.5" y="2.5" width="3" height="3" fill="currentColor" stroke="none" />
                                <rect x="2.5" y="18.5" width="3" height="3" fill="currentColor" stroke="none" />
                                <rect x="18.5" y="18.5" width="3" height="3" fill="currentColor" stroke="none" />
                              </svg>
                              <span class="meta-text">{{ model.entityPath }}</span>
                            </span>
                          }
                        </span>
                      }
                      <!-- POIコンテンツ(メモ)を1行表示 -->
                      @if (model.content) {
                        <span class="model-content">{{ model.content }}</span>
                      }
                    </div>

                    <!-- 表示/ロックの状態表示を兼ねたツールボタン(クリックでそのモデル単体を切替)。
                         表示中かどうかはタイトルの文字色(プロジェクトパネルと同じ)で示す -->
                    <div class="model-status">
                      <!-- プロジェクトエクスプローラーの「取り込み先へ」(ポート projectExplorerIntake。出す条件と押した処理はポートに任せる) -->
                      @if (explorerIntake(); as intake) {
                        @if (intake.enabled() && intake.isUnfiled(model.poiId)) {
                          <button
                            type="button"
                            class="status-icon always-visible pexp-send"
                            [libTooltip]="'projectExplorer.send.tooltip' | transloco: { target: intake.targetName() ?? '' }"
                            libTooltipPosition="left"
                            [attr.aria-label]="'projectExplorer.send.label' | transloco"
                            (click)="sendToExplorer(model.poiId); $event.stopPropagation()"
                          >
                            <svg class="icon" aria-hidden="true" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8">
                              <path d="M6 6l10 10M16 9v7H9" />
                              <path d="M4 20h16" />
                            </svg>
                          </button>
                        }
                      }
                      <!-- リファレンス(同時変形の中心)。**.model-status の中の先頭 = 左端**に置く
                           —— 右揃えの並びなので、利用者から見ると通常の行では右から3番目、
                           グループの行では歯車が入るぶん右から4番目になる(app-shell REQ-103)。
                           描画条件は「モード ON / 表示中 / アンロック」の3つの連言で、
                           描かないと決めたものは @if で落とす(opacity / visibility で隠さない) -->
                      @if (
                        sceneService.transformUnlockedTogether() &&
                        sceneService.state(model.poiId).shown &&
                        !sceneService.state(model.poiId).locked &&
                        editRoleSatisfied()
                      ) {
                        <button
                          type="button"
                          class="status-icon always-visible reference-toggle"
                          [class.on]="sceneService.referenceItemId() === model.poiId"
                          [attr.aria-pressed]="sceneService.referenceItemId() === model.poiId"
                          [attr.aria-label]="
                            (sceneService.referenceItemId() === model.poiId
                              ? 'cad.referenceItem'
                              : 'cad.setAsReferenceItem') | transloco
                          "
                          [libTooltip]="
                            (sceneService.referenceItemId() === model.poiId
                              ? 'cad.referenceItem'
                              : 'cad.setAsReferenceItem') | transloco
                          "
                          libTooltipPosition="left"
                          [attr.aria-disabled]="sceneService.state(model.poiId).loading || null"
                          (click)="onClickSetReferenceItem(model); $event.stopPropagation()"
                        >
                          @if (sceneService.referenceItemId() === model.poiId) {
                            <!-- 参照アイテム: 同心円 + 十字。内円を塗る(色は .status-icon.on のアクセント) -->
                            <svg class="icon" aria-hidden="true" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8">
                              <circle cx="12" cy="12" r="7.5" />
                              <circle cx="12" cy="12" r="2.8" fill="currentColor" stroke="none" />
                              <path d="M12 2.2v3.4M12 18.4v3.4M2.2 12h3.4M18.4 12h3.4" />
                            </svg>
                          } @else {
                            <!-- 参照アイテムでない: 同じ形の輪郭だけ(淡色は .status-icon の既定色) -->
                            <svg class="icon" aria-hidden="true" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8">
                              <circle cx="12" cy="12" r="7.5" />
                              <circle cx="12" cy="12" r="2.8" />
                              <path d="M12 2.2v3.4M12 18.4v3.4M2.2 12h3.4M18.4 12h3.4" />
                            </svg>
                          }
                        </button>
                      }
                      <!-- 行の「グループ編集」(歯車)は出さない(2026-10-31 利用者の指示。入口は操作パネルのショートカット) -->
                      <!-- アンロック中は青(on)、ロック中は灰色(2026-10-31 利用者の指示)。
                           ロックは**表示中の行にだけ描く**(app-shell REQ-101)。
                           opacity: 0 で残すと押せてしまうので @if で落とす。
                           書けない POI(判定 C)と編集の役割 B を満たさないときも描かない(model3d-cad 詳細設計 §4.25.4) -->
                      @if (sceneService.state(model.poiId).shown && canWriteModel(model) && editRoleSatisfied()) {
                        <button
                          type="button"
                          class="status-icon always-visible"
                          [class.on]="!sceneService.state(model.poiId).locked"
                          [attr.aria-disabled]="sceneService.state(model.poiId).loading || null"
                          [libTooltip]="(sceneService.state(model.poiId).locked ? 'cad.unlockSelected' : 'cad.lockSelected') | transloco"
                          libTooltipPosition="left"
                          (click)="onClickToggleModelLocked(model); $event.stopPropagation()"
                          [attr.aria-label]="(sceneService.state(model.poiId).locked ? 'cad.unlockSelected' : 'cad.lockSelected') | transloco"
                        >
                          @if (sceneService.state(model.poiId).locked) {
                            <svg class="icon" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8">
                              <rect x="5" y="11" width="14" height="9" rx="1.5" />
                              <path d="M8.5 11V7.5a3.5 3.5 0 0 1 7 0V11" />
                            </svg>
                          } @else {
                            <svg class="icon" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8">
                              <rect x="5" y="11" width="14" height="9" rx="1.5" />
                              <path d="M8.5 11V7.5a3.5 3.5 0 0 1 6.8-1.2" />
                            </svg>
                          }
                        </button>
                      }
                      <button
                        type="button"
                        class="status-icon always-visible"
                        [class.on]="sceneService.state(model.poiId).shown"
                        [attr.aria-disabled]="sceneService.state(model.poiId).loading || poiParseStore.blocksDisplay(model.poiId) || null"
                        [libTooltip]="(sceneService.state(model.poiId).shown ? 'cad.hideSelected' : 'cad.showSelected') | transloco"
                        libTooltipPosition="left"
                        (click)="onClickToggleModelShown(model); $event.stopPropagation()"
                        [attr.aria-label]="(sceneService.state(model.poiId).shown ? 'cad.hideSelected' : 'cad.showSelected') | transloco"
                      >
                        <!-- 状態で上部の「表示」「非表示」と同じアイコンを出し分ける。表示中・非表示とも常に描く(2026-10-31 利用者の指示) -->
                        @if (sceneService.state(model.poiId).shown) {
                          <svg class="icon" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8">
                            <path d="M2 12s3.5-6.5 10-6.5S22 12 22 12s-3.5 6.5-10 6.5S2 12 2 12Z" />
                            <circle cx="12" cy="12" r="2.6" />
                          </svg>
                        } @else {
                          <svg class="icon" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8">
                            <path d="M3 3l18 18M10.6 5.1A10 10 0 0 1 22 12a15 15 0 0 1-3.2 3.8M6.6 6.6A14 14 0 0 0 2 12s3.5 6.5 10 6.5c1.4 0 2.7-.3 3.9-.8" />
                          </svg>
                        }
                      </button>
                      <!-- CADモデル属性編集(行の右端)。書ける POI ∧ 編集の役割 B のときだけ描き(描くときは常に表示)、読込中・保存中は押せない -->
                      @if (canWriteModel(model) && editRoleSatisfied()) {
                        <button
                          type="button"
                          class="status-icon always-visible attr-edit-btn"
                          [attr.aria-disabled]="sceneService.state(model.poiId).loading || null"
                          [libTooltip]="'cadFloat.editAttributes' | transloco"
                          libTooltipPosition="left"
                          (click)="onClickEditAttributes(model); $event.stopPropagation()"
                          [attr.aria-label]="'cadFloat.editAttributes' | transloco"
                        >
                          <svg class="icon" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8">
                            <path d="M4 20h4L19 9l-4-4L4 16v4ZM13.5 6.5l4 4" />
                          </svg>
                        </button>
                      }
                    </div>
                  </div>

                  <!-- 読込中(S3からのファイルダウンロード・解析)は行を半透明にして操作を無効化する -->
                  @if (sceneService.state(model.poiId).loading) {
                    <div class="row-loading-overlay">
                      <svg class="spinner" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.5">
                        <path d="M20 11a8 8 0 1 0-2.3 6.3" />
                      </svg>
                    </div>
                  }

                  <!-- 読込エラー: 閉じるまで行の上に半透明表示(下のタイトルが透けて見える) -->
                  @if (sceneService.state(model.poiId).error; as message) {
                    <div class="row-error-overlay" (click)="$event.stopPropagation()">
                      <span class="row-error-text" [title]="rowErrorTitle(message, 'cad.errorInvalidFileFormat' | transloco)">{{
                        'cad.errorShowFailed' | transloco
                      }}</span>
                      <button
                        type="button"
                        class="row-error-detail"
                        [libTooltip]="'cad.showErrorDetail' | transloco"
                        (click)="sceneService.showErrorDetail(model.poiId)"
                        [attr.aria-label]="'cad.showErrorDetail' | transloco"
                      >
                        <svg class="icon" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2">
                          <circle cx="12" cy="12" r="9" />
                          <path d="M12 11v5" stroke-linecap="round" />
                          <circle cx="12" cy="7.5" r="1.1" fill="currentColor" stroke="none" />
                        </svg>
                      </button>
                      <button
                        type="button"
                        class="row-error-close"
                        [libTooltip]="'cad.close' | transloco"
                        (click)="sceneService.clearError(model.poiId)"
                        [attr.aria-label]="'cad.close' | transloco"
                      >
                        <svg class="icon" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2">
                          <path d="M5 5l14 14M19 5 5 19" />
                        </svg>
                      </button>
                    </div>
                  }
                </li>
              }
            </ul>
          }
        </div>

        <!-- 3Dモデル操作パネルの埋め込み表示(model3d-cad 詳細設計 §5.20.2)。分割ハンドル・箱・見出し行・分割ドラッグは
             器の部品が持つ(app-shell 詳細設計 §3.11.6)。ビューが渡すのは出す条件(隠れていない ∧ 選択がある)・本体の
             実測高・題と、閉じる要求の受け先(口の閉じる要求。グループ編集中か・未保存か・選択があるかを宿は見ない。
             model3d-cad 詳細設計 §4.13.5)。中身は箱を描くときだけ作る -->
        <app-panel-embed-split
          [state]="dockService"
          [shown]="embedShown()"
          [bodyHeight]="bodyHeight()"
          [heading]="embedTitle()"
          (closeRequest)="groupEditMode.requestClose()"
        >
          <ng-template>
            <app-cad-model-float-menu />
          </ng-template>
        </app-panel-embed-split>
        <ng-container appFeatureSlot="model3d-physics" slotName="model3dPanelFooter" />
        <!-- ↑ パネルの最下部の差し込み口(model3d-physics の「簡易物理」の節。モデルの選択に依らず描く。model3d-physics 詳細設計 §1.7) -->
      </div>

    }

    @if (sceneService.lastLoadError()) {
      <app-cad-load-error-dialog />
    }

    @if (iconZoom.view(); as zoom) {
      <div class="icon-zoom" role="tooltip" [style.top.px]="zoom.top" [style.left.px]="zoom.left">
        <img [src]="zoom.url" alt="" [style.width.px]="zoom.width" [style.height.px]="zoom.height" />
      </div>
    }
  `,
  styles: `

    :host {
      display: flex;
      flex-direction: column;
      min-height: 0;
    }

    .status {
      margin: 12px 4px;
      font-size: 12px;
      color: var(--faint);
    }

    .status.center {
      display: flex;
      align-items: center;
      justify-content: center;
      height: 100%;
      margin: 0;
      font-size: 14px;
      color: var(--muted);
    }

    /* リスト(model-list)・保存バーはパネル枠まで余白無しで広げる。それ以外の上部コントロールのみ左右に余白を持つ */
    .site-models {
      display: flex;
      flex-direction: column;
      flex: 1;
      min-height: 0;
      padding: 0;
      box-sizing: border-box;
      text-align: left;
    }

    .save-bar {
      flex: none;
      width: 100%;
      padding: 7px 8px;
      margin: 0;
      font-size: 11px;
      text-align: center;
      color: var(--muted);
      background: var(--hover-bg);
      border: none;
      border-bottom: 1px solid var(--border);
      border-radius: 0;
      cursor: default;
    }

    .save-bar.need-save {
      color: #d1242f;
      background: rgba(209, 36, 47, 0.12);
      border-color: #d1242f;
      cursor: pointer;
      transition: transform 0.05s ease, background-color 0.1s ease;
    }

    .save-bar.need-save:hover {
      background: rgba(209, 36, 47, 0.2);
    }

    .save-bar.need-save:active {
      transform: scale(0.98);
      background: rgba(209, 36, 47, 0.28);
    }

    /* 一覧の再取得に失敗している間だけ出す帯(行のエラー表示と同じ赤系)。
       オーバーレイではなく通常フローの要素なので、一覧の行には重ならない。 */
    .list-error-bar {
      flex: none;
      padding: 7px 8px;
      font-size: 11px;
      text-align: center;
      color: #fff;
      background: #8f1420;
      cursor: default;
    }

    /* 参照アイテム未設定の注意バー(REQ-56)。**閉じるボタンを持たない**(解除は3つの契機だけ)。
       .list-error-bar と同じく通常フローの要素で、一覧の行には重ならない。
       色はテーマ変数ではなく固定値にする(.list-error-bar と同じ流儀。ライト・ダークの双方で
       同じ見え方になり、どちらでも本文とのコントラスト比が 4.5:1 以上になる組み合わせを選ぶ) */
    .list-warn-bar {
      flex: none;
      padding: 7px 8px;
      font-size: 11px;
      text-align: center;
      color: #2b1a00;
      background: #f0b429;
      cursor: default;
    }

    /* パネル幅に収まらないときはボタン単位で複数行に折り返す(flex-wrap: wrap。行のあいだも gap の 2px)。
       justify-content: flex-end は右寄せのボタンだけが2行目以降に回ったとき(その行に .spacer が無い)に右端へ寄せるため。
       1行目は .spacer(flex: 1)が余りを取るので、左の束は左端のまま(model3d-cad 詳細設計 §4.40.3) */
    .command-bar {
      flex: none;
      display: flex;
      flex-wrap: wrap;
      justify-content: flex-end;
      align-items: center;
      gap: 2px;
      margin: 8px 8px 6px;
    }

    .cmd-btn {
      display: flex;
      align-items: center;
      justify-content: center;
      width: 26px;
      height: 26px;
      color: var(--muted);
      /* 明示しないとネイティブ button の既定背景(buttonface=淡色)がダークモードで浮くため */
      background: none;
      border: 1px solid var(--border);
      border-radius: 4px;
      cursor: pointer;
      transition: transform 0.05s ease, background-color 0.1s ease, border-color 0.1s ease,
        color 0.1s ease;
    }

    .cmd-btn .icon {
      width: 15px;
      height: 15px;
    }

    .cmd-btn:hover:not([aria-disabled='true']) {
      color: var(--accent);
      border-color: var(--accent);
      background: var(--hover-bg);
    }

    .cmd-btn:active:not([aria-disabled='true']) {
      transform: scale(0.9);
      background: var(--active-bg);
    }

    /* タイトル順の並べ替えが有効なあいだ(昇順・降順)と、絞り込み中の「絞り込み」のボタン。色は既定のホバーと同じ --accent
       (model3d-cad 詳細設計 §4.38.4 / §4.40.3。宣言を共有して強調色を分けない) */
    .cmd-btn.title-sort-active,
    .cmd-btn.filter-active {
      color: var(--accent);
      border-color: var(--accent);
    }

    .cmd-btn[aria-disabled='true'] {
      opacity: 0.4;
      cursor: default;
    }

    /* IVION の button への outline: none !important に潰されない形でフォーカスを見せる
       (機能設計 §2.10.1 (9)。無効なボタンも到達できるので、無効でも出る) */
    .save-bar:focus-visible,
    .cmd-btn:focus-visible {
      box-shadow: inset 0 0 0 2px var(--accent);
    }

    .spacer {
      flex: 1;
    }

    /* 表示/非表示・ロック/アンロック・複製・削除を機能グループごとに少し離すための余白。
       幅 4px はボタンどうしの gap 2px の両側と足して 8px の間隔になる(狭いパネルで折り返しを減らすため 8px から詰めた) */
    .group-gap {
      flex: none;
      width: 4px;
    }

    /* 上端の線は .model-row の下端と同じ値(model3d-cad 機能設計 §2.20.6)。overflow-anchor: none は並べ替えでスクロール位置を
       動かさないため(model3d-cad 詳細設計 §4.38.4)。行要素の移動にブラウザのスクロールアンカリングが追従して scrollTop を
       書き換えるのを止める */
    /* 一覧の場所。行が0件でも残りの高さを取り、埋め込みの宿をパネルの下端へ押し下げる */
    .list-area {
      display: flex;
      flex-direction: column;
      flex: 1;
      min-height: 0;
    }

    .model-list {
      list-style: none;
      margin: 0;
      padding: 0;
      border-top: 1px solid var(--border);
      overflow-y: auto;
      overflow-anchor: none;
      flex: 1;
      min-height: 0;
    }

    /* 行のダブルクリック(そのモデルへ移動。REQ-145)でタイトルの文字選択を起こさない */
    .model-row {
      position: relative;
      display: flex;
      flex-direction: column;
      gap: 4px;
      padding: 7px 8px;
      border-bottom: 1px solid var(--border);
      cursor: pointer;
      user-select: none;
    }

    .model-row:hover {
      background: var(--hover-bg);
    }

    .model-row.selected {
      background: var(--active-bg);
    }

    /* 同時変形の対象行(アンロック中)の左端に 4px の帯。**box-shadow の内側描画で描く** ――
       border / padding を使うと行の内容が右へずれ、モードの切替でレイアウトが動く。
       .model-row の左パディング 8px の内側に収まるので、チェックボックスにも重ならない */
    .model-row.multi-target {
      box-shadow: inset 4px 0 0 var(--accent);
    }

    /* 読込中(S3からのファイルダウンロード・解析完了まで): 操作を無効化し半透明表示にする */
    .model-row.loading {
      pointer-events: none;
      cursor: default;
    }

    .model-row.loading .model-row-top {
      opacity: 0.45;
    }

    .row-loading-overlay {
      position: absolute;
      inset: 0;
      display: flex;
      align-items: center;
      justify-content: center;
      background: color-mix(in srgb, var(--panel-bg) 55%, transparent);
    }

    .spinner {
      width: 18px;
      height: 18px;
      color: var(--accent);
      animation: model-row-spin 0.8s linear infinite;
    }

    /* 半透明にし、下の行(タイトル等)が透けて見えることで何が失敗したか分かるようにする */
    .row-error-overlay {
      position: absolute;
      inset: 0;
      display: flex;
      align-items: center;
      gap: 4px;
      padding: 0 6px;
      background: color-mix(in srgb, #8f1420 58%, transparent);
      backdrop-filter: blur(1px);
      cursor: default;
    }

    .row-error-text {
      flex: 1;
      min-width: 0;
      padding: 2px 6px;
      border-radius: 4px;
      background: rgba(0, 0, 0, 0.28);
      font-size: 11px;
      font-weight: 700;
      color: #fff;
      text-shadow: 0 1px 1px rgba(0, 0, 0, 0.6);
      overflow: hidden;
      text-overflow: ellipsis;
      white-space: nowrap;
    }

    .row-error-detail,
    .row-error-close {
      flex: none;
      display: flex;
      align-items: center;
      justify-content: center;
      width: 22px;
      height: 22px;
      padding: 0;
      border: none;
      border-radius: 50%;
      background: rgba(0, 0, 0, 0.28);
      color: #fff;
      cursor: pointer;
    }

    .row-error-detail:hover,
    .row-error-close:hover {
      background: rgba(0, 0, 0, 0.48);
    }

    .row-error-detail .icon,
    .row-error-close .icon {
      width: 14px;
      height: 14px;
      filter: drop-shadow(0 1px 1px rgba(0, 0, 0, 0.5));
    }

    @keyframes model-row-spin {
      to {
        transform: rotate(360deg);
      }
    }

    .model-row-top {
      display: flex;
      align-items: center;
      gap: 6px;
      min-width: 0;
    }

    .row-check {
      flex: none;
    }

    /* POIタイプ/カスタムアイコン(行の先頭) */
    /* POI アイコンは 28px(2026-10-31 利用者の指示。以前は 22px) */
    .poi-icon {
      flex: none;
      width: 28px;
      height: 28px;
      border-radius: 50%;
      object-fit: contain;
    }

    .poi-icon-fallback {
      background: var(--border);
    }

    .model-info {
      display: flex;
      flex-direction: column;
      min-width: 0;
      flex: 1;
    }

    .model-title {
      font-size: 13px;
      overflow: hidden;
      text-overflow: ellipsis;
      white-space: nowrap;
    }

    /* グループ行のタイトルの先頭のアイコンとメンバー数バッジ */
    /* 一覧の読み込み中(スペースクリアの一覧の .loading-band と同じ見た目) */
    .loading-band {
      flex: none;
      display: flex;
      align-items: center;
      gap: 6px;
      margin: 0;
      padding: 7px 8px;
      font-size: 12px;
      color: var(--muted);
    }

    .loading-band .spinner {
      flex: none;
      width: 16px;
      height: 16px;
      color: var(--accent);
      animation: model-list-loading-spin 0.8s linear infinite;
    }

    @keyframes model-list-loading-spin {
      to {
        transform: rotate(360deg);
      }
    }

    /* アイコンの拡大表示(right-panel/poi-list-panel.scss の .icon-zoom と同じ体裁。余白・枠線は poi-icon-zoom.ts の値にそろえる) */
    .icon-zoom {
      position: fixed;
      z-index: var(--z-tooltip);
      pointer-events: none;
      padding: 4px;
      background: var(--app-bg);
      border: 1px solid var(--border);
      box-shadow: 0 8px 24px var(--shadow);
    }

    .icon-zoom img {
      display: block;
      object-fit: contain;
    }

    .group-icon {
      width: 15px;
      height: 15px;
      margin-right: 4px;
      vertical-align: -2px;
      color: var(--accent);
    }

    .member-badge {
      display: inline-block;
      margin-left: 4px;
      padding: 0 6px;
      font-size: 10px;
      color: var(--accent);
      background: color-mix(in srgb, var(--accent) 15%, transparent);
      border-radius: 8px;
      vertical-align: middle;
    }

    /* 表示中はタイトルの文字色で示す(プロジェクトパネルの3Dモデル行と同じ、色のみ) */
    .model-title.shown {
      color: var(--accent);
    }

    /* タイトルと未保存のドットの1行。タイトルだけが省略表示(…)になり、ドットは隠れない */
    .model-title-line {
      display: flex;
      align-items: center;
      gap: 5px;
      min-width: 0;
    }

    .model-title-line .model-title {
      min-width: 0;
    }

    /* 直接読込の解析のバッジ(宣言はライブラリのパネルの .parse-badge と同じ。model3d-library 詳細設計 §4.16.5) */
    .parse-badge {
      flex: none;
      padding: 0 4px;
      font-size: 9px;
      line-height: 14px;
      color: #fff;
      border-radius: 3px;
      white-space: nowrap;
    }

    .parse-badge-running {
      background: var(--accent);
    }

    .parse-badge-failed {
      background: #d1242f;
    }

    /* 未保存の印(文字を持たない円。アクセント色) */
    .dirty-mark {
      flex: none;
      width: 7px;
      height: 7px;
      border-radius: 50%;
      background: var(--accent);
    }

    /* タイプ + エリアの1行(POIツール一覧と同じ) */
    .model-meta {
      display: flex;
      align-items: center;
      gap: 10px;
      font-size: 11px;
      color: var(--faint);
      min-width: 0;
    }

    .meta-item {
      display: flex;
      align-items: center;
      gap: 3px;
      min-width: 0;
    }

    .meta-type {
      flex: none;
      max-width: 55%;
    }

    .meta-entity {
      flex: 1;
      min-width: 0;
    }

    .meta-icon {
      flex: none;
      width: 11px;
      height: 11px;
    }

    .meta-text {
      overflow: hidden;
      text-overflow: ellipsis;
      white-space: nowrap;
    }

    /* POIコンテンツ(メモ)1行 */
    .model-content {
      font-size: 11px;
      color: var(--faint);
      overflow: hidden;
      text-overflow: ellipsis;
      white-space: nowrap;
    }

    .model-status {
      flex: none;
      display: flex;
      align-items: center;
      gap: 4px;
    }

    .status-icon {
      display: flex;
      align-items: center;
      justify-content: center;
      width: 20px;
      height: 20px;
      padding: 0;
      border: none;
      border-radius: 4px;
      background: none;
      /* 押していない状態の淡色。**--faint は使わない** —— ライトモードで選択中の行の地
         (--active-bg = #e7eef8)に対して 2.60 しかなく、非テキストの 3:1(REQ-102 (3) /
         機能設計 §2.10.1 (8))を割る。**--faint は境界には使ってよいが、状態や操作可能性を
         運ぶ線には使わない**という既定の規則(機能設計 §2.10.1 (8)。未チェックの箱の枠を
         --faint から --muted へ改めたのと同じ是正)に従い --muted を使う
         (#57606a で白 6.39 / ホバー 5.69 / 選択中 5.47、ダーク #9198a1 で 5.03〜7.05) */
      color: var(--muted);
      cursor: pointer;
      /* 既定は非表示。表示/非表示トグル(表示中・非表示とも)と歯車は always-visible で常時表示、
         それ以外は行のホバー・選択時のみ表示する。**ロックトグルは表示中の行にだけ描かれ、
         そのときは常時表示**である(非表示の行では DOM に無い。app-shell REQ-101) */
      opacity: 0;
      transition: opacity 0.1s ease, background-color 0.1s ease, color 0.1s ease;
    }

    .status-icon.always-visible,
    .model-row:hover .status-icon,
    .model-row.selected .status-icon {
      opacity: 1;
    }

    .status-icon:hover:not([aria-disabled='true']) {
      color: var(--accent);
      background: var(--hover-bg);
    }

    .status-icon[aria-disabled='true'] {
      opacity: 0.4;
      cursor: default;
    }

    /* 行のツールボタンは既定で opacity: 0 のため、フォーカスが載ったら見えるようにする
       (見えないボタンへ到達しても「なぜ押せないか」へ辿り着けない) */
    .status-icon:focus-visible {
      opacity: 1;
      box-shadow: inset 0 0 0 2px var(--accent);
    }

    /* アイコンは当たり判定を持たない(model3d-cad 詳細設計 §4.8)。ロック・リファレンスは状態のたびに
       @if / @else でアイコンの svg を作り直すので、速い2回目の押下で mousedown が古い svg、mouseup が
       新しい svg に当たると click が出ない。押下の対象をいつもボタン自身にして、作り直しの影響を受けない */
    .status-icon .icon {
      width: 15px;
      height: 15px;
      pointer-events: none;
    }

    .status-icon.on {
      color: var(--accent);
    }
  `,
})
export class Model3dView {
  /** 行のアイコンの拡大表示(共有の部品。スペースクリアの一覧と同じ)。破棄で消す。 */
  protected readonly iconZoom = new PoiIconZoom();
  private readonly iconZoomCleanup = inject(DestroyRef).onDestroy(() => this.iconZoom.hide());
  /** ポート `projectExplorerIntake`(プロジェクトエクスプローラーを載せないビルドでは null のまま)。 */
  protected readonly explorerIntake = inject(FeatureProfileService).port('projectExplorerIntake');

  /** 「取り込み先へ」: ポートの送るを呼ぶ(reject は捨てる。知らせはプロジェクトエクスプローラーが出す)。 */
  protected sendToExplorer(poiId: number): void {
    this.explorerIntake()
      ?.send(poiId)
      .catch(() => undefined);
  }

  private readonly ivionEmbService = inject(IvionEmbService);
  protected readonly siteModelsService = inject(CadSiteModelsService);
  protected readonly sceneService = inject(CadSceneService);
  private readonly transloco = inject(TranslocoService);
  private readonly headerService = inject(Model3dHeaderService);
  private readonly cadGroupService = inject(CadGroupService);
  /**
   * 操作モード「グループ編集」の口(3つの入口が共有する。model3d-group 詳細設計 §4.9)。
   * 一覧の歯車はこの口へ変更を要求するだけで、可否も未保存の確認も口が持つ。
   * 歯車と「グループ化」ボタンを描くかはテンプレートが口の `offered` で決める(ビルドの値は口の1か所から読む。§4.13)。
   */
  protected readonly groupEditMode = inject(CadGroupEditModeOps);
  private readonly libraryService = inject(CadLibraryService);
  /** 直接読込の POI の解析の状態(行のバッジ・表示の止め。model3d-library 詳細設計 §4.16.5) */
  protected readonly poiParseStore = inject(CadPoiParseStore);
  protected readonly isParsingStatus = isParsingStatus;
  private readonly userService = inject(UserService);
  /** テナントの既定カテゴリ(グループ化の準備で開くたびに1回読む。model3d-group 詳細設計 §4.5) */
  private readonly tenantDefaultPoiType = inject(TenantDefaultPoiTypeService);
  private readonly hostRef = inject<ElementRef<HTMLElement>>(ElementRef);
  /**
   * 閉じたあとの通知の待ち(§5.39.3)の `afterNextRender` を登録する先。部品の injector だと待ちのあいだに
   * 一覧が破棄されたとき hook ごと消えて通知が出なくなるので、アプリの環境の injector に登録する。
   */
  private readonly environmentInjector = inject(EnvironmentInjector);
  /** 処理中ダイアログの器(一括削除・一括複製の進み。model3d-cad 詳細設計 §5.39) */
  private readonly dialogHost = inject(DialogHostService);
  /** 姿と埋め込み高さの実体(app-shell 所有の軽量サービス)。ビューは読まず、埋め込みの宿の部品へ状態として渡すだけである。 */
  protected readonly dockService = inject(Model3dDockService);
  /**
   * 判定 B(編集の役割を満たすか)の読み通し。偽なら書き込みの要素(保存バー・コマンドバーの書き込みの5種・
   * 行のロック / リファレンス / 歯車)を描かない(model3d-cad 詳細設計 §4.25.4)。
   */
  protected readonly editRoleSatisfied = inject(CadPermissionService).editRoleSatisfied;

  protected readonly ivionReady = signal(false);
  /**
   * 保存中。**`CadSceneService.saving` の読み通し**(自前の signal を持たない)。操作パネルの1件の保存と
   * 保存中の状態を共有するので、一括保存と1件の保存は同時に走らない(詳細設計 §4.8 / §5.5)。
   */
  protected readonly saving = this.sceneService.saving;

  /** グループ作成処理中(ボタン無効化用) */
  protected readonly grouping = signal(false);

  /** グループ作成ダイアログの表示データ(null で非表示) */
  protected readonly groupDialog = signal<{
    members: GroupDialogMember[];
    categories: string[];
    poiTypes: GroupDialogPoiType[];
    defaultCategory: string;
    defaultPoiTypeId: number | null;
    canWriteLibrary: boolean;
  } | null>(null);

  /** ダイアログ確定時に使うグループ化対象モデル(ダイアログを開いた時点の選択) */
  private groupSourceModels: SiteCadModel[] = [];

  /**
   * カテゴリ絞込・エリア絞込(poi-tools 詳細設計 §4.11.4)。**1つの状態を2つの一覧が読む**。
   * 区画・帯・クリアは共通の部品 `PoiFilterPanel` が持つ(model3d-cad 詳細設計 §4.40)。`@defer` の中なので `poi/` を import してよい。
   */
  private readonly poiFilterTrees = inject(PoiFilterTreesService);

  // ── 一覧のカテゴリ・エリアの絞り込みのボタン(model3d-cad 詳細設計 §4.40.3 / §4.40.6) ──
  /** 区画の要素の `id`(ボタンの `aria-controls` と同じ値。POIツールのパネルとは別の値。§4.40.1)。 */
  protected readonly filterRegionId = MODEL3D_FILTER_REGION_ID;
  /**
   * 絞り込みの区画の開閉(既定は閉じている)。寿命はこのビューのインスタンスそのもので、保存も復元もしない(§4.40.6)。
   * 書くのは `onClickFilterToggle()` だけで、サイト切替の購読・常駐のビューの受け口では戻さない。
   */
  protected readonly filterOpen = signal(false);
  /** 絞り込み中か(帯と同じ唯一の定義 `poiFilterAppliedCounts` を読む。§4.40.2)。 */
  protected readonly filterActive = computed(
    () =>
      poiFilterAppliedCounts(this.poiFilterTrees.checkedTypeIds(), this.poiFilterTrees.checkedEntityIds()) !== null,
  );
  /** 「絞り込み」のボタンのツールチップと読み上げ名が引くキー(1キーで両方を兼ねる)。 */
  protected readonly filterToggleLabelKey = computed(
    () => POI_FILTER_TOGGLE_LABEL_KEYS[this.filterActive() ? 'active' : 'inactive'],
  );

  protected readonly filteredModels = computed(() => {
    const filter = this.headerService.quickFilter().trim().toLowerCase();
    const models = this.siteModelsService.models();
    const searched = !filter
      ? models
      : models.filter(
          (m) =>
            m.title.toLowerCase().includes(filter) || m.fileName.toLowerCase().includes(filter),
        );
    // 検索語の後に、POI 一覧と**同じ純関数**で2軸の AND を取る(行が `PoiInterface` を持つため
    // 判定は POI 一覧と同じ)。一括操作の対象はチェック済みの全件のままで、
    // **一括削除だけは見えている行に限る**(REQ-60 / AC-69、model3d-cad 詳細設計 §5.34.1)
    // カテゴリはチェックした行をまとめる前の全 ID へ広げた集合で判定する(poi-tools 詳細設計 §4.20.5)
    const matchingTypeIds = this.poiFilterTrees.matchingTypeIds();
    const checkedEntityIds = this.poiFilterTrees.checkedEntityIds();
    const filtered =
      matchingTypeIds.size === 0 && checkedEntityIds.size === 0
        ? searched
        : searched.filter(
            (m) =>
              matchesCategoryFilter(m.poi, matchingTypeIds) &&
              matchesAreaFilter(m.poi as unknown as PoiWithEntityLike, checkedEntityIds),
          );
    // 最後に、絞り込んだ結果の**写し**を移植元と同じ規則で並べる(REQ-144。詳細設計 §4.8.1)。
    // `models()` の配列はその場で並べ替えない —— 他機能(プロジェクトへの追加・AI ブリッジ・搬入経路・
    // IFC エクスプローラ・グループ編集)も読むので、3Dモデル一覧の見え方のために他の読み手の並びを動かさない
    return [...filtered].sort(compareSiteCadModels);
  });

  // ── 一覧のタイトル順の並べ替え(model3d-cad 詳細設計 §4.38.2 / §4.38.5) ──
  /**
   * 並べ替えの状態。寿命はこのビューのインスタンスそのもので、保存も復元もしない(サイトの切替でビューが
   * 作り直されると元の並び)。書くのは `onClickTitleSort()` だけで、サイト切替の購読・常駐のビューの受け口では戻さない。
   */
  protected readonly titleSortOrder = signal<PoiTitleSortOrder>('default');
  /**
   * 一覧に描く並び。**読むのはテンプレートの一覧だけ**で、すべて選択・一括削除の見えている行の判定・一括操作は
   * 元の並びの `filteredModels()` か `checkedIds` を読む(機能設計 §2.20.5)。`'default'` は `filteredModels()` と同じ参照。
   */
  protected readonly displayedModels = computed(() =>
    sortPoiListByTitle(this.filteredModels(), this.titleSortOrder()),
  );
  /** ボタンのツールチップと読み上げ名が引くキー(1キーで両方を兼ねる)。 */
  protected readonly titleSortLabelKey = computed(() => TITLE_SORT_LABEL_KEYS[this.titleSortOrder()]);

  /**
   * コマンドバーの一括操作(表示/非表示・ロック/アンロック・削除)対象(チェックボックス選択、kepco準拠)。
   * **実体は `Model3dHeaderService`**(2026-09-13 の C6(a) の是正。検索語と同じ寿命にするため)で、
   * ここは読み通しである(`computed()` で包み直さない)。
   */
  protected readonly checkedIds = this.headerService.checkedIds;

  /**
   * 無効の述語。**テンプレートの `[attr.aria-disabled]` と、ハンドラ先頭の握り潰しが同じ式を見る**
   * ための計算値である(二重に書くと片方だけずれる)。無効は `aria-disabled` で表し、
   * ネイティブの `disabled` は使わない —— 規則の正は app-shell の機能設計 §2.10.1 (9)。
   */
  protected readonly saveDisabled = computed(() => !this.sceneService.hasDirty() || this.saving());
  protected readonly noneChecked = computed(() => this.checkedIds().size === 0);
  protected readonly checkedBusy = computed(
    () => this.checkedIds().size === 0 || this.siteModelsService.busy(),
  );
  protected readonly groupDisabled = computed(
    () => this.checkedIds().size < 2 || this.siteModelsService.busy() || this.grouping(),
  );

  /** 行のツールボタンの無効(その行が読込中)。 */
  protected rowBusy(poiId: number): boolean {
    return this.sceneService.state(poiId).loading;
  }

  /**
   * 有効な言語の辞書が読み込み終わったことの signal。値は使わず、`parseFailedTip()` が言語の切替に追随するための依存として
   * その先頭で読むだけ(app-shell 詳細設計 §1.7 (4-e-2))。
   */
  private readonly activeTranslation = activeTranslationSignal(this.transloco);

  /** 解析失敗のバッジのツールチップ(理由と区分。ライブラリのパネルと同じ関数) */
  protected parseFailedTip(poiId: number): string {
    this.activeTranslation();
    const row = this.poiParseStore.rowOf(poiId);
    return row ? parseErrorTipText(row, (key, params) => this.transloco.translate(key, params)) : '';
  }

  // ── 3Dモデル操作パネルの埋め込み表示(詳細設計 §4.13)────────────────────

  /**
   * 表示中の印(右パネルの常駐のビュー。詳細設計 §4.8 の寿命の行・app-shell 詳細設計 §1.30.4)。閉じる・切り替えるでは
   * 破棄されず隠れるだけで、一覧のスクロール・グループの展開・分割の高さを残す。埋め込みの宿の条件と本体高の実測が読む。
   * 隠れたとき・表示に戻ったときの個別の処理は持たない(宿と操作パネルは埋め込み高が `null` になって破棄される)。
   */
  private readonly shown: Signal<boolean>;

  /** 右パネル本体の実測高(null = 未実測)。ホスト要素の寸法監視が書く。 */
  protected readonly bodyHeight = signal<number | null>(null);

  /**
   * 埋め込みの宿を出す条件(隠れていない ∧ 選択がある)。姿・本体高・分割の規則は器の部品 `PanelEmbedSplit` が
   * 持つ(app-shell 詳細設計 §3.11.6)。**表示中の印を最初に読む**(隠れているあいだ選択を依存にしない)。
   */
  protected readonly embedShown = computed<boolean>(() => {
    if (!this.shown()) {
      return false; // 隠れている(右パネルの常駐のビュー。最初に見る)
    }
    return this.sceneService.selectedPoiId() !== null; // モデル未選択なら出さない
  });

  /** 埋め込みの見出し行のタイトル。フローティングの枠のタイトルと同じ1本を読む(§4.13.3)。 */
  protected readonly embedTitle = computed(() => this.siteModelsService.selectedModelTitle());

  constructor() {
    // 右パネルの常駐のビューの表示中の印(app-shell 詳細設計 §1.30.4)。個別の処理は持たない
    this.shown = watchResidentView('model3d', {});

    this.ivionEmbService.activeSiteChanges$.pipe(takeUntilDestroyed()).subscribe(() => {
      this.ivionReady.set(true);
    });

    // 右パネル本体の高さを実測する(詳細設計 §4.13.1)。ホスト要素の高さは
    // `.right-panel-body` の `> * { flex: 1; min-height: 0 }` により本体の高さと常に等しい。
    // **測定が描画へ帰還してループしない** ―― ホストの高さは親から決まり、埋め込みを
    // 出しても消しても変わらないため、観測子が自分の書いた結果で再発火しない。
    // 隠れているあいだ(常駐のビュー)の高さ 0 は捨てて直前の値を保つ。観測は外さず、表示に戻って大きさが変わった
    // 通知で書く(app-shell 詳細設計 §1.30.5)。表示中の印は untracked で読み、この effect の依存にしない
    effect((onCleanup) => {
      const host = this.hostRef.nativeElement;
      const measure = () => {
        if (untracked(this.shown)) {
          this.bodyHeight.set(host.getBoundingClientRect().height);
        }
      };
      const observer = new ResizeObserver(measure);
      observer.observe(host);
      measure();
      onCleanup(() => observer.disconnect());
    });

    // タイトルバーのリフレッシュボタン(App側)からの要求を検知して実行する。作られた時点の値を控え、それを超えた値を
    // 見たときだけ取り直す(サイトの切替で作り直したビューは、それより前の押下で取り直さない。表示に戻ることは契機に
    // しない。詳細設計 §4.8)
    const refreshBaseline = untracked(() => this.headerService.refreshRequest());
    effect(() => {
      const requested = this.headerService.refreshRequest();
      if (requested > refreshBaseline) {
        void this.refreshList();
      }
    });
  }

  /** 「絞り込み」のボタンの押下。区画の開閉を反転するだけで、サービスへは何も伝えない(model3d-cad 詳細設計 §5.49)。 */
  protected onClickFilterToggle(): void {
    this.filterOpen.update((open) => !open);
  }

  /** 並べ替えのボタンの押下。状態を1つ進めるだけで、サービスへは何も伝えず一覧を取り直さない(model3d-cad 詳細設計 §5.47)。 */
  protected onClickTitleSort(): void {
    this.titleSortOrder.update(nextPoiTitleSortOrder);
  }

  // ==========================================================================
  // 無効な間の押下を握り潰す薄い包み(app-shell 機能設計 §2.10.1 (9) / 詳細設計 §3.2)。
  // **包みは「無効を描いている入口」に置き、下の口(業務メソッド・共有サービス)の中へは
  // 足さない** —— 口には別の意味のガード(読み取り専用の通知など)が入りうるためである。
  // 述語はテンプレートの `[attr.aria-disabled]` と同じ計算値を見る。
  // ==========================================================================

  protected onClickSaveAll(): void {
    if (this.saveDisabled()) {
      return;
    }
    void this.saveAll();
  }

  protected onClickClearChecked(): void {
    if (this.noneChecked()) {
      return;
    }
    this.clearChecked();
  }

  protected onClickSetCheckedShown(shown: boolean): void {
    if (this.noneChecked()) {
      return;
    }
    void this.setCheckedShown(shown);
  }

  protected onClickSetCheckedLocked(locked: boolean): void {
    if (this.noneChecked()) {
      return;
    }
    this.setCheckedLocked(locked);
  }

  protected onClickDuplicateChecked(): void {
    if (this.checkedBusy()) {
      return;
    }
    void this.duplicateChecked();
  }

  protected onClickRemoveChecked(): void {
    if (this.checkedBusy()) {
      return;
    }
    void this.removeChecked();
  }

  protected onClickCreateGroupButton(): void {
    if (this.groupDisabled()) {
      return;
    }
    void this.createGroup();
  }

  /** 行の「CADモデル属性編集」。その行のモデルの属性編集ダイアログを開く(読込中・保存中は何もしない) */
  protected onClickEditAttributes(model: SiteCadModel): void {
    if (this.sceneService.state(model.poiId).loading || this.saving()) {
      return;
    }
    this.sceneService.attributeEditPoiId.set(model.poiId);
  }

  /** 行の表示トグル: 解析中・解析失敗の POI も押せない(テンプレートの aria-disabled と同じ式。model3d-library 詳細設計 §4.16.5) */
  protected onClickToggleModelShown(model: SiteCadModel): void {
    if (this.rowBusy(model.poiId) || this.poiParseStore.blocksDisplay(model.poiId)) {
      return;
    }
    void this.toggleModelShown(model);
  }

  protected onClickToggleModelLocked(model: SiteCadModel): void {
    if (this.rowBusy(model.poiId)) {
      return;
    }
    this.toggleModelLocked(model);
  }

  /** 行の「同時変形の中心にする」。共有の口 `CadSceneService.setReferenceItem()` へは足さない。 */
  protected onClickSetReferenceItem(model: SiteCadModel): void {
    if (this.rowBusy(model.poiId)) {
      return;
    }
    this.sceneService.setReferenceItem(model.poiId);
  }

  protected hasActiveSite(): boolean {
    return this.siteModelsService.hasActiveSite();
  }

  protected select(model: SiteCadModel): void {
    this.sceneService.selectedPoiId.set(model.poiId);
  }

  /**
   * 行のダブルクリック(REQ-145)。選択したうえで、操作パネルの「モデルに移動」と同じ処理(`goToPoi`)で
   * そのモデルの位置へ移動する。非表示の行でも移動する。発生元がボタン・入力欄・読込エラーの表示の
   * 内側なら何もしない({@link isRowDblclickIgnored})。移動の失敗は `console.error` だけにする。
   * 読込中の行は `.model-row.loading { pointer-events: none; }` でダブルクリックも受け付けない。
   */
  protected async onRowDblclick(model: SiteCadModel, event: Event): Promise<void> {
    if (isRowDblclickIgnored(event.target)) {
      return;
    }
    this.select(model);
    try {
      await this.sceneService.focus(model.poi);
    } catch (error) {
      console.error('[Model3dView] Failed to focus model.', error);
    }
  }

  /** モデルがグループ(mmviewIsGroup=True)かどうか。 */
  protected isGroup(model: SiteCadModel): boolean {
    return model.poi.attributes?.['mmviewIsGroup'] === 'True';
  }

  /** グループのメンバー数(マニフェストから)。パース失敗時は0。 */
  protected memberCount(model: SiteCadModel): number {
    return parseGroupManifest(model.poi.attributes)?.members.length ?? 0;
  }

  /**
   * リストの更新。サーバーから強制的に再取得し(forceFetch=true)、
   * 他セッションでの追加・削除・変更も反映する(kepco の onRefreshTable 準拠)。
   * IVION側のPOI再描画も合わせて要求する。タイトルバーのリフレッシュボタン(App側)から
   * headerService.refreshRequest 経由で呼ばれる。
   */
  private async refreshList(): Promise<void> {
    await this.siteModelsService.refresh(true);
    this.ivionEmbService.api()?.poi.service.refreshPois();
  }

  protected toggleChecked(poiId: number): void {
    const next = new Set(this.checkedIds());
    if (next.has(poiId)) {
      next.delete(poiId);
    } else {
      next.add(poiId);
    }
    this.checkedIds.set(next);
  }

  protected selectAll(): void {
    this.checkedIds.set(new Set(this.filteredModels().map((m) => m.poiId)));
  }

  protected clearChecked(): void {
    this.checkedIds.set(new Set());
  }

  /** 判定 C(行の POI に書けるか)。行データから読むので、一覧の取り直しに追随する(model3d-cad 詳細設計 §4.25.4)。 */
  protected canWriteModel(model: SiteCadModel): boolean {
    return canWriteCadPoi(model.poi);
  }

  private checkedModels(): SiteCadModel[] {
    const checked = this.checkedIds();
    return this.siteModelsService.models().filter((m) => checked.has(m.poiId));
  }

  /**
   * 行のエラーの文言のツールチップ(model3d-cad 詳細設計 §4.36.4)。原文が形式の不正を示せば案内文と原文の2段、
   * そうでなければ原文。案内文はテンプレートのパイプで訳して渡す(表示言語の切替に追随させるため)。
   */
  protected rowErrorTitle(message: string, invalidFormatGuide: string): string {
    return isMalformedCadFileError(message) ? `${invalidFormatGuide}\n${message}` : message;
  }

  /** チェック中の全モデルの表示/非表示を一括切替する(kepco の onClickShowSelected 準拠)。 */
  /**
   * チェック中の全モデルの表示/非表示を一括切替する。1件が読込エラーになっても
   * 残りの処理は続行する(エラーは行ごとの表示・詳細モーダルで通知されるため、
   * ここでは alert しない)。表示(S3ダウンロード・解析)はモデルごとに独立しているため
   * 並列実行し、非表示(同期処理)は従来通り順次実行する。
   */
  protected async setCheckedShown(shown: boolean): Promise<void> {
    if (!shown) {
      for (const model of this.checkedModels()) {
        this.sceneService.hide(model.poiId);
      }
      return;
    }
    // 読み込む件(エントリが無い。読み込み中を含む)が1件以上なら、一括の覆いを1つ作って読込ごとの受け口を配る。
    // 受け口はすべてこの同期の区間で作るので、どの読込が終わるより前に件数 m が決まる(§5.45.2)。
    // 解析中・解析失敗の POI は先に除く(読む件と覆いの件数に入れない。model3d-library 詳細設計 §4.16.5)
    const models = this.checkedModels().filter((model) => !this.poiParseStore.blocksDisplay(model.poiId));
    const toLoad = new Set(
      models.filter((model) => this.sceneService.getWrapper(model.poiId) === null).map((model) => model.poiId),
    );
    const bulk =
      toLoad.size > 0
        ? openBulkCadLoadFeedback(this.dialogHost, (key, params) => this.transloco.translate(key, params), toLoad.size)
        : null;
    await Promise.all(
      models.map(async (model) => {
        const receiver = bulk && toLoad.has(model.poiId) ? bulk.createReceiver() : undefined;
        try {
          await this.sceneService.show(model.poi, undefined, receiver);
        } catch (error) {
          console.error('[Model3dView] Failed to toggle model.', model.poiId, error);
          // show が受け口を終える前に投げた(器の口が無い等)ときも一括の覆いを残さない(終えるは2回目以降は何もしない)
          receiver?.finish();
        }
      }),
    );
  }

  /**
   * チェック中の全モデルのロック/アンロックを一括切替する(kepco の onClickLockSelected 準拠)。
   * **アンロックのときだけ表示中の行へ絞る**(REQ-24。2026-09-03) —— ロックは安全側、
   * アンロックは危険側の操作であり、見えていないモデルを同時変形の対象にしないため。
   * **ロックは従来どおりチェックした全件に効く。**
   * **絞るのは呼び出し側である**(`setLocked()` の契約は変えない。サービス側で表示状態を見て
   * 黙って無視する形にすると、他機能からの呼び出しの意味まで変わる)。
   * アンロックは書けない POI(判定 C)も黙って飛ばす(model3d-cad 詳細設計 §5.34.3)。
   */
  protected setCheckedLocked(locked: boolean): void {
    for (const model of this.checkedModels()) {
      if (!locked && (!this.sceneService.state(model.poiId).shown || !canWriteCadPoi(model.poi))) {
        continue; // 非表示の行・書けない行はアンロックしない
      }
      this.sceneService.setLocked(model.poiId, locked);
    }
  }

  /** 行の表示/非表示ツールボタン(そのモデル1件のみ切替。チェック状態は変えない)。 */
  protected async toggleModelShown(model: SiteCadModel): Promise<void> {
    try {
      await this.sceneService.toggleShown(model.poi);
    } catch (error) {
      console.error('[Model3dView] Failed to toggle model visibility.', model.poiId, error);
    }
  }

  /** 行のロック/アンロックツールボタン(そのモデル1件のみ切替)。 */
  protected toggleModelLocked(model: SiteCadModel): void {
    const locked = this.sceneService.state(model.poiId).locked;
    this.sceneService.setLocked(model.poiId, !locked);
  }

  /**
   * 一括複製の進捗1件を処理中ダイアログの本文にする(model3d-cad 詳細設計 §5.39.2)。
   * 量は `formatUploadMegabytes()` を通した MB の文字列(小数2桁)。
   */
  private duplicateProgressDesc(progress: CadDuplicateProgress): string {
    return this.transloco.translate(
      progress.stage === 'download'
        ? 'cad.duplicateDownloadingProgress'
        : 'cad.duplicateUploadingProgress',
      {
        fileName: progress.fileName,
        loaded: formatUploadMegabytes(progress.loaded),
        total: formatUploadMegabytes(progress.total),
      },
    );
  }

  /**
   * 一括操作の通知の前の描画の待ち(model3d-cad 詳細設計 §5.39.3)。`alert` はブラウザの描画を止めるので、
   * 処理中ダイアログを開いた・消した描画が DOM に反映されるのを `afterNextRender` で待ち、さらに次のフレームの描画のあと
   * (`requestAnimationFrame` のあとの `setTimeout(0)`)まで待つ。出す通知が無いときは呼ばない。
   */
  private waitForProcessingDialogPaint(): Promise<void> {
    return new Promise<void>((resolve) => {
      afterNextRender(
        () => {
          requestAnimationFrame(() => {
            setTimeout(resolve, 0);
          });
        },
        { injector: this.environmentInjector },
      );
    });
  }

  /**
   * チェック中のモデルのうち見えている行を一括削除する(kepco の onDeleteSelectedPois 準拠)。
   *
   * **1件の失敗で後続を止めない**(2026-09-13 の A5 の是正) —— 一括表示 `setCheckedShown()` ・
   * 一括複製 `duplicateChecked()` と同じ継続性にそろえる。失敗は件数と名前で**最後に1回だけ**
   * 通知し(一括保存 `saveAll()` の件数通知と同じ流儀)、**成功した分のチェックだけを外す**
   * (失敗した行は選んだまま残し、そのままやり直せるようにする)。
   *
   * **未保存(dirty)の変形を持つモデルが含まれていれば、確認へ警告を添える**
   * (2026-09-13 の C6(b) の是正。破棄は元に戻せないため、確認は削除の1回のままにして
   * 文言に警告を足す形にする)。
   *
   * **対象は見えていて(`filteredModels()` に入っていて)書ける件だけ**。検索・絞込で隠れている件と
   * 書けない POI(判定 C)は件数を alert 1回にまとめて知らせて飛ばし(隠れている件 → 書けない件の順で、
   * 0件の行は出さない)、確認・削除・失敗の通知は対象だけで行う。飛ばした件はチェックを残し、
   * 対象が0件なら確認を出さない。見えている判定は押した時点の `filteredModels()` を1回読んだ
   * poiId の集合で行い、並びは `checkedModels()` の順のまま(model3d-cad 詳細設計 §5.34.1)。
   */
  protected async removeChecked(): Promise<void> {
    const checked = this.checkedModels();
    if (checked.length === 0) {
      return;
    }
    const visibleIds = new Set(this.filteredModels().map((model) => model.poiId));
    const visible = checked.filter((model) => visibleIds.has(model.poiId));
    const models = visible.filter((model) => canWriteCadPoi(model.poi));
    const hidden = checked.length - visible.length;
    const noPermission = visible.length - models.length;
    const skippedLines: string[] = [];
    if (hidden > 0) {
      skippedLines.push(this.transloco.translate('cad.deleteSkippedHidden', { count: hidden }));
    }
    if (noPermission > 0) {
      skippedLines.push(
        this.transloco.translate('cad.deleteSkippedNoWritePermission', { count: noPermission }),
      );
    }
    if (skippedLines.length > 0) {
      alert(skippedLines.join('\n'));
    }
    if (models.length === 0) {
      return;
    }
    const lines = [
      this.transloco.translate('cad.confirmDeleteSelectedModels', { count: models.length }),
    ];
    const unsavedNames = models
      .filter((model) => this.sceneService.state(model.poiId).dirty)
      .map((model) => model.title);
    if (unsavedNames.length > 0) {
      lines.push(
        this.transloco.translate('cad.confirmDeleteUnsavedModels', {
          count: unsavedNames.length,
          names: this.formatModelNames(unsavedNames),
        }),
      );
    }
    if (!confirm(lines.join('\n'))) {
      return;
    }
    // 処理中ダイアログを「1 / N」で開き、各件の前に「i / N」へ進める(model3d-cad 詳細設計 §5.39.1)。
    // 器に別の処理中ダイアログが開いていれば持ち主は開かず、操作は最後まで続く(§5.39.4)
    const total = models.length;
    const owner = createProcessingOwner(this.dialogHost);
    owner.showStage({
      title: this.transloco.translate('cad.deletingModelsTitle'),
      desc: `1 / ${total}`,
    });
    // 掃除失敗は操作単位で集め、通知は最後に1回だけ出す(model3d-cad 詳細設計 §5.18.2)
    const scope = this.siteModelsService.beginCleanupScope();
    // 掃除の宛先は操作の開始時のサイト(途中のサイト切替で切替先のフォルダを指さないため)
    const siteId = this.ivionEmbService.activeSite()?.id;
    const removedIds: number[] = [];
    const failedNames: string[] = [];
    let leftover = false;
    try {
      for (const [index, model] of models.entries()) {
        if (index > 0) {
          owner.updateDesc(`${index + 1} / ${total}`);
        }
        // 1件ずつ削除 → 1件ずつ掃除(まとめて末尾で掃除しない)。**try は1件ごと**である
        try {
          await this.siteModelsService.remove(model.poiId, { siteId });
          removedIds.push(model.poiId);
        } catch (error) {
          failedNames.push(model.title);
          console.error('[Model3dView] Failed to remove checked model.', model.poiId, error);
        }
      }
      if (removedIds.length > 0) {
        const next = new Set(this.checkedIds());
        for (const poiId of removedIds) {
          next.delete(poiId);
        }
        this.checkedIds.set(next);
      }
    } finally {
      try {
        leftover = this.siteModelsService.endCleanupScope(scope);
      } finally {
        // 想定外の例外でも閉じる
        owner.close();
      }
    }
    if (failedNames.length > 0 || leftover) {
      // 閉じた処理中ダイアログが画面から消えてから知らせる(§5.39.3)
      await this.waitForProcessingDialogPaint();
    }
    if (failedNames.length > 0) {
      alert(
        this.transloco.translate('cad.deleteResultWithFailures', {
          deleted: removedIds.length,
          failed: failedNames.length,
          names: this.formatModelNames(failedNames),
        }),
      );
    }
    if (leftover) {
      // 削除は成立しているので error 系の文言は使わない。削除失敗の通知とは意味が別なので両立する
      alert(this.transloco.translate('cad.deletedWithLeftoverFiles'));
    }
  }

  /**
   * チェック中の全モデルを複製する(kepco の onClickCloneSelected 準拠)。
   * 1件がエラーになっても残りの複製は続行する。
   * 書けない POI(判定 C)は1件ずつタイトル付きで知らせて飛ばし、失敗には数えない(model3d-cad 詳細設計 §5.34.2)。
   */
  protected async duplicateChecked(): Promise<void> {
    const models = this.checkedModels();
    let failed = 0;
    let orphan = false;
    // 書ける件が1件以上あるときだけ処理中ダイアログを空の本文で開く(model3d-cad 詳細設計 §5.39.2)
    const owner = models.some((model) => canWriteCadPoi(model.poi))
      ? createProcessingOwner(this.dialogHost)
      : null;
    owner?.showStage({ title: this.transloco.translate('cad.duplicatingModelsTitle'), desc: '' });
    const onProgress = (progress: CadDuplicateProgress): void =>
      owner?.updateDesc(this.duplicateProgressDesc(progress));
    // 開いた処理中ダイアログが描かれたか。持ち主が無ければ待つものが無い
    let painted = owner === null;
    try {
      for (const model of models) {
        if (!canWriteCadPoi(model.poi)) {
          if (!painted) {
            // 書ける件より前の知らせは、開いた処理中ダイアログが画面に描かれてから出す(§5.39.2)
            await this.waitForProcessingDialogPaint();
            painted = true;
          }
          // 処理中ダイアログは開いたまま知らせる
          alert(this.transloco.translate('cad.duplicateSkippedNoWritePermission', { title: model.title }));
          continue;
        }
        owner?.updateDesc('');
        try {
          await this.siteModelsService.duplicate(model.poiId, onProgress);
        } catch (error) {
          failed++;
          if (isCadOrphanPoiError(error)) {
            orphan = true;
          }
          console.error('[Model3dView] Failed to duplicate model.', model.poiId, error);
          // GuardDuty の検査で止まった件は、処理中ダイアログを開いたまま文言を知らせる(model3d-cad 詳細設計 §5.44.4)
          const scanError = cadStorageScanErrorOf(error);
          if (scanError) {
            if (!painted) {
              await this.waitForProcessingDialogPaint();
              painted = true;
            }
            alert(scanError.message);
          }
        }
        // 書ける件の処理を経たあとは描画済み
        painted = true;
      }
      this.checkedIds.set(new Set());
    } finally {
      // 想定外の例外でも閉じる
      owner?.close();
    }
    if (failed > 0) {
      // 閉じた処理中ダイアログが画面から消えてから知らせる(§5.39.3)
      await this.waitForProcessingDialogPaint();
      // 残骸ありが1件でも含まれていれば、より強い注意を要する方の文言を優先する
      alert(
        this.transloco.translate(
          orphan ? 'cad.errorDuplicateFailedPoiRemains' : 'cad.errorDuplicateFailed',
        ),
      );
    }
  }

  protected async saveAll(): Promise<void> {
    if (this.saving()) {
      return; // 保存中(操作パネルの1件の保存を含む)の押下は握り潰す(§5.5)
    }
    try {
      const { savedCount, failedPoiIds } = await this.sceneService.saveDirty();
      // 判定は「失敗0件か否か」の1分岐だけ(成功0件も専用分岐を作らず同じ通知にする)。
      // 操作パネルの保存は1件の保存で、判定が別である(CadModelPanelBase.save()。§5.5)
      if (failedPoiIds.length > 0) {
        alert(
          this.transloco.translate('cad.saveResultWithFailures', {
            saved: savedCount,
            failed: failedPoiIds.length,
          }),
        );
      }
    } catch (error) {
      // saveDirty() 自体が投げた場合(= 1件も保存を開始できなかった)だけ従来の文言
      console.error('[Model3dView] Failed to save models.', error);
      alert(this.transloco.translate('cad.errorSaveFailed'));
    }
  }

  /**
   * 「グループ化」ボタン。選択中モデルを検査(§2.2)し、問題なければ作成ダイアログを開く。
   */
  protected async createGroup(): Promise<void> {
    const models = this.checkedModels();

    // バリデーション(kepco と同じ順序。docs/cad-group-design.md §2.2)
    if (models.length < 2) {
      alert(this.transloco.translate('cadGroup.errorNeedTwo'));
      return;
    }
    if (models.some((m) => m.poi.attributes?.['mmviewIsGroup'] === 'True')) {
      alert(this.transloco.translate('cadGroup.errorNestedGroup'));
      return;
    }
    // ③ 書けない POI(判定 C。値が無い件も弾く。model3d-cad 詳細設計 §4.25.4)
    if (models.some((m) => !canWriteCadPoi(m.poi))) {
      alert(this.transloco.translate('cadGroup.errorNoWritePermission'));
      return;
    }
    if (models.some((m) => this.sceneService.state(m.poiId).locked)) {
      alert(this.transloco.translate('cadGroup.errorLocked'));
      return;
    }
    if (models.some((m) => !this.sceneService.state(m.poiId).shown)) {
      alert(this.transloco.translate('cadGroup.errorHidden'));
      return;
    }

    // ダイアログに渡すカテゴリ・POIタイプを準備する。テナントの既定カテゴリは開くたびに1回、他の取得より先に
    // 始めて並べて待つ(loadCategory() は reject しないので、他方の失敗で開かない経路に未処理の reject を残さない)
    const tenantCategoryLoading = this.tenantDefaultPoiType.loadCategory();
    await this.libraryService.ensureLoaded();
    const categories = this.libraryService.categories();
    // ライブラリへ書けるか(enableAdminApp が真か。ROOT・運用者を含めない)を開く時点で1度だけ決める。
    // 判定の式は lib の isAdminAppUser() の1か所(model3d-group 詳細設計 §4.5)
    const canWriteLibrary = isAdminAppUser(this.userService.user());

    const lang = this.ivionEmbService.dataLanguage() ?? this.transloco.getActiveLang();
    // POI タイプは同名のまとめを通した一覧と索引(model3d-group 詳細設計 §4.5)
    const { types: listedPoiTypes, index: poiTypeIndex, groupOf } = await this.siteModelsService.listPoiTypes();
    // 見出しのグループ名はまとめた後のグループ(先に並ぶグループ)のもの。POI タイプの `poiTypeGroup` は元のグループの
    // ままなので、2つ目のグループにだけある POI タイプでも1つ目の名前で出すために `groupOf` から取る
    const poiTypes: GroupDialogPoiType[] = listedPoiTypes.map((type) => ({
      id: type.id,
      label: buildPoiTypeLabel(
        { poiType: { name: type.name, poiTypeGroup: groupOf.get(type.id) ?? type.poiTypeGroup } },
        lang,
      ),
    }));

    // メンバーの POI タイプ ID は代表の ID へ寄せてから渡す(2つ目以降の POI タイプを持つメンバーでも、
    // 既定値と基準モデルへの追従で同じ名前の選択肢が選ばれる)
    const dialogMembers: GroupDialogMember[] = models.map((m) => {
      const typeId = (m.poi.poiType as { id?: number } | undefined)?.id;
      return {
        poiId: m.poiId,
        title: m.title,
        poiTypeId: typeId == null ? null : (poiTypeIndex.representative.get(typeId)?.id ?? typeId),
      };
    });

    const tenantCategory = await tenantCategoryLoading;
    // 推奨カテゴリの元は 既定カテゴリ → 候補の先頭 → 空(候補に無い既定カテゴリは置き換えない。REQ-14)。
    // POI タイプの初期値に渡すのは既定カテゴリと一致する選択肢の ID だけで、先頭メンバーの型と「一覧の先頭」は
    // ダイアログの段に任せる(REQ-11。並びは選択肢の並び)
    const defaultCategory = tenantCategory ?? categories[0] ?? '';
    const defaultPoiTypeId = matchDefaultPoiTypeId([{ types: listedPoiTypes }], tenantCategory);

    this.groupSourceModels = models;
    this.groupDialog.set({
      members: dialogMembers,
      categories,
      poiTypes,
      defaultCategory,
      defaultPoiTypeId,
      canWriteLibrary,
    });
  }

  protected closeGroupDialog(): void {
    this.groupDialog.set(null);
    this.groupSourceModels = [];
  }

  /**
   * 作成ダイアログ確定時のオーケストレーション(§2.4)。
   * マニフェスト生成 → (任意)ライブラリ保存 → グループPOI作成 → 表示 →
   * (任意)元モデル削除 → 一覧更新。
   *
   * **ロールバックするのは元モデルの削除を始める前の失敗だけ**である(B-15 の是正)。
   * 元モデルの削除は取り消せないので、グループ POI の作成・表示までを取り消し可能な範囲とし、
   * 削除はその外で「後処理」として1件ずつ行う。削除や後処理の失敗ではグループを消さず、
   * 作成完了の通知に削除できなかった元モデルの名前を添える
   * (旧: 削除ループ途中の失敗が catch へ落ちてグループ POI を消し、グループも削除済みの元モデルも
   * 残らなかった)。
   */
  protected async onGroupConfirmed(result: CreateGroupResult): Promise<void> {
    const models = this.groupSourceModels;
    this.groupDialog.set(null);
    if (models.length < 2) {
      this.groupSourceModels = [];
      return;
    }

    this.grouping.set(true);
    this.siteModelsService.setStatusMessage(this.transloco.translate('cadGroup.creating'));
    // 待ちの前にサイトの世代を控える(グループ POI の作成の前と show() の直前に確かめる。model3d-cad 詳細設計 §5.6.1)
    const siteGeneration = this.sceneService.siteGeneration();
    // 元モデル削除・ロールバックの掃除の宛先も待ちの前に控える(切替先のサイトのフォルダを指さない)
    const siteId = this.ivionEmbService.activeSite()?.id;
    try {
      let libraryId: string | null = null;
      let createdPoi: PoiInterface | null = null;
      /** 作成完了の通知に添える注記(ライブラリへのコピーの一部失敗・元モデルの削除失敗) */
      const notes: string[] = [];
      try {
        const members: GroupMemberInput[] = models.map((m) => {
          const transform = this.sceneService.getTransform(m.poiId);
          if (!transform) {
            throw new Error(`Model ${m.poiId} is not in the scene.`);
          }
          return {
            poi: m.poi,
            transform,
            liveAttributes: this.sceneService.getLiveMemberAttributes(m.poiId),
          };
        });

        let manifest = this.cadGroupService.createGroupManifest({
          groupName: result.groupName,
          categoryName: result.categoryName || '',
          description: result.description,
          referencePoiId: result.referencePoiId,
          members,
        });

        if (result.addToLibrary) {
          // 引数は書き換わらない。後続へ渡すマニフェストは戻り値で受け取る(B-10 の是正)
          const saved = await this.cadGroupService.saveGroupToLibrary(
            manifest,
            result.thumbnailFile,
          );
          libraryId = saved.itemId;
          manifest = saved.manifest;
          if (saved.copyFailedNames.length > 0) {
            notes.push(
              this.transloco.translate('cadGroup.createdNoteLibraryCopyFailed', {
                total: saved.copyTargetCount,
                count: saved.copyFailedNames.length,
                names: this.formatModelNames(saved.copyFailedNames),
              }),
            );
          }
        }
        // createGroupPoi() は入口でアクティブサイトを読み、グループ POI はアクティブサイトへ保存される。
        // ライブラリ保存の待ちの間に切り替わっていたら呼ばない(切替先に作らない。catch が登録を戻す)。
        // ここから createGroupPoi() の入口までは待ちを挟まない
        if (this.sceneService.siteGeneration() !== siteGeneration) {
          throw new CadSiteSwitchedError();
        }

        const refTransform = this.sceneService.getTransform(result.referencePoiId);
        if (!refTransform) {
          throw new Error('Reference model is not in the scene.');
        }
        createdPoi = await this.cadGroupService.createGroupPoi(
          manifest,
          refTransform,
          result.poiTypeId ?? undefined,
        );

        // 元モデルはシーンから隠す(グループが同位置に重なって描画されるため。
        // 削除指定があればこの後POIごと削除する)
        for (const m of models) {
          this.sceneService.hide(m.poiId);
        }

        await this.siteModelsService.refresh();
        // 待ちの間にサイトが切り替わっていたら表示しない(show() の読み込みトークンは開始前の
        // 切替を捕まえられない。§5.1)。グループ POI は旧サイトに作成済みで、作成は成立している
        if (this.sceneService.siteGeneration() === siteGeneration) {
          await this.sceneService.show(createdPoi);
          // 読み込み中に除去・サイト切替が挟まると show() は何も反映せずに resolve する
          // (model3d-cad 詳細設計 §5.1)。そのときは実体の無い POI を選択しない
          if (this.sceneService.state(createdPoi.id).shown) {
            this.sceneService.selectedPoiId.set(createdPoi.id);
          }
        }
      } catch (error) {
        // ここまでに元モデルは1件も削除していないので、作成物(groups/{groupId}/・cadlib/{itemId}/ を含む)
        // を掃除してよい(model3d-cad 詳細設計 §5.18.5)
        console.error('[Model3dView] Failed to create group.', error);
        if (createdPoi) {
          await this.siteModelsService
            .remove(createdPoi.id, { cleanupS3: true, siteId })
            .catch(() => undefined);
        }
        if (libraryId) {
          await this.cadGroupService
            .deleteLibraryItem(libraryId, { cleanupS3: true })
            .catch(() => undefined);
        }
        alert(
          this.transloco.translate('cadGroup.errorCreateFailed', {
            message: this.transloco.translate(groupErrorReasonKey(error)),
          }),
        );
        return;
      }

      // ── ここから後処理(作成は成立している。失敗してもグループは消さない)──
      if (result.deleteSourceModels) {
        const failedNames = await this.deleteSourceModelsAfterCreate(models, createdPoi, siteId);
        if (failedNames.length > 0) {
          notes.push(
            this.transloco.translate('cadGroup.createdNoteDeleteSourceFailed', {
              count: failedNames.length,
              names: this.formatModelNames(failedNames),
            }),
          );
        }
      }

      try {
        await this.siteModelsService.refresh();
      } catch (error) {
        console.warn('[Model3dView] Failed to refresh the list after creating a group.', error);
      }
      this.checkedIds.set(new Set());
      // 作成できただけなら知らせない(2026-10-31 利用者の指示)。一部の失敗(写し・元の削除)があるときだけ添えて知らせる
      if (notes.length > 0) {
        alert(
          [this.transloco.translate('cadGroup.created', { name: result.groupName }), ...notes].join(
            '\n',
          ),
        );
      }
    } finally {
      this.grouping.set(false);
      this.siteModelsService.setStatusMessage(null);
      this.groupSourceModels = [];
    }
  }

  /**
   * グループ作成後に元モデルを削除する(後処理。**失敗は1件ずつ扱い、続く削除を止めない**)。
   * 戻り値は削除できなかった元モデルの名前(モデル順)。
   *
   * グループ専用ストレージ(またはライブラリ)へのコピーに失敗したメンバーの元 POI は削除しない
   * (そのメンバーの唯一の実体が元 POI のフォルダにしか無いため)。判定は
   * **保存済みグループ POI のマニフェストで `sourceType='poi'` のまま残ったメンバー**で行う。
   * マニフェストを読めない場合はどの元モデルも削除しない(安全側に倒す)。
   */
  private async deleteSourceModelsAfterCreate(
    models: SiteCadModel[],
    createdPoi: PoiInterface,
    siteId: number | undefined,
  ): Promise<string[]> {
    const savedManifest = parseGroupManifest(createdPoi.attributes);
    if (!savedManifest) {
      return [];
    }
    const copyFailedPoiIds = new Set<number>(
      savedManifest.members
        .filter((member) => member.sourceType === 'poi')
        .map((member) => Number(member.sourceId)),
    );
    const failedNames: string[] = [];
    for (const m of models) {
      if (copyFailedPoiIds.has(m.poiId)) {
        continue;
      }
      try {
        await this.siteModelsService.remove(m.poiId, { siteId });
      } catch (error) {
        console.warn(
          '[Model3dView] Failed to delete a source model after creating a group.',
          m.poiId,
          error,
        );
        failedNames.push(m.title);
      }
    }
    return failedNames;
  }

  /** 通知に並べる名前(先頭5件まで。cad-group-edit-session.service.ts の解除の通知と同じ形)。 */
  private formatModelNames(names: string[]): string {
    return names.slice(0, 5).join(' / ') + (names.length > 5 ? ' / …' : '');
  }
}
