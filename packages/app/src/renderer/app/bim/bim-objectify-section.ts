// 「オブジェクト化」の区画(機能設計 §19.8.2・§19.8.7、詳細設計 §20.5)。範囲・ラベルの行・「残りをオブジェクト化」・進捗・結果の行を持つ。
// 出すかどうかと操作の可否は BimService の状態に従う(vitest の数えない対象)。条件は設定の「部材の当てはめ」の項で変える。
import { ChangeDetectionStrategy, Component, computed, inject } from '@angular/core';
import type { BimCommitted } from '../../../shared/bim-api.ts';
import type { ResultError } from '../../../shared/result.ts';
import { BimService, type BimResultRow } from '../../services/bim.service.ts';
import { CropService } from '../../services/crop.service.ts';
import { DollhouseService } from '../../services/dollhouse.service.ts';
import { I18nService } from '../../services/i18n.service.ts';
import { LabelService } from '../../services/label.service.ts';
import { ConfirmRequests } from '../confirm-dialog.ts';

export type Translate = (key: string, params?: Readonly<Record<string, unknown>>) => string;

/** 失敗の文言(bim の理由のコードがあればそれ、無ければ種別。busy は使っている機能、cloudUnreadable は §2.10 の種別を添える)。部材の当てはめの節と共用する。 */
export function bimErrorText(e: ResultError, t: Translate): string {
  if (e.kind === 'bim' && e.reason !== undefined) {
    const extra = e.owner !== undefined ? t(`bim.owner.${e.owner}`) : e.cause !== undefined ? t(`errors.${e.cause}`) : e.detail !== undefined ? `${Math.ceil(e.detail / 1024 ** 3)} GiB` : '';
    return t(`bim.reason.${e.reason}`, { extra });
  }
  return t(`errors.${e.kind}`);
}

/** 進捗の段の名前(オブジェクト化)。 */
const STAGE_KEYS: Readonly<Record<string, string>> = { read: 'bim.stage.read', remove: 'bim.stage.remove', cluster: 'bim.stage.cluster', mesh: 'bim.stage.mesh', save: 'bim.stage.save' };

/** 統計の数(無ければ 0)。 */
const num = (stats: Readonly<Record<string, unknown>>, key: string, inner?: string): number => {
  const v = stats[key];
  if (inner === undefined) return typeof v === 'number' ? v : 0;
  if (typeof v !== 'object' || v === null) return 0;
  const x = (v as Record<string, unknown>)[inner];
  return typeof x === 'number' ? x : 0;
};

