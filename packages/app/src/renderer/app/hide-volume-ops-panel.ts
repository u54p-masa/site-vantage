// スペースクリアの操作パネル(詳細設計 §62.20、機能設計 §62.4.2〜§62.4.7・§62.4.10)。移植元 mmview2 `pc-hide-volume` の操作パネル(3D モデルの操作パネルと同じ型)。
// 中身・class・CSS の値は mmview2 の pc-hide-volume-op-body.html・.scss の並びと値(3D モデルの操作パネルと同じ型)。見出し(題・姿の切り替え・閉じる)は宿が持つ(窓は移動ハンドル、埋め込みは区画の .embed-header)。
// ショートカットの並べ方は mode-shortcut-layout.ts、プリセット・アイコンは model3d-ui.ts を共有する。状態は HideVolumeService の session() を読み、操作はサービスの口を呼ぶ。
// 部品が持つのはショートカットの行の位置と展開だけ。押せないボタンは aria-disabled で描き、クリックのハンドラの先頭で捨てる。名前と理由の吹き出しは svTooltip、理由の文は .float-btn-reason を aria-describedby で指す。
// 客のセッション(詳細設計 §62.28)では、置く前の案内と点の見せ方の 2 つのチェックの文言を hide.textKey で客の鍵に替え、属性編集のモードの名前の欄の下に客の部品を出す(ViewContainerRef で作る)。
import { ChangeDetectionStrategy, Component, DestroyRef, ElementRef, ViewContainerRef, computed, effect, type Type, inject, linkedSignal, signal, untracked, viewChild } from '@angular/core';
import { HideVolumeService } from '../services/hide-volume.service.ts';
import { I18nService } from '../services/i18n.service.ts';
import { PanoViewService } from '../services/pano-view.service.ts';
import { SettingsService } from '../services/settings.service.ts';
import type { RelocationAxisLimit } from '../view/model3d/relocation.ts';
import { hideSessionGuideKey, nameIssue, pointDisplayBlock, shortcutBlock, spaceShown, type HideNotice, type HideOpMode, type HideSaveBlock } from '../view/hide-volume-session.ts';
import { FitTextDirective } from './model3d/fit-text.ts';
import { MODE_SHORTCUT_ROW_STEP, modeShortcutRowFor, modeShortcutVisible, modeShortcutWheel, modeShortcutsPerRow } from './model3d/mode-shortcut-layout.ts';
import { Model3dIcon } from './model3d/model3d-icon.ts';
import { SvTooltip } from './tooltip.ts';
import { MOVE_PRESETS, PIVOT_ICONS, PIVOT_LABEL_KEYS, ROTATE_PRESETS, visiblePivots, type M3dIconName, type RelocationAction } from './model3d/model3d-ui.ts';

type Axis = 'x' | 'y' | 'z';
const AXES: readonly Axis[] = ['x', 'y', 'z'];
const LIMITS: readonly RelocationAxisLimit[] = ['vertical', 'horizontal'];

/** ショートカットの並び(mmview2 と同じ: 移動・回転・再配置・形状編集・属性編集)。 */
export const HIDE_MODE_SHORTCUTS: readonly HideOpMode[] = ['move', 'rotate', 'relocate', 'shape', 'attributes'];
/** ショートカットのアイコン。 */
export const HIDE_MODE_ICONS: Readonly<Record<HideOpMode, M3dIconName>> = { move: 'move', rotate: 'rotate', relocate: 'relocate', shape: 'shapeEdit', attributes: 'attributesEdit' };
/** ショートカットの文言(移動・回転・再配置は 3D モデルと同じ語)。 */
export const HIDE_MODE_LABEL_KEYS: Readonly<Record<HideOpMode, string>> = {
  move: 'model3d.ops.mode.move',
  rotate: 'model3d.ops.mode.rotate',
  relocate: 'model3d.ops.mode.relocate',
  shape: 'hideVolume.editor.shapeEditMode',
  attributes: 'hideVolume.editor.attributesMode',
};
/** [保存]を押せない理由の文言(詳細設計 §62.20.2)。 */
export const HIDE_SAVE_BLOCK_KEYS: Readonly<Record<HideSaveBlock, string>> = {
  notPlaced: 'hideVolume.editor.reason.notPlaced',
  invalidShape: 'hideVolume.editor.reason.invalidShape',
  nameEmpty: 'hideVolume.editor.name.empty',
  nameTooLong: 'hideVolume.editor.name.tooLong',
};
/** 知らせの行の文言。 */
export const HIDE_NOTICE_KEYS: Readonly<Record<HideNotice, string>> = {
  intersect: 'hideVolume.editor.reject.intersect',
  vertexLimit: 'hideVolume.editor.reject.vertexLimit',
  minVertices: 'hideVolume.editor.reject.minVertices',
};

let reasonSeq = 0;

/** 量の欄の値: 有限の正の数か null。 */
function stepValue(e: Event): number | null {
  const v = Number((e.target as HTMLInputElement).value);
  return Number.isFinite(v) && v > 0 ? v : null;
}

