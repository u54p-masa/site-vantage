// メッシュ化の節の範囲の選択とタイル化の条件・途中の結果の帯(機能設計 §18.8.2、詳細設計 §19.5.1)。範囲の種類(クロップの箱・階の全体)と階の選択、
// 範囲の大きさと「タイルに分けます」、タイル化の条件 4 つ、閾値を超える範囲の「この範囲をメッシュ化」(計画を作り見積もりの確認を開く)を出す。
// 閾値を超えない範囲(クロップの箱・階の全体)は §16 の節の実行のまま(mesh-section.ts)。辞書の名前空間は meshTiled。
import { ChangeDetectionStrategy, Component, computed, inject, signal } from '@angular/core';
import { isMeshTiledReason, type MeshTiledConditions } from '../../../shared/mesh-tiled-api.ts';
import type { ResultError } from '../../../shared/result.ts';
import { I18nService } from '../../services/i18n.service.ts';
import { MeshTiledService } from '../../services/mesh-tiled.service.ts';

export type Translate = (key: string, params?: Readonly<Record<string, unknown>>) => string;

/** 失敗の文言(タイル化の理由のコードは meshTiled、他のメッシュ化の理由は mesh、無ければ種別)。 */
export function tiledErrorText(e: ResultError, t: Translate): string {
  if (e.kind === 'mesh' && e.reason !== undefined) return isMeshTiledReason(e.reason) ? t(`meshTiled.reason.${e.reason}`) : t(`mesh.reason.${e.reason}`);
  return t(`errors.${e.kind}`);
}

const THRESHOLDS = Array.from({ length: 41 }, (_, i) => 10 + i);
const TILE_SIZES = Array.from({ length: 16 }, (_, i) => 5 + i);
const OVERLAPS = [0.5, 1, 1.5, 2, 2.5, 3];
const CONCURRENCY: readonly ('auto' | number)[] = ['auto', ...Array.from({ length: 32 }, (_, i) => i + 1)];

