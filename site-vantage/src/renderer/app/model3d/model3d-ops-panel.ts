// 操作パネル(機能設計 §13.10.2・§13.27、詳細設計 §14.14.7。移植元 MM `floating-panel/cad-model-float-menu.ts` と `cad/cad-model-panel-base.ts`)。モデルを選んでいるあいだ一覧の下に出す。
// 見出し(題・ロック・表示・フローティング・閉じる。MM の埋め込みの見出し `panel-embed-split.ts` の `.embed-header`)、操作モードのショートカット(1 行に収め、右の ▲▼ と「すべて表示」で行を送る。MM §4.47)、
// 座標系、モードごとの op-block(「干渉チェック」は model-collision-panel.ts の中身)、下の段(基準・自動実行・エッジ・枠・透過)、基準の知らせ、基準変位、保存の行を MM と同じ class と CSS で並べる。
// ショートカット・座標系・op-block は変形できる(または同時変形で動かせる)ときだけ描く(MM `@if (canEdit() || canMoveRotate())`)。浮いた窓の中では見出しを窓の移動ハンドルが持つ。
// 数値の入力は確定ごとに Model3dSceneService.commit へ写し(未保存の印)、3D 表示の外側の行列は Model3dController が場面から当て直す。
// 再配置の設定とスケールの比の固定は Model3dUiState に置き、3D 表示の Model3dController が読む。無効のボタンは aria-disabled で表し、押下はハンドラの先頭で捨てる。
// 変形(可動モデルの関節と寸法。詳細設計 §14.8.6)は MM `cad/cad-model-panel-base.ts` の関節の行と `floating-panel/cad-model-float-menu.ts` の変形の区画を写す。
// 関節の定義は 3D 表示の層のロボットから Model3dUiState.joints で読み、値は記録の属性(JN_・rszeScale*_)へ確定で写す。
import { ChangeDetectionStrategy, Component, DestroyRef, ElementRef, Injectable, computed, effect, inject, input, linkedSignal, signal, untracked, viewChild } from '@angular/core';
import { Quaternion, Vector3 } from 'three';
import { I18nService } from '../../services/i18n.service.ts';
import { ModelCollisionService } from '../../services/model-collision.service.ts';
import { Model3dBusyService } from '../../services/model3d-busy.service.ts';
import { type OperationMode, type SceneCommit, type SceneRow, Model3dSceneService, attributeOf, transformBlocked, transformOf } from '../../services/model3d-scene.service.ts';
import { Model3dStorageService } from '../../services/model3d-storage.service.ts';
import { PlacementCatalogService } from '../../services/placement-catalog.service.ts';
import { SettingsService } from '../../services/settings.service.ts';
import { BASELINE_ATTRIBUTE_KEYS, type ModelTransform, baselineAttributesOf, formatScaleText } from '../../view/model3d/model-transform.ts';
import type { RelocationAxisLimit, RelocationSettings } from '../../view/model3d/relocation.ts';
import { isUrdfMovableModel, isUrdfPrismaticInMeters, urdfResizableRows } from '../../view/model3d/urdf-attributes.ts';
import { type UrdfJointInfo, type UrdfJointNotice, type UrdfJointRow, parseFiniteInput, urdfJointFromInput, urdfJointFromPercent, urdfJointPercent, urdfJointRow, urdfResizePatch } from '../../view/model3d/urdf-joints.ts';
import { ConfirmRequests } from '../confirm-dialog.ts';
import { FitTextDirective } from './fit-text.ts';
import { MODE_SHORTCUT_ROW_STEP, modeShortcutRowFor, modeShortcutVisible, modeShortcutWheel, modeShortcutsPerRow } from './mode-shortcut-layout.ts';
import { ModelCollisionPanel } from './model-collision-panel.ts';
import { Model3dHeadActions } from './model3d-head-actions.ts';
import { Model3dIcon } from './model3d-icon.ts';
import {
  BASE_NOTICE_MS,
  DEFAULT_RELOCATION,
  DEFAULT_SCALE_FACTOR,
  MODE_ICONS,
  MOVE_PRESETS,
  PIVOT_ICONS,
  PIVOT_LABEL_KEYS,
  ROTATE_PRESETS,
  SCALE_FACTOR_PRESETS,
  type RelocationAction,
  baselineDisplacement,
  effectiveSpace,
  modeShortcuts,
  nextRelocation,
  visiblePivots,
} from './model3d-ui.ts';

/** 右パネルと 3D 表示が共有する画面の状態(再配置の設定・比の固定・視点を移す口)。 */
@Injectable({ providedIn: 'root' })
export class Model3dUiState {
  readonly relocation = signal<RelocationSettings>(DEFAULT_RELOCATION);
  readonly scaleLocked = signal(true);
  /** 区画の一覧をスクロールした回数(行のアイコンの拡大を閉じる。MM `(scroll)="iconZoom.hide()"`)。 */
  readonly listScrolled = signal(0);
  /** 視点をモデルへ移す(3D 表示が置く)。 */
  focus: (id: string) => void = () => undefined;
  /** 読み込んだ可動モデルの関節(3D 表示が置く。読み込む前・URDF でなければ null)。 */
  joints: (id: string) => UrdfJointInfo[] | null = () => null;
  /** 関節を動かして確定する(3D 表示が置く)。 */
  setJoint: (id: string, name: string, value: number) => void = () => undefined;
  /** 関節ごとの数値の表示の単位(キーはモデルの ID と関節の名前。MM は場面のサービスが持つ)。 */
  readonly jointModes = signal<ReadonlyMap<string, JointDisplayMode>>(new Map());
}

/** 関節の数値の表示の単位(実単位か %)。 */
export type JointDisplayMode = 'abs' | 'pct';

/** 範囲外の知らせの文言のキー(MM と同じ文)。 */
const JOINT_NOTICE_KEYS: Readonly<Record<UrdfJointNotice, string>> = { above: 'model3d.ops.jointAboveMax', below: 'model3d.ops.jointBelowMin' };
/** 範囲外の知らせを出しておく時間(MM と同じ 2 秒)。 */
const JOINT_NOTICE_MS = 2000;
/** 寸法の 3 軸の見出し(横幅 = X・奥行き = Y・高さ = Z)。 */
const RESIZE_AXES = [
  { axis: 'x', labelKey: 'model3d.ops.width' },
  { axis: 'y', labelKey: 'model3d.ops.depth' },
  { axis: 'z', labelKey: 'model3d.ops.height' },
] as const;

const jointKey = (id: string, name: string): string => `${id}\u0000${name}`;

type Axis = 'x' | 'y' | 'z';
const AXES: readonly Axis[] = ['x', 'y', 'z'];
const UNIT: Record<Axis, Vector3> = { x: new Vector3(1, 0, 0), y: new Vector3(0, 1, 0), z: new Vector3(0, 0, 1) };
const LIMITS: readonly RelocationAxisLimit[] = ['vertical', 'horizontal'];

const attrMap = (row: SceneRow): Record<string, string> => Object.fromEntries(row.working.attributes.map((a) => [a.name, a.value]));

/** ショートカットの 1 つ(選べないときは aria-disabled)。 */
interface ModeShortcut {
  readonly id: OperationMode;
  readonly disabled: boolean;
}