/** 「選んだ点を削除」を押せない理由のキー(押せれば null)。 */
export function deletePointReasonKey(selected: number | null, vertexCount: number): string | null {
  if (selected === null) return 'hideVolume.editor.reason.selectPoint';
  return vertexCount <= 3 ? 'hideVolume.editor.reason.minVertices' : null;
}

/** 客の部品を置き場に作り直す(置き場が無ければ何もしない。§62.28.2)。 */
export function placeGuestAttributes(host: Pick<ViewContainerRef, 'clear' | 'createComponent'> | null, type: Type<unknown> | null): void {
  if (host === null) return;
  host.clear();
  if (type !== null) host.createComponent(type);
}

/** スペースクリアの操作パネルの CSS(パノラマの 2D マスクの操作パネル mask-pano-ops.ts も同じ値を使う。§73.22)。 */
export const HIDE_OPS_PANEL_CSS = `
    :host { display: flex; flex-direction: column; min-height: 0; background: var(--panel-bg); }
    .menu-root { display: flex; flex-direction: column; gap: 5px; padding: 0 6px 6px; font-size: 13px; color: var(--app-fg); flex: 1 1 auto; min-height: 0; }
    .menu-root > * { flex: none; }
    .row { display: flex; align-items: center; gap: 4px; }
    .icon-btn { flex: none; display: flex; align-items: center; justify-content: center; width: 24px; height: 22px; padding: 0; border: 1px solid var(--border); border-radius: 4px; background: var(--surface); color: var(--muted); cursor: pointer; transition: transform 0.05s ease, background-color 0.1s ease, border-color 0.1s ease, color 0.1s ease; }
    .icon-btn:hover:not([aria-disabled='true']):not(.on) { border-color: var(--accent); color: var(--accent); }
    .icon-btn:active:not([aria-disabled='true']) { transform: scale(0.9); }
    .icon-btn[aria-disabled='true'] { opacity: 0.4; cursor: default; }
    .icon-btn sv-m3d-icon { width: 14px; height: 14px; }
    .float-btn-reason { display: none; }
    /* 操作モードのショートカット(3D モデルの .mode-shortcuts と同じ値) */
    .mode-shortcuts { display: flex; gap: 4px; }
    .mode-shortcut-viewport { flex: 1; min-width: 0; height: 44px; overflow: hidden; }
    .mode-shortcuts.expanded .mode-shortcut-viewport { height: auto; }
    .mode-shortcut-grid { display: grid; grid-template-columns: repeat(4, minmax(0, 1fr)); grid-auto-rows: 44px; gap: 4px; transition: transform 0.15s ease; }
    .mode-shortcut-nav { flex: none; display: flex; flex-direction: column; justify-content: space-between; height: 44px; }
    .mode-shortcut-nav .icon-btn { width: 20px; height: 20px; }
    .mode-shortcut-expand { align-self: stretch; padding: 0; font-size: 12px; color: var(--muted); background: transparent; border: none; cursor: pointer; }
    .mode-shortcut-expand:hover { color: var(--accent); }
    .reloc-btn .mode-shortcut-label { width: 100%; white-space: nowrap; overflow: hidden; }
    .mode-shortcut-divider { width: 100%; margin: 0; border: none; border-top: 1px solid var(--border); }
    .mode-shortcut[aria-disabled='true'] { opacity: 0.4; cursor: default; }
    /* 案内文(MM pc-hide-volume-op-body.scss の .guide) */
    .guide { margin: 0; font-size: 12px; color: var(--muted); }
    /* 座標系(3D モデルの .coord-row と同じ値) */
    .coord-row { gap: 8px; }
    .coord-label { flex: none; font-size: 13px; color: var(--muted); white-space: nowrap; }
    .coord-radio { flex: 1; min-width: 0; display: flex; gap: 4px; }
    .reloc-btn.coord-radio-btn { flex-direction: row; justify-content: center; gap: 6px; height: 32px; padding: 0 6px; }
    .reloc-btn.coord-radio-btn .coord-radio-label { min-width: 0; white-space: nowrap; overflow: hidden; text-overflow: ellipsis; font-size: 10px; }
    /* 数値入力の区画(3D モデルの .op-block ほかと同じ値) */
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
    .axis-btn { display: flex; align-items: center; justify-content: center; height: 100%; box-sizing: border-box; padding: 3px 4px; border: 1px solid var(--border); border-radius: 4px; background: var(--surface); font-size: 13px; font-weight: 600; color: var(--app-fg); cursor: pointer; white-space: nowrap; transition: transform 0.05s ease, border-color 0.1s ease; }
    .axis-btn:hover:not([aria-disabled='true']) { border-color: var(--accent); }
    .axis-btn:active:not([aria-disabled='true']) { transform: scale(0.92); }
    .axis-btn[aria-disabled='true'] { opacity: 0.4; cursor: default; }
    .axis-x { color: var(--axis-x); }
    .axis-y { color: var(--axis-y); }
    .axis-z { color: var(--axis-z); }
    /* 再配置(3D モデルの .reloc-block・.reloc-btn と同じ値) */
    .reloc-block { flex-direction: column; align-items: stretch; gap: 5px; }
    .reloc-row { display: flex; gap: 4px; }
    .reloc-btn { flex: 1; min-width: 0; display: flex; flex-direction: column; align-items: center; gap: 2px; padding: 4px 1px 3px; border: 1px solid var(--border); border-radius: 4px; background: var(--surface); color: var(--app-fg); cursor: pointer; transition: transform 0.05s ease, border-color 0.1s ease; }
    .reloc-btn:hover:not(.active):not([aria-disabled='true']) { border-color: var(--accent); }
    .reloc-btn:active:not([aria-disabled='true']) { transform: scale(0.96); }
    .reloc-btn.active { border-color: var(--accent); background: color-mix(in srgb, var(--accent) 18%, var(--surface)); }
    .reloc-btn[aria-disabled='true'] { opacity: 0.4; cursor: default; }
    .reloc-btn .reloc-icon { width: 18px; height: 18px; }
    .reloc-btn span { max-width: 100%; white-space: pre-line; overflow-wrap: anywhere; text-align: center; line-height: 1.15; font-size: 10px; color: var(--muted); }
    .reloc-btn.active span { color: var(--app-fg); }
    .reloc-hint { font-size: 12px; color: var(--muted); text-align: left; }
    /* 本機能だけの部分(MM pc-hide-volume-op-body.scss の .guide・.field・.name-field・.problem・.shape-block・.convert-polygon・.deform-block・.req・.notice) */
    .attr-block { flex-direction: column; align-items: stretch; gap: 5px; }
    .field { display: flex; align-items: center; justify-content: space-between; gap: 8px; }
    .name-field input { flex: 1; min-width: 0; padding: 3px 6px; font-size: 13px; color: var(--app-fg); background: var(--surface); border: 1px solid var(--border); border-radius: 4px; }
    .problem { margin: 0; font-size: 12px; color: var(--state-danger-text); }
    .required { color: var(--state-danger-text); }
    .shape-block { display: flex; flex-direction: column; gap: 4px; }
    .convert-polygon { display: inline-flex; align-items: center; align-self: flex-start; gap: 4px; }
    .convert-polygon .icon { width: 14px; height: 14px; pointer-events: none; }
    .convert-polygon span { font-size: 10px; }
    .deform-block .delete-selected { flex: 1; }
    .deform-block .delete-selected span { font-size: 13px; color: var(--app-fg); }
    .notice { margin: 0; font-size: 12px; padding: 4px 6px; background: var(--hover-bg); border-radius: 4px; }
    /* 区画「点群の表示」(MM pc-hide-volume-op-body.scss の .point-display と同じ値。上に線を引かない。見出しは座標系のラベルと同じ 13px・var(--muted)) */
    .point-display { display: flex; flex-direction: column; gap: 5px; }
    .point-display-label { font-size: 13px; line-height: 19px; color: var(--muted); }
    .point-display-checks { display: flex; flex-direction: column; }
    .point-display-row { display: flex; align-items: center; gap: 6px; min-height: 23px; font-size: 13px; cursor: pointer; }
    .point-display-row.disabled { opacity: 0.4; cursor: default; }
    .point-display-check { flex: none; margin: 0; cursor: inherit; }
    .point-display-text { min-width: 0; }
    /* 保存の行(3D モデルの .save-row・.save-btn と同じ値) */
    .save-row { display: flex; gap: 6px; padding-top: 6px; border-top: 1px solid var(--border); margin-top: -3px; }
    .save-row .save-btn { flex: 1; min-width: 0; }
    .save-btn { width: 100%; box-sizing: border-box; padding: 5px 0; border: 1px solid var(--accent-emphasis); border-radius: 6px; background: var(--accent-emphasis); color: #fff; font-size: 13px; font-weight: 600; cursor: pointer; transition: transform 0.05s ease, filter 0.1s ease; }
    .save-btn.cancel-btn { background: var(--surface); color: var(--app-fg); border: 1px solid var(--border); }
    .save-btn:hover:not([aria-disabled='true']) { background-image: linear-gradient(rgb(0 0 0 / 10%), rgb(0 0 0 / 10%)); }
    .save-btn:active:not([aria-disabled='true']) { transform: scale(0.98); filter: brightness(0.95); }
    .save-btn[aria-disabled='true'] { opacity: 0.6; cursor: default; }
    .icon-btn:focus-visible, .axis-btn:focus-visible, .reloc-btn:focus-visible, .amount-presets button:focus-visible, .mode-shortcut-expand:focus-visible { box-shadow: inset 0 0 0 2px var(--accent); outline: none; }
    .amount-presets button.active:focus-visible, .save-btn:focus-visible { box-shadow: inset 0 0 0 2px var(--surface); outline: none; }
    .save-btn.cancel-btn:focus-visible { box-shadow: inset 0 0 0 2px var(--accent); }
`;

