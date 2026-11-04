// 全体(詳細設計 §1.4・機能設計 §2.2)。トップバーの下に左・中央・右のパネルと右ツールバーを並べ、列の幅と開閉は設定へ保存する。右パネルの区画は右ツールバーで切り替える(機能設計 §21)。
import { ChangeDetectionStrategy, Component, computed, effect, inject, signal, untracked } from '@angular/core';
import { InstanceService } from '../services/instance.service.ts';
import { PoiService } from '../services/poi.service.ts';
import { SettingsService } from '../services/settings.service.ts';
import { SiteService } from '../services/site.service.ts';
import { ConfirmDialog } from './confirm-dialog.ts';
import { DatasetList } from './dataset-list.ts';
import { InstanceAddDialog } from './instance-add-dialog.ts';
import { InstancePanel } from './instance-panel.ts';
import { LoginSection } from './login-section.ts';
import { NoticeBar } from './notice-bar.ts';
import { PoiList } from './poi-list.ts';
import { RightPanel } from './right-panel.ts';
import { RightToolbar } from './right-toolbar.ts';
import { RIGHT_TOOLBAR_PX } from './right-toolbar-layout.ts';
import { SiteList } from './site-list.ts';
import { SPLITTER_PX, dragColumnWidth, fitColumns, trackSplitDrag } from './splitter.ts';
import { TopBar } from './top-bar.ts';
import { Viewport } from './viewport.ts';

@Component({
  selector: 'sv-app-shell',
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [TopBar, NoticeBar, InstancePanel, LoginSection, SiteList, DatasetList, PoiList, Viewport, RightPanel, RightToolbar, ConfirmDialog, InstanceAddDialog],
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
        <aside class="panel" data-testid="right-panel">
          <sv-right-panel />
        </aside>
      }
      <sv-right-toolbar data-testid="right-toolbar" />
    </div>
    <sv-instance-add-dialog />
    <sv-confirm-dialog />
  `,
  styles: `
    :host { display: flex; flex-direction: column; height: 100%; min-height: 0; }
    .columns { flex: 1; min-height: 0; display: grid; grid-template-rows: minmax(0, 1fr); }
    .panel { display: flex; flex-direction: column; min-width: 0; min-height: 0; overflow: hidden; background: var(--panel-bg); }
    .grow { flex: 1 1 0; min-height: 0; display: flex; flex-direction: column; }
    .center { min-width: 0; min-height: 0; }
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
    // 右ツールバーの幅を引いた残りで列を詰める(機能設計 §21.2)。
    return fitColumns(this.windowWidth() - RIGHT_TOOLBAR_PX, {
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
    parts.push(`${RIGHT_TOOLBAR_PX}px`);
    return parts.join(' ');
  });

  constructor() {
    // POI を選んだら右パネルを開いて POI の詳細の区画を出す(機能設計 §21.4。開閉と区画の保存は §21.6)。
    effect(() => {
      if (this.poi.selectedId() === null) return;
      untracked(() => {
        const right = this.panels().right;
        if (!right.open || right.section !== 'poi') void this.#settings.patch({ panels: { right: { open: true, section: 'poi' } } });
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
        width = dragColumnWidth(side, start + delta, window.innerWidth - RIGHT_TOOLBAR_PX, other);
        this.#dragging.set({ side, width });
      },
      () => {
        this.#dragging.set(null);
        void this.#settings.patch({ panels: { [side]: { width } } });
      },
    );
  }
}
