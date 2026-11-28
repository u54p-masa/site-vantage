// 右パネルの「部材の当てはめ」の節(機能設計 §17.9.2・§17.9.7・§17.9.8・§17.11、詳細設計 §18.5)。出すかどうかと操作の可否は BimService の状態に従う。
// 状態の行・範囲とラベル・実行と進捗・結果の行・区画のメニュー(書き出し・削除)を持ち、部材の区画は一覧(bim-member-list.ts)と詳細(bim-member-detail.ts)。
// 文言の組み立てはこのファイルの純関数に置く(vitest の数えない対象)。
import { ChangeDetectionStrategy, Component, computed, effect, inject, untracked } from '@angular/core';
import { BIM_LABEL_KINDS, labelKindOfName } from '../../../shared/bim-api.ts';
import type { ResultError } from '../../../shared/result.ts';
import { AiStatusService } from '../../services/ai-status.service.ts';
import { BimService, type BimResultRow } from '../../services/bim.service.ts';
import { CropService } from '../../services/crop.service.ts';
import { DollhouseService } from '../../services/dollhouse.service.ts';
import { I18nService } from '../../services/i18n.service.ts';
import { LabelService } from '../../services/label.service.ts';
import { SiteService } from '../../services/site.service.ts';
import { ConfirmRequests } from '../confirm-dialog.ts';
import { BimMemberDetail } from './bim-member-detail.ts';
import { BimMemberList } from './bim-member-list.ts';
import { BimObjectDetail } from './bim-object-detail.ts';
import { BimObjectifySection, type Translate, bimErrorText, committedText } from './bim-objectify-section.ts';
import { BimSettings } from './bim-settings.ts';

export { bimErrorText, type Translate };

/** 進捗の段の名前。 */
const STAGE_KEYS = {
  read: 'bim.stage.read',
  segment: 'bim.stage.segment',
  fit: 'bim.stage.fit',
  evidence: 'bim.stage.fit',
  save: 'bim.stage.save',
  export: 'bim.stage.export',
  remove: 'bim.stage.remove',
  cluster: 'bim.stage.cluster',
  mesh: 'bim.stage.mesh',
} as const;