@Component({
  selector: 'sv-mesh-tiled-range',
  changeDetection: ChangeDetectionStrategy.OnPush,
  template: `
    @if (svc.workSummary(); as w) {
      <div class="band" data-testid="mesh-tiled-work">
        <div>{{ w.state === 'done' ? i18n.t('meshTiled.work.done') : i18n.t('meshTiled.work.paused', { done: w.counts.done, total: total(w.counts) }) }}</div>
        @if (!w.resumable && w.reason !== undefined) {
          <div class="muted">{{ i18n.t('meshTiled.work.cannotResume', { reason: i18n.t('meshTiled.reason.' + w.reason) }) }}</div>
        }
        @if (svc.capacityWarning()) {
          <div class="warn" data-testid="mesh-tiled-capacity">{{ i18n.t('meshTiled.work.capacity', { gb: gb(w.bytes) }) }}</div>
        }
        <div class="btn-row left">
          <button type="button" class="btn btn-sm" data-testid="mesh-tiled-resume" [disabled]="!w.resumable || svc.running() || !svc.usable()" (click)="svc.resume()">{{ i18n.t('meshTiled.work.resume') }}</button>
          <button type="button" class="btn btn-sm" data-testid="mesh-tiled-open" [disabled]="svc.running() || svc.work() !== null" (click)="svc.openWork()">{{ i18n.t('meshTiled.work.open') }}</button>
          <button type="button" class="btn btn-sm" data-testid="mesh-tiled-discard" [disabled]="svc.running()" (click)="svc.discard()">{{ i18n.t('meshTiled.work.discard') }}</button>
        </div>
      </div>
    }
    <div class="field">
      <span class="name">{{ i18n.t('meshTiled.range.label') }}</span>
      <div class="seg" role="radiogroup">
        <button type="button" class="seg-btn" role="radio" data-testid="mesh-tiled-range-box" [class.on]="svc.rangeKind() === 'box'" [disabled]="svc.running()" (click)="svc.setRangeKind('box')">{{ i18n.t('meshTiled.range.box') }}</button>
        <button type="button" class="seg-btn" role="radio" data-testid="mesh-tiled-range-floor" [class.on]="svc.rangeKind() === 'floor'" [disabled]="svc.running()" (click)="svc.setRangeKind('floor')">{{ i18n.t('meshTiled.range.floor') }}</button>
      </div>
    </div>
    @if (svc.rangeKind() === 'floor') {
      <label class="field">
        <span class="name">{{ i18n.t('meshTiled.range.floorLabel') }}</span>
        @if (svc.floorChoices().length === 0) {
          <span class="muted" data-testid="mesh-tiled-no-floors">{{ i18n.t('meshTiled.range.noFloors') }}</span>
        } @else {
          <select data-testid="mesh-tiled-floor" [disabled]="svc.running()" (change)="svc.setFloor($any($event.target).value || null)">
            <option value="" [selected]="svc.floorId() === null">{{ i18n.t('meshTiled.range.floorPick') }}</option>
            @for (c of svc.floorChoices(); track $index) {
              <option [value]="c.floor.id ?? ''" [disabled]="c.geometry === null" [selected]="c.floor.id !== null && c.floor.id === svc.floorId()">
                {{ c.geometry === null ? i18n.t('meshTiled.range.floorUnusable', { name: floorName(c.floor) }) : floorName(c.floor) }}
              </option>
            }
          </select>
        }
      </label>
    }
    @if (svc.geometry(); as g) {
      <div class="field">
        <span class="name">{{ i18n.t('meshTiled.range.size') }}</span>
        <span data-testid="mesh-tiled-size">{{ i18n.t('meshTiled.range.sizeValue', { x: g.size[0].toFixed(1), y: g.size[1].toFixed(1), z: g.size[2].toFixed(1) }) }}</span>
      </div>
      @if (useTiled()) {
        @if (svc.gridPreview(); as p) {
          <div class="split" data-testid="mesh-tiled-split">{{ i18n.t('meshTiled.range.split', p) }}</div>
        }
      }
    }
    <details class="details" data-testid="mesh-tiled-conditions">
      <summary>{{ i18n.t('meshTiled.cond.title') }}</summary>
      <label class="field">
        <span class="name">{{ i18n.t('meshTiled.cond.threshold') }}</span>
        <select data-testid="mesh-tiled-threshold" [disabled]="svc.running()" (change)="set({ threshold: +$any($event.target).value })">
          @for (v of thresholds; track v) {
            <option [value]="v" [selected]="c().threshold === v">{{ i18n.t('meshTiled.cond.meter', { value: v }) }}</option>
          }
        </select>
      </label>
      <label class="field">
        <span class="name">{{ i18n.t('meshTiled.cond.tileSize') }}</span>
        <select data-testid="mesh-tiled-tile-size" [disabled]="svc.running()" (change)="set({ tileSize: +$any($event.target).value })">
          @for (v of tileSizes; track v) {
            <option [value]="v" [selected]="c().tileSize === v">{{ i18n.t('meshTiled.cond.meter', { value: v }) }}</option>
          }
        </select>
      </label>
      <label class="field">
        <span class="name">{{ i18n.t('meshTiled.cond.overlap') }}</span>
        <select data-testid="mesh-tiled-overlap" [disabled]="svc.running()" (change)="set({ overlap: +$any($event.target).value })">
          @for (v of overlaps; track v) {
            <option [value]="v" [selected]="c().overlap === v">{{ i18n.t('meshTiled.cond.meter', { value: v }) }}</option>
          }
        </select>
      </label>
      <label class="field">
        <span class="name">{{ i18n.t('meshTiled.cond.concurrency') }}</span>
        <select data-testid="mesh-tiled-concurrency" [disabled]="svc.running()" (change)="onConcurrency($event)">
          @for (v of concurrency; track v) {
            <option [value]="v" [selected]="c().concurrency === v">{{ v === 'auto' ? i18n.t('meshTiled.cond.auto') : v }}</option>
          }
        </select>
      </label>
      @if (invalid(); as f) {
        <div class="error" data-testid="mesh-tiled-invalid">{{ i18n.t('meshTiled.cond.invalid.' + f) }}</div>
      }
    </details>
    @if (useTiled() && !svc.running()) {
      <button type="button" class="btn btn-primary run" data-testid="mesh-tiled-run" [disabled]="!svc.canStart()" (click)="svc.plan()">{{ i18n.t('meshTiled.run') }}</button>
      @if (svc.startBlock(); as b) {
        @if (b !== 'running') {
          <div class="muted" data-testid="mesh-tiled-block">{{ i18n.t('meshTiled.block.' + b) }}</div>
        }
      }
    }
    @if (svc.phase() === 'planning') {
      <div class="progress" data-testid="mesh-tiled-planning">
        <div>{{ i18n.t('meshTiled.planning') }}</div>
        <button type="button" class="btn btn-sm" (click)="svc.cancelPlan()">{{ i18n.t('meshTiled.planCancel') }}</button>
      </div>
    }
    @if (svc.phase() === 'failed') {
      @if (svc.failure(); as f) {
        <div class="error-box" data-testid="mesh-tiled-failure">{{ i18n.t('meshTiled.failed', { reason: errorText(f) }) }}</div>
      }
    }
  `,
  styles: `
    :host { display: block; }
    .band { margin: 0 0 8px; padding: 6px; border: 1px solid var(--state-warning-text); border-radius: 4px; }
    .muted { margin: 2px 0; color: var(--muted); }
    .warn { margin: 2px 0; color: var(--state-warning-text); }
    .error { margin: 4px 0; color: var(--state-danger-text); }
    .error-box { margin: 6px 0; padding: 6px; color: var(--state-danger-text); border: 1px solid var(--state-danger-text); border-radius: 4px; }
    .field { display: flex; align-items: center; gap: 6px; margin-bottom: 6px; flex-wrap: wrap; }
    .name { flex: none; width: 110px; color: var(--muted); }
    select { flex: 1; min-width: 0; padding: 3px 6px; color: var(--app-fg); background: var(--app-bg); border: 1px solid var(--control-border); border-radius: 4px; }
    .seg { display: inline-flex; border: 1px solid var(--control-border); border-radius: 4px; overflow: hidden; }
    .seg-btn { padding: 3px 10px; color: var(--app-fg); background: var(--app-bg); border: none; cursor: pointer; }
    .seg-btn.on { color: var(--on-emphasis); background: var(--accent); }
    .split { margin: 2px 0 6px; padding: 3px 6px; background: var(--surface); border-radius: 4px; }
    .details { margin: 4px 0 8px; }
    .details summary { margin-bottom: 6px; font-weight: 600; cursor: pointer; }
    .btn-row.left { justify-content: flex-start; margin-top: 6px; gap: 4px; }
    .run { margin: 4px 0; }
    .progress { margin: 6px 0; }
  `,
})
export class TiledRange {
  protected readonly i18n = inject(I18nService);
  protected readonly svc = inject(MeshTiledService);
  protected readonly thresholds = THRESHOLDS;
  protected readonly tileSizes = TILE_SIZES;
  protected readonly overlaps = OVERLAPS;
  protected readonly concurrency = CONCURRENCY;
  protected readonly c = computed(() => this.svc.tiled());
  protected readonly invalid = signal<keyof MeshTiledConditions | null>(null);
  /** タイル化で流すか(閾値を超える範囲か、階を選んでいない階の全体。閾値以下は §16 の節の実行。詳細設計 §19.5.1)。 */
  readonly useTiled = computed(() => this.svc.useTiled());

  readonly #t: Translate = (key, params) => this.i18n.t(key, params ?? {});
  protected errorText = (e: ResultError): string => tiledErrorText(e, this.#t);
  protected total = (c: { wait: number; done: number; failed: number; skipped: number }): number => c.wait + c.done + c.failed + c.skipped;
  protected gb = (bytes: number): string => (bytes / 1024 ** 3).toFixed(1);
  protected floorName = (f: { name: string; building: string | null }): string => (f.building === null ? f.name : `${f.building} / ${f.name}`);

  protected set(patch: Partial<MeshTiledConditions>): void {
    const r = this.svc.setTiledConditions(patch);
    this.invalid.set(r === null || r === 'running' ? null : r);
  }

  protected onConcurrency(e: Event): void {
    const v = (e.target as HTMLSelectElement).value;
    this.set({ concurrency: v === 'auto' ? 'auto' : Number(v) });
  }
}
