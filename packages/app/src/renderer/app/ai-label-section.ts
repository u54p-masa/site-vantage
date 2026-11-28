// 右パネルの「AI のラベル付け」の節(機能設計 §14.5.2・§14.5.6・§21.11、詳細設計 §15.10・§22.9)。末尾に推論の部品の画面の入口を節の状態によらず置く。出すかどうかと操作の可否は AiLabelService.section(状態表)に従う。
// 文言の組み立て(状態の行・進捗・結果の行)はこのファイルの純関数に置く。一覧は ai-label-list.ts。
import { ChangeDetectionStrategy, Component, computed, inject, signal } from '@angular/core';
import { AI_LIMITS, type AiReason, type AiStatus } from '../../shared/ai-api.ts';
import type { AiRunOutcome, AiRunProgress } from '../ai/ai-run.ts';
import { AiLabelService, type AiSectionKind } from '../services/ai-label.service.ts';
import { AiStatusService } from '../services/ai-status.service.ts';
import { I18nService } from '../services/i18n.service.ts';
import { SiteService } from '../services/site.service.ts';
import { AiLabelList } from './ai-label-list.ts';

export type Translate = (key: string, params?: Readonly<Record<string, unknown>>) => string;

/** 理由のコードの列の文言(重なりは 1 つに)。 */
export function reasonsText(reasons: readonly AiReason[], t: Translate): string {
  return [...new Set(reasons)].map((r) => t(`aiLabel.reason.${r}`)).join(' ');
}

/** 状態の行(GPU の名前とメモリ・段・形・推論の部品の状態)。 */
export function statusLine(s: AiStatus, t: Translate): string {
  const parts: string[] = [];
  if (s.gpu !== null) parts.push(t('aiLabel.statusGpu', { name: s.gpu.name, memory: Math.round(s.gpu.totalMiB / 1024) }));
  if (s.tier !== null) parts.push(t('aiLabel.statusTier', { tier: s.tier }));
  if (s.form !== null) parts.push(t(`aiLabel.form.${s.form}`));
  parts.push(t(`aiLabel.process.${s.process.state}`));
  return parts.join('・');
}

/** 知らせの文言(SAM が遅い GPU など。機能設計 §14.5.2)。知らせが無ければ空の列。 */
export function noticeTexts(s: Pick<AiStatus, 'notices'>, t: Translate): string[] {
  return [...new Set(s.notices)].map((n) => t(`aiLabel.notice.${n}`));
}

/** 理由ごとの飛ばした枚数(理由の文言と枚数)。 */
export function skippedText(skipped: Readonly<Record<string, number>>, t: Translate): string {
  return Object.entries(skipped)
    .filter(([, n]) => n > 0)
    .map(([reason, count]) => t('aiLabel.result.skippedBy', { reason: t(`aiLabel.reason.${reason}`), count }))
    .join('・');
}

const skippedTotal = (skipped: Readonly<Record<string, number>>): number => Object.values(skipped).reduce((a, b) => a + b, 0);

/** 失敗の理由の文言(AI の理由のコードがあればそれ、無ければ種別)。 */
export const failureReasonText = (reason: AiReason | null | undefined, kind: string, t: Translate): string => (reason != null ? t(`aiLabel.reason.${reason}`) : t(`errors.${kind}`));

/** 結果の行。 */
export function outcomeText(o: AiRunOutcome, t: Translate): string {
  switch (o.kind) {
    case 'saved':
    case 'saveFailed': {
      const head = t('aiLabel.result.saved', { name: o.name, points: o.pointCount.toLocaleString('en-US'), used: o.used, skipped: skippedTotal(o.skipped) });
      return o.kind === 'saved' ? head : `${head} ${t('aiLabel.result.saveFailed', { reason: failureReasonText(o.error.reason as AiReason | undefined, o.error.kind, t) })}`;
    }
    case 'allSkipped':
      return t('aiLabel.result.allSkipped');
    case 'notFound':
      return t('aiLabel.result.notFound');
    case 'failed': {
      const text = t('aiLabel.result.failed', { reason: failureReasonText(o.failure.reason, o.failure.kind, t) });
      return o.failure.lowerTier === null ? text : `${text} ${t('aiLabel.result.lowerTier', { tier: o.failure.lowerTier })}`;
    }
    case 'cancelled':
      return '';
  }
}

