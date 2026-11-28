// 描画の操作パネル(詳細設計 §69.9、機能設計 §69.7)。3D 表示の左上に重ねて、描画の間だけ出す。
// 題・案内・向き(水平 / 垂直)・高さ・計測値・頂点の一覧・知らせの行・ボタン(多角形を閉じる・描き直す・キャンセル・保存)を並べる。
// 状態は Model3dDrawService の signal を読むだけで、操作はサービスへ渡す。パネルの中のキーは 3D 表示へ渡さない(入力欄の Backspace など)。
import { ChangeDetectionStrategy, Component, computed, inject } from '@angular/core';
import { I18nService } from '../../services/i18n.service.ts';
import { Model3dDrawService } from '../../services/model3d-draw.service.ts';
import type { DrawOrientation } from '../../view/model3d/draw-geometry.ts';

@Component({
  selector: 'sv-model3d-draw-panel',
  changeDetection: ChangeDetectionStrategy.OnPush,
  template: `
    @if (draw.state(); as s) {
      <div class="draw-panel" data-testid="model3d-draw-panel" role="dialog" [attr.aria-label]="title()" (pointerdown)="$event.stopPropagation()" (keydown)="$event.stopPropagation()" (contextmenu)="$event.preventDefault()">
        <div class="head">
          <span class="title" data-testid="model3d-draw-title">{{ title() }}</span>
          <button type="button" class="close" data-testid="model3d-draw-close-panel" [title]="i18n.t('model3dDraw.closePanel')" [attr.aria-label]="i18n.t('model3dDraw.closePanel')" (click)="draw.cancel()">×</button>
        </div>
        <p class="guide" data-testid="model3d-draw-guide">{{ guide() }}</p>
        <div class="row">
          <span class="label">{{ i18n.t('model3dDraw.orientation') }}</span>
          <div class="seg" role="group">
            @for (o of orientations; track o) {
              <button type="button" class="btn btn-sm" [attr.data-testid]="'model3d-draw-' + o" [class.on]="s.orientation === o" [attr.aria-pressed]="s.orientation === o" [disabled]="draw.phase() !== 'empty'" [title]="i18n.t('model3dDraw.orientationTitle.' + o)" (click)="draw.setOrientation(o)">{{ i18n.t('model3dDraw.' + o) }}</button>
            }
          </div>
        </div>
        <label class="row">
          <span class="label">{{ i18n.t(s.orientation === 'vertical' ? 'model3dDraw.heightVertical' : 'model3dDraw.height') }}</span>
          <input type="number" class="height" data-testid="model3d-draw-height" min="0.01" max="100" step="0.01" [value]="s.height" (change)="setHeight($event)" />
        </label>
        <div class="measures" data-testid="model3d-draw-measures">
          @if (draw.measures(); as m) {
            @if (s.closed) {
              <span>{{ i18n.t('model3dDraw.measure.perimeter', { value: m.perimeter.toFixed(3) }) }}</span>
              <span>{{ i18n.t('model3dDraw.measure.area', { value: m.area.toFixed(3) }) }}</span>
              <span>{{ i18n.t('model3dDraw.measure.volume', { value: m.volume.toFixed(3) }) }}</span>
            } @else {
              <span>{{ i18n.t('model3dDraw.measure.length', { value: m.length.toFixed(3) }) }}</span>
            }
          }
        </div>
        @if (draw.vertices().length > 0) {
          <div class="vertices">
            <div class="vhead"><span>#</span><span>x</span><span>y</span><span>z</span><span></span></div>
            @for (v of draw.vertices(); track v.index) {
              <div class="vrow" data-testid="model3d-draw-vertex-row" [class.selected]="s.selected === v.index">
                <span>{{ v.index }}</span><span>{{ v.x.toFixed(3) }}</span><span>{{ v.y.toFixed(3) }}</span><span>{{ v.z.toFixed(3) }}</span>
                <button type="button" class="del" data-testid="model3d-draw-vertex-delete" [title]="i18n.t('model3dDraw.vertexDelete')" [attr.aria-label]="i18n.t('model3dDraw.vertexDelete')" [disabled]="!canDelete()" (click)="draw.removeVertex(v.index)">×</button>
              </div>
            }
          </div>
        }
        @if (draw.reject(); as r) {
          <div class="reject" data-testid="model3d-draw-reject" role="status">{{ i18n.t('model3dDraw.reject.' + r) }}</div>
        }
        <div class="actions">
          @if (s.shape === 'polygon' && !s.closed) {
            <button type="button" class="btn btn-sm" data-testid="model3d-draw-close" [disabled]="s.points.length < 3" (click)="draw.close()">{{ i18n.t('model3dDraw.close') }}</button>
          }
          <button type="button" class="btn btn-sm" data-testid="model3d-draw-clear" [disabled]="draw.phase() === 'empty'" (click)="draw.clear()">{{ i18n.t('model3dDraw.clear') }}</button>
          <span class="spacer"></span>
          <button type="button" class="btn btn-sm" data-testid="model3d-draw-cancel" (click)="draw.cancel()">{{ i18n.t('model3dDraw.cancel') }}</button>
          <button type="button" class="btn btn-sm btn-primary" data-testid="model3d-draw-save" [disabled]="!s.closed || draw.saving()" (click)="draw.save()">{{ i18n.t('model3dDraw.save.button') }}</button>
        </div>
      </div>
    }
  `,
  styles: `
    :host { position: absolute; top: 48px; left: 48px; z-index: 3; pointer-events: none; }
    .draw-panel { pointer-events: auto; display: flex; flex-direction: column; gap: 8px; width: 300px; max-height: calc(100vh - 200px); overflow-y: auto; padding: 10px 12px; font-size: 12px; color: var(--app-fg); background: var(--panel-bg); border: 1px solid var(--border); border-radius: 6px; box-shadow: 0 8px 24px var(--shadow); }
    .head { display: flex; align-items: center; gap: 8px; }
    .title { flex: 1; font-size: 13px; font-weight: 600; }
    .close { width: 22px; height: 22px; padding: 0; font-size: 16px; line-height: 1; color: var(--muted); background: none; border: none; border-radius: 4px; cursor: pointer; }
    .close:hover { color: var(--app-fg); background: var(--hover-bg); }
    .guide { margin: 0; font-size: 11px; color: var(--muted); }
    .row { display: flex; align-items: center; gap: 8px; }
    .label { flex: 0 0 96px; color: var(--muted); }
    .seg { display: flex; }
    .seg .btn:first-child { border-top-right-radius: 0; border-bottom-right-radius: 0; }
    .seg .btn:last-child { margin-left: -1px; border-top-left-radius: 0; border-bottom-left-radius: 0; }
    .seg .btn.on { color: var(--on-emphasis); background: var(--accent); border-color: var(--accent); }
    .height { width: 100px; padding: 4px 6px; font-size: 12px; text-align: right; color: var(--app-fg); background: var(--app-bg); border: 1px solid var(--border); border-radius: 4px; }
    .measures { display: flex; flex-wrap: wrap; gap: 4px 12px; color: var(--muted); }
    .vertices { display: flex; flex-direction: column; max-height: 180px; overflow-y: auto; border: 1px solid var(--border); border-radius: 4px; font-variant-numeric: tabular-nums; }
    .vhead, .vrow { display: grid; grid-template-columns: 24px 1fr 1fr 1fr 22px; gap: 4px; align-items: center; padding: 2px 6px; }
    .vhead { color: var(--muted); border-bottom: 1px solid var(--border); }
    .vrow span:not(:first-child) { text-align: right; }
    .vrow.selected { background: var(--active-bg); }
    .del { width: 20px; height: 20px; padding: 0; color: var(--muted); background: none; border: none; border-radius: 4px; cursor: pointer; }
    .del:hover:not(:disabled) { color: #d1242f; background: var(--hover-bg); }
    .del:disabled { opacity: 0.35; cursor: default; }
    .reject { padding: 4px 6px; color: #d1242f; background: color-mix(in srgb, #d1242f 10%, transparent); border-radius: 4px; }
    .actions { display: flex; align-items: center; gap: 6px; }
    .spacer { flex: 1; }
  `,
})
export class DrawPanel {
  protected readonly i18n = inject(I18nService);
  protected readonly draw = inject(Model3dDrawService);
  protected readonly orientations: readonly DrawOrientation[] = ['horizontal', 'vertical'];

  protected readonly title = computed(() => {
    const s = this.draw.state();
    if (s === null) return '';
    if (s.editId !== null) return this.i18n.t('model3dDraw.titleEdit');
    return this.i18n.t(s.shape === 'rect' ? 'model3dDraw.titleRect' : 'model3dDraw.titlePolygon');
  });

  protected readonly guide = computed(() => {
    const s = this.draw.state();
    const phase = this.draw.phase();
    if (s === null || phase === null) return '';
    if (phase === 'ready') return this.i18n.t('model3dDraw.guide.ready');
    return this.i18n.t(s.shape === 'rect' ? 'model3dDraw.guide.rect' : 'model3dDraw.guide.polygon');
  });

  /** 頂点を消せる(閉じた多角形で 4 個以上)。 */
  protected readonly canDelete = computed(() => {
    const s = this.draw.state();
    return s !== null && s.shape === 'polygon' && s.closed && s.points.length > 3;
  });

  protected setHeight(e: Event): void {
    const el = e.target as HTMLInputElement;
    const v = Number(el.value);
    if (el.value.trim() === '' || !this.draw.setHeight(v)) el.value = `${this.draw.state()?.height ?? ''}`;
  }
}
