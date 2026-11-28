// 見比べの画面(機能設計 §16.8.5、詳細設計 §17.5.6)。中央パネルに重ねて出し、閉じると 3D 表示へ戻す(3D 表示の状態は保つ)。
// パノラマの選択(前・次・選択欄)、並べる/重ねる、割合、写真(mesh:pano-image)と描画、指摘の枠(番号付き、文はツールチップ)。
// カメラは左ドラッグで見回し、ホイールで視野を 30〜110° で変え、パノラマを替えても向きを保つ。Escape で閉じる。
import { ChangeDetectionStrategy, Component, ElementRef, afterNextRender, computed, effect, inject, input, signal, untracked, viewChild, type OnDestroy } from '@angular/core';
import type { ResultError } from '../../../shared/result.ts';
import { BridgeService } from '../../services/bridge.service.ts';
import { I18nService } from '../../services/i18n.service.ts';
import { MeshService } from '../../services/mesh.service.ts';
import { MeshCompareView, type CompareMode } from '../../view/mesh/mesh-compare-view.ts';
import type { MeshController } from '../../view/mesh/mesh-controller.ts';
import { meshErrorText } from './mesh-section.ts';

interface BoxFrame {
  readonly n: number;
  readonly text: string;
  readonly x0: number;
  readonly y0: number;
  readonly w: number;
  readonly h: number;
}

@Component({
  selector: 'sv-mesh-compare',
  changeDetection: ChangeDetectionStrategy.OnPush,
  host: { '(document:keydown.escape)': 'escape()' },
  template: `
    <div class="bar" data-testid="mesh-compare">
      <button type="button" class="btn btn-sm" data-testid="mesh-compare-prev" [disabled]="index() <= 0" (click)="step(-1)">{{ i18n.t('mesh.compare.prev') }}</button>
      <select data-testid="mesh-compare-select" (change)="select(+$any($event.target).value)">
        @for (p of panoramas(); track p.imageId; let i = $index) {
          <option [value]="p.imageId" [selected]="p.imageId === svc.comparing()">
            {{ p.uses.membrane.state === 'skipped' ? i18n.t('mesh.compare.skipped', { index: i + 1, reason: i18n.t('mesh.reason.' + p.uses.membrane.reason) }) : i + 1 }}
          </option>
        }
      </select>
      <span data-testid="mesh-compare-index">{{ i18n.t('mesh.compare.index', { index: index() + 1, count: panoramas().length }) }}</span>
      <button type="button" class="btn btn-sm" data-testid="mesh-compare-next" [disabled]="index() >= panoramas().length - 1" (click)="step(1)">{{ i18n.t('mesh.compare.next') }}</button>
      <div class="seg">
        <button type="button" class="seg-btn" data-testid="mesh-compare-side" [class.on]="mode() === 'side'" (click)="setMode('side')">{{ i18n.t('mesh.compare.side') }}</button>
        <button type="button" class="seg-btn" data-testid="mesh-compare-overlay" [class.on]="mode() === 'overlay'" (click)="setMode('overlay')">{{ i18n.t('mesh.compare.overlay') }}</button>
      </div>
      @if (mode() === 'overlay') {
        <label>
          {{ i18n.t('mesh.compare.ratio') }}
          <input type="range" min="0" max="100" step="1" data-testid="mesh-compare-ratio" [value]="ratio()" (input)="setRatio(+$any($event.target).value)" />
        </label>
      }
      <span class="grow"></span>
      <button type="button" class="btn btn-sm" data-testid="mesh-compare-back" (click)="svc.closeCompare()">{{ i18n.t('mesh.compare.back') }}</button>
    </div>
    <div class="stage" #stage>
      <canvas #canvas data-testid="mesh-compare-canvas" (pointerdown)="down($event)" (pointermove)="move($event)" (pointerup)="up($event)" (wheel)="wheel($event)"></canvas>
      @if (loading()) {
        <div class="note" data-testid="mesh-compare-loading">{{ i18n.t('mesh.compare.loading') }}</div>
      }
      @if (photoError(); as e) {
        <div class="note bad" data-testid="mesh-compare-photo-failed">{{ i18n.t('mesh.compare.photoFailed', { reason: e }) }}</div>
      }
      @for (b of frames(); track b.n) {
        <div class="frame" [style.left.px]="b.x0" [style.top.px]="b.y0" [style.width.px]="b.w" [style.height.px]="b.h" [attr.title]="b.text" data-testid="mesh-compare-frame">
          <span class="num">{{ b.n }}</span>
        </div>
      }
    </div>
  `,
  styles: `
    :host { position: absolute; inset: 0; display: flex; flex-direction: column; background: var(--app-bg); z-index: 20; }
    .bar { flex: none; display: flex; align-items: center; gap: 6px; padding: 4px 8px; font-size: 12px; border-bottom: 1px solid var(--border); background: var(--surface); }
    .grow { flex: 1; }
    .seg { display: inline-flex; border: 1px solid var(--control-border); border-radius: 4px; overflow: hidden; }
    .seg-btn { padding: 3px 10px; color: var(--app-fg); background: var(--app-bg); border: none; cursor: pointer; }
    .seg-btn.on { color: var(--on-emphasis); background: var(--accent); }
    select { padding: 2px 6px; color: var(--app-fg); background: var(--app-bg); border: 1px solid var(--control-border); border-radius: 4px; }
    .stage { position: relative; flex: 1; min-height: 0; overflow: hidden; }
    canvas { display: block; width: 100%; height: 100%; cursor: grab; }
    .note { position: absolute; left: 8px; top: 8px; padding: 4px 8px; font-size: 12px; background: var(--surface); border: 1px solid var(--border); border-radius: 4px; }
    .note.bad { color: var(--state-danger-text); }
    .frame { position: absolute; border: 2px solid #e0201b; pointer-events: auto; }
    .num { position: absolute; left: -2px; top: -18px; padding: 0 4px; font-size: 11px; color: #fff; background: #e0201b; }
  `,
})
export class MeshCompare implements OnDestroy {
  protected readonly i18n = inject(I18nService);
  protected readonly svc = inject(MeshService);
  readonly #api = inject(BridgeService).api;
  /** 3D 表示のメッシュの層(描画に同じジオメトリを使う)。 */
  readonly controller = input.required<MeshController>();
  private readonly canvas = viewChild.required<ElementRef<HTMLCanvasElement>>('canvas');
  #view: MeshCompareView | null = null;
  #drag: { x: number; y: number } | null = null;
  #resize: ResizeObserver | null = null;
  #loadToken = 0;
  protected readonly mode = signal<CompareMode>('side');
  protected readonly ratio = signal(50);
  protected readonly loading = signal(false);
  protected readonly photoError = signal<string | null>(null);
  protected readonly frames = signal<readonly BoxFrame[]>([]);
  protected readonly panoramas = computed(() => this.svc.result()?.panoramas ?? []);
  protected readonly index = computed(() => this.panoramas().findIndex((p) => p.imageId === this.svc.comparing()));