/** 進捗の段階の文言。準備の段階は推論の部品の状態の段から。 */
export function stageText(p: AiRunProgress, status: AiStatus | null, t: Translate): string {
  if (p.stage === 'prepare') return t(`aiLabel.prepare.${status?.process.stage ?? 'default'}`);
  if (p.stage === 'merge' || p.stage === 'save') return t(`aiLabel.stage.${p.stage}`);
  return t(`aiLabel.stage.${p.stage}`, { n: Math.min(p.total, p.done + 1) });
}

const RATIOS = [0.1, 0.2, 0.3, 0.4, 0.5, 0.6, 0.7, 0.8, 0.9, 1];

@Component({
  selector: 'sv-ai-label-section',
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [AiLabelList],
  template: `
    @if (kind() !== 'hidden') {
      <div class="panel-head">{{ i18n.t('aiLabel.title') }}</div>
      <div class="body" data-testid="ai-label-section" [attr.data-state]="kind()">
        @if (site.selectedSite() === null) {
          <p class="muted" data-testid="ai-label-no-site">{{ i18n.t('aiLabel.noSite') }}</p>
        }
        @switch (kind()) {
          @case ('probing') {
            <div class="status" data-testid="ai-label-status">{{ i18n.t('aiLabel.probing') }}</div>
          }
          @case ('updating') {
            <div class="status" data-testid="ai-label-status">{{ i18n.t('aiLabel.updating') }}</div>
          }
          @case ('plateRunning') {
            <div class="status" data-testid="ai-label-status">{{ i18n.t('aiLabel.plateRunning') }}</div>
          }
          @case ('bimRunning') {
            <div class="status" data-testid="ai-label-status">{{ i18n.t('aiLabel.bimRunning') }}</div>
          }
          @case ('unusable') {
            @if (status(); as s) {
              <div class="status muted" data-testid="ai-label-status">{{ line(s) }}</div>
              <div class="notice-box" data-testid="ai-label-unusable">{{ i18n.t('aiLabel.unusable', { reasons: reasons(s.reasons) }) }}</div>
            }
            <button type="button" class="link" data-testid="ai-label-open-setup" (click)="aiStatus.openDialog()">{{ i18n.t('aiLabel.openSetup') }}</button>
          }
          @case ('listOnly') {}
          @default {
            @if (status(); as s) {
              <div class="status" data-testid="ai-label-status" [class.bad]="s.process.state === 'failed'">{{ line(s) }}</div>
              @if (s.models.length > 0) {
                <div class="muted" data-testid="ai-label-models">{{ models(s) }}</div>
              }
              @for (n of notices(s); track n) {
                <div class="muted" data-testid="ai-label-notice">{{ n }}</div>
              }
              @if (s.tierFallback.length > 0) {
                <div class="muted" data-testid="ai-label-fallback">{{ i18n.t('aiLabel.fallback', { reasons: reasons(s.tierFallback) }) }}</div>
              }
            }
          }
        }
        @if (controls()) {
          <div class="field">
            <span class="name">{{ i18n.t('aiLabel.method.label') }}</span>
            <div class="seg" role="radiogroup">
              @for (m of methods; track m) {
                <button type="button" class="seg-btn" role="radio" [attr.data-testid]="'ai-label-method-' + m" [class.on]="svc.method() === m" [attr.aria-checked]="svc.method() === m" [disabled]="!editable() || !hasMode(m)" (click)="svc.setMethod(m)">{{ i18n.t('aiLabel.method.' + m) }}</button>
              }
            </div>
          </div>
          @if (sentenceReason(); as r) {
            <div class="muted" data-testid="ai-label-sentence-unavailable">{{ i18n.t('aiLabel.sentenceUnavailable', { reason: r }) }}</div>
          }
          @if (svc.method() === 'word') {
            <input type="text" class="text" data-testid="ai-label-prompt" [maxLength]="limits.wordMax" [placeholder]="i18n.t('aiLabel.placeholder.word')" [value]="svc.prompt()" [disabled]="!editable()" (input)="svc.setPrompt($any($event.target).value)" />
          } @else {
            <textarea class="text" rows="3" data-testid="ai-label-prompt" [maxLength]="limits.sentenceMax" [placeholder]="i18n.t('aiLabel.placeholder.sentence')" [value]="svc.prompt()" [disabled]="!editable()" (input)="svc.setPrompt($any($event.target).value)"></textarea>
          }
          @if (svc.runBlock() === 'needEnglish') {
            <div class="error" data-testid="ai-label-need-english">{{ i18n.t('aiLabel.needEnglish') }}</div>
          } @else if (svc.runBlock() === 'tooLong') {
            <div class="error" data-testid="ai-label-too-long">{{ i18n.t('aiLabel.tooLong') }}</div>
          }
          <label class="field">
            <span class="name">{{ i18n.t('aiLabel.name') }}</span>
            <input type="text" class="text" data-testid="ai-label-name" [maxLength]="limits.labelNameMax" [value]="svc.name()" [disabled]="!editable()" (input)="svc.setName($any($event.target).value)" />
          </label>
          <div class="field top">
            <span class="name">{{ i18n.t('aiLabel.target') }}</span>
            <div class="targets">
              <label class="check">
                <input type="radio" name="ai-label-target" data-testid="ai-label-target-selected" [checked]="svc.targetMode() === 'selected'" [disabled]="!editable()" (change)="svc.setTargetMode('selected')" />
                {{ i18n.t('aiLabel.targetSelected', { count: selectedCount() }) }}
              </label>
              <label class="check">
                <input type="radio" name="ai-label-target" data-testid="ai-label-target-all" [checked]="svc.targetMode() === 'all'" [disabled]="!editable()" (change)="svc.setTargetMode('all')" />
                {{ i18n.t('aiLabel.targetAll', { count: svc.markers().length }) }}
              </label>
            </div>
            @if (svc.targetMode() === 'selected') {
              <button type="button" class="btn btn-sm" data-testid="ai-label-clear-selection" [disabled]="!editable() || selectedCount() === 0" (click)="svc.clearSelection()">{{ i18n.t('aiLabel.clearSelection') }}</button>
            }
          </div>
          <details class="details" data-testid="ai-label-details">
            <summary>{{ i18n.t('aiLabel.details') }}</summary>
            <label class="field">
              <span class="name">{{ i18n.t('aiLabel.radius') }}</span>
              <input type="number" class="num" min="5" max="30" step="1" data-testid="ai-label-radius" [value]="svc.conditions().radius" [disabled]="!editable()" (change)="onRadius($event)" />
              <span>{{ i18n.t('aiLabel.unitM') }}</span>
            </label>
            @if (rangeError() === 'radius') {
              <div class="error" data-testid="ai-label-radius-range">{{ i18n.t('aiLabel.range.radius') }}</div>
            }
            <label class="field">
              <span class="name">{{ i18n.t('aiLabel.ratio') }}</span>
              <select data-testid="ai-label-ratio" [disabled]="!editable()" (change)="svc.setConditions({ ratio: +$any($event.target).value })">
                @for (r of ratios; track r) {
                  <option [value]="r" [selected]="sameRatio(r)">{{ i18n.t('aiLabel.ratioValue', { percent: percent(r) }) }}</option>
                }
              </select>
            </label>
            <label class="field">
              <span class="name">{{ i18n.t('aiLabel.threshold') }}</span>
              <input type="number" class="num" min="0.1" max="0.9" step="0.05" data-testid="ai-label-threshold" [value]="svc.conditions().threshold" [disabled]="!editable()" (change)="onThreshold($event)" />
            </label>
            @if (rangeError() === 'threshold') {
              <div class="error" data-testid="ai-label-threshold-range">{{ i18n.t('aiLabel.range.threshold') }}</div>
            }
            <label class="field">
              <span class="name">{{ i18n.t('aiLabel.tier') }}</span>
              <select data-testid="ai-label-tier" [disabled]="!editable()" (change)="onTier($event)">
                <option value="auto" [selected]="svc.conditions().tier === 'auto'">{{ autoTierText() }}</option>
                @for (n of lowerTiers(); track n) {
                  <option [value]="n" [selected]="svc.conditions().tier === n">{{ i18n.t('aiLabel.tierValue', { tier: n }) }}</option>
                }
              </select>
            </label>
          </details>
          @if (state().run !== 'none') {
            <button type="button" class="btn btn-primary run" data-testid="ai-label-run" [disabled]="state().run === 'disabled'" (click)="svc.run()">{{ i18n.t('aiLabel.run') }}</button>
          }
          @if (svc.progress(); as p) {
            @if (kind() === 'preparing' || kind() === 'running' || kind() === 'saving') {
              <div class="progress" data-testid="ai-label-progress">
                <div data-testid="ai-label-progress-count">{{ i18n.t('aiLabel.progress', { done: p.done, total: p.total, skipped: skippedCount(p) }) }}</div>
                <div class="bar"><div class="fill" [style.width.%]="p.total === 0 ? 0 : (p.done / p.total) * 100"></div></div>
                <div data-testid="ai-label-stage">{{ stage(p) }}</div>
                @if (p.shrunk > 0) {
                  <div class="muted" data-testid="ai-label-shrunk">{{ i18n.t('aiLabel.shrunk', { count: p.shrunk }) }}</div>
                }
                @if (p.samPrompt !== null && p.samPrompt !== svc.prompt().trim()) {
                  <div class="muted" data-testid="ai-label-sam-prompt">{{ i18n.t('aiLabel.samPrompt', { prompt: p.samPrompt }) }}</div>
                }
              </div>
            }
          }
          @if (state().cancel) {
            <button type="button" class="btn" data-testid="ai-label-cancel" [disabled]="svc.runState() === 'cancelling'" (click)="svc.cancel()">{{ i18n.t('aiLabel.cancel') }}</button>
          }
          @if (state().list === 'toggleOnly') {
            <div class="muted">{{ i18n.t('aiLabel.listToggleOnly') }}</div>
          }
        }
        @if (svc.outcome(); as o) {
          <div class="result" data-testid="ai-label-result" [attr.data-kind]="o.kind" [class.error-box]="o.kind === 'failed' || o.kind === 'saveFailed'">
            <div>{{ outcome(o) }}</div>
            @if (o.kind !== 'cancelled' && o.kind !== 'failed' && skipped(o) !== '') {
              <div class="muted" data-testid="ai-label-result-skipped">{{ skipped(o) }}</div>
            }
            @if (shrunkOf(o) > 0) {
              <div class="muted" data-testid="ai-label-result-shrunk">{{ i18n.t('aiLabel.shrunk', { count: shrunkOf(o) }) }}</div>
            }
            @if (o.kind === 'saveFailed') {
              <div class="btn-row left">
                <button type="button" class="btn btn-primary" data-testid="ai-label-retry-save" (click)="svc.retrySave()">{{ i18n.t('aiLabel.retrySave') }}</button>
                <button type="button" class="btn" data-testid="ai-label-discard" (click)="svc.discardResult()">{{ i18n.t('aiLabel.discard') }}</button>
              </div>
            }
          </div>
        }
        @if (state().list !== 'none') {
          <sv-ai-label-list [toggleOnly]="state().list === 'toggleOnly'" />
        }
      </div>
    } @else {
      <div class="panel-head">{{ i18n.t('aiLabel.title') }}</div>
      <div class="body">
        <p class="muted" data-testid="ai-label-install-none">{{ i18n.t('aiLabel.install.none') }}</p>
      </div>
    }
    <!-- 推論の部品の画面の入口(機能設計 §14.5.7・§21.11)。節の状態によらず出す。画面は right-panel.ts が区画の外に置く。 -->
    <div class="body install">
      <div class="field">
        <span class="name">{{ i18n.t('aiLabel.install.open') }}</span>
        <button type="button" class="btn btn-sm" data-testid="inference-open" (click)="aiStatus.openDialog()">{{ i18n.t('aiLabel.install.openButton') }}</button>
      </div>
    </div>
  `,
  styles: `
    .body { padding: 8px; font-size: 12px; }
    .body.install { padding-top: 0; }
    .status { margin-bottom: 4px; }
    .status.bad { color: var(--state-danger-text); }
    .muted { margin: 2px 0 6px; color: var(--muted); }
    .error { margin: 0 0 6px; color: var(--state-danger-text); }
    .field { display: flex; align-items: center; gap: 6px; margin-bottom: 6px; flex-wrap: wrap; }
    .field.top { align-items: flex-start; }
    .name { flex: none; width: 82px; color: var(--muted); }
    .text { display: block; width: 100%; box-sizing: border-box; margin-bottom: 6px; padding: 4px 6px; color: var(--app-fg); background: var(--app-bg); border: 1px solid var(--control-border); border-radius: 4px; font: inherit; }
    .field .text { flex: 1; width: auto; min-width: 0; margin: 0; }
    select, .num { min-width: 0; padding: 3px 6px; color: var(--app-fg); background: var(--app-bg); border: 1px solid var(--control-border); border-radius: 4px; }
    select { flex: 1; }
    .num { width: 72px; }
    .seg { display: inline-flex; border: 1px solid var(--control-border); border-radius: 4px; overflow: hidden; }
    .seg-btn { padding: 3px 14px; color: var(--app-fg); background: var(--app-bg); border: none; cursor: pointer; }
    .seg-btn.on { color: var(--on-emphasis); background: var(--accent); }
    .seg-btn:disabled { opacity: 0.5; cursor: default; }
    .targets { display: flex; flex-direction: column; gap: 4px; flex: 1; min-width: 0; }
    .check { display: inline-flex; align-items: center; gap: 4px; }
    .details { margin: 4px 0 8px; }
    .details summary { margin-bottom: 6px; font-weight: 600; cursor: pointer; }
    .run { margin: 4px 0 8px; }
    .progress { margin: 6px 0; }
    .bar { height: 8px; margin: 4px 0; background: var(--surface); border: 1px solid var(--border); border-radius: 4px; overflow: hidden; }
    .bar .fill { height: 100%; background: var(--accent); }
    .result { margin: 6px 0; }
    .error-box { padding: 6px; color: var(--state-danger-text); border: 1px solid var(--state-danger-text); border-radius: 4px; }
    .btn-row.left { justify-content: flex-start; margin-top: 6px; }
    .link { padding: 0; color: var(--accent); background: none; border: none; cursor: pointer; text-decoration: underline; }
  `,
})
export class AiLabelSection {
  protected readonly i18n = inject(I18nService);
  protected readonly site = inject(SiteService);
  protected readonly svc = inject(AiLabelService);
  protected readonly aiStatus = inject(AiStatusService);
  protected readonly limits = AI_LIMITS;
  protected readonly methods = ['word', 'sentence'] as const;
  protected readonly ratios = RATIOS;
  protected readonly state = computed(() => this.svc.section());
  protected readonly kind = computed<AiSectionKind>(() => this.state().kind);
  protected readonly status = computed(() => this.svc.status());
  protected readonly editable = computed(() => this.state().editable);
  /** 指示・名前・対象・条件の欄を出す行(使える・調べ中・更新中と、実行の間)。 */
  protected readonly controls = computed(() => !['hidden', 'listOnly', 'unusable'].includes(this.kind()));
  protected readonly selectedCount = computed(() => (this.svc.targetMode() === 'selected' ? this.svc.targets().length : this.svc.selected().size));
  protected readonly rangeError = signal<'radius' | 'threshold' | null>(null);
  protected readonly sentenceReason = computed(() => {
    const s = this.status();
    if (s === null || s.modes.includes('sentence')) return null;
    const own = s.reasons.filter((r) => r === 'noTier');
    return own.length > 0 ? this.reasons(own) : null;
  });
  protected readonly lowerTiers = computed(() => {
    const s = this.status();
    if (s === null) return [];
    return s.tiers.filter((n) => s.autoTier === null || n < s.autoTier);
  });
  protected readonly autoTierText = computed(() => {
    const auto = this.status()?.autoTier ?? null;
    return auto === null ? this.i18n.t('aiLabel.tierAutoNone') : this.i18n.t('aiLabel.tierAuto', { tier: auto });
  });

