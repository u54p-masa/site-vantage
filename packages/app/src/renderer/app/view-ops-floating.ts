// プライマリの「視点の操作」のフローティング(詳細設計 §58.17.3・§58.17.4、機能設計 §58.15)。Viewport のテンプレートに 1 つ置き、帯のボタンで出し入れする。
// 枠・CSS・中央パネルの箱の読み方・位置の挟み方・ドラッグの保存の契機はスペースクリアの窓(hide-volume-floating.ts)の写しで、純関数は model3d-dock/floating-layout.ts を共有する。
// 違い: 幅は VIEW_OPS_WIDTH_PX(view-ops-menu.ts。副ペインのポップオーバーと共有)固定でふちの伸縮を持たず、高さは中身なり。移動ハンドルは題(view.ops.menu)だけで、ダブルクリックには何も割り当てない。
// × は panels.viewOps の open を偽にして保存するだけ(ビューの固定は解かない)。覚えた位置が無ければ既定の位置(viewOpsDefaultPos。呼び手が求めて渡す)。
import { ChangeDetectionStrategy, Component, DestroyRef, computed, inject, input, output, signal } from '@angular/core';
import { type FloatArea, type FloatPos, clampFloat, dragFloat, floatMaxHeight } from '../model3d-dock/floating-layout.ts';
import { I18nService } from '../services/i18n.service.ts';
import { SettingsService } from '../services/settings.service.ts';
import { Model3dIcon } from './model3d/model3d-icon.ts';
import { SvTooltip } from './tooltip.ts';
import { VIEW_OPS_WIDTH_PX, type ViewOpsContent } from './view-ops-menu.ts';
import { ViewOpsPanel } from './view-ops-panel.ts';

/** 既定の位置の、プライマリの描画面の右端と帯の下端からの内側の間(px)。 */
export const VIEW_OPS_INSET_PX = 12;

/**
 * 既定の位置(詳細設計 §58.17.3): プライマリの描画面の右端から VIEW_OPS_INSET_PX と窓の幅だけ内側、帯の下端から VIEW_OPS_INSET_PX 下を、
 * 中央パネル(area)の中へ挟む。primaryRight はプライマリのペインの幅、bandBottom はプライマリの帯の下端(どちらも中央パネルの左上からの px)。
 */
export function viewOpsDefaultPos(primaryRight: number, bandBottom: number, area: FloatArea): FloatPos {
  return clampFloat({ x: primaryRight - VIEW_OPS_INSET_PX - VIEW_OPS_WIDTH_PX, y: bandBottom + VIEW_OPS_INSET_PX }, area);
}

interface Area {
  readonly left: number;
  readonly top: number;
  readonly width: number;
  readonly height: number;
}

