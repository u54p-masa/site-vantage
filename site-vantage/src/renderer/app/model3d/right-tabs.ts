// 右パネルのタブ(機能設計 §13.9)。「表示」「3D モデル」「ライブラリ」を切り替える。起動時は「表示」で、選んだタブは保存しない。
// 「表示」はタブを足す前の右パネルの節(POI の詳細・設定・体積・計測・サイトの情報・キャッシュ)を同じ順で持ち、AI のラベル付けの節をサイトの情報の下に、プレートの読み取りの節をその下に、メッシュ化の節をさらにその下に、部材の当てはめの節をその下に置く(機能設計 §14.5.2・§15.11.2・§16.8.2・§17.9.2)。POI を選んだら「表示」へ切り替える。
// 保存先が使えない・認証が要るときは、3D モデルとライブラリのタブの中に理由を出す(§13.3.7)。3D モデルはサイトを開いていないとき案内を出す。
import { ChangeDetectionStrategy, Component, computed, effect, inject, signal, untracked } from '@angular/core';
import { I18nService } from '../../services/i18n.service.ts';
import { AiLabelSection } from '../ai-label-section.ts';
import { PlateSection } from '../plate-section.ts';
import { MeshSection } from '../mesh/mesh-section.ts';
import { BimSection } from '../bim/bim-section.ts';
import { Model3dStorageService } from '../../services/model3d-storage.service.ts';
import { PoiService } from '../../services/poi.service.ts';
import { SiteService } from '../../services/site.service.ts';
import { CachePanel } from '../cache-panel.ts';
import { MeasurePanel } from '../measure-panel.ts';
import { PoiDetail } from '../poi-detail.ts';
import { SettingsPanel } from '../settings-panel.ts';
import { SiteInfo } from '../site-info.ts';
import { VolumePanel } from '../volume-panel.ts';
import { LibraryPanel } from './library-panel.ts';
import { Model3dPanel } from './model3d-panel.ts';

export type RightTab = 'view' | 'models' | 'library';
const TABS: readonly RightTab[] = ['view', 'models', 'library'];

@Component({
  selector: 'sv-right-tabs',
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [PoiDetail, SettingsPanel, VolumePanel, MeasurePanel, SiteInfo, AiLabelSection, PlateSection, MeshSection, BimSection, CachePanel, Model3dPanel, LibraryPanel],
  template: `
    <div class="tabs" role="tablist">
      @for (t of tabs; track t) {
        <button type="button" role="tab" class="tab" [class.active]="tab() === t" [attr.aria-selected]="tab() === t" [attr.data-testid]="'right-tab-' + t" (click)="select(t)">{{ i18n.t('model3d.tabs.' + t) }}</button>
      }
    </div>
    @switch (tab()) {
      @case ('view') {
        <div class="scroll">
          @if (poi.detail() !== null) {
            <sv-poi-detail />
          }
          <sv-settings-panel />
          <sv-volume-panel />
          <sv-measure-panel />
          <sv-site-info />
          <sv-ai-label-section />
          <sv-plate-section />
          <sv-mesh-section />
          <sv-bim-section />
          <sv-cache-panel />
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
    .scroll { flex: 1; min-height: 0; overflow-y: auto; display: flex; flex-direction: column; }
    .scroll > * { flex: none; }
    .grow { flex: 1 1 0; min-height: 0; display: flex; flex-direction: column; }
    .gate { padding: 12px; font-size: 12px; color: var(--muted); }
  `,
})
export class RightTabs {
  protected readonly i18n = inject(I18nService);
  protected readonly storage = inject(Model3dStorageService);
  protected readonly site = inject(SiteService);
  protected readonly poi = inject(PoiService);
  protected readonly tabs = TABS;
  protected readonly tab = signal<RightTab>('view');
  /** 保存先が使えない理由(使えるなら null)。 */
  protected readonly storageBlocked = computed(() => {
    const s = this.storage.status();
    if (s === null) return this.storage.statusError() === null ? 'checking' : 'unavailable';
    return s.state === 'ready' ? null : s.state;
  });

  constructor() {
    // POI を選んだら詳細の出る「表示」へ切り替える。
    effect(() => {
      if (this.poi.selectedId() === null) return;
      untracked(() => this.tab.set('view'));
    });
  }

  protected select(tab: RightTab): void {
    this.tab.set(tab);
    if (tab !== 'view') void this.storage.refreshStatus();
  }
}