  readonly #t: Translate = (key, params) => this.i18n.t(key, params ?? {});

  protected line = (s: AiStatus): string => statusLine(s, this.#t);
  protected notices = (s: AiStatus): string[] => noticeTexts(s, this.#t);
  protected reasons = (r: readonly AiReason[]): string => reasonsText(r, this.#t);
  protected models = (s: AiStatus): string => s.models.map((m) => this.i18n.t('aiLabel.model', { id: m.id, license: m.licenseName })).join('・');
  protected outcome = (o: AiRunOutcome): string => outcomeText(o, this.#t);
  protected stage = (p: AiRunProgress): string => stageText(p, this.status(), this.#t);
  protected skipped = (o: AiRunOutcome): string => ('skipped' in o ? skippedText(o.skipped, this.#t) : '');
  protected shrunkOf = (o: AiRunOutcome): number => ('shrunk' in o ? o.shrunk : 0);
  protected skippedCount = (p: AiRunProgress): number => skippedTotal(p.skipped);
  protected percent = (r: number): number => Math.round(r * 100);
  protected sameRatio = (r: number): boolean => Math.abs(this.svc.conditions().ratio - r) < 1e-9;
  protected hasMode = (m: 'word' | 'sentence'): boolean => (this.status()?.modes ?? []).includes(m);

  protected onRadius(e: Event): void {
    const input = e.target as HTMLInputElement;
    const ok = this.svc.setConditions({ radius: Number(input.value) });
    this.rangeError.set(ok ? null : 'radius');
  }

  protected onThreshold(e: Event): void {
    const input = e.target as HTMLInputElement;
    const ok = this.svc.setConditions({ threshold: Math.round(Number(input.value) * 100) / 100 });
    this.rangeError.set(ok ? null : 'threshold');
  }

  protected onTier(e: Event): void {
    const value = (e.target as HTMLSelectElement).value;
    this.svc.setConditions({ tier: value === 'auto' ? 'auto' : Number(value) });
  }
}
