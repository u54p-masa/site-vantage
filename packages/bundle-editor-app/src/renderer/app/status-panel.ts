// 状態の欄(機能設計 §2.14・§2.26・§2.27)。読み込みの途中・警告・書き出しの行と、Node・ヘルパーが使えないときの知らせ。出すものが無ければ欄ごと出さない。
// bundle の要約と表示の状態は画面に出さず、読み取りの口(data-testid)としてだけ隠して置く。
import { ChangeDetectionStrategy, Component, computed, inject, output } from '@angular/core';
import { BundleSession } from '../services/bundle-session.service.ts';
import { CloudSettings } from '../services/cloud-settings.service.ts';
import { ErrorMessageService } from '../services/error-message.service.ts';
import { I18nService } from '../services/i18n.service.ts';
import { NavigationService } from '../services/navigation.service.ts';
import { ProjectStore } from '../services/project-store.service.ts';
import { entryLabel } from '../edit/export-form.ts';
import { ExportSession, nodeNoticeText } from '../services/export-session.service.ts';
import { HitCountService } from '../services/hit-count.service.ts';

@Component({
  selector: 'be-status-panel',
  changeDetection: ChangeDetectionStrategy.OnPush,
  host: { '[class.empty]': 'empty()' },
  template: `
    <div hidden>
      <span data-testid="status-bundle">{{ bundleText() }}</span>
      <span data-testid="status-view">{{ viewText() }}</span>
    </div>
    <table>
      <tr [hidden]="loadingText() === ''"><th>{{ i18n.t('status.loading') }}</th><td data-testid="status-loading">{{ loadingText() }}</td></tr>
      @if (gpuLowered(); as lowered) {
        <tr><th></th><td data-testid="status-gpu-lowered">{{ i18n.t('status.gpuLowered', { budget: lowered.toLocaleString() }) }}</td></tr>
      }
      @if (session.warnings().length > 0) {
        <tr>
          <th>{{ i18n.t('status.warnings') }}</th>
          <td><button class="link" data-testid="status-warnings" (click)="showWarnings.emit()">{{ i18n.t('status.warningCount', { count: session.warnings().length }) }}</button></td>
        </tr>
      }
      @if (exportRow(); as row) {
        <tr data-testid="status-export">
          <th>{{ i18n.t('export.rowTitle') }}</th>
          <td>
            <div>{{ row.text }}</div>
            @if (row.detail) {
              <div class="detail">{{ row.detail }}</div>
            }
            @if (nvdNote()) {
              <div class="detail" data-testid="export-nvd-note">{{ i18n.t('export.nvdNote') }}</div>
            }
            @if (row.progress !== null) {
              <progress [value]="row.progress" max="1"></progress>
            }
            @if (row.state === 'running') {
              <button data-testid="export-abort" (click)="exporter.abort()">{{ i18n.t('export.abort') }}</button>
            } @else if (row.state === 'aborting') {
              <button disabled>{{ i18n.t('export.aborting') }}</button>
            } @else if (row.state === 'done') {
              <button data-testid="export-open" (click)="exporter.openExported()">{{ i18n.t(openExportedKey()) }}</button>
            }
          </td>
        </tr>
      }
    </table>
    @if (nodeText(); as text) {
      <div class="notice" data-testid="node-notice">{{ text }}</div>
    }
    @if (countText(); as text) {
      <div class="notice" data-testid="count-notice">{{ text }}</div>
    }
    @if (projectText(); as text) {
      <div class="notice" data-testid="project-notice">{{ text }}</div>
    }
  `,
  styles: `
    :host { display: block; padding: 6px 10px; background: var(--panel); border-top: 1px solid var(--line); overflow: auto; }
    :host(.empty) { display: none; }
    table { border-collapse: collapse; width: 100%; }
    th { text-align: left; color: var(--muted); font-weight: normal; padding: 2px 10px 2px 0; white-space: nowrap; vertical-align: top; width: 1%; }
    td { padding: 2px 0; word-break: break-all; }
    .link { border: none; background: none; padding: 0; color: var(--warn); text-decoration: underline; }
    .notice { margin-top: 6px; color: var(--warn); }
    .detail { color: var(--muted); font-size: 12px; }
    progress { width: 100%; }
  `,
})
export class StatusPanel {
  protected readonly i18n = inject(I18nService);
  protected readonly session = inject(BundleSession);
  readonly #nav = inject(NavigationService);
  readonly #settings = inject(CloudSettings);
  /** GPU のメモリが足りないので下げた上限(null は知らせ無し。詳細設計 §5.14)。 */
  protected readonly gpuLowered = computed(() => this.#settings.gpuLowered());
  readonly #project = inject(ProjectStore);
  readonly #errors = inject(ErrorMessageService);
  readonly showWarnings = output<void>();
  protected readonly exporter = inject(ExportSession);
  readonly #hits = inject(HitCountService);

  /** 書き出しの行(書き出し中は段階・件数・処理中のもの、終わりはパスと所要時間)。 */
  protected readonly exportRow = computed(() => {
    const row = this.exporter.row();
    if (row === null) return null;
    if (row.state === 'running' || row.state === 'aborting') {
      const p = row.progress;
      if (p === null) return { state: row.state, text: this.i18n.t('export.busy'), detail: '', progress: null };
      const phase = this.i18n.t(`export.phase${p.phase.charAt(0).toUpperCase()}${p.phase.slice(1)}`);
      const summary = this.session.summary();
      const label = p.entry === undefined || summary === null ? null : entryLabel(p.entry, summary);
      const detail =
        label === null || label.kind === 'other'
          ? (p.entry ?? '')
          : label.kind === 'pano'
            ? this.i18n.t('export.entryPano', { dataset: label.dataset, panorama: label.panorama })
            : this.i18n.t('export.entryCloud', { dataset: label.dataset });
      return { state: row.state, text: this.i18n.t('export.running', { phase, done: p.done, total: p.total }), detail, progress: p.total > 0 ? p.done / p.total : null };
    }
    if (row.state === 'done') {
      return {
        state: row.state,
        text: this.i18n.t('export.done'),
        detail: `${row.output} / ${row.report} / ${this.i18n.t('export.elapsed', { seconds: (row.elapsedMs / 1000).toFixed(1) })}`,
        progress: null,
      };
    }
    if (row.state === 'failed') return { state: row.state, text: this.i18n.t('export.failed'), detail: this.#errors.error(row.error), progress: null };
    return { state: row.state, text: this.i18n.t('export.aborted'), detail: '', progress: null };
  });

  /** NVD の書き出しが終わった行の注記(機能設計 §2.34.5)。 */
  protected readonly nvdNote = computed(() => this.exporter.row()?.state === 'done' && this.exporter.exportKind() === 'nvd');

  /** 書き出した入力を開くボタンの文言。 */
  protected readonly openExportedKey = computed(() => (this.exporter.exportKind() === 'nvd' ? 'export.openExportedNvd' : 'export.openExported'));

  /** Node が使えない・ヘルパーを止めたときの知らせ(機能設計 §2.27)。 */
  protected readonly nodeText = computed(() => {
    const node = nodeNoticeText(this.exporter.node(), (key, params) => this.i18n.t(key, params));
    if (node !== null) return node;
    return this.exporter.serviceState() === 'stopped' ? this.i18n.t('edit.serviceStopped') : null;
  });

  /** 数え上げの失敗。 */
  protected readonly countText = computed(() => {
    const e = this.#hits.error();
    return e === null ? null : this.i18n.t('edit.countFailed', { message: this.#errors.error(e) });
  });

  protected readonly bundleText = computed(() => {
    const s = this.session.summary();
    if (s === null) return '';
    return this.i18n.t('status.bundleValue', {
      fileName: s.bundle.fileName,
      sizeMb: (s.bundle.size / 1024 / 1024).toFixed(1),
      datasets: s.datasets.length,
      panoramas: s.panoramas.length,
    });
  });

  protected readonly viewText = computed(() => {
    const s = this.session.summary();
    if (s === null) return '';
    if (this.#nav.moving()) return this.i18n.t('status.moving');
    if (this.#nav.mode() === 'cloud') {
      return this.i18n.t('status.cloudValue', {
        drawn: this.#settings.drawn().toLocaleString(),
        budget: this.#settings.budget().toLocaleString(),
        loading: this.#settings.loading(),
      });
    }
    const p = s.panoramas.find((x) => x.key === this.#nav.current());
    if (p === undefined) return '';
    const l = this.#nav.level();
    const level = l === null ? '' : this.i18n.t('view.level', { size: l.size, level: l.level + 1, count: l.count });
    const value = this.i18n.t('status.panoValue', { dataset: s.datasets[p.dataset]?.displayName ?? '', name: p.name, level });
    return this.#nav.panoView() === 'equirect' ? value + this.i18n.t('status.equirectSuffix') : value;
  });

  protected readonly loadingText = computed(() => {
    const progress = this.session.openProgress();
    if (progress !== null) {
      const phase = progress.phase === 'zip' ? this.i18n.t('status.phaseZip') : this.i18n.t('status.phaseStructure');
      return this.i18n.t('status.openingPhase', { phase, done: progress.done, total: progress.total });
    }
    const prepared = this.#settings.prepared();
    if (prepared !== null && prepared.total > 0 && prepared.done < prepared.total) {
      return this.i18n.t('status.cloudPrepare', prepared);
    }
    return '';
  });

  /** 出す行も知らせも無い(欄ごと出さない)。 */
  protected readonly empty = computed(
    () =>
      this.loadingText() === '' &&
      this.gpuLowered() === null &&
      this.session.warnings().length === 0 &&
      this.exportRow() === null &&
      this.nodeText() === null &&
      this.countText() === null &&
      this.projectText() === null,
  );

  protected readonly projectText = computed(() => {
    const n = this.#project.notice();
    if (n === null) return null;
    const fieldName = (f: string): string =>
      this.i18n.t(f === 'fileName' ? 'project.fieldFileName' : f === 'size' ? 'project.fieldSize' : 'project.fieldSerial');
    switch (n.kind) {
      case 'mismatch':
        return this.i18n.t(n.onOpen ? 'project.openMismatch' : 'project.mismatch', { fields: n.fields.map(fieldName).join('・'), path: n.path });
      case 'invalid':
        return this.i18n.t(n.onOpen ? 'project.openInvalid' : 'project.invalid', { reason: this.#errors.error(n.error) });
      case 'saveFailed':
        return this.i18n.t('project.saveFailed', { reason: this.#errors.error(n.error) });
      case 'saved':
        return this.i18n.t('project.saved', { path: n.path });
      case 'overlapSaveFailed':
        return this.i18n.t('project.overlapSaveFailed', { reason: this.#errors.error(n.error) });
    }
  });
}