@Component({
  selector: 'sv-hide-volume-ops-panel',
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [Model3dIcon, FitTextDirective, SvTooltip],
  template: `
    @if (hide.session(); as s) {
      @let mode = s.mode;
      @let placed = s.shape !== null;
      <div class="menu-root">
        <!-- 操作モードのショートカット(3D モデルの .mode-shortcuts の写し)。置く前は 5 つとも押せず、包む要素のツールチップに理由を出す。▲▼・すべて表示は置く前も押せる -->
        <div class="mode-shortcuts" [class.expanded]="shortcutsExpanded()">
          <div #shortcutViewport class="mode-shortcut-viewport" [svTooltip]="shortcutReason()" (wheel)="onShortcutWheel($event)">
            <div class="mode-shortcut-grid" [style.grid-template-columns]="'repeat(' + shortcutColumns() + ', minmax(0, 1fr))'" [style.transform]="shortcutsExpanded() ? null : 'translateY(' + -shortcutRow() * SHORTCUT_ROW_STEP + 'px)'">
              @for (m of modes; track m) {
                <button type="button" class="reloc-btn mode-shortcut" [class.active]="mode === m" [attr.aria-pressed]="mode === m" [attr.aria-disabled]="!placed || null" [attr.tabindex]="shortcutVisible($index) ? null : -1" [attr.data-testid]="'hide-volume-mode-' + m" (click)="pickMode(m)">
                  <sv-m3d-icon class="reloc-icon" [name]="modeIcons[m]" />
                  <span class="mode-shortcut-label" svFitText>{{ i18n.t(modeLabelKeys[m]) }}</span>
                </button>
              }
            </div>
          </div>
          @if (!shortcutsExpanded() && shortcutRowCount() > 1) {
            <div class="mode-shortcut-nav">
              <button type="button" class="icon-btn" data-testid="hide-volume-mode-prev" [attr.aria-label]="i18n.t('model3d.ops.shortcutPrev')" [attr.aria-disabled]="shortcutRow() === 0 || null" (click)="moveShortcutRow(-1)"><sv-m3d-icon name="shortcutPrev" /></button>
              <button type="button" class="icon-btn" data-testid="hide-volume-mode-next" [attr.aria-label]="i18n.t('model3d.ops.shortcutNext')" [attr.aria-disabled]="shortcutRow() >= shortcutRowCount() - 1 || null" (click)="moveShortcutRow(1)"><sv-m3d-icon name="shortcutNext" /></button>
            </div>
          }
        </div>
        @if (shortcutRowCount() > 1) {
          <button type="button" class="mode-shortcut-expand" data-testid="hide-volume-mode-expand" [attr.aria-expanded]="shortcutsExpanded()" (click)="shortcutsExpanded.set(!shortcutsExpanded())">{{ i18n.t(shortcutsExpanded() ? 'model3d.ops.shortcutCollapse' : 'model3d.ops.shortcutExpand') }}</button>
        }
        <hr class="mode-shortcut-divider" />

        <!-- 座標系(置いた後で、移動・回転のときだけ。矩形・多角形とも) -->
        @if (showSpace()) {
          <div class="row coord-row">
            <span class="coord-label">{{ i18n.t(mode === 'rotate' ? 'model3d.ops.coordAxisRotate' : 'model3d.ops.coordAxis') }}</span>
            <div class="coord-radio" role="radiogroup">
              <button type="button" role="radio" class="reloc-btn coord-radio-btn" data-testid="hide-volume-space-site" [class.active]="s.space === 'site'" [attr.aria-checked]="s.space === 'site'" (click)="hide.setSpace('site')">
                <sv-m3d-icon class="reloc-icon" name="coordSite" /><span class="coord-radio-label">{{ i18n.t('model3d.ops.spaceSite') }}</span>
              </button>
              <button type="button" role="radio" class="reloc-btn coord-radio-btn" data-testid="hide-volume-space-object" [class.active]="s.space === 'object'" [attr.aria-checked]="s.space === 'object'" (click)="hide.setSpace('object')">
                <sv-m3d-icon class="reloc-icon" name="coordObject" /><span class="coord-radio-label">{{ i18n.t('model3d.ops.spaceObject') }}</span>
              </button>
            </div>
          </div>
        }

        @if (placed) {
          @switch (mode) {
            @case ('move') {
              <div class="op-block">
                <div class="op-input">
                  <label for="sv-hide-move-amount">{{ i18n.t('model3d.ops.moveStep') }}</label>
                  <input id="sv-hide-move-amount" type="number" data-testid="hide-volume-move-step" [value]="s.moveStepMm" (input)="setMoveStep($event)" />
                  <div class="amount-presets">
                    @for (preset of movePresets; track preset.mm) {
                      <button type="button" data-testid="hide-volume-move-preset" [class.active]="s.moveStepMm === preset.mm" (click)="hide.setMoveStep(preset.mm)">{{ preset.label }}</button>
                    }
                  </div>
                </div>
                <div class="axis-grid">
                  @for (a of axes; track a) {
                    <button type="button" [class]="'axis-btn axis-' + a" [attr.data-testid]="'hide-volume-move-' + a + '-plus'" (click)="hide.nudgeMove(a, 1)">+{{ a.toUpperCase() }}</button>
                  }
                  @for (a of axes; track a) {
                    <button type="button" [class]="'axis-btn axis-' + a" [attr.data-testid]="'hide-volume-move-' + a + '-minus'" (click)="hide.nudgeMove(a, -1)">-{{ a.toUpperCase() }}</button>
                  }
                </div>
              </div>
              <!-- 設定「移動のギズモに水平の回転を出す」が ON のときだけ、移動の欄の下に水平の回転の入力(回転量は回転の欄と同じ値、軸は +Z / −Z だけ。§62.20.2) -->
              @if (moveWithRotate()) {
                <div class="row coord-row horizontal-rotate-heading" data-testid="hide-volume-horizontal-rotate">
                  <span class="coord-label">{{ i18n.t('model3d.ops.horizontalRotate') }}</span>
                </div>
                <div class="op-block horizontal-rotate-block">
                  <div class="op-input">
                    <label for="sv-hide-hrotate-amount">{{ i18n.t('model3d.ops.rotateStep') }}</label>
                    <input id="sv-hide-hrotate-amount" type="number" data-testid="hide-volume-hrotate-step" [value]="s.rotateStepDeg" (input)="setRotateStep($event)" />
                    <div class="amount-presets">
                      @for (preset of rotatePresets; track preset) {
                        <button type="button" data-testid="hide-volume-hrotate-preset" [class.active]="s.rotateStepDeg === preset" (click)="hide.setRotateStep(preset)">{{ preset.toFixed(1) }}</button>
                      }
                    </div>
                  </div>
                  <div class="axis-grid axis-grid-single">
                    <button type="button" class="axis-btn axis-z" data-testid="hide-volume-hrotate-z-plus" (click)="hide.nudgeRotate('z', 1)">+Z</button>
                    <button type="button" class="axis-btn axis-z" data-testid="hide-volume-hrotate-z-minus" (click)="hide.nudgeRotate('z', -1)">-Z</button>
                  </div>
                </div>
              }
            }
            @case ('rotate') {
              <div class="op-block">
                <div class="op-input">
                  <label for="sv-hide-rotate-amount">{{ i18n.t('model3d.ops.rotateStep') }}</label>
                  <input id="sv-hide-rotate-amount" type="number" data-testid="hide-volume-rotate-step" [value]="s.rotateStepDeg" (input)="setRotateStep($event)" />
                  <div class="amount-presets">
                    @for (preset of rotatePresets; track preset) {
                      <button type="button" data-testid="hide-volume-rotate-preset" [class.active]="s.rotateStepDeg === preset" (click)="hide.setRotateStep(preset)">{{ preset.toFixed(1) }}</button>
                    }
                  </div>
                </div>
                <!-- 回転は X・Y・Z の 3 軸(6 つとも押せる。§62.20.2) -->
                <div class="axis-grid">
                  @for (a of axes; track a) {
                    <button type="button" [class]="'axis-btn axis-' + a" [attr.data-testid]="'hide-volume-rotate-' + a + '-plus'" (click)="hide.nudgeRotate(a, 1)">+{{ a.toUpperCase() }}</button>
                  }
                  @for (a of axes; track a) {
                    <button type="button" [class]="'axis-btn axis-' + a" [attr.data-testid]="'hide-volume-rotate-' + a + '-minus'" (click)="hide.nudgeRotate(a, -1)">-{{ a.toUpperCase() }}</button>
                  }
                </div>
              </div>
            }
            @case ('relocate') {
              @let reloc = s.relocation;
              <div class="op-block reloc-block">
                <div class="reloc-row">
                  @for (l of limits; track l) {
                    <button type="button" class="reloc-btn limit-btn" [attr.data-testid]="'hide-volume-reloc-limit-' + l" [class.active]="reloc.limit === l" [attr.aria-pressed]="reloc.limit === l" (click)="relocate({ limit: l })">
                      <sv-m3d-icon class="reloc-icon" [name]="l === 'vertical' ? 'limitVertical' : 'limitHorizontal'" />
                      <span>{{ i18n.t('model3d.ops.limitValue.' + l) }}</span>
                    </button>
                  }
                </div>
                <div class="reloc-row">
                  @for (p of pivots(); track p) {
                    <button type="button" class="reloc-btn" data-testid="hide-volume-reloc-pivot" [attr.data-pivot]="p" [class.active]="reloc.pivot === p" [attr.aria-pressed]="reloc.pivot === p" (click)="relocate({ pivot: p })">
                      <sv-m3d-icon class="reloc-icon" [name]="pivotIcons[p]" />
                      <span>{{ i18n.t(pivotLabelKeys[p]) }}</span>
                    </button>
                  }
                </div>
                <div class="reloc-row">
                  @if (reloc.limit === 'vertical') {
                    <!-- 「水平にする」は押すたびに入切する(選択面に合わせると同じ形。§62.20.2) -->
                    <button type="button" class="reloc-btn" data-testid="hide-volume-reloc-level" [class.active]="reloc.levelHorizontal" [attr.aria-pressed]="reloc.levelHorizontal" (click)="relocate({ toggle: 'level' })">
                      <sv-m3d-icon class="reloc-icon" name="level" /><span>{{ i18n.t('model3d.ops.level') }}</span>
                    </button>
                  } @else {
                    <button type="button" class="reloc-btn" data-testid="hide-volume-reloc-align" [class.active]="reloc.alignToFace" [attr.aria-pressed]="reloc.alignToFace" (click)="relocate({ toggle: 'align' })">
                      <sv-m3d-icon class="reloc-icon" name="alignFace" /><span>{{ i18n.t('model3d.ops.alignToFace') }}</span>
                    </button>
                  }
                </div>
                <div class="reloc-hint">{{ i18n.t('model3d.ops.relocateGuide') }}</div>
              </div>
            }
            @case ('shape') {
              <!-- 形状編集: 多角形は「選んだ点を削除」(絵なしの文字のボタン)。矩形は欄を持たない(「領域をポリゴンにする」は案内文の下) -->
              @if (s.shape!.kind === 'polygon') {
                @let reason = deleteReason();
                <div class="op-block deform-block">
                  <button type="button" class="reloc-btn delete-selected" data-testid="hide-volume-delete-point" [attr.aria-disabled]="reason !== null || null" [svTooltip]="reason === null ? null : i18n.t(reason)" [attr.aria-describedby]="reason === null ? null : reasonId('deleteSelected')" (click)="deletePoint()">
                    <span>{{ i18n.t('hideVolume.editor.deleteSelected') }}</span>
                  </button>
                </div>
              }
            }
            @case ('attributes') {
              <!-- 属性編集は名前だけ(maxlength を付けない: 100 文字を超えた誤りを出す) -->
              <div class="op-block attr-block">
                <label class="field name-field">
                  <span>{{ i18n.t('hideVolume.editor.nameLabel') }} <span class="required">*</span></span>
                  <input type="text" data-testid="hide-volume-name-input" [value]="s.name" (input)="hide.setName(value($event))" />
                </label>
                @if (nameError(); as k) {
                  <p class="problem" data-testid="hide-volume-name-error">{{ i18n.t(k) }}</p>
                }
                <!-- 客の部品(客のセッションで客が渡したときだけ。§62.28.2) -->
                @if (hide.guest()?.attributes) {
                  <ng-container #guestAttributes />
                }
              </div>
            }
          }
        }

        <!-- 案内文(モードの欄の下。置く前と置いた後の 2 種) -->
        <p class="guide" data-testid="hide-volume-guide">{{ i18n.t(guideKey()) }}</p>

        <!-- 形の欄: 矩形で形状編集のときだけ「領域をポリゴンにする」(左寄せの幅なりのボタン) -->
        @if (placed && mode === 'shape' && s.shape!.kind === 'rect') {
          <div class="shape-block convert-block">
            <button type="button" class="btn convert-polygon" data-testid="hide-volume-convert-polygon" [svTooltip]="i18n.t('hideVolume.editor.convertPolygonTip')" (click)="hide.toPolygon()">
              <sv-m3d-icon class="icon" name="convertPolygon" /><span>{{ i18n.t('hideVolume.editor.convertPolygon') }}</span>
            </button>
          </div>
        }

        <!-- 知らせの行(形の操作を拒んだ理由) -->
        @if (s.notice; as n) {
          <p class="notice" role="status" data-testid="hide-volume-ops-notice">{{ i18n.t(noticeKeys[n]) }}</p>
        }

        <!-- 区画「点群の表示」(詳細設計 §62.26.6。MM pc-hide-volume-op-body.html の .point-display)。どのモードでも・置く前でも、下段の区切り線のすぐ上に置く。
             押せないチェックは aria-disabled で描いて変更のハンドラの先頭で捨て、理由は 2 つを包む要素のツールチップと、float-btn-reason を aria-describedby で指す -->
        <div class="point-display" role="group" data-testid="hide-volume-point-display" [attr.aria-labelledby]="reasonId('pointDisplayLabel')">
          <span class="point-display-label" [id]="reasonId('pointDisplayLabel')">{{ i18n.t('hideVolume.editor.pointDisplay.title') }}</span>
          <div class="point-display-checks" data-testid="hide-volume-point-display-checks" [svTooltip]="pointDisplayReason()">
            <label class="point-display-row" [class.disabled]="pointDisplayReason() !== null">
              <input type="checkbox" class="point-display-check" data-testid="hide-volume-points-inside-only" [checked]="hide.pointDisplay().insideOnly" [attr.aria-disabled]="pointDisplayReason() !== null || null" [attr.aria-describedby]="pointDisplayReason() === null ? null : reasonId('pointDisplay')" (change)="toggleInsideOnly($event)" />
              <span class="point-display-text">{{ i18n.t(hide.textKey('pointsInsideOnly')) }}</span>
            </label>
            <label class="point-display-row" [class.disabled]="pointDisplayReason() !== null">
              <input type="checkbox" class="point-display-check" data-testid="hide-volume-points-highlight" [checked]="hide.pointDisplay().highlight" [attr.aria-disabled]="pointDisplayReason() !== null || null" [attr.aria-describedby]="pointDisplayReason() === null ? null : reasonId('pointDisplay')" (change)="toggleHighlight($event)" />
              <span class="point-display-text">{{ i18n.t(hide.textKey('pointsHighlight')) }}</span>
            </label>
          </div>
        </div>

        <!-- 保存とキャンセル(3D モデルの .save-row の写し。上に線。いつも出す) -->
        <div class="save-row">
          <button type="button" class="save-btn cancel-btn" data-testid="hide-volume-cancel" (click)="hide.cancel()">{{ i18n.t('hideVolume.editor.cancel') }}</button>
          <button type="button" class="save-btn" data-testid="hide-volume-save" [attr.aria-disabled]="hide.saveBlock() !== null || null" [svTooltip]="saveReason()" svTooltipPosition="above" [attr.aria-describedby]="saveReason() === null ? null : reasonId('save')" (click)="save()">{{ i18n.t('hideVolume.editor.save') }}</button>
        </div>

        <!-- 押せない理由の説明の要素(aria-describedby の指す先。画面には出さない。MM と同じ) -->
        @if (placed && mode === 'shape' && s.shape!.kind === 'polygon' && deleteReason(); as reason) {
          <span class="float-btn-reason" [id]="reasonId('deleteSelected')">{{ i18n.t(reason) }}</span>
        }
        @if (saveReason(); as reason) {
          <span class="float-btn-reason" [id]="reasonId('save')">{{ reason }}</span>
        }
        @if (pointDisplayReason(); as reason) {
          <span class="float-btn-reason" [id]="reasonId('pointDisplay')">{{ reason }}</span>
        }
      </div>
    }
  `,
  styles: HIDE_OPS_PANEL_CSS,
})
export class HideVolumeOpsPanel {
  protected readonly i18n = inject(I18nService);
  protected readonly hide = inject(HideVolumeService);
  readonly #pano = inject(PanoViewService);
  readonly #settings = inject(SettingsService);
  readonly #host = inject<ElementRef<HTMLElement>>(ElementRef);
  /** 押せない理由の要素の ID の接頭(部品ごとに別。窓と埋め込みが同時に在っても重ならない)。 */
  readonly #reasonPrefix = `sv-hide-reason-${++reasonSeq}`;