@Component({
  selector: 'sv-bim-objectify-section',
  changeDetection: ChangeDetectionStrategy.OnPush,
  template: `
    <details class="details" data-testid="bim-objectify">
      <summary>{{ i18n.t('bim.object.area') }}</summary>
      <label class="field">
        <span class="name">{{ i18n.t('bim.range') }}</span>
        <select data-testid="bim-object-range" [disabled]="svc.running()" (change)="onRange($any($event.target).value)">
          <option value="" [selected]="svc.objectRangeKind() === null">{{ i18n.t('bim.rangeNone') }}</option>
          <option value="crop" [disabled]="crop.box() === null" [selected]="svc.objectRangeKind() === 'crop'">{{ i18n.t('bim.rangeCrop') }}</option>
          @for (f of floors(); track $index) {
            <option [value]="'floor:' + $index" [selected]="svc.objectRangeKind() === 'floor' && svc.objectFloorIndex() === $index">{{ i18n.t('bim.rangeFloor', { name: f.name || ($index + 1) }) }}</option>
          }
        </select>
      </label>
      <div class="muted" data-testid="bim-object-labels">{{ labelLine() }}</div>
      <button type="button" class="btn run" data-testid="bim-object-run" [disabled]="svc.objectRunBlock() !== null" (click)="run()">{{ i18n.t('bim.object.run') }}</button>
      @if (svc.objectRunBlock(); as b) {
        <div class="muted" data-testid="bim-object-run-block">{{ i18n.t('bim.object.block.' + b) }}</div>
      }
      <div class="muted">{{ i18n.t('bim.object.settingsHint') }}</div>
      @if (mine() && svc.running()) {
        <div class="progress" data-testid="bim-object-progress">
          @if (svc.progress(); as p) {
            <div>{{ stageText(p.stage) }}@if (p.total !== undefined) { {{ i18n.t('bim.object.clusters', { done: p.done, total: p.total }) }} }</div>
            <div class="bar"><div class="fill" [style.width.%]="p.overall * 100"></div></div>
          } @else {
            <div>{{ i18n.t('bim.stage.read') }}</div>
          }
          @if (svc.progress()?.stage !== 'save') {
            <button type="button" class="btn" data-testid="bim-object-cancel" [disabled]="svc.phase() === 'cancelling'" (click)="svc.cancel()">{{ i18n.t('bim.cancel') }}</button>
          }
        </div>
      }
      @if (svc.objectResult(); as r) {
        <div class="result" [class.error-box]="r.kind === 'failed' || r.kind === 'saveFailed'" data-testid="bim-object-result" [attr.data-kind]="r.kind">
          <div>{{ resultText(r) }}</div>
          @if (r.kind === 'failed' && r.retry) {
            <button type="button" class="btn" data-testid="bim-object-retry" (click)="svc.retry()">{{ i18n.t('bim.retry') }}</button>
          }
          @if (r.kind === 'saveFailed') {
            <button type="button" class="btn" data-testid="bim-object-retry-save" (click)="svc.retrySave()">{{ i18n.t('bim.retrySave') }}</button>
            <button type="button" class="btn" data-testid="bim-object-discard" (click)="svc.discardResult()">{{ i18n.t('bim.discard') }}</button>
          }
        </div>
      }
    </details>
  `,
  styles: `
    .details { margin: 4px 0 8px; }
    .details summary { margin-bottom: 6px; font-weight: 600; cursor: pointer; }
    .field { display: flex; align-items: center; gap: 6px; margin-bottom: 6px; flex-wrap: wrap; }
    .name { flex: none; width: 70px; color: var(--muted); }
    select { flex: 1; min-width: 0; padding: 3px 6px; color: var(--app-fg); background: var(--app-bg); border: 1px solid var(--control-border); border-radius: 4px; }
    .muted { margin: 2px 0; color: var(--muted); }
    .run { margin: 6px 0 2px; }
    .progress { margin: 6px 0; }
    .bar { height: 8px; margin: 4px 0; background: var(--surface); border: 1px solid var(--border); border-radius: 4px; overflow: hidden; }
    .bar .fill { height: 100%; background: var(--accent); }
    .result { margin: 6px 0; }
    .error-box { margin: 6px 0; padding: 6px; color: var(--state-danger-text); border: 1px solid var(--state-danger-text); border-radius: 4px; }
  `,
})
export class BimObjectifySection {
  protected readonly i18n = inject(I18nService);
  protected readonly svc = inject(BimService);
  protected readonly crop = inject(CropService);
  readonly #labels = inject(LabelService);
  readonly #dollhouse = inject(DollhouseService);
  readonly #confirm = inject(ConfirmRequests);
  protected readonly floors = computed(() => this.#dollhouse.floors() ?? []);
  /** この区画の実行(オブジェクト化・つなぐ・分ける)。 */
  protected readonly mine = computed(() => {
    const k = this.svc.runKind();
    return k === 'objects' || k === 'join' || k === 'split';
  });
  /** ラベルの行: 名前の候補に使うラベルの数と、版が合わずに使わないラベルの数。 */
  protected readonly labelLine = computed(() => {
    const items = this.#labels.items();
    if (items.length === 0) return this.i18n.t('bim.object.noLabels');
    const usable = items.filter((i) => i.row.readable && (i.state === 'ok' || i.state === 'loading')).length;
    return this.i18n.t('bim.object.labels', { usable, stale: items.length - usable });
  });

  protected stageText(stage: string): string {
    const k = this.svc.runKind();
    const name = this.i18n.t(STAGE_KEYS[stage] ?? 'bim.stage.read');
    return k === 'join' || k === 'split' ? this.i18n.t('bim.object.remeshing', { stage: name }) : name;
  }

  protected onRange(value: string): void {
    if (value === 'crop') this.svc.setObjectRange('crop');
    else if (value.startsWith('floor:')) this.svc.setObjectRange('floor', Number(value.slice(6)));
    else this.svc.setObjectRange(null);
  }

  protected async run(): Promise<void> {
    const confirmed = this.svc.confirmedObjectsInRange();
    if (confirmed > 0) {
      const ok = await this.#confirm.ask({ title: this.i18n.t('bim.object.run'), body: this.i18n.t('bim.object.replaceBody', { count: confirmed }), confirmLabel: this.i18n.t('bim.object.run') });
      if (!ok) return;
    }
    await this.svc.runObjects();
  }

  protected errorText(e: ResultError): string {
    return bimErrorText(e, (k, p) => this.i18n.t(k, p));
  }

  protected resultText(r: BimResultRow): string {
    switch (r.kind) {
      case 'committed':
        return committedText(r.committed, r.stats as Readonly<Record<string, unknown>>, (k, p) => this.i18n.t(k, p));
      case 'failed':
        return this.i18n.t('bim.object.failed', { reason: this.errorText(r.error) });
      case 'saveFailed':
        return this.i18n.t('bim.result.saveFailed', { reason: this.errorText(r.error) });
      default:
        return '';
    }
  }
}

/** 結果の行の文言(オブジェクト化は件数と統計、つなぐ・分けるは変えた数)。 */
export function committedText(c: BimCommitted, stats: Readonly<Record<string, unknown>>, t: Translate): string {
  if ('changed' in c) return t('bim.object.changed', { count: c.changed.length });
  const skipped = ['tooLarge', 'timeout', 'failed', 'empty'].map((k) => num(stats, 'skipped', k)).reduce((a, b) => a + b, 0);
  return t('bim.object.committed', {
    added: c.added,
    replaced: c.replaced,
    skipped: c.skipped,
    removed: Object.values((stats['removed'] as Record<string, number> | undefined) ?? {}).reduce((a, b) => a + (typeof b === 'number' ? b : 0), 0),
    discarded: num(stats, 'discarded', 'clusters'),
    discardedPoints: num(stats, 'discarded', 'points'),
    skippedClusters: skipped,
  });
}
