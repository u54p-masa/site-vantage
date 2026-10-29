// 状態の欄(機能設計 §2.14)。bundle・表示・読み込み・警告。
import { ChangeDetectionStrategy, Component, computed, inject, output } from '@angular/core';
import { BundleSession } from '../services/bundle-session.service.ts';
import { CloudSettings } from '../services/cloud-settings.service.ts';
import { ErrorMessageService } from '../services/error-message.service.ts';
import { I18nService } from '../services/i18n.service.ts';
import { NavigationService } from '../services/navigation.service.ts';
import { ProjectStore } from '../services/project-store.service.ts';

@Component({
  selector: 'be-status-panel',
  changeDetection: ChangeDetectionStrategy.OnPush,
  template: `
    <table>
      <tr><th>{{ i18n.t('status.bundle') }}</th><td data-testid="status-bundle">{{ bundleText() }}</td></tr>
      <tr><th>{{ i18n.t('status.view') }}</th><td data-testid="status-view">{{ viewText() }}</td></tr>
      <tr><th>{{ i18n.t('status.loading') }}</th><td data-testid="status-loading">{{ loadingText() }}</td></tr>
      @if (session.warnings().length > 0) {
        <tr>
          <th>{{ i18n.t('status.warnings') }}</th>
          <td><button class="link" data-testid="status-warnings" (click)="showWarnings.emit()">{{ i18n.t('status.warningCount', { count: session.warnings().length }) }}</button></td>
        </tr>
      }
    </table>
    @if (projectText(); as text) {
      <div class="notice" data-testid="project-notice">{{ text }}</div>
    }
  `,
  styles: `
    :host { display: block; padding: 6px 10px; background: var(--panel); border-top: 1px solid var(--line); border-left: 1px solid var(--line); overflow: auto; }
    table { border-collapse: collapse; width: 100%; }
    th { text-align: left; color: var(--muted); font-weight: normal; padding: 2px 10px 2px 0; white-space: nowrap; vertical-align: top; width: 1%; }
    td { padding: 2px 0; word-break: break-all; }
    .link { border: none; background: none; padding: 0; color: var(--warn); text-decoration: underline; }
    .notice { margin-top: 6px; color: var(--warn); }
  `,
})
export class StatusPanel {
  protected readonly i18n = inject(I18nService);
  protected readonly session = inject(BundleSession);
  readonly #nav = inject(NavigationService);
  readonly #settings = inject(CloudSettings);
  readonly #project = inject(ProjectStore);
  readonly #errors = inject(ErrorMessageService);
  readonly showWarnings = output<void>();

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
    return this.i18n.t('status.panoValue', { dataset: s.datasets[p.dataset]?.displayName ?? '', name: p.name, level });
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
    }
  });
}
