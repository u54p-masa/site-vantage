// 全体(詳細設計 §4.22・§4.26)。格子・キー・ウィンドウの題と、編集のサービスへ値・地点・表示・ヘルパーの状態の変化を渡す配線。
// 編集のキーは入力欄にフォーカスがあるとき・書き出し中は EditStore へ渡さない。
import { ChangeDetectionStrategy, Component, DestroyRef, effect, inject, signal, untracked } from '@angular/core';
import { EditStore, toolFitsMode } from '../services/edit-store.service.ts';
import { ExportSession } from '../services/export-session.service.ts';
import { HitCountService } from '../services/hit-count.service.ts';
import { NavigationService } from '../services/navigation.service.ts';
import { OverlayService } from '../services/overlay.service.ts';
import { PreviewService } from '../services/preview.service.ts';
import { ExportDialog } from './export-dialog.ts';
import { AppInfoService } from '../services/app-info.service.ts';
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
  imports: [TopBar, DatasetList, Viewport, MaskPanel, MapPanel, StatusPanel, WarningsDialog, ExportDialog],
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
    @if (exporter.dialogOpen()) {
      <be-export-dialog />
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
  readonly #edit = inject(EditStore);
  readonly #nav = inject(NavigationService);
  readonly #overlay = inject(OverlayService);
  readonly #hits = inject(HitCountService);
  readonly #preview = inject(PreviewService);
  protected readonly exporter = inject(ExportSession);
  protected readonly warningsOpen = signal(false);

  constructor() {
    const bridge = inject(BRIDGE);
    const off = bridge.onSaveBeforeClose(() => {
      // 閉じる前の保存の確かめの前に、置いている途中・ドラッグ中のものを捨てる(詳細設計 §5.21)。
      this.#edit.cancelPending();
      return this.#project.save();
    });
    inject(DestroyRef).onDestroy(off);
    void this.exporter.loadNodeStatus();
    void inject(AppInfoService).load();
    // 値の変化: 重ね表示は形・高さ・処理の変化で、数え上げは新しい鍵で、プレビューはマスクと書き出し設定の変化で求め直す。
    effect(() => {
      this.#edit.value();
      untracked(() => {
        this.#overlay.valueChanged();
        this.#hits.valueChanged();
        this.#preview.refresh();
      });
    });
    // 地点と表示: パノラマ表示で最下段を出した後に重ね表示を求め、ほかでは捨てる。プレビューは今の地点で作り直す。
    effect(() => {
      const key = this.#nav.current();
      const pano = this.#nav.mode() === 'pano' && !this.#nav.moving() && key !== null ? key : null;
      untracked(() => {
        if (pano === null) this.#overlay.leave();
        else this.#overlay.panoShown(pano);
        this.#preview.setPano(pano);
      });
    });
    // 置く道具を選んだまま表示を切り替えると、道具は「選ぶ」へ戻る(機能設計 §2.17)。戻すのは切り替え後の表示に無い道具だけで、
    // 「+ ボリューム」「+ 2D マスク」が切り替えと一緒に選んだ道具は残す(この effect は setTool の後に走るため)。
    effect(() => {
      const mode = this.#nav.mode();
      untracked(() => {
        if (!toolFitsMode(this.#edit.tool(), mode)) this.#edit.setTool('select');
      });
    });
    effect(() => {
      const on = this.#edit.preview();
      untracked(() => this.#preview.setEnabled(on));
    });
    effect(() => {
      if (this.#session.summary() === null) {
        untracked(() => {
          this.#overlay.leave();
          this.#preview.reset();
          this.#hits.reset();
        });
      }
    });
    // ヘルパーの状態(後半で読み取りプロセスの知らせにつなぐ。今は ExportSession の値)。
    effect(() => {
      const state = this.exporter.serviceState();
      untracked(() => {
        this.#overlay.setServiceState(state);
        this.#hits.setServiceState(state);
        this.#preview.setServiceState(state);
      });
    });
    effect(() => {
      const summary = this.#session.summary();
      document.title =
        summary === null
          ? this.#i18n.t('app.title')
          : this.#i18n.t('app.titleWithBundle', { dirty: this.#project.dirty() ? '*' : '', fileName: summary.bundle.fileName });
    });
  }

  protected onKey(event: KeyboardEvent): void {
    const target = event.target as HTMLElement | null;
    const typing = target !== null && (target.tagName === 'INPUT' || target.tagName === 'TEXTAREA' || target.tagName === 'SELECT' || target.isContentEditable);
    if (!typing && !this.#edit.readOnly() && !this.exporter.dialogOpen() && this.#session.summary() !== null && this.#edit.handleKey(event)) {
      event.preventDefault();
      return;
    }
    if (this.#edit.readOnly()) return;
    if (!(event.ctrlKey || event.metaKey)) return;
    const k = event.key.toLowerCase();
    if (k === 'o') {
      event.preventDefault();
      this.#edit.cancelPending();
      void this.#session.openBundle();
    } else if (k === 's' && this.#session.summary() !== null) {
      event.preventDefault();
      void (event.shiftKey ? this.#project.saveAs() : this.#project.save());
    }
  }
}
