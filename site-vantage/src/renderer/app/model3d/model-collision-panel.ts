// 「3D モデル」の区画の操作パネルの下の「干渉チェック」の枠(機能設計 §61.4、詳細設計 §61.8)。移植元は mmview2 `carryin-route/model-collision-panel.ts` の操作と文言。
// 状態はすべて ModelCollisionService が持ち、この部品は描くだけ。数値の欄は打った都度サービスへ渡し、欄の文字は書き換えない(mmview2 と同じ)。
import { ChangeDetectionStrategy, Component, computed, inject } from '@angular/core';
import { collisionSummaryLines } from '../../model-collision/collision-summary.ts';
import { I18nService } from '../../services/i18n.service.ts';
import { ModelCollisionService } from '../../services/model-collision.service.ts';

@Component({
  selector: 'sv-model-collision-panel',
  changeDetection: ChangeDetectionStrategy.OnPush,
  template: `
    @let state = svc.state();
    @let cond = svc.conditions();
    <div class="op-block collision-block" data-testid="model-collision" [attr.data-state]="state">
      <div class="block-title">{{ i18n.t('model3d.collision.title') }}</div>
      <div class="btn-row">
        @if (state === 'running') {
          <button type="button" class="btn" data-testid="model-collision-cancel" (click)="svc.cancel()">{{ i18n.t('model3d.collision.cancel') }}</button>
        } @else {
          <button type="button" class="btn run-btn" data-testid="model-collision-run" [attr.aria-disabled]="svc.blocked() !== null || null" (click)="run()">▶ {{ i18n.t('model3d.collision.run') }}</button>
          @if (state === 'done') {
            <button type="button" class="btn" data-testid="model-collision-clear" (click)="svc.clear()">{{ i18n.t('model3d.collision.clear') }}</button>
          }
        }
      </div>
      @if (state !== 'running' && svc.blocked(); as b) {
        <p class="note warn" data-testid="model-collision-blocked">{{ i18n.t('model3d.collision.blocked.' + b) }}</p>
      }
      @if (state === 'running' && svc.progress(); as p) {
        <div class="progress" data-testid="model-collision-progress">
          <span class="note">{{ p.stage === 'hierarchy' ? i18n.t('model3d.collision.stageHierarchy') : i18n.t('model3d.collision.stagePoints', { points: p.points.toLocaleString('en-US') }) }}</span>
          <div class="bar"><div class="fill" [style.width.%]="p.total > 0 ? Math.min(100, (100 * p.done) / p.total) : 0"></div></div>
        </div>
      }
      @if (state === 'failed' && svc.failure(); as f) {
        <p class="result hit" data-testid="model-collision-failure">{{ i18n.t('model3d.collision.failed.' + f) }}</p>
      }
      @if (svc.result(); as r) {
        <p class="result" data-testid="model-collision-result" [class.hit]="r.hits > 0" [attr.data-hits]="r.hits" [attr.data-drawn]="svc.drawn()">
          {{ r.hits > 0 ? i18n.t('model3d.collision.hit', { count: r.hits.toLocaleString('en-US') }) : i18n.t('model3d.collision.clearResult') }}
        </p>
        @for (line of summary(); track $index) {
          <p class="note" data-testid="model-collision-summary">{{ line }}</p>
        }
        <label class="check"><input type="checkbox" data-testid="model-collision-show-points" [checked]="svc.showPoints()" (change)="svc.setShowPoints($any($event.target).checked)" /><span>{{ i18n.t('model3d.collision.showPoints') }}</span></label>
        <label class="check"><input type="checkbox" data-testid="model-collision-hide-model" [checked]="svc.hideModel()" (change)="svc.setHideModel($any($event.target).checked)" /><span>{{ i18n.t('model3d.collision.hideModel') }}</span></label>
      }
      <label class="num-field">
        <span>{{ i18n.t('model3d.collision.groundMargin') }}</span>
        <input type="number" step="0.01" min="0" data-testid="model-collision-ground" [value]="initial.groundMargin" [disabled]="state === 'running'" (input)="svc.setGroundMargin($any($event.target).value)" />
      </label>
      <label class="num-field">
        <span>{{ i18n.t('model3d.collision.boxMargin') }}</span>
        <input type="number" step="0.01" data-testid="model-collision-margin" [value]="initial.boxMargin" [disabled]="state === 'running'" (input)="svc.setBoxMargin($any($event.target).value)" />
      </label>
      <label class="check">
        <input type="checkbox" data-testid="model-collision-exclude-bottom" [checked]="cond.excludeBottom" [disabled]="state === 'running'" (change)="svc.setExcludeBottom($any($event.target).checked)" />
        <span>{{ i18n.t('model3d.collision.excludeBottom') }}</span>
      </label>
    </div>
  `,
  styles: `
    :host { display: block; padding: 0 6px 6px; background: var(--panel-bg); }
    /* 操作パネルの .op-block と同じ地・余白・文字(mmview2 の .op-block.collision-block) */
    .op-block { display: flex; flex-direction: column; gap: 4px; padding: 5px; font-size: 13px; color: var(--muted); border-radius: 6px; background: var(--surface); }
    .block-title { font-size: 12px; font-weight: 600; color: var(--app-fg); }
    .btn-row { display: flex; gap: 4px; }
    .btn { flex: 1; display: inline-flex; align-items: center; justify-content: center; gap: 4px; padding: 3px 6px; font-size: 13px; color: var(--app-fg); background: var(--surface); border: 1px solid var(--border); border-radius: 4px; cursor: pointer; }
    .btn:hover:not([aria-disabled='true']) { border-color: var(--accent); }
    .btn[aria-disabled='true'] { opacity: 0.4; cursor: default; }
    .run-btn:not([aria-disabled='true']) { color: #fff; background: var(--accent-emphasis); border-color: var(--accent-emphasis); }
    .result { margin: 0; color: var(--app-fg); }
    .result.hit { color: #d1242f; font-weight: 600; }
    .note { margin: 0; font-size: 12px; }
    .note.warn { color: #9a6700; }
    .progress { display: flex; flex-direction: column; gap: 3px; }
    .bar { height: 6px; border-radius: 3px; background: var(--border); overflow: hidden; }
    .fill { height: 100%; background: var(--accent); }
    .num-field { display: flex; align-items: center; justify-content: space-between; gap: 6px; }
    .num-field input { width: 80px; box-sizing: border-box; padding: 2px 4px; font-size: 13px; color: var(--app-fg); background: var(--surface); border: 1px solid var(--border); border-radius: 4px; }
    .check { display: flex; align-items: center; gap: 6px; color: var(--app-fg); }
  `,
})
export class ModelCollisionPanel {
  protected readonly i18n = inject(I18nService);
  protected readonly svc = inject(ModelCollisionService);
  protected readonly Math = Math;
  /** 欄の初めの値(以後は欄の文字を書き換えない)。 */
  protected readonly initial = this.svc.conditions();
  protected readonly summary = computed(() => {
    this.i18n.language();
    const r = this.svc.result();
    return r === null ? [] : collisionSummaryLines(r, (k, p) => this.i18n.t(k, p));
  });

  protected run(): void {
    if (this.svc.blocked() !== null) return;
    void this.svc.run();
  }
}
