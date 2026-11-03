// 右パネルのタブ(機能設計 §13.9)。「表示」「3D モデル」「ライブラリ」を切り替える。起動時は「表示」で、選んだタブは保存しない。
// 保存先が使えない・認証が要るときは、3D モデルとライブラリのタブの中に理由を出す(§13.3.7)。3D モデルはサイトを開いていないとき案内を出す。
import { ChangeDetectionStrategy, Component, computed, inject, signal } from '@angular/core';
import { I18nService } from '../../services/i18n.service.ts';
import { Model3dStorageService } from '../../services/model3d-storage.service.ts';
import { SiteService } from '../../services/site.service.ts';
import { SettingsPanel } from '../settings-panel.ts';
import { SiteInfo } from '../site-info.ts';
import { LibraryPanel } from './library-panel.ts';
import { Model3dPanel } from './model3d-panel.ts';

export type RightTab = 'view' | 'models' | 'library';
const TABS: readonly RightTab[] = ['view', 'models', 'library'];

@Component({
  selector: 'sv-right-tabs',
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [SettingsPanel, SiteInfo, Model3dPanel, LibraryPanel],
  template: `
    <div class="tabs" role="tablist">
      @for (t of tabs; track t) {
        <button type="button" role="tab" class="tab" [class.active]="tab() === t" [attr.aria-selected]="tab() === t" [attr.data-testid]="'right-tab-' + t" (click)="select(t)">{{ i18n.t('model3d.tabs.' + t) }}</button>
      }
    </div>
    @switch (tab()) {
      @case ('view') {
        <div class="scroll">
          <sv-settings-panel />
          <sv-site-info />
        </div>
      }
      @default {
        @if (storageBlocked(); as reason) {
          <div class="gate" data-testid="model3d-storage-gate">
            <p>{{ i18n.t('model3d.storage.' + reason) }}</p>
            @if (reason === 'authRequired') {
              <button type="button" class="btn" data-testid="model3d-storage-auth" (click)="storage.startAuth()">{{ i18n.t('model3d.storage.login') }}</button>
            } @else {
              <button type="button" class="btn" data-testid="model3d-storage-retry" (click)="storage.refreshStatus()">{{ i18n.t('notice.retry') }}</button>
            }
          </div>
        } @else if (tab() === 'models') {
          @if (site.selectedSite() === null) {
            <p class="gate" data-testid="model3d-no-site">{{ i18n.t('model3d.tabs.noSite') }}</p>
          } @else {
            <sv-model3d-panel class="grow" />
          }
        } @else {
          <sv-library-panel class="grow" />
        }
      }
    }
  `,
  styles: `
    :host { display: flex; flex-direction: column; min-height: 0; flex: 1; }
    .tabs { flex: none; display: flex; border-bottom: 1px solid var(--border); background: var(--surface); }
    .tab { flex: 1; padding: 6px 4px; font-size: 13px; color: var(--muted); background: none; border: none; border-bottom: 2px solid transparent; cursor: pointer; }
    .tab:hover { color: var(--app-fg); }
    .tab.active { color: var(--accent); font-weight: 600; border-bottom-color: var(--accent); }
    .scroll { flex: 1; min-height: 0; overflow-y: auto; }
    .grow { flex: 1 1 0; min-height: 0; display: flex; flex-direction: column; }
    .gate { padding: 12px; font-size: 12px; color: var(--muted); }
  `,
})
export class RightTabs {
  protected readonly i18n = inject(I18nService);
  protected readonly storage = inject(Model3dStorageService);
  protected readonly site = inject(SiteService);
  protected readonly tabs = TABS;
  protected readonly tab = signal<RightTab>('view');
  /** 保存先が使えない理由(使えるなら null)。 */
  protected readonly storageBlocked = computed(() => {
    const s = this.storage.status();
    if (s === null) return this.storage.statusError() === null ? 'checking' : 'unavailable';
    return s.state === 'ready' ? null : s.state;
  });

  protected select(tab: RightTab): void {
    this.tab.set(tab);
    if (tab !== 'view') void this.storage.refreshStatus();
  }
}