  protected readonly axes = AXES;
  protected readonly limits = LIMITS;
  protected readonly modes = HIDE_MODE_SHORTCUTS;
  protected readonly modeIcons = HIDE_MODE_ICONS;
  protected readonly modeLabelKeys = HIDE_MODE_LABEL_KEYS;
  protected readonly noticeKeys = HIDE_NOTICE_KEYS;
  protected readonly movePresets = MOVE_PRESETS;
  protected readonly rotatePresets = ROTATE_PRESETS;
  /** 移動のギズモに水平の回転を出す設定(3D モデルと同じ値。移動の欄の下に水平の回転の入力を出す)。 */
  protected readonly moveWithRotate = computed(() => this.#settings.settings().model3d.gizmoMoveWithRotate);
  protected readonly pivotIcons = PIVOT_ICONS;
  protected readonly pivotLabelKeys = PIVOT_LABEL_KEYS;
  protected readonly SHORTCUT_ROW_STEP = MODE_SHORTCUT_ROW_STEP;

  protected readonly guideKey = computed(() => {
    const s = this.hide.session();
    return s === null || s.shape === null ? this.hide.textKey('guideBeforePlace') : hideSessionGuideKey(s);
  });
  /** ショートカットを押せない理由の文(押せれば null)。 */
  protected readonly shortcutReason = computed(() => {
    const s = this.hide.session();
    return s !== null && shortcutBlock(s) !== null ? this.i18n.t('hideVolume.editor.reason.notPlaced') : null;
  });
  protected readonly showSpace = computed(() => {
    const s = this.hide.session();
    return s !== null && spaceShown(s);
  });
  protected readonly pivots = computed(() => visiblePivots(this.hide.session()?.relocation.limit ?? 'vertical'));
  protected readonly nameError = computed(() => {
    const k = nameIssue(this.hide.session()?.name ?? '');
    return k === null ? null : HIDE_SAVE_BLOCK_KEYS[k];
  });
  protected readonly deleteReason = computed(() => {
    const s = this.hide.session();
    return deletePointReasonKey(s?.selected ?? null, s?.shape?.vertices.length ?? 0);
  });
  /** [保存]を押せない理由の文(押せれば null)。 */
  protected readonly saveReason = computed(() => {
    const b = this.hide.saveBlock();
    return b === null ? null : this.i18n.t(HIDE_SAVE_BLOCK_KEYS[b]);
  });

  /** 区画「点群の表示」の 2 つのチェックを押せない理由の文(押せれば null。詳細設計 §62.26.6)。 */
  protected readonly pointDisplayReason = computed(() => (pointDisplayBlock(this.#pano.kind()) === null ? null : this.i18n.t('hideVolume.editor.reason.pointDisplayPanorama')));

  /** 1 行に並ぶ数(並べる箱の幅から求める。測れないあいだは 4)。 */
  protected readonly shortcutsPerRow = signal(4);
  private readonly shortcutViewport = viewChild<ElementRef<HTMLElement>>('shortcutViewport');
  /** 客の部品の置き場(属性編集のモードで客が部品を渡したときだけある。§62.28.2)。 */
  private readonly guestAttributes = viewChild('guestAttributes', { read: ViewContainerRef });
  protected readonly shortcutRowCount = computed(() => Math.ceil(HIDE_MODE_SHORTCUTS.length / this.shortcutsPerRow()));
  protected readonly shortcutColumns = computed(() => Math.min(this.shortcutsPerRow(), HIDE_MODE_SHORTCUTS.length));
  protected readonly shortcutsExpanded = signal(false);
  /** 1 行のときに見せている行。選んでいるモードが変わったら、その行が見えるように送る。 */
  protected readonly shortcutRow = linkedSignal<{ mode: HideOpMode | null; perRow: number }, number>({
    source: () => ({ mode: this.hide.session()?.mode ?? null, perRow: this.shortcutsPerRow() }),
    computation: ({ mode, perRow }, previous) =>
      modeShortcutRowFor(mode === null ? null : HIDE_MODE_SHORTCUTS.indexOf(mode), perRow, previous?.value ?? null, untracked(() => this.shortcutRowCount())),
  });
  #wheelAt = 0;

  constructor() {
    // 客の部品を置き場に作る(@angular/common の NgComponentOutlet は単体試験の環境で読めないので、ViewContainerRef で作る。§62.28.2)。
    // 置き場は @if の中なので、モードを外れる・客が替わると置き場ごと消え、作った部品も一緒に壊れる。
    effect(() => {
      const host = this.guestAttributes() ?? null;
      const type = this.hide.guest()?.attributes ?? null;
      untracked(() => placeGuestAttributes(host, type));
    });
    // 並べる箱の幅から 1 行の数を求める(窓の伸縮に追随。3D モデルの操作パネルと同じ)。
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
    inject(DestroyRef).onDestroy(() => observer?.disconnect());
  }

  #measureShortcuts(): void {
    const el = this.shortcutViewport()?.nativeElement;
    if (el === undefined) return;
    const navShown = !this.shortcutsExpanded() && this.shortcutRowCount() > 1;
    const panel = this.#host.nativeElement.getBoundingClientRect().width;
    const next = modeShortcutsPerRow(el.clientWidth, navShown, panel > 0 ? panel : null);
    if (next !== this.shortcutsPerRow()) this.shortcutsPerRow.set(next);
  }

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

  /** ショートカット: 置く前は捨てる。 */
  protected pickMode(mode: HideOpMode): void {
    const s = this.hide.session();
    if (s === null || shortcutBlock(s) !== null) return;
    this.hide.setMode(mode);
  }

  protected relocate(action: RelocationAction): void {
    this.hide.setRelocation(action);
  }

  protected deletePoint(): void {
    if (this.deleteReason() !== null) return;
    this.hide.removeSelected();
  }

  /** 移動量の欄: 打つたびに読み、有限の正の数なら当て、ほかは捨てる(mmview2 onStepInput。詳細設計 §62.17.2)。 */
  protected setMoveStep(e: Event): void {
    const v = stepValue(e);
    if (v !== null) this.hide.setMoveStep(v);
  }

  protected setRotateStep(e: Event): void {
    const v = stepValue(e);
    if (v !== null) this.hide.setRotateStep(v);
  }

  /** 押せない理由の要素の ID。 */
  protected reasonId(name: 'deleteSelected' | 'save' | 'pointDisplay' | 'pointDisplayLabel'): string {
    return `${this.#reasonPrefix}-${name}`;
  }

  /** 「クリア領域内の点群のみ描画」: 押せないときは捨てる(チェックの見た目は設定の値で描き直す)。 */
  protected toggleInsideOnly(e: Event): void {
    if (this.pointDisplayReason() === null) this.hide.togglePointsInsideOnly();
    (e.target as HTMLInputElement).checked = this.hide.pointDisplay().insideOnly;
  }

  /** 「クリア領域の点群をハイライト表示」: 押せないときは捨てる。 */
  protected toggleHighlight(e: Event): void {
    if (this.pointDisplayReason() === null) this.hide.togglePointsHighlight();
    (e.target as HTMLInputElement).checked = this.hide.pointDisplay().highlight;
  }

  /** [保存]: 押せないときは捨てる。 */
  protected save(): void {
    if (this.hide.saveBlock() !== null) return;
    this.hide.save();
  }

  protected value(e: Event): string {
    return (e.target as HTMLInputElement).value;
  }

}
