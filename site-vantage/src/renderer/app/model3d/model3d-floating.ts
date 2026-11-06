// 3D モデルの操作パネルを切り離した浮いた窓(詳細設計 §64.5、機能設計 §64.5)。アプリの外枠に 1 つ置き、右パネルの区画の切り替えに依らず残る。
// 位置は中央パネル(sv-viewport)の左上からの px で、描くたびに中央パネルの中へ挟む。見出しのドラッグで動かし、離したときに 1 回だけ保存する。
import { ChangeDetectionStrategy, Component, DestroyRef, computed, inject, signal } from '@angular/core';
import { FLOAT_WIDTH_PX, clampFloat, dragFloat, floatMaxHeight, type FloatPos } from '../../model3d-dock/floating-layout.ts';
import { I18nService } from '../../services/i18n.service.ts';
import { Model3dSceneService } from '../../services/model3d-scene.service.ts';
import { SettingsService } from '../../services/settings.service.ts';
import { SiteService } from '../../services/site.service.ts';
import { Model3dIcon } from './model3d-icon.ts';
import { Model3dOpsHost } from './model3d-ops-host.ts';

interface Area {
  readonly left: number;
  readonly top: number;
  readonly width: number;
  readonly height: number;
}

@Component({
  selector: 'sv-model3d-floating',
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [Model3dOpsHost, Model3dIcon],
  template: `
    @if (shown()) {
      @let p = pos();
      @let a = area();
      <div
        class="float-win"
        data-testid="model3d-floating"
        role="dialog"
        [attr.aria-label]="i18n.t('model3d.dock.title')"
        [attr.data-x]="p.x"
        [attr.data-y]="p.y"
        [style.left.px]="a.left + p.x"
        [style.top.px]="a.top + p.y"
        [style.width.px]="width"
        [style.max-height.px]="maxHeight()"
        (pointerdown)="$event.stopPropagation()"
        (wheel)="$event.stopPropagation()"
      >
        <div class="float-head" data-testid="model3d-floating-head" (pointerdown)="startDrag($event)">
          <span class="float-title">{{ i18n.t('model3d.dock.title') }}</span>
          <button type="button" class="head-btn" data-testid="model3d-panel-dock" [title]="i18n.t('model3d.dock.dock')" [attr.aria-label]="i18n.t('model3d.dock.dock')" (pointerdown)="$event.stopPropagation()" (click)="dock()"><sv-m3d-icon name="dock" /></button>
        </div>
        <div class="float-body">
          <sv-model3d-ops-host [floating]="true" />
        </div>
      </div>
    }
  `,
  styles: `
    .float-win { position: fixed; z-index: 40; display: flex; flex-direction: column; box-sizing: border-box; background: var(--panel-bg); border: 1px solid var(--border); border-radius: 6px; box-shadow: 0 6px 20px rgb(0 0 0 / 28%); overflow: hidden; }
    .float-head { flex: none; display: flex; align-items: center; gap: 4px; height: 30px; box-sizing: border-box; padding: 0 4px 0 10px; font-size: 12px; font-weight: 600; color: var(--app-fg); background: var(--hover-bg); border-bottom: 1px solid var(--border); cursor: move; user-select: none; touch-action: none; }
    .float-title { flex: 1; min-width: 0; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
    .head-btn { flex: none; display: flex; align-items: center; justify-content: center; width: 24px; height: 22px; padding: 0; color: var(--muted); background: none; border: none; border-radius: 4px; cursor: pointer; }
    .head-btn:hover { color: var(--accent); background: var(--surface); }
    .head-btn sv-m3d-icon { width: 15px; height: 15px; }
    .float-body { flex: 1 1 auto; min-height: 0; overflow-y: auto; }
  `,
})
export class Model3dFloating {
  protected readonly i18n = inject(I18nService);
  readonly #settings = inject(SettingsService);
  readonly #scene = inject(Model3dSceneService);
  readonly #site = inject(SiteService);
  protected readonly width = FLOAT_WIDTH_PX;
  protected readonly area = signal<Area>({ left: 0, top: 0, width: 0, height: 0 });
  readonly #drag = signal<FloatPos | null>(null);

  /** 窓を出す: 切り離していて、モデルを選んでいて、サイトを開いている(機能設計 §64.2)。 */
  protected readonly shown = computed(() => this.#settings.settings().panels.model3d.dock === 'float' && this.#scene.selected() !== null && this.#site.openHandle() !== null);
  protected readonly pos = computed<FloatPos>(() => {
    const d = this.#drag();
    if (d !== null) return d;
    const s = this.#settings.settings().panels.model3d;
    return clampFloat({ x: s.x, y: s.y }, this.area());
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
    inject(DestroyRef).onDestroy(() => {
      clearTimeout(timer);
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
