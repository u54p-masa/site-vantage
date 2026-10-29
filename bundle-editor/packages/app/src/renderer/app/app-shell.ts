// 全体(詳細設計 §4.22)。格子・キー・ウィンドウの題。
import { ChangeDetectionStrategy, Component, DestroyRef, effect, inject, signal } from '@angular/core';
import { BRIDGE } from '../app.config.ts';
import { BundleSession } from '../services/bundle-session.service.ts';
import { I18nService } from '../services/i18n.service.ts';
import { ProjectStore } from '../services/project-store.service.ts';
import { DatasetList } from './dataset-list.ts';
import { MapPanel } from './map-panel.ts';
import { MaskPanel } from './mask-panel.ts';
import { StatusPanel } from './status-panel.ts';
import { TopBar } from './top-bar.ts';
import { Viewport } from './viewport.ts';
import { WarningsDialog } from './warnings-dialog.ts';

@Component({
  selector: 'be-app-shell',
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [TopBar, DatasetList, Viewport, MaskPanel, MapPanel, StatusPanel, WarningsDialog],
  host: { '(window:keydown)': 'onKey($event)' },
  template: `
    <be-top-bar class="top" />
    <be-dataset-list class="list" />
    <be-viewport class="view" />
    <be-mask-panel class="mask" />
    <be-map-panel class="map" />
    <be-status-panel class="status" (showWarnings)="warningsOpen.set(true)" />
    @if (warningsOpen()) {
      <be-warnings-dialog (closed)="warningsOpen.set(false)" />
    }
  `,
  styles: `
    :host { display: grid; height: 100vh; grid-template-columns: 260px minmax(0, 1fr) 280px; grid-template-rows: auto minmax(0, 1fr) 300px;
      grid-template-areas: 'top top top' 'list view mask' 'map map status'; }
    .top { grid-area: top; }
    .list { grid-area: list; min-height: 0; }
    .view { grid-area: view; min-height: 0; }
    .mask { grid-area: mask; min-height: 0; }
    .map { grid-area: map; min-height: 0; }
    .status { grid-area: status; min-height: 0; }
    :host { grid-template-columns: 260px minmax(0, 1fr) 360px; }
    .map { grid-column: 1 / 3; }
    .status { grid-column: 3; }
  `,
})
export class AppShell {
  readonly #session = inject(BundleSession);
  readonly #project = inject(ProjectStore);
  readonly #i18n = inject(I18nService);
  protected readonly warningsOpen = signal(false);

  constructor() {
    const bridge = inject(BRIDGE);
    const off = bridge.onSaveBeforeClose(() => this.#project.save());
    inject(DestroyRef).onDestroy(off);
    effect(() => {
      const summary = this.#session.summary();
      document.title =
        summary === null
          ? this.#i18n.t('app.title')
          : this.#i18n.t('app.titleWithBundle', { dirty: this.#project.dirty() ? '*' : '', fileName: summary.bundle.fileName });
    });
  }

  protected onKey(event: KeyboardEvent): void {
    if (!(event.ctrlKey || event.metaKey)) return;
    const k = event.key.toLowerCase();
    if (k === 'o') {
      event.preventDefault();
      void this.#session.openBundle();
    } else if (k === 's' && this.#session.summary() !== null) {
      event.preventDefault();
      void (event.shiftKey ? this.#project.saveAs() : this.#project.save());
    }
  }
}