@Component({
  selector: 'sv-model3d-ops-panel',
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [Model3dIcon, Model3dHeadActions, ModelCollisionPanel, FitTextDirective],
  template: `
    @let r = row();
    @let mode = scene.mode();
    <div class="menu-root">
      <!-- 見出し(MM の埋め込みの見出し .embed-header: 題 + ロック(表示中で書けるときだけ)・表示のゴーストのボタン + フローティング + 閉じる)。
           浮いた窓の中では窓の移動ハンドルが題・ロック・表示・「埋め込む」・閉じるを持つので描かない(機能設計 §64.4) -->
      @if (!floating()) {
        <div class="head-row">
          <span class="title" data-testid="model3d-ops-title" [title]="r.working.title" (dblclick)="ui.focus(r.id)">{{ r.working.title }}</span>
          <sv-model3d-head-actions [row]="r" />
          <button type="button" class="icon-btn ghost pop-btn" data-testid="model3d-panel-float" [title]="i18n.t('model3d.dock.undock')" [attr.aria-label]="i18n.t('model3d.dock.undock')" (click)="undock()"><sv-m3d-icon name="undock" /></button>
          <button type="button" class="icon-btn ghost close-btn" data-testid="model3d-ops-close" [title]="i18n.t('model3d.ops.close')" [attr.aria-label]="i18n.t('model3d.ops.close')" (click)="scene.select(null)"><sv-m3d-icon class="close-icon" name="closeBar" /></button>
        </div>
      }

      <!-- 操作モードのショートカット・座標系・モードごとの入力(変形できる、または同時変形で動かせるときだけ描く。MM と同じ条件) -->
      @if (showOps()) {
      <!-- 操作モードのショートカット(MM .mode-shortcuts)。既定は 1 行(4 つ)だけを見せ、右の ▲▼ で 1 行ずつ送る。下端の切替で全部の行を見せる高さにできる -->
      <div class="mode-shortcuts" [class.expanded]="shortcutsExpanded()">
        <!-- 「選べない理由」(干渉チェックの判定中など)はショートカットを包む要素のツールチップに出す -->
        <div #shortcutViewport class="mode-shortcut-viewport" [title]="opModeTooltip() ?? ''" (wheel)="onShortcutWheel($event)">
          <div class="mode-shortcut-grid" [style.grid-template-columns]="'repeat(' + shortcutColumns() + ', minmax(0, 1fr))'" [style.transform]="shortcutsExpanded() ? null : 'translateY(' + -shortcutRow() * SHORTCUT_ROW_STEP + 'px)'">
            @for (m of shortcuts(); track m.id) {
              <button type="button" class="reloc-btn mode-shortcut" [class.active]="mode === m.id" [attr.aria-pressed]="mode === m.id" [attr.aria-disabled]="m.disabled || null" [attr.tabindex]="shortcutVisible($index) ? null : -1" [attr.data-testid]="'model3d-mode-' + m.id" (click)="pickModeShortcut(m)">
                <sv-m3d-icon class="reloc-icon" [name]="modeIcons[m.id]" />
                <span class="mode-shortcut-label" svFitText>{{ i18n.t('model3d.ops.mode.' + m.id) }}</span>
              </button>
            }
          </div>
        </div>
        @if (!shortcutsExpanded() && shortcutRowCount() > 1) {
          <div class="mode-shortcut-nav">
            <button type="button" class="icon-btn" data-testid="model3d-mode-prev" [attr.aria-label]="i18n.t('model3d.ops.shortcutPrev')" [attr.aria-disabled]="shortcutRow() === 0 || null" (click)="moveShortcutRow(-1)"><sv-m3d-icon name="shortcutPrev" /></button>
            <button type="button" class="icon-btn" data-testid="model3d-mode-next" [attr.aria-label]="i18n.t('model3d.ops.shortcutNext')" [attr.aria-disabled]="shortcutRow() >= shortcutRowCount() - 1 || null" (click)="moveShortcutRow(1)"><sv-m3d-icon name="shortcutNext" /></button>
          </div>
        }
      </div>
      @if (shortcutRowCount() > 1) {
        <button type="button" class="mode-shortcut-expand" data-testid="model3d-mode-expand" [attr.aria-expanded]="shortcutsExpanded()" (click)="shortcutsExpanded.set(!shortcutsExpanded())">{{ i18n.t(shortcutsExpanded() ? 'model3d.ops.shortcutCollapse' : 'model3d.ops.shortcutExpand') }}</button>
      }
      <hr class="mode-shortcut-divider" />
      @if (movedNotice()) {
        <!-- 操作モードが自動で変わったことの通知(同時変形を ON にして「干渉チェック」から「移動」へ)。閉じるボタンを持たず、状況の通知として読ませる -->
        <div class="row mode-moved-row" role="status" data-testid="model3d-mode-moved">{{ i18n.t('model3d.collision.opModeMoved') }}</div>
      }
      @if (multiCount(); as n) {
        <div class="row multi-count-row" data-testid="model3d-multi-count">{{ i18n.t('model3d.ops.multiCount', { count: n }) }}</div>
      }

      <!-- 座標系(移動・回転のときだけ。MM .coord-row) -->
      @if ((mode === 'move' || mode === 'rotate') && canEdit()) {
        <div class="row coord-row">
          <span class="coord-label">{{ i18n.t(mode === 'rotate' ? 'model3d.ops.coordAxisRotate' : 'model3d.ops.coordAxis') }}</span>
          <div class="coord-radio" role="radiogroup">
            <button type="button" role="radio" class="reloc-btn coord-radio-btn" data-testid="model3d-space-site" [class.active]="scene.space() === 'site'" [attr.aria-checked]="scene.space() === 'site'" (click)="scene.setSpace('site')">
              <sv-m3d-icon class="reloc-icon" name="coordSite" /><span class="coord-radio-label">{{ i18n.t('model3d.ops.spaceSite') }}</span>
            </button>
            <button type="button" role="radio" class="reloc-btn coord-radio-btn" data-testid="model3d-space-object" [class.active]="scene.space() === 'object'" [attr.aria-checked]="scene.space() === 'object'" (click)="scene.setSpace('object')">
              <sv-m3d-icon class="reloc-icon" name="coordObject" /><span class="coord-radio-label">{{ i18n.t('model3d.ops.spaceObject') }}</span>
            </button>
          </div>
        </div>
      }

      @switch (mode) {
        @case ('move') {
          <div class="op-block">
            <div class="op-input">
              <label for="sv-m3d-move-amount">{{ i18n.t('model3d.ops.moveStep') }}</label>
              <input id="sv-m3d-move-amount" type="number" min="0.1" step="1" data-testid="model3d-move-step" [value]="scene.moveStepMm()" (change)="setMoveStep($event)" />
              <div class="amount-presets">
                @for (preset of movePresets; track preset.mm) {
                  <button type="button" data-testid="model3d-move-preset" [class.active]="scene.moveStepMm() === preset.mm" (click)="scene.moveStepMm.set(preset.mm)">{{ preset.label }}</button>
                }
              </div>
            </div>
            <div class="axis-grid" [title]="editReason() ?? ''">
              @for (a of axes; track a) {
                <button type="button" [class]="'axis-btn axis-' + a" [attr.data-testid]="'model3d-move-' + a + '-plus'" [attr.aria-disabled]="!canEdit() || null" (click)="move(a, 1)">+{{ a.toUpperCase() }}</button>
              }
              @for (a of axes; track a) {
                <button type="button" [class]="'axis-btn axis-' + a" [attr.data-testid]="'model3d-move-' + a + '-minus'" [attr.aria-disabled]="!canEdit() || null" (click)="move(a, -1)">-{{ a.toUpperCase() }}</button>
              }
            </div>
          </div>
          <!-- 設定「移動のギズモに水平の回転を出す」が ON のときだけ、移動の欄の下に水平の回転の入力(回転量は回転の欄と同じ値、軸は +Z / −Z だけ。詳細設計 §14.14.11) -->
          @if (moveWithRotate()) {
            <div class="row coord-row horizontal-rotate-heading" data-testid="model3d-horizontal-rotate">
              <span class="coord-label">{{ i18n.t('model3d.ops.horizontalRotate') }}</span>
            </div>
            <div class="op-block horizontal-rotate-block">
              <div class="op-input">
                <label for="sv-m3d-hrotate-amount">{{ i18n.t('model3d.ops.rotateStep') }}</label>
                <input id="sv-m3d-hrotate-amount" type="number" min="0.1" step="1" data-testid="model3d-hrotate-step" [value]="scene.rotateStepDeg()" (change)="setRotateStep($event)" />
                <div class="amount-presets">
                  @for (preset of rotatePresets; track preset) {
                    <button type="button" data-testid="model3d-hrotate-preset" [class.active]="scene.rotateStepDeg() === preset" (click)="scene.rotateStepDeg.set(preset)">{{ preset.toFixed(1) }}</button>
                  }
                </div>
              </div>
              <div class="axis-grid axis-grid-single" [title]="editReason() ?? ''">
                <button type="button" class="axis-btn axis-z" data-testid="model3d-hrotate-z-plus" [attr.aria-disabled]="!canEdit() || null" (click)="rotate('z', 1)">+Z</button>
                <button type="button" class="axis-btn axis-z" data-testid="model3d-hrotate-z-minus" [attr.aria-disabled]="!canEdit() || null" (click)="rotate('z', -1)">-Z</button>
              </div>
            </div>
          }
        }
        @case ('rotate') {
          <div class="op-block">
            <div class="op-input">
              <label for="sv-m3d-rotate-amount">{{ i18n.t('model3d.ops.rotateStep') }}</label>
              <input id="sv-m3d-rotate-amount" type="number" min="0.1" step="1" data-testid="model3d-rotate-step" [value]="scene.rotateStepDeg()" (change)="setRotateStep($event)" />
              <div class="amount-presets">
                @for (preset of rotatePresets; track preset) {
                  <button type="button" data-testid="model3d-rotate-preset" [class.active]="scene.rotateStepDeg() === preset" (click)="scene.rotateStepDeg.set(preset)">{{ preset.toFixed(1) }}</button>
                }
              </div>
            </div>
            <div class="axis-grid" [title]="editReason() ?? ''">
              @for (a of axes; track a) {
                <button type="button" [class]="'axis-btn axis-' + a" [attr.data-testid]="'model3d-rotate-' + a + '-plus'" [attr.aria-disabled]="!canEdit() || null" (click)="rotate(a, 1)">+{{ a.toUpperCase() }}</button>
              }
              @for (a of axes; track a) {
                <button type="button" [class]="'axis-btn axis-' + a" [attr.data-testid]="'model3d-rotate-' + a + '-minus'" [attr.aria-disabled]="!canEdit() || null" (click)="rotate(a, -1)">-{{ a.toUpperCase() }}</button>
              }
            </div>
          </div>
        }
        @case ('scale') {
          <div class="op-block scale-block">
            <div class="scale-row">
              <div class="op-input scale-lock-input">
                <label>&nbsp;</label>
                <button type="button" class="icon-btn lock-ratio-btn" data-testid="model3d-scale-lock" [class.on]="ui.scaleLocked()" [title]="editReason() ?? i18n.t(ui.scaleLocked() ? 'model3d.ops.lockRatioOn' : 'model3d.ops.lockRatioOff')" [attr.aria-label]="i18n.t(ui.scaleLocked() ? 'model3d.ops.lockRatioOn' : 'model3d.ops.lockRatioOff')" [attr.aria-pressed]="ui.scaleLocked()" [attr.aria-disabled]="!canEdit() || null" (click)="canEdit() && ui.scaleLocked.set(!ui.scaleLocked())">
                  <sv-m3d-icon [name]="ui.scaleLocked() ? 'ratioLocked' : 'ratioUnlocked'" />
                </button>
              </div>
              @for (a of axes; track a) {
                <div class="op-input scale-axis-input">
                  <label [class]="'axis-' + a">{{ a.toUpperCase() }}</label>
                  <input type="number" step="0.1" [attr.data-testid]="'model3d-scale-' + a" [value]="scaleText(a)" [disabled]="!canEdit()" (change)="setScale(a, $event)" />
                </div>
              }
            </div>
            <div class="scale-row factor-row">
              <div class="op-input">
                <div class="factor-input-row">
                  <label for="sv-m3d-scale-factor">{{ i18n.t('model3d.ops.scaleFactor') }}</label>
                  <input id="sv-m3d-scale-factor" type="number" step="0.1" data-testid="model3d-scale-factor" [value]="scaleFactor()" [disabled]="!canEdit()" (change)="setScaleFactor($event)" />
                </div>
                <div class="amount-presets">
                  @for (preset of scaleFactorPresets; track preset) {
                    <button type="button" [class.active]="scaleFactor() === preset" (click)="scaleFactor.set(preset)">{{ preset }}</button>
                  }
                </div>
              </div>
              <div class="factor-btns" [title]="editReason() ?? ''">
                <button type="button" class="reloc-btn factor-btn" data-testid="model3d-scale-shrink" [attr.aria-disabled]="!canEdit() || null" (click)="multiplyScale(1 / scaleFactor())"><sv-m3d-icon class="reloc-icon" name="shrink" /><span>{{ i18n.t('model3d.ops.shrink') }}</span></button>
                <button type="button" class="reloc-btn factor-btn" data-testid="model3d-scale-enlarge" [attr.aria-disabled]="!canEdit() || null" (click)="multiplyScale(scaleFactor())"><sv-m3d-icon class="reloc-icon" name="enlarge" /><span>{{ i18n.t('model3d.ops.enlarge') }}</span></button>
              </div>
            </div>
          </div>
        }
        @case ('relocate') {
          @let reloc = ui.relocation();
          <div class="op-block reloc-block" [title]="editReason() ?? ''">
            <div class="reloc-row">
              @for (l of limits; track l) {
                <button type="button" class="reloc-btn limit-btn" [attr.data-testid]="'model3d-reloc-limit-' + l" [class.active]="reloc.limit === l" [attr.aria-pressed]="reloc.limit === l" [attr.aria-disabled]="!canEdit() || null" (click)="relocate({ limit: l })">
                  <sv-m3d-icon class="reloc-icon" [name]="l === 'vertical' ? 'limitVertical' : 'limitHorizontal'" />
                  <span>{{ i18n.t('model3d.ops.limitValue.' + l) }}</span>
                </button>
              }
            </div>
            <div class="reloc-row">
              @for (p of pivots(); track p) {
                <button type="button" class="reloc-btn" data-testid="model3d-reloc-pivot" [attr.data-pivot]="p" [class.active]="reloc.pivot === p" [attr.aria-pressed]="reloc.pivot === p" [attr.aria-disabled]="!canEdit() || null" (click)="relocate({ pivot: p })">
                  <sv-m3d-icon class="reloc-icon" [name]="pivotIcons[p]" />
                  <span>{{ i18n.t(pivotLabelKeys[p]) }}</span>
                </button>
              }
            </div>
            <div class="reloc-row">
              @if (reloc.limit === 'vertical') {
                <button type="button" class="reloc-btn" data-testid="model3d-reloc-level" [class.active]="reloc.levelHorizontal" [attr.aria-pressed]="reloc.levelHorizontal" [attr.aria-disabled]="!canEdit() || null" (click)="relocate({ toggle: 'level' })">
                  <sv-m3d-icon class="reloc-icon" name="level" /><span>{{ i18n.t('model3d.ops.level') }}</span>
                </button>
              } @else {
                <button type="button" class="reloc-btn" data-testid="model3d-reloc-align" [class.active]="reloc.alignToFace" [attr.aria-pressed]="reloc.alignToFace" [attr.aria-disabled]="!canEdit() || null" (click)="relocate({ toggle: 'align' })">
                  <sv-m3d-icon class="reloc-icon" name="alignFace" /><span>{{ i18n.t('model3d.ops.alignToFace') }}</span>
                </button>
              }
            </div>
            <div class="reloc-hint">{{ i18n.t('model3d.ops.relocateGuide') }}</div>
          </div>
        }
        @case ('deform') {
          <div class="op-block joint-block">
            @for (j of jointRows(); track j.info.name) {
              <div class="joint-row" data-testid="model3d-joint" [attr.data-name]="j.info.name">
                <div class="joint-head">
                  <span class="joint-name" [title]="j.info.name">{{ j.info.name }}</span>
                  @if (jointNotice(j); as noticeKey) {
                    <span class="joint-notice" role="status">{{ i18n.t(noticeKey) }}</span>
                  }
                </div>
                <div class="joint-ctrl">
                  <input type="range" data-testid="model3d-joint-slider" [min]="j.sliderMin" [max]="j.sliderMax" [step]="j.sliderStep" [value]="j.sliderValue" [disabled]="!canEdit()" (input)="onJointSliderInput(j, $any($event.target).value)" (change)="onJointSliderChange(j, $any($event.target).value)" />
                  @if (jointMode(j) === 'pct') {
                    <input type="number" class="joint-num" min="0" max="100" step="0.1" data-testid="model3d-joint-value" [value]="percent(j)" [disabled]="!canEdit()" (input)="onJointPercentInput(j, $any($event.target))" />
                  } @else {
                    <input type="number" class="joint-num" data-testid="model3d-joint-value" [min]="j.displayMin" [max]="j.displayMax" [step]="j.step" [value]="j.displayValue" [disabled]="!canEdit()" (input)="onJointInput(j, $any($event.target))" />
                  }
                  <span class="joint-unit">{{ jointMode(j) === 'pct' ? '%' : j.unit }}</span>
                  <span class="unit-toggle">
                    <button type="button" [class.active]="jointMode(j) === 'abs'" [attr.aria-label]="i18n.t('model3d.ops.jointUnitActual', { unit: j.unit })" (click)="setJointMode(j, 'abs')">{{ j.unit }}</button>
                    <button type="button" [class.active]="jointMode(j) === 'pct'" [attr.aria-label]="i18n.t('model3d.ops.jointUnitPercent')" (click)="setJointMode(j, 'pct')">%</button>
                  </span>
                </div>
              </div>
            }
            @for (m of resizeRows(); track m.name) {
              <div class="joint-row resize-group" data-testid="model3d-resize" [attr.data-name]="m.name">
                <div class="joint-head"><span class="joint-name" [title]="m.name">{{ i18n.t('model3d.ops.boardResize') }}:{{ m.name }}</span></div>
                @for (a of m.axes; track a.axis) {
                  <div class="joint-ctrl resize-ctrl">
                    <span class="resize-label">{{ i18n.t(a.labelKey) }}</span>
                    <input type="number" class="joint-num" [attr.data-testid]="'model3d-resize-' + a.axis" [value]="a.valueMm" [disabled]="!canEdit()" (input)="onResizeInput(m.name, a.axis, $any($event.target).value)" />
                    <span class="joint-unit">mm</span>
                  </div>
                }
              </div>
            }
          </div>
        }
        @case ('collision') {
          <!-- 「干渉チェック」の中身(機能設計 §61.4)。状態はサービスが持ち、枝は描くだけ -->
          <sv-model-collision-panel />
        }
      }
      }

      <!-- 下の段(MM .action-row): 基準に戻す・基準設定、右寄せに干渉チェックの自動実行・エッジ・バウンディングボックス・透過 -->
      <div class="row action-row">
        @if (writable()) {
          <button type="button" class="icon-btn" data-testid="model3d-baseline-reset" [title]="restoreReason() ?? i18n.t('model3d.ops.baselineReset')" [attr.aria-label]="i18n.t('model3d.ops.baselineReset')" [attr.aria-disabled]="restoreReason() !== null || null" (click)="resetBaseline()"><sv-m3d-icon name="baseRestore" /></button>
          <button type="button" class="icon-btn" data-testid="model3d-baseline-set" [title]="editReason() ?? i18n.t('model3d.ops.baselineSet')" [attr.aria-label]="i18n.t('model3d.ops.baselineSet')" [attr.aria-disabled]="!canEdit() || null" (click)="setBaseline()"><sv-m3d-icon name="baseSet" /></button>
        }
        <span class="spacer"></span>
        <!-- 干渉チェックの自動実行(MM の口 cadOpMode の下の段のボタン)。表示切替の群の先頭(エッジ表示)の左に間を空けて、同じ寸法・同じ「ON」の見た目で並べる。
             押せるかは常に真(ロック・編集可否・表示中かで塞がない。モデルを変形しない操作であるため) -->
        <button type="button" class="icon-btn port-btn" data-testid="model3d-collision-auto" [class.on]="collision.autoRun()" [attr.aria-pressed]="collision.autoRun()" [title]="i18n.t('model3d.collision.tooltipAutoRun')" [attr.aria-label]="i18n.t('model3d.collision.autoRun')" (click)="collision.setAutoRun(!collision.autoRun())"><sv-m3d-icon name="collisionAuto" /></button>
        <button type="button" class="icon-btn" data-testid="model3d-look-edges" [class.on]="r.edges" [title]="hiddenReason() ?? i18n.t('model3d.ops.edges')" [attr.aria-label]="i18n.t('model3d.ops.edges')" [attr.aria-pressed]="r.edges" [attr.aria-disabled]="!r.visible || null" (click)="look({ edges: !r.edges })"><sv-m3d-icon name="edges" /></button>
        <button type="button" class="icon-btn" data-testid="model3d-look-bbox" [class.on]="r.boundingBox" [title]="hiddenReason() ?? i18n.t('model3d.ops.boundingBox')" [attr.aria-label]="i18n.t('model3d.ops.boundingBox')" [attr.aria-pressed]="r.boundingBox" [attr.aria-disabled]="!r.visible || null" (click)="look({ boundingBox: !r.boundingBox })"><sv-m3d-icon name="bbox" /></button>
        <button type="button" class="icon-btn" data-testid="model3d-look-transparent" [class.on]="r.transparent" [title]="hiddenReason() ?? i18n.t('model3d.ops.transparent')" [attr.aria-label]="i18n.t('model3d.ops.transparent')" [attr.aria-pressed]="r.transparent" [attr.aria-disabled]="!r.visible || null" (click)="look({ transparent: !r.transparent })"><sv-m3d-icon name="transparent" /></button>
      </div>

      <!-- 基準操作の知らせ(MM .base-notices。3 秒。色は MM と同じ固定の値) -->
      @if (baseNotice(); as n) {
        <div class="base-notices">
          <div class="base-notice" [class.base-notice-set]="n === 'set'" [class.base-notice-restored]="n === 'restored'" role="status" data-testid="model3d-base-notice">{{ i18n.t(n === 'set' ? 'model3d.ops.baseSetNotice' : 'model3d.ops.baseRestoredNotice') }}</div>
        </div>
      }

      <!-- 基準変位(MM .disp-block) -->
      @if (writable()) {
        @if (displacement(); as d) {
          <div class="disp-block" data-testid="model3d-disp">
            <div class="disp-title"><sv-m3d-icon name="disp" />{{ i18n.t(d.space === 'site' ? 'model3d.ops.dispSite' : 'model3d.ops.dispObject') }}</div>
            <div class="disp-row">「{{ i18n.t('model3d.ops.mode.move') }}」(x, y, z)[m]: ({{ d.move }})</div>
            <div class="disp-row">「{{ i18n.t('model3d.ops.mode.rotate') }}」(x, y, z)[°]: ({{ d.rotate }})</div>
            <div class="disp-row">「{{ i18n.t('model3d.ops.mode.scale') }}」(x, y, z): ({{ d.scale }})</div>
          </div>
        }
      }

      <!-- 保存とキャンセル(MM .save-row。未保存のときだけ) -->
      @if (r.dirty && writable()) {
        <div class="save-row">
          <button type="button" class="save-btn cancel-btn" data-testid="model3d-ops-cancel" [attr.aria-disabled]="!busy.canWrite() || null" (click)="cancel()">{{ i18n.t('model3d.ops.cancel') }}</button>
          <button type="button" class="save-btn" data-testid="model3d-ops-save" [attr.aria-disabled]="saveDisabled() || null" (click)="save()">{{ i18n.t('model3d.ops.save') }}</button>
        </div>
      }
    </div>
  `,
  styles: `
    :host { display: flex; flex-direction: column; min-height: 0; background: var(--panel-bg); }
    .menu-root { display: flex; flex-direction: column; gap: 5px; padding: 0 6px 6px; font-size: 13px; color: var(--app-fg); flex: 1 1 auto; min-height: 0; }
    .menu-root > * { flex: none; }
    .row { display: flex; align-items: center; gap: 4px; }
    /* 見出し(MM panel-embed-split.ts の .embed-header: 26 px、地は --surface、題は本文と同じ 13 px で太字にしない。ボタンはゴースト、ON は塗り) */
    .head-row { display: flex; align-items: center; gap: 2px; height: 26px; box-sizing: border-box; margin: 0 -6px; padding: 0 4px 0 6px; border-bottom: 1px solid var(--border); background: var(--surface); }
    .head-row .title { flex: 1; min-width: 0; font-size: 13px; font-weight: normal; color: var(--app-fg); overflow: hidden; text-overflow: ellipsis; white-space: nowrap; cursor: default; }
    .head-row .close-btn { width: 22px; }
    .head-row .close-icon { width: 13px; height: 13px; }
    .icon-btn { flex: none; display: flex; align-items: center; justify-content: center; width: 24px; height: 22px; padding: 0; border: 1px solid var(--border); border-radius: 4px; background: var(--surface); color: var(--muted); cursor: pointer; transition: transform 0.05s ease, background-color 0.1s ease, border-color 0.1s ease, color 0.1s ease; }
    .icon-btn:hover:not([aria-disabled='true']):not(.on) { border-color: var(--accent); color: var(--accent); }
    .icon-btn:active:not([aria-disabled='true']) { transform: scale(0.9); }
    .icon-btn.on { background: var(--accent-emphasis); border-color: var(--accent-emphasis); color: #fff; }
    .icon-btn.on:hover:not([aria-disabled='true']) { background-image: linear-gradient(rgb(0 0 0 / 10%), rgb(0 0 0 / 10%)); }
    .icon-btn[aria-disabled='true'] { opacity: 0.4; cursor: default; }
    .icon-btn sv-m3d-icon { width: 14px; height: 14px; }
    .icon-btn.ghost { border-color: transparent; background: transparent; }
    .icon-btn.ghost.on { background: var(--accent-emphasis); border-color: var(--accent-emphasis); }
    /* 操作モードのショートカット(MM .mode-shortcuts)。既定は 1 行ぶんの高さで切り、格子を送って見せる行を替える */
    .mode-shortcuts { display: flex; gap: 4px; }
    .mode-shortcut-viewport { flex: 1; min-width: 0; height: 44px; overflow: hidden; }
    .mode-shortcuts.expanded .mode-shortcut-viewport { height: auto; }
    .mode-shortcut-grid { display: grid; grid-template-columns: repeat(4, minmax(0, 1fr)); grid-auto-rows: 44px; gap: 4px; transition: transform 0.15s ease; }
    .mode-shortcut-nav { flex: none; display: flex; flex-direction: column; justify-content: space-between; height: 44px; }
    .mode-shortcut-nav .icon-btn { width: 20px; height: 20px; }
    .mode-shortcut-expand { align-self: stretch; padding: 0; font-size: 12px; color: var(--muted); background: transparent; border: none; cursor: pointer; }
    .mode-shortcut-expand:hover { color: var(--accent); }
    /* ショートカットの文字は 1 行に収める(収まらなければ svFitText が小さくする) */
    .reloc-btn .mode-shortcut-label { width: 100%; white-space: nowrap; overflow: hidden; }
    .mode-shortcut-divider { width: 100%; margin: 0; border: none; border-top: 1px solid var(--border); }
    .mode-shortcut[aria-disabled='true'] { opacity: 0.4; cursor: default; }
    /* 操作モードが自動で変わったことの通知。色は MM の .list-warn-bar と同じ固定値(ライト・ダークで同じ見え方) */
    .mode-moved-row { align-items: flex-start; padding: 4px 6px; color: #2b1a00; background: #f0b429; border-radius: 4px; line-height: 1.35; }
    .multi-count-row { justify-content: center; padding: 3px 6px; font-size: 12px; color: var(--accent); background: color-mix(in srgb, var(--accent) 12%, transparent); border: 1px solid color-mix(in srgb, var(--accent) 35%, transparent); border-radius: 4px; }
    /* 座標系(MM .coord-row) */
    .coord-row { gap: 8px; }
    .coord-label { flex: none; font-size: 13px; color: var(--muted); white-space: nowrap; }
    .coord-radio { flex: 1; min-width: 0; display: flex; gap: 4px; }
    .reloc-btn.coord-radio-btn { flex-direction: row; justify-content: center; gap: 6px; height: 32px; padding: 0 6px; }
    .reloc-btn.coord-radio-btn .coord-radio-label { min-width: 0; white-space: nowrap; overflow: hidden; text-overflow: ellipsis; font-size: 10px; }
    /* 数値入力の区画(MM .op-block ほか) */
    .op-block { display: flex; align-items: center; gap: 6px; padding: 5px; border-radius: 6px; background: var(--surface); }
    .op-input { flex: none; width: 148px; display: flex; flex-direction: column; gap: 4px; }
    .op-input label { color: var(--muted); white-space: nowrap; overflow: hidden; text-overflow: ellipsis; }
    .op-input input { width: 100%; box-sizing: border-box; padding: 3px 6px; font-size: 13px; color: var(--app-fg); background: var(--surface); border: 1px solid var(--border); border-radius: 4px; }
    .amount-presets { display: flex; gap: 2px; }
    .amount-presets button { flex: 1; min-width: 0; padding: 2px 0; font-size: 13px; color: var(--muted); background: var(--surface); border: 1px solid var(--border); border-radius: 3px; cursor: pointer; transition: transform 0.05s ease, border-color 0.1s ease; }
    .amount-presets button:hover:not(.active) { border-color: var(--accent); }
    .amount-presets button:active { transform: scale(0.92); }
    .amount-presets button.active { background: var(--accent-emphasis); border-color: var(--accent-emphasis); color: #fff; }
    .axis-grid { flex: 1; min-width: 0; align-self: stretch; display: grid; grid-template-columns: repeat(3, minmax(32px, 1fr)); grid-template-rows: repeat(2, 1fr); gap: 4px; }
    /* 水平の回転の +Z / −Z は 1 列(mmview2 の .axis-grid.axis-grid-single の写し) */
    .axis-grid.axis-grid-single { grid-template-columns: minmax(32px, 1fr); }
    .scale-block { flex-direction: column; align-items: stretch; gap: 6px; }
    .scale-row { display: flex; align-items: center; gap: 6px; }
    .factor-row { align-items: stretch; }
    .factor-input-row { display: flex; align-items: center; gap: 6px; }
    .factor-input-row label { flex: none; }
    .factor-input-row input { flex: 1; min-width: 0; }
    .factor-btns { flex: 1; min-width: 0; display: flex; gap: 4px; }
    .reloc-btn.factor-btn { justify-content: center; }
    .reloc-btn.factor-btn .reloc-icon { width: 24px; height: 24px; }
    .scale-lock-input { flex: none; width: auto; align-items: center; }
    .scale-lock-input label { visibility: hidden; }
    .scale-axis-input { flex: 1; width: auto; min-width: 0; gap: 2px; }
    .scale-axis-input label { text-align: center; font-weight: 600; }
    .scale-axis-input label.axis-x { color: var(--axis-x); }
    .scale-axis-input label.axis-y { color: var(--axis-y); }
    .scale-axis-input label.axis-z { color: var(--axis-z); }
    .scale-axis-input input { width: 100%; box-sizing: border-box; text-align: center; }
    .axis-btn { display: flex; align-items: center; justify-content: center; height: 100%; box-sizing: border-box; padding: 3px 4px; border: 1px solid var(--border); border-radius: 4px; background: var(--surface); font-size: 13px; font-weight: 600; color: var(--app-fg); cursor: pointer; white-space: nowrap; transition: transform 0.05s ease, border-color 0.1s ease; }
    .axis-btn:hover:not([aria-disabled='true']) { border-color: var(--accent); }
    .axis-btn:active:not([aria-disabled='true']) { transform: scale(0.92); }
    .axis-btn[aria-disabled='true'] { opacity: 0.4; cursor: default; }
    .axis-x { color: var(--axis-x); }
    .axis-y { color: var(--axis-y); }
    .axis-z { color: var(--axis-z); }
    /* 変形(MM .joint-block ほか) */
    .joint-block { flex-direction: column; align-items: stretch; gap: 4px; }
    .joint-row { display: flex; flex-direction: column; gap: 2px; }
    .joint-head { display: flex; align-items: center; justify-content: space-between; gap: 4px; font-size: 13px; }
    .joint-name { overflow: hidden; text-overflow: ellipsis; white-space: nowrap; font-weight: 600; color: var(--app-fg); }
    .joint-unit { flex: none; width: 28px; color: var(--muted); }
    .joint-notice { flex: 1 1 0; min-width: 6em; font-size: 12px; color: #d1242f; }
    .unit-toggle { flex: none; display: flex; border: 1px solid var(--border); border-radius: 3px; overflow: hidden; }
    .unit-toggle button { width: 24px; padding: 3px 0; border: none; border-right: 1px solid var(--border); background: var(--surface); font-size: 13px; line-height: 1.2; color: var(--muted); cursor: pointer; transition: background-color 0.1s ease, color 0.1s ease; }
    .unit-toggle button:last-child { border-right: none; }
    .unit-toggle button:hover:not(.active) { color: var(--accent); background: var(--hover-bg); }
    .unit-toggle button.active { background: var(--accent-emphasis); color: #fff; }
    .joint-ctrl { display: flex; align-items: center; gap: 4px; }
    .joint-ctrl input[type='range'] { flex: 1; min-width: 0; }
    .joint-ctrl input[type='range']:disabled { opacity: 0.4; }
    .joint-num { flex: none; width: 72px; box-sizing: border-box; padding: 2px 4px; font-size: 13px; color: var(--app-fg); background: var(--surface); border: 1px solid var(--border); border-radius: 4px; }
    .resize-group { padding-top: 4px; border-top: 1px solid var(--border); }
    .resize-ctrl { gap: 4px; }
    .resize-ctrl .joint-num { flex: 1; min-width: 0; width: auto; }
    .resize-label { flex: none; width: 4em; font-size: 13px; color: var(--muted); white-space: nowrap; }
    /* 再配置(MM .reloc-block・.reloc-btn) */
    .reloc-block { flex-direction: column; align-items: stretch; gap: 5px; }
    .reloc-row { display: flex; gap: 4px; }
    .reloc-btn { flex: 1; min-width: 0; display: flex; flex-direction: column; align-items: center; gap: 2px; padding: 4px 1px 3px; border: 1px solid var(--border); border-radius: 4px; background: var(--surface); color: var(--app-fg); cursor: pointer; transition: transform 0.05s ease, border-color 0.1s ease; }
    .reloc-btn:hover:not(.active):not([aria-disabled='true']) { border-color: var(--accent); }
    .reloc-btn:active:not([aria-disabled='true']) { transform: scale(0.96); }
    .reloc-btn.active { border-color: var(--accent); background: color-mix(in srgb, var(--accent) 18%, var(--surface)); }
    .reloc-btn .reloc-icon { width: 18px; height: 18px; }
    .reloc-btn span { max-width: 100%; white-space: pre-line; overflow-wrap: anywhere; text-align: center; line-height: 1.15; font-size: 10px; color: var(--muted); }
    .reloc-btn.active span { color: var(--app-fg); }
    .reloc-hint { font-size: 12px; color: var(--muted); text-align: left; }
    /* 下の段(MM .action-row)。上に中身が無い(見出しのすぐ後ろ・浮いた窓で最初の行)ときは区切り線を引かない */
    .action-row { gap: 4px; padding-top: 6px; border-top: 1px solid var(--border); margin-top: -3px; }
    .head-row + .action-row, .action-row:first-child { padding-top: 0; border-top: none; margin-top: 0; }
    .spacer { flex: 1; }
    /* 干渉チェックの自動実行は、表示切替の群(エッジ表示)とのあいだに間を空ける */
    .port-btn { margin-right: 8px; }
    .base-notices { display: flex; flex-direction: column; gap: 2px; }
    .base-notice { overflow-wrap: anywhere; font-size: 12px; }
    .base-notice-set { color: #d1242f; }
    .base-notice-restored { color: #1a7f37; }
    .disp-block { display: flex; flex-direction: column; gap: 2px; padding: 5px 6px; border-radius: 6px; background: var(--surface); color: var(--app-fg); font-size: 13px; }
    .disp-title { display: flex; align-items: center; gap: 4px; font-weight: 600; font-size: 13px; }
    .disp-title sv-m3d-icon { width: 12px; height: 12px; color: var(--accent); }
    .disp-row { white-space: nowrap; overflow: hidden; text-overflow: ellipsis; }
    /* 保存の行(MM .save-row・.save-btn) */
    .save-row { display: flex; gap: 6px; }
    .save-row .save-btn { flex: 1; min-width: 0; }
    .save-btn { width: 100%; box-sizing: border-box; padding: 5px 0; border: 1px solid var(--accent-emphasis); border-radius: 6px; background: var(--accent-emphasis); color: #fff; font-size: 13px; font-weight: 600; cursor: pointer; transition: transform 0.05s ease, filter 0.1s ease; }
    .save-btn.cancel-btn { background: var(--surface); color: var(--app-fg); border: 1px solid var(--border); }
    .save-btn:hover:not([aria-disabled='true']) { background-image: linear-gradient(rgb(0 0 0 / 10%), rgb(0 0 0 / 10%)); }
    .save-btn:active:not([aria-disabled='true']) { transform: scale(0.98); filter: brightness(0.95); }
    .save-btn[aria-disabled='true'] { opacity: 0.6; cursor: default; }
    .icon-btn:focus-visible, .axis-btn:focus-visible, .reloc-btn:focus-visible, .amount-presets button:focus-visible, .unit-toggle button:focus-visible, .mode-shortcut-expand:focus-visible { box-shadow: inset 0 0 0 2px var(--accent); outline: none; }
    .icon-btn.on:focus-visible, .amount-presets button.active:focus-visible, .unit-toggle button.active:focus-visible, .save-btn:focus-visible { box-shadow: inset 0 0 0 2px var(--surface); outline: none; }
    .save-btn.cancel-btn:focus-visible { box-shadow: inset 0 0 0 2px var(--accent); }
  `,
})
export class Model3dOpsPanel {
  protected readonly i18n = inject(I18nService);
  protected readonly scene = inject(Model3dSceneService);
  protected readonly catalog = inject(PlacementCatalogService);
  protected readonly busy = inject(Model3dBusyService);
  protected readonly ui = inject(Model3dUiState);
  protected readonly collision = inject(ModelCollisionService);
  readonly #storage = inject(Model3dStorageService);
  readonly #host = inject<ElementRef<HTMLElement>>(ElementRef);
  readonly #settings = inject(SettingsService);
  readonly #confirm = inject(ConfirmRequests);
  readonly row = input.required<SceneRow>();
  /** 浮いた窓の中か(詳細設計 §64.4)。 */
  readonly floating = input(false);

