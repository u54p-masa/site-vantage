// 帯のクロップの副ボタン(▾)から開く設定のフローティングのパネル(詳細設計 §10.15.5、機能設計 §9.14.2)。表示設定のポップオーバー(display-popover.ts)と同じ作り。
// プライマリ(slot が null): クロップモード(矩形 / フロア / 奥行き)のタイルと、選んだモードの項目。副ペイン(slot あり): 当て方(クロップ(独自) / プライマリ連動)のタイルと、
// クロップ(独自)のときはプライマリと同じ設定をそのペインだけに効かせる(§9.14.6。2026-11-07 ユーザー指示)。値は CropService(プライマリは設定、副ペインは paneCrops の行)で持つ。
// 外のクリック(クロップの副ボタン [data-crop-toggle] を除く)と Escape で closed を出す(閉じるのは呼び手)。
// 2026-11-07 に廃止した右パネルの「断面」の区画(clip-panel.ts)の箱の編集・ギズモ・リセット・階の切り取りはここへ移した。
import { ChangeDetectionStrategy, Component, ElementRef, computed, inject, input, output } from '@angular/core';
import type { PaneCrop } from '../../shared/bridge-api.ts';
import { CROP_MODES, type CropMode } from '../../shared/crop-mode.ts';
import type { PaneSlot } from '../../shared/center-layout.ts';
import { CropService, type CropTarget } from '../services/crop.service.ts';
import { DollhouseService } from '../services/dollhouse.service.ts';
import { I18nService } from '../services/i18n.service.ts';
import { SettingsService } from '../services/settings.service.ts';
import { floorOptions } from '../view/ceiling.ts';
import { clampDepth, depthMax, floorHeightMax } from '../view/crop-mode.ts';

/** モードのタイルの辞書の鍵(名前と title)。 */
export const CROP_MODE_KEYS: Readonly<Record<CropMode, { readonly label: string; readonly title: string }>> = {
  box: { label: 'cropMode.box', title: 'cropMode.boxTitle' },
  floor: { label: 'cropMode.floor', title: 'cropMode.floorTitle' },
  depth: { label: 'cropMode.depth', title: 'cropMode.depthTitle' },
};
/** 副ペインの当て方のタイル(off は帯の主ボタンで切る)。 */
export const CROP_APPLY_KEYS: Readonly<Record<'own' | 'linked', { readonly label: string; readonly title: string }>> = {
  own: { label: 'cropMode.applyOwn', title: 'layout.crop.own' },
  linked: { label: 'cropMode.applyLinked', title: 'layout.crop.linked' },
};

