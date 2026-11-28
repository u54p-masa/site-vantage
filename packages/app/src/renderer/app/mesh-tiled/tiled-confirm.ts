// タイル化メッシュの見積もりの確認(機能設計 §18.8.3)。計画(mesh-tiled:plan の戻り)の範囲(種類・階・大きさと、計画で送ったデータセットの名前)・タイルの数と分け方・流すタイル・飛ばすタイルと見込み・段階の予定・
// 並行の数と減らした理由・時間とディスクの見積もり・途中の結果を捨てる旨を出し、「始める」で実行を作る。ディスクが足りなければ始めるを押せない。
import { ChangeDetectionStrategy, Component, computed, inject } from '@angular/core';
import type { MeshTiledPlanned } from '../../../shared/mesh-tiled-api.ts';
import { I18nService } from '../../services/i18n.service.ts';
import { MeshTiledService } from '../../services/mesh-tiled.service.ts';

const GB = 1e9;

/** 見積もりの確認の数(純関数)。 */
export function confirmFigures(p: MeshTiledPlanned): { count: number; run: number; skipped: number; fewPoints: number; hours: number; minutes: number; need: number; free: number; short: number } {
  const run = p.tiles.filter((t) => t.state === 'wait').length;
  const skipped = p.tiles.filter((t) => t.state === 'skipped').length;
  const fewPoints = p.tiles.filter((t) => t.state === 'wait' && t.fewPoints === true).length;
  const total = Math.max(0, Math.round(p.estimate.seconds / 60));
  const need = p.estimate.disk.reduce((n, d) => n + d.need, 0);
  const free = p.estimate.disk.reduce((n, d) => n + d.free, 0);
  const short = p.estimate.disk.reduce((n, d) => n + Math.max(0, d.need - d.free), 0);
  return { count: p.tiles.length, run, skipped, fewPoints, hours: Math.floor(total / 60), minutes: total % 60, need, free, short };
}

@Component({
  selector: 'sv-mesh-tiled-confirm',
  changeDetection: ChangeDetectionStrategy.OnPush,
  template: `
    @if (svc.planned(); as p) {
      @if (svc.phase() === 'confirm' || svc.phase() === 'starting') {
        <div class="modal-backdrop" (pointerdown)="svc.cancelPlan()"></div>
        <div class="modal" role="dialog" aria-modal="true" data-testid="mesh-tiled-confirm">
          <h2 class="modal-title">{{ i18n.t('meshTiled.confirm.title') }}</h2>
          @if (f(); as v) {
            <dl class="rows">
              <dt>{{ i18n.t('meshTiled.confirm.range') }}</dt>
              <dd>
                {{
                  p.range.kind === 'floor'
                    ? i18n.t('meshTiled.confirm.rangeFloor', { name: p.range.floorName ?? p.range.floorId ?? '', x: p.range.size[0].toFixed(1), y: p.range.size[1].toFixed(1), z: p.range.size[2].toFixed(1) })
                    : i18n.t('meshTiled.confirm.rangeBox', { x: p.range.size[0].toFixed(1), y: p.range.size[1].toFixed(1), z: p.range.size[2].toFixed(1) })
                }}<span data-testid="mesh-tiled-confirm-datasets">{{ i18n.t('meshTiled.confirm.rangeDatasets', { names: svc.planDatasets().join('、') }) }}</span>
              </dd>
              <dt>{{ i18n.t('meshTiled.confirm.tiles') }}</dt>
              <dd data-testid="mesh-tiled-confirm-tiles">{{ i18n.t('meshTiled.confirm.tilesValue', { cols: p.grid.cols, rows: p.grid.rows, count: v.count, size: p.grid.tileSize, overlap: p.grid.overlap }) }}</dd>
              <dt>{{ i18n.t('meshTiled.confirm.run') }}</dt>
              <dd data-testid="mesh-tiled-confirm-run">{{ v.run }}</dd>
              <dt>{{ i18n.t('meshTiled.confirm.skipped') }}</dt>
              <dd>{{ i18n.t('meshTiled.confirm.skippedValue', { count: v.skipped }) }}</dd>
              <dt>{{ i18n.t('meshTiled.confirm.fewPoints') }}</dt>
              <dd>{{ i18n.t('meshTiled.confirm.fewPointsValue', { count: v.fewPoints }) }}</dd>
              <dt>{{ i18n.t('meshTiled.confirm.plan') }}</dt>
              <dd>
                @for (s of p.plan; track s.stage) {
                  <span [class.skip]="s.state === 'skip'">{{ i18n.t('mesh.stage.' + s.stage) }}</span>
                }
              </dd>
              <dt>{{ i18n.t('meshTiled.confirm.concurrency') }}</dt>
              <dd data-testid="mesh-tiled-confirm-n">
                {{ p.concurrency.n }}
                @if (p.concurrency.reduced; as r) {
                  ({{ i18n.t('meshTiled.confirm.reduced.' + r) }})
                }
              </dd>
              <dt>{{ i18n.t('meshTiled.confirm.time') }}</dt>
              <dd>{{ i18n.t('meshTiled.confirm.timeValue', { h: v.hours, m: v.minutes }) }}</dd>
              <dt>{{ i18n.t('meshTiled.confirm.disk') }}</dt>
              <dd>
                {{ i18n.t('meshTiled.confirm.diskValue', { need: gb(v.need), free: gb(v.free) }) }}
                @if (v.short > 0) {
                  <span class="bad" data-testid="mesh-tiled-confirm-short">{{ i18n.t('meshTiled.confirm.diskShort', { short: gb(v.short) }) }}</span>
                }
              </dd>
            </dl>
            @if (svc.workSummary(); as w) {
              <div class="bad-box" data-testid="mesh-tiled-confirm-discard">{{ i18n.t('meshTiled.confirm.discardWork', { done: w.counts.done }) }}</div>
            }
            <div class="btn-row">
              <button type="button" class="btn" (click)="svc.cancelPlan()">{{ i18n.t('meshTiled.confirm.cancel') }}</button>
              <button type="button" class="btn btn-primary" data-testid="mesh-tiled-confirm-start" [disabled]="v.short > 0 || svc.phase() !== 'confirm'" (click)="svc.start()">
                {{ i18n.t('meshTiled.confirm.start') }}
              </button>
            </div>
          }
        </div>
      }
    }
  `,
  styles: `
    .rows { display: grid; grid-template-columns: 9em 1fr; gap: 4px 12px; margin: 0 0 8px; font-size: 13px; }
    dt { color: var(--muted); }
    dd { margin: 0; }
    .skip { color: var(--muted); }
    dd span + span::before { content: '・'; }
    .bad { margin-left: 6px; color: var(--state-danger-text); }
    .bad-box { margin: 6px 0; padding: 6px; color: var(--state-danger-text); border: 1px solid var(--state-danger-text); border-radius: 4px; font-size: 12px; }
  `,
})
export class TiledConfirm {
  protected readonly i18n = inject(I18nService);
  protected readonly svc = inject(MeshTiledService);
  protected readonly f = computed(() => {
    const p = this.svc.planned();
    return p === null ? null : confirmFigures(p);
  });
  protected gb = (bytes: number): string => (bytes / GB).toFixed(1);
}
