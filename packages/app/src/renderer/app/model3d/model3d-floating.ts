// 3D モデルの操作パネルを切り離した浮いた窓(詳細設計 §64.5、機能設計 §64.5)。アプリの外枠に 1 つ置き、右パネルの区画の切り替えに依らず残る。
// 見た目は mmview2 `floating-panel/floating-panel.ts`・`floating-panel.scss` の 3D モデルの枠(`.cad-model-panel`)の写し: 幅 280 px・角丸 8 px・淡い影、
// 26 px の移動ハンドル(移動の印 + モデルの題)にロック・表示のゴーストのボタン、「右パネルへ埋め込む」、閉じるを重ね、ふちで伸縮できる(幅を覚える)。
// 位置は中央パネル(sv-viewport)の左上からの px で、描くたびに中央パネルの中へ挟む。ハンドルのドラッグで動かし、離したときに 1 回だけ保存する。
import { ChangeDetectionStrategy, Component, DestroyRef, ElementRef, computed, effect, inject, signal, untracked, viewChild } from '@angular/core';
import { FLOAT_MIN_HEIGHT_PX, FLOAT_WIDTH_PX, clampFloat, dragFloat, floatMaxHeight, floatWidthToSave, type FloatPos } from '../../model3d-dock/floating-layout.ts';
import { I18nService } from '../../services/i18n.service.ts';
import { Model3dSceneService } from '../../services/model3d-scene.service.ts';
import { SettingsService } from '../../services/settings.service.ts';
import { SiteService } from '../../services/site.service.ts';
import { Model3dHeadActions } from './model3d-head-actions.ts';
import { Model3dIcon } from './model3d-icon.ts';
import { Model3dOpsHost } from './model3d-ops-host.ts';
import { Model3dUiState } from './model3d-ops-panel.ts';

interface Area {
  readonly left: number;
  readonly top: number;
  readonly width: number;
  readonly height: number;
}

/** 伸縮を離してから幅を保存するまでの間(ms)。 */
const RESIZE_SAVE_DELAY_MS = 300;

