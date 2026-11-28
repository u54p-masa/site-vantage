// 右パネルの「プレートの読み取り」の節(機能設計 §15.11.2・§15.11.8・§15.12、詳細設計 §16.11)。出すかどうかと操作の可否は PlateService.section(状態表)に従う。
// 文言の組み立て(状態の行・理由・進捗・結果の行)はこのファイルの純関数に置く。記録の区画は plate-list.ts と plate-detail.ts、グループの編集は plate-groups-dialog.ts。
import { ChangeDetectionStrategy, Component, computed, inject, signal } from '@angular/core';
import { isAiReason, type AiStatus } from '../../shared/ai-api.ts';
import { isPlateReason } from '../../shared/plate-api.ts';
import { groupDisplayName } from '../../shared/plate-group.ts';
import { labelColorHex } from '../ai/label-colors.ts';
import type { PlateRunOutcome, PlateRunProgress } from '../plates/plate-run.ts';
import { AiStatusService } from '../services/ai-status.service.ts';
import { I18nService } from '../services/i18n.service.ts';
import { PlateGroupsService } from '../services/plate-groups.service.ts';
import { PlateRecordsService } from '../services/plate-records.service.ts';
import { PlateService, type PlateSectionKind } from '../services/plate.service.ts';
import { SiteService } from '../services/site.service.ts';
import { statusLine, type Translate } from './ai-label-section.ts';
import { PlateDetail } from './plate-detail.ts';
import { PlateGroupsDialog } from './plate-groups-dialog.ts';
import { PlateList } from './plate-list.ts';

/** 理由のコードの文言: プレートの理由は plates.reason、AI の理由は aiLabel.reason、どちらでもなければ種別(errors)。 */
export function plateReasonText(reason: string | null | undefined, kind: string, t: Translate): string {
  if (reason != null && isPlateReason(reason)) return t(`plates.reason.${reason}`);
  if (reason != null && isAiReason(reason)) return t(`aiLabel.reason.${reason}`);
  return t(`errors.${kind}`);
}

/** 理由の列の文言(重なりは 1 つに)。 */
export const plateReasonsText = (reasons: readonly string[], t: Translate): string => [...new Set(reasons)].map((r) => plateReasonText(r, 'invalid', t)).join(' ');

/** 状態の行: AI のラベル付けの状態の行に OCR の部品の版と CPU で動くことを足す。 */
export function plateStatusLine(s: AiStatus, t: Translate): string {
  const ocr = s.plates.ocr.installed ? t('plates.statusOcr', { version: s.plates.ocr.version ?? '—' }) : t('plates.statusOcrNone');
  return `${statusLine(s, t)}・${ocr}`;
}

const skippedTotal = (skipped: Readonly<Record<string, number>>): number => Object.values(skipped).reduce((a, b) => a + b, 0);

/** 理由ごとの飛ばした数(理由の文言と数)。 */
export function plateSkippedText(skipped: Readonly<Record<string, number>>, t: Translate): string {
  return Object.entries(skipped)
    .filter(([, n]) => n > 0)
    .map(([reason, count]) => t('plates.result.skippedBy', { reason: plateReasonText(reason, 'invalid', t), count }))
    .join('・');
}

/** 進捗の段階の文言。探すの中はパノラマの番号を添える。 */
export function plateStageText(p: PlateRunProgress, t: Translate): string {
  if (p.stage === 'detect') return t('plates.stage.detect', { n: Math.min(p.panosTotal, p.panosDone + 1) });
  if (p.stage === 'read') return t('plates.stage.read', { n: Math.min(p.clustersTotal, p.clustersRead + 1), total: p.clustersTotal });
  return t(`plates.stage.${p.stage}`);
}

/** 結果の行。 */
export function plateOutcomeText(o: PlateRunOutcome, t: Translate): string {
  switch (o.kind) {
    case 'saved':
    case 'saveFailed': {
      const head =
        o.kind === 'saved'
          ? t('plates.result.saved', { new: o.committed.newRecords, merged: o.committed.mergedRecords, skipped: skippedTotal(o.counts.skipped), mismatch: o.counts.placeMismatch })
          : t('plates.result.saveFailed', { reason: plateReasonText(o.error.reason, o.error.kind, t) });
      return o.ending === 'early' ? `${head} ${t('plates.result.early')}` : head;
    }
    case 'failed':
      return t('plates.result.failed', { reason: plateReasonText(o.failure.reason, o.failure.kind, t) });
    case 'cancelled':
      return '';
  }
}

