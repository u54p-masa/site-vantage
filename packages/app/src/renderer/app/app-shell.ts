// 全体(詳細設計 §1.4・機能設計 §2.2)。トップバーの下に左ツールバー・左・中央・右のパネル・右ツールバーを並べ、列の幅と開閉は設定へ保存する。左パネルの節は左ツールバーで(機能設計 §23)、右パネルの区画は右ツールバーで切り替える(機能設計 §21)。
import { ChangeDetectionStrategy, Component, computed, effect, inject, signal, untracked } from '@angular/core';
import { PoiService } from '../services/poi.service.ts';
import { SettingsService } from '../services/settings.service.ts';
import { CacheDeleteDialog } from './cache-delete-dialog.ts';
import { ConfirmDialog } from './confirm-dialog.ts';
import { InstanceAddDialog } from './instance-add-dialog.ts';
import { LeftPanel } from './left-panel.ts';
import { LeftToolbar } from './left-toolbar.ts';
import { HideVolumeFloating } from './hide-volume-floating.ts';
import { ViewPresetFloating } from './view-preset-floating.ts';
import { Model3dFloating } from './model3d/model3d-floating.ts';
import { LEFT_TOOLBAR_PX } from './left-toolbar-layout.ts';
import { NoticeBar } from './notice-bar.ts';
import { RightPanel } from './right-panel.ts';
import { RightToolbar } from './right-toolbar.ts';
import { RIGHT_TOOLBAR_PX } from './right-toolbar-layout.ts';
import { SPLITTER_PX, dragColumnWidth, fitColumns, trackSplitDrag } from './splitter.ts';
import { TopBar } from './top-bar.ts';
import { Viewport } from './viewport.ts';

@Component({
  selector: 'sv-app-shell',
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [TopBar, NoticeBar, LeftToolbar, LeftPanel, Viewport, RightPanel, RightToolbar, ConfirmDialog, InstanceAddDialog, CacheDeleteDialog, Model3dFloating, HideVolumeFloating, ViewPresetFloating],
  host: { '(window:resize)': 'windowWidth.set(windowInnerWidth())' },
  template: `
    <sv-top-bar />
    <sv-notice-bar />
    <div class="columns" [style.grid-template-columns]="columns()">
      <sv-left-toolbar data-testid="left-toolbar" />
      @if (panels().left.open) {
        <aside class="panel" data-testid="left-panel">
          <sv-left-panel />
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
    <!-- 3D モデルの操作パネルを切り離した窓(機能設計 §64.5)。右パネルの区画に依らず残す -->
    <sv-model3d-floating />
    <sv-hide-volume-floating />
    <sv-view-preset-floating />
    <sv-instance-add-dialog />
    <sv-confirm-dialog />
    <sv-cache-delete-dialog />
  `,
  styles: `
    :host { display: flex; flex-direction: column; height: 100%; min-height: 0; }
    .columns { flex: 1; min-height: 0; display: grid; grid-template-rows: minmax(0, 1fr); }
    .panel { display: flex; flex-direction: column; min-width: 0; min-height: 0; overflow: hidden; background: var(--panel-bg); }
    .center { min-width: 0; min-height: 0; }
    .splitter { cursor: col-resize; touch-action: none; background: var(--border); }
    .splitter:hover { background: var(--accent); }
  `,
})
export class AppShell {
  readonly #settings = inject(SettingsService);
  protected readonly poi = inject(PoiService);
  protected readonly windowWidth = signal(window.innerWidth);
  protected readonly panels = computed(() => this.#settings.settings().panels);
  /** ドラッグ中の幅(離したら保存する)。 */
  readonly #dragging = signal<{ side: 'left' | 'right'; width: number } | null>(null);

  readonly #displayed = computed(() => {
    const p = this.panels();
    const d = this.#dragging();
    // 左右のツールバーの幅を引いた残りで列を詰める(機能設計 §21.2・§23.2)。
    return fitColumns(this.windowWidth() - LEFT_TOOLBAR_PX - RIGHT_TOOLBAR_PX, {
      left: { open: p.left.open, width: d?.side === 'left' ? d.width : p.left.width },
      right: { open: p.right.open, width: d?.side === 'right' ? d.width : p.right.width },
    });
  });

  protected readonly columns = computed(() => {
    const p = this.panels();
    const w = this.#displayed();
    const parts: string[] = [`${LEFT_TOOLBAR_PX}px`];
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
        width = dragColumnWidth(side, start + delta, window.innerWidth - LEFT_TOOLBAR_PX - RIGHT_TOOLBAR_PX, other);
        this.#dragging.set({ side, width });
      },
      () => {
        this.#dragging.set(null);
        void this.#settings.patch({ panels: { [side]: { width } } });
      },
    );
  }
}
