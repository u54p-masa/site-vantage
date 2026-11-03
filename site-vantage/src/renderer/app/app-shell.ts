// 全体(詳細設計 §1.4・機能設計 §2.2)。トップバーの下に左・中央・右のパネルを並べ、列の幅と開閉は設定へ保存する。
import { ChangeDetectionStrategy, Component, computed, effect, inject, signal, untracked } from '@angular/core';
import { InstanceService } from '../services/instance.service.ts';
import { PoiService } from '../services/poi.service.ts';
import { SettingsService } from '../services/settings.service.ts';
import { SiteService } from '../services/site.service.ts';
import { CachePanel } from './cache-panel.ts';
import { ConfirmDialog } from './confirm-dialog.ts';
import { DatasetList } from './dataset-list.ts';
import { InstanceAddDialog } from './instance-add-dialog.ts';
import { InstancePanel } from './instance-panel.ts';
import { LoginSection } from './login-section.ts';
import { MeasurePanel } from './measure-panel.ts';
import { NoticeBar } from './notice-bar.ts';
import { PoiDetail } from './poi-detail.ts';
import { PoiList } from './poi-list.ts';
import { SettingsPanel } from './settings-panel.ts';
import { SiteInfo } from './site-info.ts';
import { SiteList } from './site-list.ts';
import { SPLITTER_PX, dragColumnWidth, fitColumns, trackSplitDrag } from './splitter.ts';
import { TopBar } from './top-bar.ts';
import { Viewport } from './viewport.ts';
import { VolumePanel } from './volume-panel.ts';

@Component({
  selector: 'sv-app-shell',
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [TopBar, NoticeBar, InstancePanel, LoginSection, SiteList, DatasetList, PoiList, Viewport, PoiDetail, SettingsPanel, VolumePanel, MeasurePanel, SiteInfo, CachePanel, ConfirmDialog, InstanceAddDialog],
  host: { '(window:resize)': 'windowWidth.set(windowInnerWidth())' },
  template: `
    <sv-top-bar />
    <sv-notice-bar />
    <div class="columns" [style.grid-template-columns]="columns()">
      @if (panels().left.open) {
        <aside class="panel" data-testid="left-panel">
          <sv-instance-panel />
          @if (instances.selected(); as s) {
            @if (s.auth === 'loggedIn') {
              <sv-site-list class="grow" />
              <sv-dataset-list class="grow" />
              <sv-poi-list class="grow" />
            } @else {
              <!-- ログインが無くてもオフラインで開ける PIN があれば、ログインの節をサイトの節の上に置く(機能設計 §7.15.6)。 -->
              <sv-login-section />
              @if (site.sites().length > 0 || site.selectedSite() !== null) {
                <sv-site-list class="grow" />
                <sv-dataset-list class="grow" />
              }
            }
          }
        </aside>
        <div class="splitter" data-testid="left-splitter" (pointerdown)="startDrag($event, 'left')"></div>
      }
      <sv-viewport class="center" />
      @if (panels().right.open) {
        <div class="splitter" data-testid="right-splitter" (pointerdown)="startDrag($event, 'right')"></div>
        <aside class="panel scroll" data-testid="right-panel">
          @if (poi.detail() !== null) {
            <sv-poi-detail />
          }
          <sv-settings-panel />
          <sv-volume-panel class="volume" />
          <sv-measure-panel class="measure" />
          <sv-site-info />
          <sv-cache-panel />
        </aside>
      }
    </div>
    <sv-instance-add-dialog />
    <sv-confirm-dialog />
  `,
  styles: `
    :host { display: flex; flex-direction: column; height: 100%; min-height: 0; }
    .columns { flex: 1; min-height: 0; display: grid; grid-template-rows: minmax(0, 1fr); }
    .panel { display: flex; flex-direction: column; min-width: 0; min-height: 0; overflow: hidden; background: var(--panel-bg); }
    .panel.scroll { overflow-y: auto; }
    .panel.scroll > * { flex: none; }
    .grow { flex: 1 1 0; min-height: 0; display: flex; flex-direction: column; }
    .center { min-width: 0; min-height: 0; }
    .volume { flex: 0 1 auto; min-height: 0; overflow-y: auto; }
    .measure { flex: 0 1 auto; min-height: 0; overflow-y: auto; }
    .splitter { cursor: col-resize; touch-action: none; background: var(--border); }
    .splitter:hover { background: var(--accent); }
  `,
})
export class AppShell {
  readonly #settings = inject(SettingsService);
  protected readonly instances = inject(InstanceService);
  protected readonly site = inject(SiteService);
  protected readonly poi = inject(PoiService);
  protected readonly windowWidth = signal(window.innerWidth);
  protected readonly panels = computed(() => this.#settings.settings().panels);
  /** ドラッグ中の幅(離したら保存する)。 */
  readonly #dragging = signal<{ side: 'left' | 'right'; width: number } | null>(null);

  readonly #displayed = computed(() => {
    const p = this.panels();
    const d = this.#dragging();
    return fitColumns(this.windowWidth(), {
      left: { open: p.left.open, width: d?.side === 'left' ? d.width : p.left.width },
      right: { open: p.right.open, width: d?.side === 'right' ? d.width : p.right.width },
    });
  });

  protected readonly columns = computed(() => {
    const p = this.panels();
    const w = this.#displayed();
    const parts: string[] = [];
    if (p.left.open) parts.push(`${w.left}px`, `${SPLITTER_PX}px`);
    parts.push('minmax(0, 1fr)');
    if (p.right.open) parts.push(`${SPLITTER_PX}px`, `${w.right}px`);
    return parts.join(' ');
  });

  constructor() {
    // POI を選んだら右パネルを開く(開閉の保存は機能設計 §2.7 に従う)。
    effect(() => {
      if (this.poi.selectedId() === null) return;
      untracked(() => {
        if (!this.panels().right.open) void this.#settings.patch({ panels: { right: { open: true } } });
      });
    });
  }

  protected windowInnerWidth(): number {
    return window.innerWidth;
  }

  protected startDrag(e: PointerEvent, side: 'left' | 'right'): void {
    const shown = this.#displayed();
    const startX = e.clientX;
    const start = shown[side];
    const other = side === 'left' ? shown.right : shown.left;
    let width = start;
    trackSplitDrag(
      e,
      (ev) => {
        const delta = side === 'left' ? ev.clientX - startX : startX - ev.clientX;
        width = dragColumnWidth(side, start + delta, window.innerWidth, other);
        this.#dragging.set({ side, width });
      },
      () => {
        this.#dragging.set(null);
        void this.#settings.patch({ panels: { [side]: { width } } });
      },
    );
  }
}