@Component({
  selector: 'sv-crop-popover',
  changeDetection: ChangeDetectionStrategy.OnPush,
  host: { '(document:pointerdown)': 'outside($event)', '(document:keydown.escape)': 'closed.emit()' },
  template: `
    <div class="popover" role="dialog" [attr.data-testid]="prefix() + 'crop-popover'" [attr.aria-label]="i18n.t('cropMode.panelTitle')">
      @if (slot() !== null) {
        <!-- 副ペインの当て方(見出しは出さず aria-label にだけ残す。横幅いっぱいに 2 列。2026-11-07 ユーザー指示「クロップ(独自)、プライマリ連動 の選択肢にして、横幅いっぱいにして」)。 -->
        <div class="grid apply" role="group" [attr.aria-label]="i18n.t('cropMode.apply')">
          @for (a of applies; track a) {
            <button type="button" class="shortcut" [attr.data-testid]="prefix() + 'crop-apply-' + a" [class.active]="paneCrop() === a" [attr.aria-pressed]="paneCrop() === a" [title]="i18n.t(applyKeys[a].title)" [attr.aria-label]="i18n.t(applyKeys[a].title)" (click)="apply.emit(a)">
              <svg viewBox="0 0 16 16" aria-hidden="true">
                <path d="M4.5 1.5v10h10" /><path d="M1.5 4.5h10v10" />
                @if (a === 'own') {
                  <path d="M6.5 6.5h3v3h-3z" />
                } @else {
                  <path d="M6 9.5h1.5a1.5 1.5 0 0 0 0-3H7M10 6.5H8.5a1.5 1.5 0 0 0 0 3H9M7 8h2" />
                }
              </svg>
              <span>{{ i18n.t(applyKeys[a].label) }}</span>
            </button>
          }
        </div>
      }
      <!-- プライマリと、副ペインの「クロップ(独自)」は同じ設定(モードのタイルと各モードの項目)。読み書きの先だけを t() で切り替える(詳細設計 §10.15.8)。 -->
      @if (slot() === null || paneCrop() === 'own') {
        <div class="modes" [class.below]="slot() !== null">
          <!-- モードのタイル(見出しは出さない。2026-11-07 ユーザー指示)。横幅いっぱいに 3 列。 -->
          <div class="grid" role="group" [attr.aria-label]="i18n.t('cropMode.modeLabel')">
            @for (m of modes; track m) {
              <button type="button" class="shortcut" [attr.data-testid]="prefix() + 'crop-mode-' + m" [class.active]="t().mode() === m" [attr.aria-pressed]="t().mode() === m" [title]="i18n.t(modeKeys[m].title)" [attr.aria-label]="i18n.t(modeKeys[m].title)" (click)="t().setMode(m)">
                <svg viewBox="0 0 16 16" aria-hidden="true">
                  @switch (m) {
                    @case ('box') {
                      <!-- 矩形: 斜めから見た箱。 -->
                      <path d="M2.5 5.5h8v8h-8z" /><path d="M2.5 5.5l3-3h8l-3 3M13.5 2.5v8l-3 3" />
                    }
                    @case ('floor') {
                      <!-- フロア: 上下の 2 枚の水平の板と、その間の点。 -->
                      <path d="M1.5 4l6.5-2.5L14.5 4 8 6.5zM1.5 12l6.5-2.5 6.5 2.5L8 14.5z" /><path class="dot" d="M5 8.2h.01M8 8h.01M11 8.2h.01" stroke-width="2" />
                    }
                    @default {
                      <!-- 奥行き: 目(カメラ)とその先の 2 本の縦の線(ニアとファー)。 -->
                      <circle cx="3" cy="8" r="1.6" /><path d="M5 8h9.5M7.5 3.5v9M12 3.5v9" />
                    }
                  }
                </svg>
                <span>{{ i18n.t(modeKeys[m].label) }}</span>
              </button>
            }
          </div>
          <div class="body">
            @switch (t().mode()) {
              @case ('box') {
                <!-- クロップ領域表示(今までの「箱の編集」。機能設計 §9.12)。 -->
                <label class="field">
                  <span class="name">{{ i18n.t('cropMode.area') }}</span>
                  <span class="switch">
                    <input type="checkbox" role="switch" [attr.data-testid]="prefix() + 'crop-edit'" [title]="i18n.t('cropMode.areaTitle')" [attr.aria-label]="i18n.t('cropMode.areaTitle')" [checked]="t().edit()" [disabled]="!t().canEdit()" (change)="onEdit($event)" />
                    <span class="track" aria-hidden="true"></span>
                  </span>
                </label>
                <!-- 座標軸の編集ギズモ表示(設定 cropGizmo。機能設計 §9.13.3)。クロップ領域表示が入っている間だけ操作できる。 -->
                <label class="field">
                  <span class="name">{{ i18n.t('cropMode.gizmo') }}</span>
                  <span class="switch">
                    <input type="checkbox" role="switch" [attr.data-testid]="prefix() + 'crop-gizmo-toggle'" [title]="i18n.t('cropMode.gizmoTitle')" [attr.aria-label]="i18n.t('cropMode.gizmoTitle')" [checked]="settings.settings().cropGizmo" [disabled]="!t().edit()" [attr.aria-disabled]="!t().edit()" (change)="onGizmo($event)" />
                    <span class="track" aria-hidden="true"></span>
                  </span>
                </label>
              }
              @case ('floor') {
                <label class="field">
                  <span class="name">{{ i18n.t('cropMode.floorSelect') }}</span>
                  <select [attr.data-testid]="prefix() + 'crop-floor'" [disabled]="options().length === 0" (change)="onFloor($event)">
                    @if (options().length === 0) {
                      <option value="" selected>{{ i18n.t('cropMode.noFloors') }}</option>
                    }
                    @for (o of options(); track $index) {
                      <option [value]="$index" [selected]="$index === floorIndex()">{{ o.label }}</option>
                    }
                  </select>
                </label>
                @if (dollhouse.floorsState() === 'failed') {
                  <div class="field"><span class="name"></span><span class="error" [attr.data-testid]="prefix() + 'crop-floor-failed'">{{ i18n.t('cropMode.floorsFailed') }}</span></div>
                }
                <label class="field">
                  <span class="name">{{ i18n.t('cropMode.height') }}</span>
                  <input type="range" [attr.data-testid]="prefix() + 'crop-floor-height'" min="0.1" [max]="heightMax()" step="0.1" [value]="t().floorHeight() ?? heightMax()" [disabled]="t().floorHeight() === null" (input)="t().previewFloorHeight(num($event))" (change)="t().commitFloorHeight()" />
                  <!-- 数値でも入れられる(2026-11-07 ユーザー指示)。確定(change)で保存。 -->
                  <input type="number" class="num" [attr.data-testid]="prefix() + 'crop-floor-height-value'" min="0.1" [max]="heightMax()" step="0.1" [value]="fixed(t().floorHeight())" [disabled]="t().floorHeight() === null" (change)="t().previewFloorHeight(num($event)); t().commitFloorHeight()" /><span class="unit">{{ i18n.t('cropMode.unit') }}</span>
                </label>
              }
              @default {
                <label class="field">
                  <span class="name">{{ i18n.t('cropMode.near') }}</span>
                  <input type="range" [attr.data-testid]="prefix() + 'crop-depth-near'" min="0" [max]="depthMax()" step="0.1" [value]="t().depthSetting().near" (input)="onDepth('near', $event)" (change)="t().commitDepth()" />
                  <input type="number" class="num" [attr.data-testid]="prefix() + 'crop-depth-near-value'" min="0" [max]="depthMax()" step="0.1" [value]="fixed(t().depthSetting().near)" (change)="onDepth('near', $event); t().commitDepth()" /><span class="unit">{{ i18n.t('cropMode.unit') }}</span>
                </label>
                <label class="field">
                  <span class="name">{{ i18n.t('cropMode.far') }}</span>
                  <input type="range" [attr.data-testid]="prefix() + 'crop-depth-far'" min="0" [max]="depthMax()" step="0.1" [value]="t().depthSetting().far" (input)="onDepth('far', $event)" (change)="t().commitDepth()" />
                  <input type="number" class="num" [attr.data-testid]="prefix() + 'crop-depth-far-value'" min="0" [max]="depthMax()" step="0.1" [value]="fixed(t().depthSetting().far)" (change)="onDepth('far', $event); t().commitDepth()" /><span class="unit">{{ i18n.t('cropMode.unit') }}</span>
                </label>
              }
            }
          </div>
        </div>
      } @else {
        <div class="body">
          <div class="note" [attr.data-testid]="prefix() + 'crop-linked-note'">{{ i18n.t('cropMode.linkedNote') }}</div>
        </div>
      }
    </div>
  `,
  styles: `
    :host { position: absolute; top: 34px; right: 0; z-index: var(--z-menu); }
    /* 幅はスライダー + 数値の欄が収まる 320 px(2026-11-07 ユーザー指示「もう少し幅を広くして」)。 */
    .popover { width: 320px; max-height: 70vh; overflow: auto; padding: 8px; font-size: 12px; background: var(--panel-bg); border: 1px solid var(--border); border-radius: 4px; box-shadow: 0 8px 24px var(--shadow); }
    /* 視点の操作のパネル(view-ops-menu.ts)と同じ 44 px の段・4 px の隙間のタイル。 */
    .grid { display: grid; grid-template-columns: repeat(3, minmax(0, 1fr)); grid-auto-rows: 44px; gap: 4px; }
    .grid.apply { grid-template-columns: repeat(2, minmax(0, 1fr)); }
    .modes.below { margin-top: 10px; padding-top: 10px; border-top: 1px solid var(--border); }
    .shortcut { min-width: 0; display: flex; flex-direction: column; align-items: center; justify-content: center; gap: 2px; padding: 4px 1px 3px; border: 1px solid var(--border); border-radius: 4px; background: var(--surface); color: var(--app-fg); cursor: pointer; transition: transform 0.05s ease, border-color 0.1s ease; }
    .shortcut:hover:not(.active):not(:disabled) { border-color: var(--accent); }
    .shortcut:active:not(:disabled) { transform: scale(0.96); }
    .shortcut.active { border-color: var(--accent); background: color-mix(in srgb, var(--accent) 18%, var(--surface)); }
    .shortcut svg { width: 18px; height: 18px; fill: none; stroke: currentColor; stroke-width: 1.4; stroke-linecap: round; stroke-linejoin: round; }
    .shortcut span { max-width: 100%; white-space: nowrap; overflow: hidden; text-overflow: ellipsis; font-size: 10px; line-height: 1.15; color: var(--muted); }
    .shortcut.active span { color: var(--app-fg); }
    .body { margin-top: 10px; }
    .field { display: flex; align-items: center; gap: 8px; margin-bottom: 8px; }
    /* 名前は折り返さず、スイッチ・欄は右へ寄せる(2026-11-07 ユーザー指示「スイッチは右寄せ、ラベル折り返しなし」)。 */
    .name { flex: none; white-space: nowrap; color: var(--muted); }
    .field > .switch, .field > select, .field > input[type='range'] { margin-left: auto; }
    .field > select { flex: 0 1 160px; }
    .field > input[type='range'] { flex: 0 1 120px; }
    .note { margin-bottom: 8px; color: var(--muted); }
    select { flex: 1; min-width: 0; padding: 3px 6px; color: var(--app-fg); background: var(--app-bg); border: 1px solid var(--control-border); border-radius: 4px; }
    input[type='range'] { flex: 1; min-width: 0; accent-color: var(--accent); }
    .num { flex: none; width: 64px; box-sizing: border-box; padding: 3px 6px; font: inherit; text-align: right; color: var(--app-fg); background: var(--app-bg); border: 1px solid var(--control-border); border-radius: 4px; }
    .num:disabled { color: var(--muted); }
    .unit { flex: none; width: 14px; color: var(--muted); }
    .error { flex: 1; color: var(--state-danger-text); }
    .switch { position: relative; flex: none; width: 34px; height: 18px; }
    .switch input { position: absolute; inset: 0; width: 100%; height: 100%; margin: 0; opacity: 0; cursor: pointer; }
    .switch input:disabled { cursor: default; }
    .track { position: absolute; inset: 0; pointer-events: none; background: var(--control-border); border-radius: 9px; transition: background-color 0.15s; }
    .track::after { content: ''; position: absolute; top: 2px; left: 2px; width: 14px; height: 14px; background: var(--on-emphasis); border-radius: 50%; transition: transform 0.15s; }
    .switch input:checked + .track { background: var(--accent); }
    .switch input:checked + .track::after { transform: translateX(16px); }
    .switch input:disabled + .track { opacity: 0.5; }
    .switch input:focus-visible + .track { box-shadow: 0 0 0 2px var(--accent); }
  `,
})
export class CropPopover {
  protected readonly i18n = inject(I18nService);
  protected readonly crop = inject(CropService);
  protected readonly dollhouse = inject(DollhouseService);
  protected readonly settings = inject(SettingsService);
  readonly #el = inject<ElementRef<HTMLElement>>(ElementRef);
  protected readonly modes = CROP_MODES;
  protected readonly modeKeys = CROP_MODE_KEYS;
  protected readonly applies = ['own', 'linked'] as const;
  protected readonly applyKeys = CROP_APPLY_KEYS;
  /** testid の前置き(副ペインは pane-<位置>-)。 */
  readonly prefix = input('');
  /** 副ペインの位置(プライマリは null)。 */
  readonly slot = input<PaneSlot | null>(null);
  /** 副ペインの今の当て方。 */
  readonly paneCrop = input<PaneCrop>('off');
  /** 副ペインの当て方を選んだ。 */
  readonly apply = output<'own' | 'linked'>();
  readonly closed = output<void>();
  /** 読み書きの先: プライマリは CropService、副ペインの「クロップ(独自)」はそのペインの口(詳細設計 §10.15.8)。 */
  protected readonly t = computed<CropTarget>(() => {
    const slot = this.slot();
    return slot === null ? this.crop : this.crop.paneTarget(slot);
  });
  protected readonly options = computed(() => floorOptions(this.dollhouse.floors()));
  /** 選んでいる階の選択欄の番号(無ければ −1)。 */
  protected readonly floorIndex = computed(() => {
    const f = this.t().floorChoice();
    return f === null ? -1 : this.options().findIndex((o) => o.floor === f);
  });
  protected readonly heightMax = computed(() => floorHeightMax(this.dollhouse.siteBox()));
  protected readonly depthMax = computed(() => depthMax(this.dollhouse.siteBox()));