  constructor() {
    afterNextRender(() => {
      const canvas = this.canvas().nativeElement;
      this.#view = new MeshCompareView(canvas, this.controller().layer);
      this.#resize = new ResizeObserver(() => {
        this.#view?.resize();
        this.#updateFrames();
      });
      this.#resize.observe(canvas);
      void this.#load(this.svc.comparing());
    });
    effect(() => {
      const id = this.svc.comparing();
      this.svc.deleted();
      this.svc.markVisible();
      untracked(() => {
        if (this.#view !== null) void this.#load(id);
      });
    });
  }

  async #load(imageId: number | null): Promise<void> {
    const r = this.svc.result();
    const view = this.#view;
    if (r === null || imageId === null || view === null) return;
    const pano = r.panoramas.find((p) => p.imageId === imageId);
    if (pano === undefined) return;
    const token = ++this.#loadToken;
    this.loading.set(true);
    this.photoError.set(null);
    await view.setPanorama(pano.position, null);
    const jpeg = await this.#api.meshPanoImage(r.workId, imageId);
    if (token !== this.#loadToken) return;
    this.loading.set(false);
    if (!jpeg.ok) {
      this.photoError.set(meshErrorText(jpeg.error as ResultError, (k, p) => this.i18n.t(k, p ?? {})));
    } else {
      await view.setPanorama(pano.position, jpeg.value);
    }
    this.#updateFrames();
  }

  #updateFrames(): void {
    const r = this.svc.result();
    const view = this.#view;
    const id = this.svc.comparing();
    if (r === null || view === null || id === null) return;
    const out: BoxFrame[] = [];
    r.pointedItems
      .filter((p) => p.imageId === id)
      .forEach((p, i) => {
        const rect = view.projectBox(p.face, p.box);
        if (rect !== null) out.push({ n: i + 1, text: p.text, x0: rect.x0, y0: rect.y0, w: rect.x1 - rect.x0, h: rect.y1 - rect.y0 });
      });
    this.frames.set(out);
  }

  protected step(d: number): void {
    const list = this.panoramas();
    const next = list[this.index() + d];
    if (next !== undefined) this.svc.openCompare(next.imageId);
  }

  protected select(imageId: number): void {
    this.svc.openCompare(imageId);
  }

  protected setMode(m: CompareMode): void {
    this.mode.set(m);
    if (this.#view !== null) {
      this.#view.mode = m;
      this.#view.render();
      this.#updateFrames();
    }
  }

  protected setRatio(v: number): void {
    this.ratio.set(v);
    if (this.#view !== null) {
      this.#view.ratio = v / 100;
      this.#view.render();
    }
  }

  protected down(e: PointerEvent): void {
    if (e.button !== 0) return;
    this.#drag = { x: e.clientX, y: e.clientY };
    (e.target as Element).setPointerCapture(e.pointerId);
  }

  protected move(e: PointerEvent): void {
    const d = this.#drag;
    if (d === null || this.#view === null) return;
    const k = (this.#view.camera.fov * Math.PI) / 180 / Math.max(1, this.canvas().nativeElement.clientHeight);
    this.#view.look((e.clientX - d.x) * k, (e.clientY - d.y) * k);
    this.#drag = { x: e.clientX, y: e.clientY };
    this.#updateFrames();
  }

  protected up(e: PointerEvent): void {
    this.#drag = null;
    (e.target as Element).releasePointerCapture?.(e.pointerId);
  }

  protected wheel(e: WheelEvent): void {
    e.preventDefault();
    this.#view?.zoom(Math.sign(e.deltaY) * 5);
    this.#updateFrames();
  }

  protected escape(): void {
    if (this.svc.selected().size > 0) this.svc.clearSelection();
    else this.svc.closeCompare();
  }

  ngOnDestroy(): void {
    this.#resize?.disconnect();
    this.#view?.dispose();
    this.#view = null;
  }
}