@Component({
  selector: 'sv-model3d-floating',
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [Model3dOpsHost, Model3dIcon, Model3dHeadActions],
  template: `
    @if (shown(); as s) {
      @let p = pos();
      @let a = area();
      <div
        #win
        class="float-win"
        data-testid="model3d-floating"
        role="dialog"
        [attr.aria-label]="s.working.title"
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
        <!-- 全幅のヘッダーバー = 移動ハンドル(左: 移動の印 + モデルの題。題のダブルクリックで視点を移す)。右端は見出しのボタンが上に重なる -->
        <button type="button" class="drag-handle" data-testid="model3d-floating-head" [attr.aria-label]="i18n.t('model3d.dock.move')" [title]="s.working.title" (pointerdown)="startDrag($event)" (dblclick)="ui.focus(s.id)">
          <sv-m3d-icon class="drag-icon" name="dragMove" />
          <span class="drag-title">{{ s.working.title }}</span>
        </button>
        <sv-model3d-head-actions class="header-row" [row]="s" />
        <button type="button" class="dock-btn" data-testid="model3d-panel-dock" [title]="i18n.t('model3d.dock.dock')" [attr.aria-label]="i18n.t('model3d.dock.dock')" (pointerdown)="$event.stopPropagation()" (click)="dock()"><sv-m3d-icon name="dock" /></button>
        <button type="button" class="close-btn" data-testid="model3d-floating-close" [title]="i18n.t('model3d.ops.close')" [attr.aria-label]="i18n.t('model3d.ops.close')" (pointerdown)="$event.stopPropagation()" (click)="scene.select(null)"><sv-m3d-icon class="close-icon" name="closeBar" /></button>
        <div class="floating-panel-body">
          <sv-model3d-ops-host [floating]="true" />
        </div>
      </div>
    }
  `,
  styles: `
    /* 枠は不透明な箱。地 --panel-bg を枠が塗り、細いグレー枠線で輪郭を示し、ごく淡い影を添える。ふちで伸縮できる(resize) */
    .float-win { position: fixed; z-index: 40; display: flex; flex-direction: column; box-sizing: border-box; background: var(--panel-bg); border: 1px solid var(--border); border-radius: 8px; box-shadow: 0 2px 10px rgba(0, 0, 0, 0.18); overflow: hidden; resize: both; }
    /* 全幅のヘッダーバー = 移動ハンドル。右端は見出しのボタン 2 つ(50px)+ 宿の 2 枠(54px)+ 余裕 6px を空ける */
    .drag-handle { position: absolute; top: 0; left: 0; right: 0; height: 26px; display: flex; align-items: center; gap: 5px; padding: 0 110px 0 6px; border: none; border-bottom: 1px solid var(--border); background: var(--surface); color: var(--muted); font-family: inherit; text-align: left; cursor: move; touch-action: none; }
    .drag-handle:hover { color: var(--accent); background: var(--surface-hover, var(--surface)); }
    .drag-handle .drag-icon { flex: none; width: 14px; height: 14px; }
    .drag-handle .drag-title { min-width: 0; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; font-size: 13px; font-weight: normal; color: var(--app-fg); }
    /* 見出しのボタン(ロック・表示)はヘッダーバーの右端に重ねて一体化させる(右端の 2 枠 54px は「埋め込む」と閉じる) */
    .header-row { position: absolute; top: 2px; right: 54px; z-index: 1; }
    /* 「埋め込む」と閉じる。ゴースト意匠で、閉じるの左隣(右余白 4 + 閉じる 22 + 間隔 2 = 28px) */
    .dock-btn, .close-btn { position: absolute; top: 2px; z-index: 1; display: flex; align-items: center; justify-content: center; padding: 0; border: 1px solid transparent; border-radius: 4px; background: transparent; color: var(--muted); cursor: pointer; }
    .dock-btn { right: 28px; width: 24px; height: 22px; }
    .close-btn { right: 4px; width: 22px; height: 22px; }
    .dock-btn:hover, .close-btn:hover { border-color: var(--accent); color: var(--accent); }
    .dock-btn:focus-visible, .close-btn:focus-visible, .drag-handle:focus-visible { box-shadow: inset 0 0 0 2px var(--accent); outline: none; }
    .dock-btn sv-m3d-icon { width: 14px; height: 14px; }
    .close-icon { width: 13px; height: 13px; }
    /* 中身。ヘッダーバーの下(26px + 間隔 4px)から始め、枠の高さを超えたら縦にスクロールする */
    .floating-panel-body { flex: 1; min-height: 0; display: flex; flex-direction: column; overflow-x: hidden; overflow-y: auto; margin-top: 26px; padding-top: 4px; }
  `,
})
export class Model3dFloating {
  protected readonly i18n = inject(I18nService);
  protected readonly scene = inject(Model3dSceneService);
  protected readonly ui = inject(Model3dUiState);
  readonly #settings = inject(SettingsService);
  readonly #site = inject(SiteService);
  protected readonly minWidth = FLOAT_WIDTH_PX;
  protected readonly minHeight = FLOAT_MIN_HEIGHT_PX;
  protected readonly area = signal<Area>({ left: 0, top: 0, width: 0, height: 0 });
  readonly #drag = signal<FloatPos | null>(null);
  private readonly win = viewChild<ElementRef<HTMLElement>>('win');
  #resizeTimer: ReturnType<typeof setTimeout> | null = null;

  /** 窓を出す: 切り離していて、モデルを選んでいて、サイトを開いている(機能設計 §64.2)。値は選んでいる行(題に使う)。 */
  protected readonly shown = computed(() => {
    const row = this.scene.selected();
    return this.#settings.settings().panels.model3d.dock === 'float' && row !== null && this.#site.openHandle() !== null ? row : null;
  });
  /** 覚えた幅(伸縮した後の値)。 */
  protected readonly width = computed(() => this.#settings.settings().panels.model3d.width);
  protected readonly pos = computed<FloatPos>(() => {
    const d = this.#drag();
    if (d !== null) return d;
    const s = this.#settings.settings().panels.model3d;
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
    // ふちでの伸縮(ブラウザの resize)で変わった幅を、落ち着いてから 1 回だけ保存する(高さは覚えない)。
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
      if (width !== this.width()) void this.#settings.patch({ panels: { model3d: { width } } });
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
      if (end !== null && (end.x !== start.x || end.y !== start.y)) void this.#settings.patch({ panels: { model3d: { x: Math.round(end.x), y: Math.round(end.y) } } });
    };
    head.addEventListener('pointermove', move);
    head.addEventListener('pointerup', up);
    head.addEventListener('pointercancel', up);
  }

  protected dock(): void {
    void this.#settings.patch({ panels: { model3d: { dock: 'embed' } } });
  }
}
