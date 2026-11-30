// スペースクリアの操作パネルの浮いた窓(詳細設計 §62.21.2、機能設計 §62.4.2)。アプリの外枠に sv-model3d-floating と並べて 1 つ置く。
// 構成・CSS・中央パネルの箱の読み方・位置と幅の挟み方・ドラッグと伸縮の保存の契機は 3D モデルの窓(model3d-floating.ts、§64.5)の写しで、純関数は model3d-dock/floating-layout.ts を共有する。
// よそのセッション(パノラマの 2D マスク。§62.28.7)でも同じ置き場・サイトの条件で出し、題はその title、本体は sv-hide-foreign-body が出す。× と移動ハンドルのダブルクリックは今のまま(サービスが渡す)。
// 違い: 移動ハンドルの題はセッションの題(客のセッションは客の鍵。§62.28.2)、ロック・表示は置かない(「右パネルへ埋め込む」と閉じるだけ)、閉じるはキャンセル(ツールチップは「閉じる」)、移動ハンドルのダブルクリックはその形を見る視点へ移る(viewSession)、保存先は panels.hideVolume。
import { ChangeDetectionStrategy, Component, DestroyRef, ElementRef, computed, effect, inject, signal, untracked, viewChild } from '@angular/core';
import { FLOAT_MIN_HEIGHT_PX, FLOAT_WIDTH_PX, clampFloat, dragFloat, floatMaxHeight, floatWidthToSave, type FloatPos } from '../model3d-dock/floating-layout.ts';
import { HideVolumeService } from '../services/hide-volume.service.ts';
import { I18nService } from '../services/i18n.service.ts';
import { SettingsService } from '../services/settings.service.ts';
import { SiteService } from '../services/site.service.ts';
import { HideForeignBody } from './hide-foreign-body.ts';
import { HideVolumeOpsPanel } from './hide-volume-ops-panel.ts';
import { Model3dIcon } from './model3d/model3d-icon.ts';
import { SvTooltip } from './tooltip.ts';

interface Area {
  readonly left: number;
  readonly top: number;
  readonly width: number;
  readonly height: number;
}

/** 伸縮を離してから幅を保存するまでの間(ms。3D モデルの窓と同じ)。 */
const RESIZE_SAVE_DELAY_MS = 300;

@Component({
  selector: 'sv-hide-volume-floating',
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [HideVolumeOpsPanel, HideForeignBody, Model3dIcon, SvTooltip],
  template: `
    @if (shown()) {
      @let p = pos();
      @let a = area();
      <div
        #win
        class="float-win"
        data-testid="hide-volume-floating"
        role="dialog"
        [attr.aria-label]="heading()"
        [attr.data-x]="p.x"
        [attr.data-y]="p.y"
        [style.left.px]="a.left + p.x"
        [style.top.px]="a.top + p.y"
        [style.width.px]="width()"
        [style.min-width.px]="minWidth"
        [style.min-height.px]="minHeight"
        [style.max-height.px]="maxHeight()"
        (pointerdown)="$event.stopPropagation()"
        (wheel)="$event.stopPropagation()"
      >
        <!-- 全幅のヘッダーバー = 移動ハンドル(移動の印 + セッションの題。ダブルクリックでその形を見る視点へ移る) -->
        <button type="button" class="drag-handle" data-testid="hide-volume-floating-head" [attr.aria-label]="i18n.t('model3d.dock.move')" (pointerdown)="startDrag($event)" (dblclick)="hide.viewSession()">
          <sv-m3d-icon class="drag-icon" name="dragMove" />
          @if (hide.foreign(); as f) {
            <span class="drag-title">{{ f.title() }}</span>
          } @else {
            <span class="drag-title">{{ title() }}</span>
          }
        </button>
        <button type="button" class="dock-btn" data-testid="hide-volume-panel-dock" [svTooltip]="i18n.t('model3d.dock.dock')" svTooltipPosition="left" [attr.aria-label]="i18n.t('model3d.dock.dock')" (pointerdown)="$event.stopPropagation()" (click)="dock()"><sv-m3d-icon name="dock" /></button>
        <button type="button" class="close-btn" data-testid="hide-volume-floating-close" [svTooltip]="i18n.t('hideVolume.editor.close')" svTooltipPosition="left" [attr.aria-label]="i18n.t('hideVolume.editor.close')" (pointerdown)="$event.stopPropagation()" (click)="hide.cancel()"><sv-m3d-icon class="close-icon" name="closeBar" /></button>
        <div class="floating-panel-body">
          <sv-hide-volume-ops-panel />
          <sv-hide-foreign-body />
        </div>
      </div>
    }
  `,
  styles: `
    /* 3D モデルの窓(model3d-floating.ts)と同じ値 */
    .float-win { position: fixed; z-index: 40; display: flex; flex-direction: column; box-sizing: border-box; background: var(--panel-bg); border: 1px solid var(--border); border-radius: 8px; box-shadow: 0 2px 10px rgba(0, 0, 0, 0.18); overflow: hidden; resize: both; }
    /* 右端は「埋め込む」と閉じるの 2 枠(54px)+ 余裕 6px を空ける */
    .drag-handle { position: absolute; top: 0; left: 0; right: 0; height: 26px; display: flex; align-items: center; gap: 5px; padding: 0 60px 0 6px; border: none; border-bottom: 1px solid var(--border); background: var(--surface); color: var(--muted); font-family: inherit; text-align: left; cursor: move; touch-action: none; }
    .drag-handle:hover { color: var(--accent); background: var(--surface-hover, var(--surface)); }
    .drag-handle .drag-icon { flex: none; width: 14px; height: 14px; }
    .drag-handle .drag-title { min-width: 0; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; font-size: 13px; font-weight: normal; color: var(--app-fg); }
    .dock-btn, .close-btn { position: absolute; top: 2px; z-index: 1; display: flex; align-items: center; justify-content: center; padding: 0; border: 1px solid transparent; border-radius: 4px; background: transparent; color: var(--muted); cursor: pointer; }
    .dock-btn { right: 28px; width: 24px; height: 22px; }
    .close-btn { right: 4px; width: 22px; height: 22px; }
    .dock-btn:hover, .close-btn:hover { border-color: var(--accent); color: var(--accent); }
    .dock-btn:focus-visible, .close-btn:focus-visible, .drag-handle:focus-visible { box-shadow: inset 0 0 0 2px var(--accent); outline: none; }
    .dock-btn sv-m3d-icon { width: 14px; height: 14px; }
    .close-icon { width: 13px; height: 13px; }
    .floating-panel-body { flex: 1; min-height: 0; display: flex; flex-direction: column; overflow-x: hidden; overflow-y: auto; margin-top: 26px; padding-top: 4px; }
  `,
})
export class HideVolumeFloating {
  protected readonly i18n = inject(I18nService);
  protected readonly hide = inject(HideVolumeService);
  readonly #settings = inject(SettingsService);
  readonly #site = inject(SiteService);
  protected readonly minWidth = FLOAT_WIDTH_PX;
  protected readonly minHeight = FLOAT_MIN_HEIGHT_PX;
  protected readonly area = signal<Area>({ left: 0, top: 0, width: 0, height: 0 });
  readonly #drag = signal<FloatPos | null>(null);
  private readonly win = viewChild<ElementRef<HTMLElement>>('win');
  #resizeTimer: ReturnType<typeof setTimeout> | null = null;