@Component({
  selector: 'sv-view-ops-floating',
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [Model3dIcon, SvTooltip, ViewOpsPanel],
  template: `
    @let p = pos();
    @let a = area();
    <div
      class="float-win"
      data-testid="view-ops-floating"
      role="dialog"
      [attr.aria-label]="i18n.t('view.ops.menu')"
      [attr.data-x]="p.x"
      [attr.data-y]="p.y"
      [style.left.px]="a.left + p.x"
      [style.top.px]="a.top + p.y"
      [style.width.px]="width"
      [style.max-height.px]="maxHeight()"
      (pointerdown)="$event.stopPropagation()"
      (wheel)="$event.stopPropagation()"
    >
      <!-- 全幅のヘッダーバー = 移動ハンドル(移動の印 + 題)。 -->
      <button type="button" class="drag-handle" data-testid="view-ops-floating-head" [attr.aria-label]="i18n.t('model3d.dock.move')" (pointerdown)="startDrag($event)">
        <sv-m3d-icon class="drag-icon" name="dragMove" />
        <span class="drag-title">{{ i18n.t('view.ops.menu') }}</span>
      </button>
      <button type="button" class="close-btn" data-testid="view-ops-floating-close" [svTooltip]="i18n.t('model3d.ops.close')" svTooltipPosition="left" [attr.aria-label]="i18n.t('model3d.ops.close')" (pointerdown)="$event.stopPropagation()" (click)="close()"><sv-m3d-icon class="close-icon" name="closeBar" /></button>
      <div class="floating-panel-body">
        <sv-view-ops-panel data-testid="view-ops-panel" [ops]="ops()" (chosen)="chosen.emit($event)" />
      </div>
    </div>
  `,
  styles: `
    /* スペースクリアの窓(hide-volume-floating.ts)・3D モデルの窓と同じ値。ふちの伸縮は持たない。 */
    .float-win { position: fixed; z-index: 40; display: flex; flex-direction: column; box-sizing: border-box; background: var(--panel-bg); border: 1px solid var(--border); border-radius: 8px; box-shadow: 0 2px 10px rgba(0, 0, 0, 0.18); overflow: hidden; }
    /* 右端は閉じるの 1 枠(26px)+ 余裕 6px を空ける */
    .drag-handle { position: absolute; top: 0; left: 0; right: 0; height: 26px; display: flex; align-items: center; gap: 5px; padding: 0 32px 0 6px; border: none; border-bottom: 1px solid var(--border); background: var(--surface); color: var(--muted); font-family: inherit; text-align: left; cursor: move; touch-action: none; }
    .drag-handle:hover { color: var(--accent); background: var(--surface-hover, var(--surface)); }
    .drag-handle .drag-icon { flex: none; width: 14px; height: 14px; }
    .drag-handle .drag-title { min-width: 0; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; font-size: 13px; font-weight: normal; color: var(--app-fg); }
    .close-btn { position: absolute; top: 2px; right: 4px; z-index: 1; width: 22px; height: 22px; display: flex; align-items: center; justify-content: center; padding: 0; border: 1px solid transparent; border-radius: 4px; background: transparent; color: var(--muted); cursor: pointer; }
    .close-btn:hover { border-color: var(--accent); color: var(--accent); }
    .close-btn:focus-visible, .drag-handle:focus-visible { box-shadow: inset 0 0 0 2px var(--accent); outline: none; }
    .close-icon { width: 13px; height: 13px; }
    .floating-panel-body { flex: 1; min-height: 0; overflow-x: hidden; overflow-y: auto; margin-top: 26px; padding: 8px; }
  `,
})
export class ViewOpsFloating {
  protected readonly i18n = inject(I18nService);
  readonly #settings = inject(SettingsService);
  /** パネルの中身(カメラの選択肢と向きと鍵の組。押せる条件は呼び手が組む)。 */
  readonly ops = input.required<ViewOpsContent>();
  /** 覚えた位置が無いときの既定の位置(呼び手が viewOpsDefaultPos で求める)。 */
  readonly defaultPos = input.required<FloatPos>();
  /** 押した選択肢の id。 */
  readonly chosen = output<string>();
  protected readonly width = VIEW_OPS_WIDTH_PX;
  protected readonly area = signal<Area>({ left: 0, top: 0, width: 0, height: 0 });
  readonly #drag = signal<FloatPos | null>(null);
  /** 今の位置(中央パネルの左上からの px)。ドラッグの間はドラッグの位置、覚えた位置があればそれを挟んだもの、無ければ既定の位置。 */
  protected readonly pos = computed<FloatPos>(() => {
    const d = this.#drag();
    if (d !== null) return d;
    const s = this.#settings.settings().panels.viewOps;
    return s.x !== null && s.y !== null ? clampFloat({ x: s.x, y: s.y }, this.area()) : clampFloat(this.defaultPos(), this.area());
  });
  protected readonly maxHeight = computed(() => floatMaxHeight(this.area()));

  constructor() {
    const measure = (): void => {
      const el = document.querySelector('sv-viewport');
      if (el === null) return;
      const r = el.getBoundingClientRect();
      const cur = this.area();
      if (cur.left !== r.left || cur.top !== r.top || cur.width !== r.width || cur.height !== r.height) this.area.set({ left: r.left, top: r.top, width: r.width, height: r.height });
    };
    measure();
    const observer = typeof ResizeObserver === 'undefined' ? null : new ResizeObserver(measure);
    const el = document.querySelector('sv-viewport');
    if (el !== null) observer?.observe(el);
    window.addEventListener('resize', measure);
    inject(DestroyRef).onDestroy(() => {
      observer?.disconnect();
      window.removeEventListener('resize', measure);
    });
  }

  protected startDrag(e: PointerEvent): void {
    if (e.button !== 0) return;
    e.preventDefault();
    const head = e.currentTarget as HTMLElement;
    head.setPointerCapture?.(e.pointerId);
    const start = this.pos();
    const sx = e.clientX;
    const sy = e.clientY;
    this.#drag.set(start);
    const move = (ev: PointerEvent): void => this.#drag.set(dragFloat(start, ev.clientX - sx, ev.clientY - sy, this.area()));
    const up = (): void => {
      head.removeEventListener('pointermove', move);
      head.removeEventListener('pointerup', up);
      head.removeEventListener('pointercancel', up);
      const end = this.#drag();
      this.#drag.set(null);
      if (end !== null && (end.x !== start.x || end.y !== start.y)) void this.#settings.patch({ panels: { viewOps: { x: Math.round(end.x), y: Math.round(end.y) } } });
    };
    head.addEventListener('pointermove', move);
    head.addEventListener('pointerup', up);
    head.addEventListener('pointercancel', up);
  }

  /** × は帯のボタンの OFF と同じ(ON / OFF を保存するだけで、ビューの固定は解かない)。 */
  protected close(): void {
    void this.#settings.patch({ panels: { viewOps: { open: false } } });
  }
}
