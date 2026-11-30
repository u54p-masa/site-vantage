// 右パネルの区画に埋め込む操作パネルの枠(詳細設計 §62.21.3・§62.28.4・§73.5.2)。スペースクリアの区画(hide-volume-panel.ts)とマスクの区画(mask-panel.ts)が共有する。
// 移植元 MM panel-embed-split: 一覧の下に分割ハンドルと箱を置き、箱の見出し(題・フローティング表示にする・閉じる)と本体(<sv-hide-volume-ops-panel />)を持つ。
// 置き場と高さの設定(panels.hideVolume.dock・embedHeight)はスペースクリアとマスクで同じものを読み書きする。出す条件は置く側の区画が決める。
// よそのセッション(パノラマの 2D マスク。§62.28.7)の間は、スペースクリアの操作パネルは何も出さず、その後ろの sv-hide-foreign-body がよその中身を出す。
// × と題のダブルクリックは hide.cancel・hide.viewSession のままで、サービスがよそのセッションの cancel・view へ渡す。題は置く側の区画が渡す。
// 部品の要素は display: contents にして、分割ハンドルと箱を区画の縦の並びの子としてそのまま並べる(要素を 1 段足しても見た目と配置は今と同じ)。
import { ChangeDetectionStrategy, Component, computed, inject, input, signal } from '@angular/core';
import { HideVolumeService } from '../services/hide-volume.service.ts';
import { I18nService } from '../services/i18n.service.ts';
import { SettingsService } from '../services/settings.service.ts';
import { HideForeignBody } from './hide-foreign-body.ts';
import { HideVolumeOpsPanel } from './hide-volume-ops-panel.ts';
import { HIDE_EMBED_SPLIT, HIDE_VOLUME_ICONS, resolveHideEmbedHeight } from './hide-volume-ui.ts';
import { Model3dIcon } from './model3d/model3d-icon.ts';
import { SvTooltip } from './tooltip.ts';

/** 保存する高さの上限(px。設定の読み方の上限と同じ)。 */
export const HIDE_EMBED_HEIGHT_MAX = 20000;

@Component({
  selector: 'sv-hide-volume-embed',
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [HideVolumeOpsPanel, HideForeignBody, Model3dIcon, SvTooltip],
  template: `
    @if (embedHeight(); as h) {
      <div class="embed-splitter" data-testid="hide-volume-embed-split" role="separator" aria-orientation="horizontal" (pointerdown)="startSplit($event)"></div>
      <div class="embed-host" data-testid="hide-volume-embed" [style.height.px]="h">
        <div class="embed-header">
          <span class="embed-title" data-testid="hide-volume-ops-title" (dblclick)="hide.viewSession()">{{ heading() }}</span>
          <button type="button" class="embed-pop-btn" data-testid="hide-volume-panel-float" [svTooltip]="i18n.t('model3d.dock.undock')" svTooltipPosition="left" [attr.aria-label]="i18n.t('model3d.dock.undock')" (click)="undock()"><sv-m3d-icon name="undock" /></button>
          <button type="button" class="embed-close-btn" data-testid="hide-volume-ops-close" [svTooltip]="i18n.t('hideVolume.editor.close')" svTooltipPosition="left" [attr.aria-label]="i18n.t('hideVolume.editor.close')" (click)="hide.cancel()">
            <svg class="embed-close-icon" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" aria-hidden="true">@for (d of icons.close; track $index) {<path [attr.d]="d" />}</svg>
          </button>
        </div>
        <div class="embed-body">
          <sv-hide-volume-ops-panel />
          <sv-hide-foreign-body />
        </div>
      </div>
    }
  `,
  styles: `
    :host { display: contents; }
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
  `,
})
export class HideVolumeEmbed {
  protected readonly i18n = inject(I18nService);
  protected readonly hide = inject(HideVolumeService);
  readonly #settings = inject(SettingsService);
  protected readonly icons = HIDE_VOLUME_ICONS;
  /** 見出しの題(置く側が引いた文。HTML の title 属性と紛れないよう heading と呼ぶ)。 */
  readonly heading = input.required<string>();
  /** 置く側の区画の本体の高さ(px。置く側が ResizeObserver で読む)。 */
  readonly bodyHeight = input.required<number>();
  /** 分割ハンドルのドラッグの暫定値(ドラッグしていなければ null)。 */
  readonly #dragHeight = signal<number | null>(null);
  /** 出す高さ(px。出せなければ null)。 */
  protected readonly embedHeight = computed(() => resolveHideEmbedHeight(this.#dragHeight() ?? this.#settings.settings().panels.hideVolume.embedHeight, this.bodyHeight()));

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
      if (shown !== null) void this.#settings.patch({ panels: { hideVolume: { embedHeight: Math.min(Math.max(Math.round(shown), HIDE_EMBED_SPLIT.min), HIDE_EMBED_HEIGHT_MAX) } } });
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