  /** 窓を出す: セッションかよそのセッションがあり、浮いた姿で、サイトを開いている(詳細設計 §62.21.2・§62.28.7)。 */
  protected readonly shown = computed(
    () =>
      (this.hide.session() !== null && this.#settings.settings().panels.hideVolume.dock === 'float' && this.#site.openHandle() !== null) ||
      (this.hide.foreign() !== null && this.#settings.settings().panels.hideVolume.dock === 'float' && this.#site.openHandle() !== null),
  );
  protected readonly title = computed(() => this.i18n.t(this.hide.textKey(this.hide.session()?.kind === 'edit' ? 'titleEdit' : 'titleCreate')));
  /** 窓の名前(よそのセッションならその title)。 */
  protected readonly heading = computed(() => this.hide.foreign()?.title() ?? this.title());
  protected readonly width = computed(() => this.#settings.settings().panels.hideVolume.width);
  protected readonly pos = computed<FloatPos>(() => {
    const d = this.#drag();
    if (d !== null) return d;
    const s = this.#settings.settings().panels.hideVolume;
    return clampFloat({ x: s.x, y: s.y }, this.area(), s.width);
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
    let observed: Element | null = null;
    // 中央パネルの要素は外枠と同時に作られるので、最初の描画の後にもう一度探す。
    const attach = (): void => {
      const el = document.querySelector('sv-viewport');
      if (el !== null && el !== observed) {
        if (observed !== null) observer?.unobserve(observed);
        observer?.observe(el);
        observed = el;
      }
      measure();
    };
    const timer = setTimeout(attach, 0);
    window.addEventListener('resize', measure);
    // ふちでの伸縮で変わった幅を、落ち着いてから 1 回だけ保存する(高さは覚えない)。
    const winObserver = typeof ResizeObserver === 'undefined' ? null : new ResizeObserver(() => this.#queueSaveWidth());
    effect(() => {
      const el = this.win()?.nativeElement ?? null;
      untracked(() => {
        winObserver?.disconnect();
        if (el !== null) winObserver?.observe(el);
      });
    });
    inject(DestroyRef).onDestroy(() => {
      clearTimeout(timer);
      if (this.#resizeTimer !== null) clearTimeout(this.#resizeTimer);
      observer?.disconnect();
      winObserver?.disconnect();
      window.removeEventListener('resize', measure);
    });
  }

  #queueSaveWidth(): void {
    if (this.#resizeTimer !== null) clearTimeout(this.#resizeTimer);
    this.#resizeTimer = setTimeout(() => {
      this.#resizeTimer = null;
      const el = this.win()?.nativeElement;
      if (el === undefined) return;
      const width = floatWidthToSave(el.getBoundingClientRect().width);
      if (width !== this.width()) void this.#settings.patch({ panels: { hideVolume: { width } } });
    }, RESIZE_SAVE_DELAY_MS);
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
    const move = (ev: PointerEvent): void => this.#drag.set(dragFloat(start, ev.clientX - sx, ev.clientY - sy, this.area(), this.width()));
    const up = (): void => {
      head.removeEventListener('pointermove', move);
      head.removeEventListener('pointerup', up);
      head.removeEventListener('pointercancel', up);
      const end = this.#drag();
      this.#drag.set(null);
      if (end !== null && (end.x !== start.x || end.y !== start.y)) void this.#settings.patch({ panels: { hideVolume: { x: Math.round(end.x), y: Math.round(end.y) } } });
    };
    head.addEventListener('pointermove', move);
    head.addEventListener('pointerup', up);
    head.addEventListener('pointercancel', up);
  }

  protected dock(): void {
    void this.#settings.patch({ panels: { hideVolume: { dock: 'embed' } } });
  }
}