@Component({
  selector: 'sv-plate-section',
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [PlateList, PlateDetail, PlateGroupsDialog],
  template: `
    @if (kind() !== 'hidden') {
      <div class="panel-head">{{ i18n.t('plates.title') }}</div>
      <div class="body" data-testid="plate-section" [attr.data-state]="kind()">
        @if (site.selectedSite() === null) {
          <p class="muted" data-testid="plate-no-site">{{ i18n.t('plates.noSite') }}</p>
        }
        @if (status(); as s) {
          @if (kind() === 'unusable') {
            <div class="status muted" data-testid="plate-status">{{ line(s) }}</div>
            <div class="notice-box" data-testid="plate-unusable">{{ i18n.t('plates.unusable', { reasons: reasons(s.plates.reasons) }) }}</div>
            <button type="button" class="link" data-testid="plate-open-setup" (click)="aiStatus.openDialog()">{{ i18n.t('plates.openSetup') }}</button>
          } @else {
            <div class="status" data-testid="plate-status" [class.bad]="s.process.state === 'failed'">{{ line(s) }}</div>
            @if (s.models.length > 0) {
              <div class="muted" data-testid="plate-models">{{ models(s) }}</div>
            }
          }
        } @else if (kind() === 'unusable') {
          <div class="notice-box" data-testid="plate-unusable">{{ i18n.t('plates.unusable', { reasons: reasons(['notInstalled']) }) }}</div>
        }
        @if (kind() === 'unusable') {
          <!-- 読み取りの欄を出さない間のグループの編集の入口(機能設計 §21.11。2026-11-05 までは表示の設定にあった) -->
          <div class="field">
            <span class="name">{{ i18n.t('plates.settingsGroups') }}</span>
            <button type="button" class="btn btn-sm" data-testid="plate-edit-groups" (click)="groups.open()">{{ i18n.t('plates.editGroups') }}</button>
          </div>
        }
        @if (kind() === 'labelRunning') {
          <div class="muted" data-testid="plate-label-running">{{ i18n.t('plates.block.labelRunning') }}</div>
        }
        @if (kind() !== 'unusable') {
          <details class="details" data-testid="plate-read" open>
            <summary>{{ i18n.t('plates.read') }}</summary>
            <div class="field top">
              <span class="name">{{ i18n.t('plates.groups') }}</span>
              <div class="groups" data-testid="plate-groups">
                @for (g of svc.enabledGroups(); track g.id) {
                  <label class="check" data-testid="plate-group" [attr.data-group-id]="g.id">
                    <span class="swatch" [style.background]="color(g.color)"></span>
                    <input type="checkbox" [attr.data-testid]="'plate-group-' + g.id" [checked]="isSelected(g.id)" [disabled]="!editable() || (!isSelected(g.id) && svc.selectedGroups().length >= selectMax)" (change)="svc.setGroupSelected(g.id, $any($event.target).checked)" />
                    {{ groupName(g.name) }}
                  </label>
                } @empty {
                  <span class="muted" data-testid="plate-groups-empty">{{ i18n.t('plates.groupsEmpty') }}</span>
                }
              </div>
              <button type="button" class="btn btn-sm" data-testid="plate-edit-groups" (click)="groups.open()">{{ i18n.t('plates.editGroups') }}</button>
            </div>
            <div class="field top">
              <span class="name">{{ i18n.t('plates.target') }}</span>
              <div class="targets">
                <label class="check">
                  <input type="radio" name="plate-target" data-testid="plate-target-selected" [checked]="svc.targetMode() === 'selected'" [disabled]="!editable()" (change)="svc.setTargetMode('selected')" />
                  {{ i18n.t('plates.targetSelected', { count: selectedCount() }) }}
                </label>
                <label class="check">
                  <input type="radio" name="plate-target" data-testid="plate-target-all" [checked]="svc.targetMode() === 'all'" [disabled]="!editable()" (change)="svc.setTargetMode('all')" />
                  {{ i18n.t('plates.targetAll', { count: allCount() }) }}
                </label>
              </div>
            </div>
            <details class="details" data-testid="plate-details">
              <summary>{{ detailsSummary() }}</summary>
              <label class="field">
                <span class="name">{{ i18n.t('plates.radius') }}</span>
                <input type="number" class="num" min="3" max="15" step="1" data-testid="plate-radius" [value]="svc.conditions().radius" [disabled]="!editable()" (change)="onNumber('radius', $event)" />
                <span>{{ i18n.t('plates.unitM') }}</span>
              </label>
              <label class="field check">
                <input type="checkbox" data-testid="plate-fine" [checked]="svc.conditions().fine" [disabled]="!editable()" (change)="svc.setConditions({ fine: $any($event.target).checked })" />
                <span>{{ i18n.t('plates.fine') }}</span>
              </label>
              <label class="field">
                <span class="name">{{ i18n.t('plates.readCount') }}</span>
                <select data-testid="plate-read-count" [disabled]="!editable()" (change)="onNumber('readCount', $event)">
                  @for (n of readCounts; track n) {
                    <option [value]="n" [selected]="svc.conditions().readCount === n">{{ n }}</option>
                  }
                </select>
              </label>
              <label class="field">
                <span class="name">{{ i18n.t('plates.mergeDistance') }}</span>
                <input type="number" class="num" min="10" max="100" step="5" data-testid="plate-merge-distance" [value]="svc.conditions().mergeDistanceCm" [disabled]="!editable()" (change)="onNumber('mergeDistanceCm', $event)" />
                <span>{{ i18n.t('plates.unitCm') }}</span>
              </label>
              @if (rangeError(); as r) {
                <div class="error" [attr.data-testid]="'plate-range-' + r">{{ i18n.t('plates.range.' + r) }}</div>
              }
            </details>
            @if (state().run !== 'none') {
              <button type="button" class="btn btn-primary run" data-testid="plate-run" [disabled]="state().run === 'disabled'" (click)="svc.run()">{{ i18n.t('plates.run') }}</button>
              @if (svc.runBlock(); as b) {
                @if (b !== 'labelRunning') {
                  <div class="muted" data-testid="plate-run-block" [attr.data-reason]="b">{{ i18n.t('plates.block.' + b) }}</div>
                }
              }
            }
          </details>
          @if (svc.progress(); as p) {
            @if (kind() === 'running' || kind() === 'saving') {
              <div class="progress" data-testid="plate-progress" [attr.data-stage]="p.stage">
                <div data-testid="plate-progress-count">{{ i18n.t('plates.progress', { done: p.panosDone, total: p.panosTotal, skipped: skippedCount(p) }) }}</div>
                <div class="bar"><div class="fill" [style.width.%]="p.panosTotal === 0 ? 0 : (p.panosDone / p.panosTotal) * 100"></div></div>
                @if (p.clustersTotal > 0) {
                  <div data-testid="plate-progress-clusters">{{ i18n.t('plates.progressClusters', { done: p.clustersRead, total: p.clustersTotal }) }}</div>
                }
                <div data-testid="plate-stage">{{ kind() === 'saving' ? i18n.t('plates.saving') : stage(p) }}</div>
              </div>
            }
          }
          @if (state().cancel) {
            <div class="btn-row left">
              @if (svc.canFinishEarly()) {
                <button type="button" class="btn" data-testid="plate-finish-early" (click)="svc.finishEarly()">{{ i18n.t('plates.finishEarly') }}</button>
              }
              <button type="button" class="btn" data-testid="plate-cancel" [disabled]="svc.runState() === 'cancelling'" (click)="svc.cancel()">{{ i18n.t('plates.cancel') }}</button>
            </div>
          }
        }
        @if (svc.outcome(); as o) {
          <div class="result" data-testid="plate-result" [attr.data-kind]="o.kind" [class.error-box]="o.kind === 'failed' || o.kind === 'saveFailed'">
            <div>{{ outcome(o) }}</div>
            @if (o.kind !== 'cancelled' && skipped(o) !== '') {
              <div class="muted" data-testid="plate-result-skipped">{{ skipped(o) }}</div>
            }
            @if (o.kind === 'saved' && o.counts.readFailed > 0) {
              <div class="muted" data-testid="plate-result-read-failed">{{ i18n.t('plates.result.readFailed', { count: o.counts.readFailed }) }}</div>
            }
            @if (o.kind === 'saved' && o.committed.excludedHits > 0) {
              <div class="muted" data-testid="plate-result-excluded">{{ i18n.t('plates.result.excludedHits', { count: o.committed.excludedHits }) }}</div>
            }
            @if (o.kind === 'saved' && o.committed.sizeWarning) {
              <div class="muted" data-testid="plate-result-size-warning">{{ i18n.t('plates.result.sizeWarning') }}</div>
            }
            @if (o.kind === 'saveFailed') {
              <div class="btn-row left">
                <button type="button" class="btn btn-primary" data-testid="plate-retry-save" (click)="svc.retrySave()">{{ i18n.t('plates.retrySave') }}</button>
                <button type="button" class="btn" data-testid="plate-discard" (click)="svc.discardResult()">{{ i18n.t('plates.discard') }}</button>
              </div>
            }
          </div>
        }
        @if (state().records) {
          @if (records.selectedId() !== null) {
            <sv-plate-detail />
          } @else {
            <sv-plate-list />
          }
        }
      </div>
    }
    <sv-plate-groups-dialog />
  `,
  styles: `
    .body { padding: 8px; font-size: 12px; }
    .status { margin-bottom: 4px; }
    .status.bad { color: var(--state-danger-text); }
    .muted { margin: 2px 0 6px; color: var(--muted); }
    .error { margin: 0 0 6px; color: var(--state-danger-text); }
    .field { display: flex; align-items: center; gap: 6px; margin-bottom: 6px; flex-wrap: wrap; }
    .field.top { align-items: flex-start; }
    .name { flex: none; width: 82px; color: var(--muted); }
    select, .num { min-width: 0; padding: 3px 6px; color: var(--app-fg); background: var(--app-bg); border: 1px solid var(--control-border); border-radius: 4px; }
    select { flex: 1; }
    .num { width: 72px; }
    .groups, .targets { display: flex; flex-direction: column; gap: 4px; flex: 1; min-width: 0; }
    .check { display: inline-flex; align-items: center; gap: 4px; }
    .swatch { flex: none; width: 10px; height: 10px; border-radius: 2px; }
    .details { margin: 4px 0 8px; }
    .details summary { margin-bottom: 6px; font-weight: 600; cursor: pointer; }
    .run { margin: 4px 0 4px; }
    .progress { margin: 6px 0; }
    .bar { height: 8px; margin: 4px 0; background: var(--surface); border: 1px solid var(--border); border-radius: 4px; overflow: hidden; }
    .bar .fill { height: 100%; background: var(--accent); }
    .result { margin: 6px 0; }
    .error-box { padding: 6px; color: var(--state-danger-text); border: 1px solid var(--state-danger-text); border-radius: 4px; }
    .btn-row.left { justify-content: flex-start; gap: 6px; margin: 6px 0; }
    .link { padding: 0; color: var(--accent); background: none; border: none; cursor: pointer; text-decoration: underline; }
  `,
})
export class PlateSection {
  protected readonly i18n = inject(I18nService);
  protected readonly site = inject(SiteService);
  protected readonly svc = inject(PlateService);
  protected readonly records = inject(PlateRecordsService);
  protected readonly groups = inject(PlateGroupsService);
  protected readonly aiStatus = inject(AiStatusService);
  protected readonly readCounts = [1, 2, 3, 4];
  protected readonly selectMax = 8;
  protected readonly state = computed(() => this.svc.section());
  protected readonly kind = computed<PlateSectionKind>(() => this.state().kind);
  protected readonly status = computed(() => this.svc.status());
  protected readonly editable = computed(() => this.state().editable);
  protected readonly selectedCount = computed(() => this.svc.selectedTargetCount());
  protected readonly allCount = computed(() => this.svc.allTargetCount());
  protected readonly rangeError = signal<'radius' | 'readCount' | 'mergeDistanceCm' | null>(null);
  protected readonly detailsSummary = computed(() => {
    const c = this.svc.conditions();
    return this.i18n.t('plates.detailsSummary', { radius: c.radius, fine: this.i18n.t(c.fine ? 'plates.on' : 'plates.off'), readCount: c.readCount, merge: c.mergeDistanceCm });
  });