  protected num(e: Event): number {
    return Number((e.target as HTMLInputElement).value);
  }

  /** 数値の欄の表示(小数 1 桁。無ければ空)。 */
  protected fixed(v: number | null): string {
    return v === null ? '' : v.toFixed(1);
  }

  protected onEdit(e: Event): void {
    const input = e.target as HTMLInputElement;
    this.t().setEdit(input.checked);
    input.checked = this.t().edit();
  }

  protected onGizmo(e: Event): void {
    void this.settings.patch({ cropGizmo: (e.target as HTMLInputElement).checked });
  }

  protected onFloor(e: Event): void {
    const o = this.options()[Number((e.target as HTMLSelectElement).value)];
    if (o !== undefined) this.t().setFloor(o.floor.floor);
  }

  protected onDepth(moved: 'near' | 'far', e: Event): void {
    const v = this.num(e);
    const cur = this.t().depthSetting();
    const next = clampDepth(moved === 'near' ? { near: v, far: cur.far } : { near: cur.near, far: v }, moved);
    this.t().previewDepth(next);
    // 押し出しで動かした側のつまみの位置を値へ戻す(range は自分の値しか持たない)。
    (e.target as HTMLInputElement).value = String(next[moved]);
  }

  protected outside(e: PointerEvent): void {
    const t = e.target;
    if (!(t instanceof Element)) return;
    if (this.#el.nativeElement.contains(t) || t.closest('[data-crop-toggle]') !== null) return;
    this.closed.emit();
  }
}