  protected readonly axes = AXES;
  protected readonly movePresets = MOVE_PRESETS;
  protected readonly rotatePresets = ROTATE_PRESETS;
  protected readonly scaleFactorPresets = SCALE_FACTOR_PRESETS;
  protected readonly limits = LIMITS;
  protected readonly modeIcons = MODE_ICONS;
  protected readonly pivotIcons = PIVOT_ICONS;
  protected readonly pivotLabelKeys = PIVOT_LABEL_KEYS;
  /** 倍率の欄(MM `scaleFactor`)。 */
  protected readonly scaleFactor = signal(DEFAULT_SCALE_FACTOR);
  /** 基準操作の知らせ(押してから 3 秒。MM `baseSetNoticeShown`・`baseRestoredNoticeShown`)。 */
  protected readonly baseNotice = signal<'set' | 'restored' | null>(null);
  #baseNoticeTimer: ReturnType<typeof setTimeout> | null = null;

  protected readonly writable = computed(() => (this.#storage.status()?.placementsWritable ?? false) && this.row().writable);
  protected readonly movable = computed(() => isUrdfMovableModel(attrMap(this.row())));
  protected readonly simultaneous = computed(() => this.#settings.settings().model3d.simultaneous);
  /** 移動のギズモに水平の回転を出す設定(移動の欄の下に水平の回転の入力を出す)。 */
  protected readonly moveWithRotate = computed(() => this.#settings.settings().model3d.gizmoMoveWithRotate);
  /** ショートカット・座標系・モードごとの入力を描くか(MM `canEdit() || canMoveRotate()`: 変形できる、または同時変形で動かせる行がある)。 */
  protected readonly showOps = computed(() => this.canEdit() || (this.simultaneous() && this.multiCount() > 0));
  /** 「干渉チェック」を選べるか(MM `ModelCollisionModeOps.canToggle`: 判定の実行中でない ∧ 同時変形が OFF ∧ 選んでいるモデルを変形できる)。 */
  protected readonly collisionSelectable = computed(() => !this.collision.running() && !this.simultaneous() && this.canEdit());
  /**
   * ショートカットの並び(固定の 4 つ → 変形 → 干渉チェック)。選べない「干渉チェック」は今のモードでなければ並べない。
   * 判定の実行中は顔ぶれを保ったまま全部を押せなくする(MM `blocksAll`)。
   */
  protected readonly shortcuts = linkedSignal<{ ids: readonly OperationMode[]; blocked: boolean; selectable: boolean; mode: OperationMode }, readonly ModeShortcut[]>({
    source: () => ({ ids: modeShortcuts(this.movable()), blocked: this.collision.running(), selectable: this.collisionSelectable(), mode: this.scene.mode() }),
    computation: ({ ids, blocked, selectable, mode }, previous) => {
      const kept = blocked && previous ? new Set(previous.value.map((s) => s.id)) : null;
      return ids
        .filter((id) => id !== 'collision' || selectable || mode === id || (kept?.has(id) ?? false))
        .map((id) => ({ id, disabled: blocked || (id === 'collision' && !selectable) }));
    },
  });
  /** 選べない理由(MM `ModelCollisionModeOps.disabledReason` の優先順: 判定中 → 同時変形 → 変形できない)。 */
  protected readonly opModeTooltip = computed(() => {
    if (this.collision.running()) return this.i18n.t('model3d.collision.modeLockedWhileChecking');
    if (this.simultaneous()) return this.i18n.t('model3d.collision.modeMultiTransformOn');
    if (!this.canEdit()) return this.i18n.t('model3d.collision.modeDisabled');
    return null;
  });
  protected readonly SHORTCUT_ROW_STEP = MODE_SHORTCUT_ROW_STEP;
  /** 1 行に並ぶ数(並べる箱の幅から求める。測れないあいだは 4)。 */
  protected readonly shortcutsPerRow = signal(4);
  private readonly shortcutViewport = viewChild<ElementRef<HTMLElement>>('shortcutViewport');
  protected readonly shortcutRowCount = computed(() => Math.ceil(this.shortcuts().length / this.shortcutsPerRow()));
  /** 格子の列の数: 1 行の数とショートカットの数の小さいほう(1 行に全部が入る幅でも空の列を作らない)。 */
  protected readonly shortcutColumns = computed(() => Math.min(this.shortcutsPerRow(), Math.max(1, this.shortcuts().length)));
  /** 全部の行を見せるか(既定は 1 行)。 */
  protected readonly shortcutsExpanded = signal(false);
  /** 1 行のときに見せている行。選んでいるモードが変わったら、その行が見えるように送る。 */
  protected readonly shortcutRow = linkedSignal<{ mode: OperationMode; count: number; perRow: number }, number>({
    source: () => ({ mode: this.scene.mode(), count: this.shortcuts().length, perRow: this.shortcutsPerRow() }),
    computation: ({ mode, perRow }, previous) =>
      modeShortcutRowFor(
        untracked(() => this.shortcuts()).findIndex((s) => s.id === mode),
        perRow,
        previous?.value ?? null,
        untracked(() => this.shortcutRowCount()),
      ),
  });
  #wheelAt = 0;
  /** 操作モードが自動で変わったことの通知(同時変形を ON にして「干渉チェック」から「移動」へ)。モードが変わる・同時変形が OFF・行が替わると下ろす。 */
  protected readonly movedNotice = signal(false);
  protected readonly pivots = computed(() => visiblePivots(this.ui.relocation().limit));
  /** 範囲外の知らせ(キー → 上限 / 下限)と消す時計。 */
  readonly #jointNotices = signal<ReadonlyMap<string, UrdfJointNotice>>(new Map());
  readonly #jointNoticeTimers = new Map<string, ReturnType<typeof setTimeout>>();
  /** スライダーを動かしている間の値(キー → 内部の単位の値)。 */
  readonly #jointDrags = signal<ReadonlyMap<string, number>>(new Map());
  /** 変形の関節の行(読み込む前・URDF でなければ空)。行の中身と読み込みの状態が変わるたびに層から読み直す。 */
  protected readonly jointRows = computed<UrdfJointRow[]>(() => {
    const r = this.row();
    const joints = r.load === 'ready' ? (this.ui.joints(r.id) ?? []) : [];
    const inMeters = isUrdfPrismaticInMeters(attrMap(r));
    const drags = this.#jointDrags();
    return joints.map((info) => urdfJointRow(info, inMeters, drags.get(jointKey(r.id, info.name)) ?? info.value));
  });
  /** 寸法の行(値 × 1000 を丸めずに mm で出す。MM と同じ)。 */
  protected readonly resizeRows = computed(() =>
    urdfResizableRows(attrMap(this.row())).map((m) => ({ name: m.name, axes: RESIZE_AXES.map((a) => ({ ...a, valueMm: m[a.axis] * 1000 })) })),
  );

  constructor() {
    // 可動モデルでない行を選んだら、変形のモードを移動へ移す(変形は可動モデルのときだけ選べる。REQ-110)。
    effect(() => {
      if (this.scene.mode() === 'deform' && !this.movable()) untracked(() => this.scene.setMode('move'));
    });
    // 同時変形を ON にしたら「干渉チェック」を「移動」へ移し、通知を出す(MM `opModeAutoMoved`)。判定の実行中は移さない(モードは塞がれている)。
    effect(() => {
      const mode = this.scene.mode();
      const simultaneous = this.simultaneous();
      this.row().id;
      untracked(() => {
        if (mode === 'collision' && simultaneous && !this.collision.running()) {
          this.scene.setMode('move');
          this.movedNotice.set(true);
        } else if (this.movedNotice() && (mode !== 'move' || !simultaneous)) this.movedNotice.set(false);
      });
    });
    effect(() => {
      this.row().id;
      untracked(() => this.movedNotice.set(false));
    });
    // 並べる箱の幅から 1 行の数を求める(窓の伸縮に追随)。
    const observer = typeof ResizeObserver === 'undefined' ? null : new ResizeObserver(() => this.#measureShortcuts());
    effect(() => {
      const el = this.shortcutViewport()?.nativeElement ?? null;
      untracked(() => {
        observer?.disconnect();
        if (el !== null) {
          observer?.observe(el);
          this.#measureShortcuts();
        }
      });
    });
    inject(DestroyRef).onDestroy(() => {
      observer?.disconnect();
      for (const t of this.#jointNoticeTimers.values()) clearTimeout(t);
      this.#jointNoticeTimers.clear();
      if (this.#baseNoticeTimer !== null) clearTimeout(this.#baseNoticeTimer);
    });
  }

  #measureShortcuts(): void {
    const el = this.shortcutViewport()?.nativeElement;
    if (el === undefined) return;
    const navShown = !this.shortcutsExpanded() && this.shortcutRowCount() > 1;
    const panel = this.#host.nativeElement.getBoundingClientRect().width;
    const next = modeShortcutsPerRow(el.clientWidth, navShown, panel > 0 ? panel : null);
    if (next !== this.shortcutsPerRow()) this.shortcutsPerRow.set(next);
  }

  /** 1 行表示のときのマウスホイール: 送れる向きのときだけ既定のスクロールを止めて 1 行送る。 */
  protected onShortcutWheel(event: WheelEvent): void {
    const decision = modeShortcutWheel({ expanded: this.shortcutsExpanded(), deltaY: event.deltaY, row: this.shortcutRow(), rowCount: this.shortcutRowCount(), timeStamp: event.timeStamp, lastAt: this.#wheelAt });
    if (decision.kind === 'ignore') return;
    event.preventDefault();
    if (decision.kind === 'move') {
      this.#wheelAt = decision.at;
      this.shortcutRow.set(decision.row);
    }
  }

  protected moveShortcutRow(delta: number): void {
    const next = this.shortcutRow() + delta;
    if (next >= 0 && next < this.shortcutRowCount()) this.shortcutRow.set(next);
  }

  protected shortcutVisible(index: number): boolean {
    return modeShortcutVisible(index, this.shortcutsPerRow(), this.shortcutRow(), this.shortcutsExpanded());
  }

  protected pickModeShortcut(shortcut: ModeShortcut): void {
    if (shortcut.disabled) return;
    this.scene.setMode(shortcut.id);
  }
  /** 変形が効かない(表示中でロックを外したモデルだけ効く。REQ-107)。 */
  protected readonly blocked = computed(() => transformBlocked(this.row(), this.busy.targets()));
  protected readonly canEdit = computed(() => !this.blocked());
  /** 変形の入力が効かない理由(効くなら null)。ツールチップに出す。 */
  protected readonly editReason = computed(() => {
    if (!this.blocked()) return null;
    const r = this.row();
    if (!r.visible) return this.i18n.t('model3d.ops.blockedHidden');
    if (r.locked) return this.i18n.t('model3d.ops.blockedLocked');
    return this.i18n.t('model3d.ops.blockedOther');
  });
  /** 表示の切り替え(エッジ・枠・透過)は表示中だけ効く(MM `hiddenReason`)。 */
  protected readonly hiddenReason = computed(() => (this.row().visible ? null : this.i18n.t('model3d.ops.blockedHidden')));
  protected readonly baseline = computed(() => {
    const r = this.row();
    const v = BASELINE_ATTRIBUTE_KEYS.map((k) => Number(attributeOf(r.working, k)));
    return v.every((n) => Number.isFinite(n)) && attributeOf(r.working, 'refLocX') !== undefined ? v : null;
  });
  /** 基準に戻すが効かない理由(変形が効かない、または基準が無い)。 */
  protected readonly restoreReason = computed(() => this.editReason() ?? (this.baseline() === null ? this.i18n.t('model3d.ops.baseNotSet') : null));
  /** 基準変位(MM `displacement`)。座標系は移動・回転なら選んだもの、ほかは OBJECT。 */
  protected readonly displacement = computed(() => {
    const b = this.baseline();
    if (b === null) return null;
    const [lx, ly, lz, rx, ry, rz, rw, sx, sy, sz] = b as [number, number, number, number, number, number, number, number, number, number];
    const base: ModelTransform = { position: { x: lx, y: ly, z: lz }, quaternion: { x: rx, y: ry, z: rz, w: rw }, scale: { x: sx, y: sy, z: sz } };
    const space = effectiveSpace(this.scene.mode(), this.scene.space());
    const d = baselineDisplacement(base, transformOf(this.row().working), space);
    return d === null ? null : { ...d, space };
  });
  /** 同時変形の件数(ON のとき、変形を止めていない行の数。0 なら出さない)。 */
  protected readonly multiCount = computed(() => {
    if (!this.#settings.settings().model3d.simultaneous) return 0;
    const busy = this.busy.targets();
    return this.scene.rows().filter((x) => !transformBlocked(x, busy)).length;
  });
  protected readonly saveDisabled = computed(() => !this.busy.canWrite() || this.catalog.saving());

  protected scaleText(axis: Axis): string {
    return formatScaleText(transformOf(this.row().working).scale[axis]);
  }

  protected relocate(action: RelocationAction): void {
    if (!this.canEdit()) return;
    this.ui.relocation.update((r) => nextRelocation(r, action));
  }

  protected look(patch: Partial<Pick<SceneRow, 'edges' | 'transparent' | 'boundingBox'>>): void {
    if (!this.row().visible) return;
    this.scene.setLook(this.row().id, patch);
  }

  protected setMoveStep(e: Event): void {
    const v = Number((e.target as HTMLInputElement).value);
    if (Number.isFinite(v) && v > 0) this.scene.moveStepMm.set(v);
    else (e.target as HTMLInputElement).value = `${this.scene.moveStepMm()}`;
  }

  protected setRotateStep(e: Event): void {
    const v = Number((e.target as HTMLInputElement).value);
    if (Number.isFinite(v) && v > 0) this.scene.rotateStepDeg.set(v);
    else (e.target as HTMLInputElement).value = `${this.scene.rotateStepDeg()}`;
  }

  /** 倍率の欄: 0 以下・数でない値は直前の値へ戻す。 */
  protected setScaleFactor(e: Event): void {
    const el = e.target as HTMLInputElement;
    const v = Number(el.value);
    if (Number.isFinite(v) && v > 0) this.scaleFactor.set(v);
    else el.value = `${this.scaleFactor()}`;
  }

  /**
   * 変形の対象: 同時変形が ON ならアンロック中の全モデル、OFF なら選んでいる 1 件(機能設計 §13.10.2)。
   * 先頭が中心と軸の行で、ON では参照アイテム(変形を止める行なら選んでいる行。詳細設計 §14.8.7)。
   */
  #targets(): SceneRow[] {
    const busy = this.busy.targets();
    const r = this.row();
    if (transformBlocked(r, busy)) return [];
    if (!this.#settings.settings().model3d.simultaneous) return [r];
    const all = [r, ...this.scene.rows().filter((x) => x.id !== r.id && !transformBlocked(x, busy))];
    const ref = all.find((x) => x.id === this.scene.simultaneousRef());
    return ref === undefined ? all : [ref, ...all.filter((x) => x !== ref)];
  }

  protected move(axis: Axis, sign: 1 | -1): void {
    const targets = this.#targets();
    if (targets.length === 0) return;
    const ref = transformOf(targets[0]!.working);
    const d = UNIT[axis].clone().multiplyScalar((sign * this.scene.moveStepMm()) / 1000);
    if (this.scene.space() === 'object') d.applyQuaternion(new Quaternion(ref.quaternion.x, ref.quaternion.y, ref.quaternion.z, ref.quaternion.w));
    this.scene.commit(
      targets.map((t): SceneCommit => {
        const p = t.working.position;
        return { id: t.id, transform: { position: { x: p.x + d.x, y: p.y + d.y, z: p.z + d.z } } };
      }),
    );
  }

  protected rotate(axis: Axis, sign: 1 | -1): void {
    const targets = this.#targets();
    if (targets.length === 0) return;
    const ref = transformOf(targets[0]!.working);
    const refQ = new Quaternion(ref.quaternion.x, ref.quaternion.y, ref.quaternion.z, ref.quaternion.w);
    const angle = (sign * this.scene.rotateStepDeg() * Math.PI) / 180;
    // サイト座標の回転に直して、参照の位置を中心に全部を回す。
    const local = new Quaternion().setFromAxisAngle(UNIT[axis], angle);
    const world = this.scene.space() === 'object' ? refQ.clone().multiply(local).multiply(refQ.clone().invert()) : local;
    const center = new Vector3(ref.position.x, ref.position.y, ref.position.z);
    this.scene.commit(
      targets.map((t): SceneCommit => {
        const tr = transformOf(t.working);
        const q = world.clone().multiply(new Quaternion(tr.quaternion.x, tr.quaternion.y, tr.quaternion.z, tr.quaternion.w)).normalize();
        const p = new Vector3(tr.position.x, tr.position.y, tr.position.z).sub(center).applyQuaternion(world).add(center);
        return { id: t.id, transform: { position: { x: p.x, y: p.y, z: p.z }, quaternion: { x: q.x, y: q.y, z: q.z, w: q.w } } };
      }),
    );
  }

  /** 受け付けない値は直前の値へ戻す。比の固定なら 3 軸を同じ比で変える。 */
  protected setScale(axis: Axis, e: Event): void {
    const el = e.target as HTMLInputElement;
    const v = Number(el.value);
    const r = this.row();
    const s = transformOf(r.working).scale;
    if (!Number.isFinite(v) || v <= 0 || transformBlocked(r, this.busy.targets())) {
      el.value = formatScaleText(s[axis]);
      return;
    }
    const ratio = v / s[axis];
    const next = this.ui.scaleLocked() ? { x: s.x * ratio, y: s.y * ratio, z: s.z * ratio } : { ...s, [axis]: v };
    this.scene.commit([{ id: r.id, transform: { scale: next } }]);
  }

  protected multiplyScale(factor: number): void {
    const r = this.row();
    if (transformBlocked(r, this.busy.targets())) return;
    const s = transformOf(r.working).scale;
    this.scene.commit([{ id: r.id, transform: { scale: { x: s.x * factor, y: s.y * factor, z: s.z * factor } } }]);
  }

  /** 3 秒の知らせを出す(押し直したら数え直す)。 */
  #showBaseNotice(kind: 'set' | 'restored'): void {
    if (this.#baseNoticeTimer !== null) clearTimeout(this.#baseNoticeTimer);
    this.baseNotice.set(kind);
    this.#baseNoticeTimer = setTimeout(() => {
      this.#baseNoticeTimer = null;
      this.baseNotice.set(null);
    }, BASE_NOTICE_MS);
  }

  /** 基準設定: 今の位置・姿勢・スケールを ref* の属性に書く(MM と同じ名前)。 */
  protected setBaseline(): void {
    if (!this.canEdit()) return;
    const r = this.row();
    const t = transformOf(r.working);
    const attrs = Object.fromEntries(baselineAttributesOf(t).map((a) => [a.name, a.value]));
    this.scene.commit([{ id: r.id, attributes: attrs }]);
    this.#showBaseNotice('set');
  }

  /** 基準に戻す: ref* の値へ変形を戻す。 */
  protected resetBaseline(): void {
    const b = this.baseline();
    if (b === null || !this.canEdit()) return;
    const [lx, ly, lz, rx, ry, rz, rw, sx, sy, sz] = b as [number, number, number, number, number, number, number, number, number, number];
    this.scene.commit([{ id: this.row().id, transform: { position: { x: lx, y: ly, z: lz }, quaternion: { x: rx, y: ry, z: rz, w: rw }, scale: { x: sx, y: sy, z: sz } } }]);
    this.#showBaseNotice('restored');
  }

  // ---- 変形(詳細設計 §14.8.6) ----

  protected jointMode(j: UrdfJointRow): JointDisplayMode {
    return this.ui.jointModes().get(jointKey(this.row().id, j.info.name)) ?? 'abs';
  }

  protected setJointMode(j: UrdfJointRow, mode: JointDisplayMode): void {
    this.ui.jointModes.update((m) => new Map(m).set(jointKey(this.row().id, j.info.name), mode));
  }

  protected percent(j: UrdfJointRow): number {
    return urdfJointPercent(j);
  }

  protected jointNotice(j: UrdfJointRow): string | null {
    const notice = this.#jointNotices().get(jointKey(this.row().id, j.info.name));
    return notice === undefined ? null : JOINT_NOTICE_KEYS[notice];
  }

  /** 範囲外の知らせを出す(同じキーの時計を止めて 2 秒を数え直す)・null で消す。 */
  #setJointNotice(name: string, notice: UrdfJointNotice | null): void {
    const key = jointKey(this.row().id, name);
    const timer = this.#jointNoticeTimers.get(key);
    if (timer !== undefined) clearTimeout(timer);
    this.#jointNoticeTimers.delete(key);
    const drop = (): void =>
      this.#jointNotices.update((m) => {
        const next = new Map(m);
        next.delete(key);
        return next;
      });
    if (notice === null) {
      drop();
      return;
    }
    this.#jointNotices.update((m) => new Map(m).set(key, notice));
    this.#jointNoticeTimers.set(
      key,
      setTimeout(() => {
        this.#jointNoticeTimers.delete(key);
        drop();
      }, JOINT_NOTICE_MS),
    );
  }

  /** 実単位の数値欄: 範囲を超えたら端へ戻して知らせ、端へ戻したときは欄の文字も書き戻す。 */
  protected onJointInput(j: UrdfJointRow, field: HTMLInputElement): void {
    const parsed = urdfJointFromInput(j, field.value);
    if (parsed === null) return;
    this.#setJointNotice(j.info.name, parsed.notice);
    this.ui.setJoint(this.row().id, j.info.name, parsed.value);
    if (parsed.shown !== null) field.value = String(parsed.shown);
  }

  /** % の数値欄: 0〜100 へ丸めて範囲の中の位置へ換算する。 */
  protected onJointPercentInput(j: UrdfJointRow, field: HTMLInputElement): void {
    const parsed = urdfJointFromPercent(j, field.value);
    if (parsed === null) return;
    this.#setJointNotice(j.info.name, null);
    this.ui.setJoint(this.row().id, j.info.name, parsed.value);
    if (parsed.shown !== null) field.value = String(parsed.shown);
  }

  /** スライダーを動かしている間は途中の値だけを覚え、姿勢を変えない。 */
  protected onJointSliderInput(j: UrdfJointRow, text: string): void {
    const value = parseFiniteInput(text);
    if (value !== null) this.#jointDrags.update((m) => new Map(m).set(jointKey(this.row().id, j.info.name), value));
  }

  /** スライダーを離したとき: 関節の値を入れてから途中の値を消す。 */
  protected onJointSliderChange(j: UrdfJointRow, text: string): void {
    const value = parseFiniteInput(text);
    const key = jointKey(this.row().id, j.info.name);
    if (value !== null) this.ui.setJoint(this.row().id, j.info.name, value);
    this.#jointDrags.update((m) => {
      const next = new Map(m);
      next.delete(key);
      return next;
    });
  }

  /** 寸法の数値欄: 入力のたびに mm → m で確定する(範囲の制限を持たない。MM `updateResizableScale`)。 */
  protected onResizeInput(name: string, axis: 'x' | 'y' | 'z', text: string): void {
    const mm = parseFiniteInput(text);
    const r = this.row();
    if (mm === null || transformBlocked(r, this.busy.targets())) return;
    const patch = urdfResizePatch(attrMap(r), name, axis, mm / 1000);
    if (patch !== null) this.scene.commit([{ id: r.id, attributes: patch }]);
  }

  protected save(): void {
    if (this.saveDisabled()) return;
    void this.catalog.save([this.row().id]);
  }

  protected async cancel(): Promise<void> {
    if (!this.busy.canWrite()) return;
    const r = this.row();
    const ok = await this.#confirm.ask({ title: this.i18n.t('model3d.confirm.cancelTitle'), body: this.i18n.t('model3d.confirm.cancelBody', { title: r.working.title }), confirmLabel: this.i18n.t('model3d.confirm.cancelConfirm') });
    if (ok) await this.catalog.cancel(r.id);
  }

  /** 操作パネルを切り離して浮いた窓へ移す(機能設計 §64.4)。 */
  protected undock(): void {
    void this.#settings.patch({ panels: { model3d: { dock: 'float' } } });
  }
}