  readonly #t: Translate = (key, params) => this.i18n.t(key, params ?? {});

  protected line = (s: AiStatus): string => plateStatusLine(s, this.#t);
  protected reasons = (r: readonly string[]): string => plateReasonsText(r, this.#t);
  protected models = (s: AiStatus): string => s.models.map((m) => this.i18n.t('aiLabel.model', { id: m.id, license: m.licenseName })).join('・');
  protected outcome = (o: PlateRunOutcome): string => plateOutcomeText(o, this.#t);
  protected stage = (p: PlateRunProgress): string => plateStageText(p, this.#t);
  protected skipped = (o: PlateRunOutcome): string => ('counts' in o ? plateSkippedText(o.counts.skipped, this.#t) : '');
  protected skippedCount = (p: PlateRunProgress): number => skippedTotal(p.skipped);
  protected color = (index: number): string => labelColorHex(index);
  protected groupName = (name: Parameters<typeof groupDisplayName>[0]): string => groupDisplayName(name, this.i18n.language() === 'en' ? 'en' : 'ja');
  protected isSelected = (id: string): boolean => this.svc.selectedGroups().includes(id);

  protected onNumber(key: 'radius' | 'readCount' | 'mergeDistanceCm', e: Event): void {
    const value = Number((e.target as HTMLInputElement | HTMLSelectElement).value);
    const ok = this.svc.setConditions({ [key]: value });
    this.rangeError.set(ok ? null : key);
  }
}