@Component({
  selector: 'sv-bim-section',
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [BimMemberList, BimMemberDetail, BimObjectDetail, BimObjectifySection, BimSettings],
  template: `
    <div class="panel-head">{{ i18n.t('bim.title') }}</div>
    <div class="body" data-testid="bim-section" [attr.data-phase]="svc.phase()">
      @if (site.selectedSite() === null) {
        <p class="muted" data-testid="bim-no-site">{{ i18n.t('bim.noSite') }}</p>
      } @else {
        @if (status(); as s) {
          @if (s.bim.reasons.includes('probing')) {
            <div class="status" data-testid="bim-status">{{ i18n.t('bim.probing') }}</div>
          } @else if (!s.bim.usable) {
            <div class="notice-box" data-testid="bim-unusable">{{ i18n.t('bim.unusable', { reasons: reasonsText() }) }}</div>
            <button type="button" class="link" data-testid="bim-open-setup" (click)="aiStatus.openDialog()">{{ i18n.t('bim.openSetup') }}</button>
          } @else if (s.running !== null && !svc.running()) {
            <div class="status" data-testid="bim-status">{{ i18n.t('bim.busy', { owner: i18n.t('bim.owner.' + s.running) }) }}</div>
          } @else {
            <div class="status" data-testid="bim-status">{{ i18n.t('bim.statusLine', { version: s.version ?? '—' }) }}</div>
          }
        }
        <details class="details" open data-testid="bim-fit">
          <summary>{{ i18n.t('bim.fitArea') }}</summary>
          <label class="field">
            <span class="name">{{ i18n.t('bim.range') }}</span>
            <select data-testid="bim-range" [disabled]="svc.running()" (change)="onRange($any($event.target).value)">
              <option value="" [selected]="svc.rangeKind() === null">{{ i18n.t('bim.rangeNone') }}</option>
              <option value="crop" [disabled]="crop.box() === null" [selected]="svc.rangeKind() === 'crop'">{{ i18n.t('bim.rangeCrop') }}</option>
              @for (f of floors(); track $index) {
                <option [value]="'floor:' + $index" [selected]="svc.rangeKind() === 'floor' && svc.floorIndex() === $index">{{ i18n.t('bim.rangeFloor', { name: f.name || ($index + 1) }) }}</option>
              }
            </select>
          </label>
          @if (crop.box() === null) {
            <div class="muted" data-testid="bim-range-no-crop">{{ i18n.t('bim.rangeNoCrop') }}</div>
          }
          @if (floors().length === 0) {
            <div class="muted" data-testid="bim-range-no-floor">{{ i18n.t('bim.rangeNoFloor') }}</div>
          }
          <div class="sub">{{ i18n.t('bim.labels') }}</div>
          @if (labelRows().length === 0) {
            <div class="muted" data-testid="bim-no-labels">{{ i18n.t('bim.noLabels') }}</div>
          }
          @for (r of labelRows(); track r.id) {
            <div class="label-row" data-testid="bim-label-row">
              <label class="check">
                <input type="checkbox" [checked]="r.use" [disabled]="!r.selectable || svc.running()" (change)="setLabel(r.id, { use: $any($event.target).checked })" />
                {{ r.name }}
              </label>
              <select [disabled]="!r.selectable || svc.running()" (change)="setLabel(r.id, { kind: +$any($event.target).value })">
                @for (k of labelKinds; track k; let i = $index) {
                  <option [value]="i + 1" [selected]="r.kind === i + 1">{{ i18n.t('bim.labelKind.' + k) }}</option>
                }
              </select>
              @if (!r.selectable) {
                <span class="muted">{{ i18n.t('bim.labelStale') }}</span>
              }
            </div>
          }
          <button type="button" class="btn run" data-testid="bim-run" [disabled]="svc.runBlock() !== null" (click)="run()">{{ i18n.t('bim.run') }}</button>
          @if (svc.runBlock(); as b) {
            <div class="muted" data-testid="bim-run-block">{{ i18n.t('bim.block.' + b) }}</div>
          }
        </details>
        <sv-bim-objectify-section />
        @if (svc.running() && svc.runKind() === 'fit') {
          <div class="progress" data-testid="bim-progress">
            @if (svc.progress(); as p) {
              <div>{{ i18n.t(stageKey(p.stage)) }}</div>
              <div class="bar"><div class="fill" [style.width.%]="p.overall * 100"></div></div>
              <div class="muted">{{ i18n.t('bim.progressLine', { percent: (p.overall * 100).toFixed(0), points: p.sentPoints.toLocaleString('en-US') }) }}</div>
            } @else {
              <div>{{ i18n.t('bim.stage.read') }}</div>
            }
            @if (svc.progress()?.stage !== 'save') {
              <button type="button" class="btn" data-testid="bim-cancel" [disabled]="svc.phase() === 'cancelling'" (click)="svc.cancel()">{{ i18n.t('bim.cancel') }}</button>
            }
          </div>
        }
        @if (svc.phase() === 'exporting') {
          <div class="progress" data-testid="bim-exporting">{{ i18n.t('bim.exporting') }}</div>
        }
        @if (svc.result(); as r) {
          <div class="result" [class.error-box]="r.kind === 'failed' || r.kind === 'saveFailed' || r.kind === 'exportFailed'" data-testid="bim-result" [attr.data-kind]="r.kind">
            <div>{{ resultText(r) }}</div>
            @if (r.kind === 'failed' && r.retry) {
              <button type="button" class="btn" data-testid="bim-retry" (click)="svc.retry()">{{ i18n.t('bim.retry') }}</button>
            }
            @if (r.kind === 'saveFailed') {
              <button type="button" class="btn" data-testid="bim-retry-save" (click)="svc.retrySave()">{{ i18n.t('bim.retrySave') }}</button>
              <button type="button" class="btn" data-testid="bim-discard" (click)="svc.discardResult()">{{ i18n.t('bim.discard') }}</button>
            }
          </div>
        }
        @if (svc.saveError(); as e) {
          <div class="error-box" data-testid="bim-save-error">
            {{ i18n.t('bim.saveFailed', { reason: errorText(e), count: svc.unsaved() }) }}
            <button type="button" class="btn" data-testid="bim-save-again" (click)="svc.saveAgain()">{{ i18n.t('bim.saveAgain') }}</button>
          </div>
        }
        @if (svc.exportBlocked() === 'unsaved') {
          <div class="error" data-testid="bim-export-unsaved">{{ i18n.t('bim.exportUnsaved') }}</div>
        }
        <div class="sub head-row">
          <span>{{ i18n.t('bim.members') }}</span>
          <details class="menu" data-testid="bim-menu">
            <summary>⋯</summary>
            <button type="button" class="link" data-testid="bim-export-ifc" [disabled]="svc.exportBlock() !== null" (click)="svc.export('ifc')">{{ i18n.t('bim.exportIfc') }}</button>
            <button type="button" class="link" data-testid="bim-export-glb" [disabled]="svc.exportBlock() !== null" (click)="svc.export('glb')">{{ i18n.t('bim.exportGlb') }}</button>
            <button type="button" class="link" data-testid="bim-delete-selected" [disabled]="svc.checked().size === 0" (click)="removeChecked()">{{ i18n.t('bim.deleteSelected') }}</button>
            <button type="button" class="link" data-testid="bim-delete-all" (click)="removeAll()">{{ i18n.t('bim.deleteAll') }}</button>
          </details>
        </div>
        @if (svc.record(); as rec) {
          @if (rec.state === 'unreadable') {
            <div class="error-box" data-testid="bim-unreadable">{{ i18n.t('bim.unreadable.' + rec.reason) }}</div>
          } @else if (svc.selectedMember() !== null) {
            <sv-bim-member-detail />
          } @else if (svc.selectedObject() !== null) {
            <sv-bim-object-detail />
          } @else {
            <sv-bim-member-list />
          }
        }
      }
    </div>
    <!-- 当てはめの設定(機能設計 §21.11。2026-11-05 までは表示の設定にあった) -->
    <sv-bim-settings />
  `,
  styles: `
    .body { padding: 8px; font-size: 12px; }
    .status { margin-bottom: 4px; }
    .muted { margin: 2px 0; color: var(--muted); }
    .error { margin: 4px 0; color: var(--state-danger-text); }
    .error-box { margin: 6px 0; padding: 6px; color: var(--state-danger-text); border: 1px solid var(--state-danger-text); border-radius: 4px; }
    .field { display: flex; align-items: center; gap: 6px; margin-bottom: 6px; flex-wrap: wrap; }
    .name { flex: none; width: 70px; color: var(--muted); }
    select { flex: 1; min-width: 0; padding: 3px 6px; color: var(--app-fg); background: var(--app-bg); border: 1px solid var(--control-border); border-radius: 4px; }
    .details { margin: 4px 0 8px; }
    .details summary { margin-bottom: 6px; font-weight: 600; cursor: pointer; }
    .sub { font-weight: 600; margin: 6px 0 2px; }
    .head-row { display: flex; justify-content: space-between; align-items: center; }
    .menu summary { cursor: pointer; list-style: none; }
    .menu[open] { position: relative; }
    .label-row { display: flex; align-items: center; gap: 6px; margin: 2px 0; }
    .check { display: inline-flex; align-items: center; gap: 4px; flex: 1; }
    .run { margin: 6px 0 2px; }
    .progress { margin: 6px 0; }
    .bar { height: 8px; margin: 4px 0; background: var(--surface); border: 1px solid var(--border); border-radius: 4px; overflow: hidden; }
    .bar .fill { height: 100%; background: var(--accent); }
    .result { margin: 6px 0; }
    .link { display: block; padding: 0; margin: 2px 0; color: var(--accent); background: none; border: none; cursor: pointer; text-decoration: underline; text-align: left; }
    .link:disabled { color: var(--muted); cursor: default; text-decoration: none; }
  `,
})
export class BimSection {
  protected readonly i18n = inject(I18nService);
  protected readonly svc = inject(BimService);
  protected readonly aiStatus = inject(AiStatusService);
  protected readonly site = inject(SiteService);
  protected readonly crop = inject(CropService);
  protected readonly labels = inject(LabelService);
  readonly #dollhouse = inject(DollhouseService);
  readonly #confirm = inject(ConfirmRequests);
  protected readonly labelKinds = BIM_LABEL_KINDS;
  protected readonly status = computed(() => this.aiStatus.status());
  protected readonly floors = computed(() => this.#dollhouse.floors() ?? []);
  protected readonly reasonsText = computed(() => (this.status()?.bim.reasons ?? []).map((r) => this.i18n.t(`bim.reason.${r}`, { extra: '' })).join('・'));
  /** ラベルの行(版の合わない・確かめられない・読めないラベルは選べない)。 */
  protected readonly labelRows = computed(() => {
    const choices = new Map(this.svc.labelChoices().map((c) => [c.labelId, c] as const));
    return this.labels.items().map((item) => {
      const selectable = item.row.readable && (item.state === 'ok' || item.state === 'loading');
      const c = choices.get(item.row.id);
      return { id: item.row.id, name: item.row.name, selectable, use: selectable && (c?.use ?? false), kind: c?.kind ?? labelKindOfName(item.row.name) ?? 1 };
    });
  });

  constructor() {
    // ラベルの一覧が変わったら選びを足す(名前が種類の名前のラベルは初めから使う。他は初め使わない)。選びはサイトを開いている間だけ覚える。
    effect(() => {
      const items = this.labels.items();
      untracked(() => {
        const known = new Map(this.svc.labelChoices().map((c) => [c.labelId, c] as const));
        const next = items.map((item) => known.get(item.row.id) ?? { labelId: item.row.id, use: labelKindOfName(item.row.name) !== null, kind: labelKindOfName(item.row.name) ?? 1 });
        this.svc.setLabelChoices(next);
      });
    });
  }

  protected stageKey(stage: keyof typeof STAGE_KEYS): string {
    return STAGE_KEYS[stage];
  }

  protected errorText(e: ResultError): string {
    return bimErrorText(e, (k, p) => this.i18n.t(k, p));
  }

  protected resultText(r: BimResultRow): string {
    switch (r.kind) {
      case 'committed':
        return 'changed' in r.committed ? committedText(r.committed, {}, (k, p) => this.i18n.t(k, p)) : this.i18n.t('bim.result.committed', { added: r.committed.added, replaced: r.committed.replaced, skipped: r.committed.skipped });
      case 'empty':
        return this.i18n.t('bim.result.empty');
      case 'failed':
        return this.i18n.t('bim.result.failed', { reason: this.errorText(r.error) });
      case 'saveFailed':
        return this.i18n.t('bim.result.saveFailed', { reason: this.errorText(r.error) });
      case 'exported':
        return r.skipped > 0 ? this.i18n.t('bim.result.exportedSkipped', { count: r.count, skipped: r.skipped }) : this.i18n.t('bim.result.exported', { count: r.count });
      case 'exportFailed':
        return this.i18n.t('bim.result.exportFailed', { reason: this.errorText(r.error) });
    }
  }

  protected onRange(value: string): void {
    if (value === 'crop') this.svc.setRange('crop');
    else if (value.startsWith('floor:')) this.svc.setRange('floor', Number(value.slice(6)));
    else this.svc.setRange(null);
  }

  protected setLabel(id: string, patch: { use?: boolean; kind?: number }): void {
    this.svc.setLabelChoices(this.svc.labelChoices().map((c) => (c.labelId === id ? { ...c, ...patch } : c)));
  }

  protected async run(): Promise<void> {
    await this.svc.run();
  }

  protected async removeChecked(): Promise<void> {
    const ids = [...this.svc.checked()];
    if (ids.length === 0) return;
    const ok = await this.#confirm.ask({ title: this.i18n.t('bim.confirm.deleteTitle'), body: this.i18n.t('bim.confirm.deleteBody', { count: ids.length }), confirmLabel: this.i18n.t('bim.confirm.delete') });
    if (ok) await this.svc.remove({ ids });
  }

  protected async removeAll(): Promise<void> {
    const ok = await this.#confirm.ask({ title: this.i18n.t('bim.confirm.deleteAllTitle'), body: this.i18n.t('bim.confirm.deleteAllBody', { count: this.svc.elements().length }), confirmLabel: this.i18n.t('bim.confirm.delete') });
    if (ok) await this.svc.remove({ all: true });
  }
}
