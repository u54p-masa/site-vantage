// 右パネルの区画の中身(詳細設計 §22.5、機能設計 §21.9)。出す区画は右ツールバー(right-toolbar.ts)と同じ関数で決める。
// これまで「表示」のタブに並べていた区画の部品は、右パネルが開いている間はすべて置いたままにし、出していない区画は隠す(中身の状態を失わないため)。
// 3D モデルとライブラリはこれまでのタブ(機能設計 §13.9)と同じく出している間だけ置き、保存先が使えない・認証が要るときは理由を出す(§13.3.7)。
// 区画への操作の振り分けは機能設計 §21.11(詳細設計 §22.9)。
import { ChangeDetectionStrategy, Component, computed, inject, signal } from '@angular/core';
import type { RightSectionId } from '../../shared/right-sections.ts';
import { I18nService } from '../services/i18n.service.ts';
import { MeshService } from '../services/mesh.service.ts';
import { Model3dStorageService } from '../services/model3d-storage.service.ts';
import { PlateService } from '../services/plate.service.ts';
import { SettingsService } from '../services/settings.service.ts';
import { SiteService } from '../services/site.service.ts';
import { AiLabelSection } from './ai-label-section.ts';
import { BimSection } from './bim/bim-section.ts';
import { HideVolumePanel } from './hide-volume-panel.ts';
import { InferenceDialog } from './inference-dialog.ts';
import { MaskPanel } from './mask-panel.ts';
import { CadConvertDialog } from './model3d/cad-convert-dialog.ts';
import { MeasurePanel } from './measure-panel.ts';
import { MeshSection } from './mesh/mesh-section.ts';
import { LibraryPanel } from './model3d/library-panel.ts';
import { Model3dPanel } from './model3d/model3d-panel.ts';
import { Model3dIcon } from './model3d/model3d-icon.ts';
import { Model3dSettingsPanel } from './model3d/model3d-settings.ts';
import { PlateSection } from './plate-section.ts';
import { PoiTools } from './poi-tools.ts';
import { disabledRightSections, hiddenSections, shownSection } from './right-toolbar-layout.ts';
import { ViewPresetPanel } from './view-preset-panel.ts';
import { VolumePanel } from './volume-panel.ts';

@Component({
  selector: 'sv-right-panel',
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [PoiTools, HideVolumePanel, MaskPanel, ViewPresetPanel, InferenceDialog, CadConvertDialog, VolumePanel, MeasurePanel, AiLabelSection, PlateSection, MeshSection, BimSection, Model3dPanel, LibraryPanel, Model3dIcon, Model3dSettingsPanel],
  template: `
    <div class="section fill" data-testid="right-section-poi" [hidden]="shown() !== 'poi'"><sv-poi-tools class="grow" /></div>
    <div class="section" data-testid="right-section-measure" [hidden]="shown() !== 'measure'"><sv-measure-panel /></div>
    <div class="section" data-testid="right-section-volume" [hidden]="shown() !== 'volume'"><sv-volume-panel /></div>
    <div class="section fill" data-testid="right-section-hideVolume" [hidden]="shown() !== 'hideVolume'"><sv-hide-volume-panel class="grow" /></div>
    <div class="section fill" data-testid="right-section-mask" [hidden]="shown() !== 'mask'"><sv-mask-panel class="grow" /></div>
    <div class="section fill" data-testid="right-section-viewPreset" [hidden]="shown() !== 'viewPreset'"><sv-view-preset-panel class="grow" /></div>
    <div class="section" data-testid="right-section-aiLabel" [hidden]="shown() !== 'aiLabel'"><sv-ai-label-section /></div>
    <div class="section" data-testid="right-section-plate" [hidden]="shown() !== 'plate'"><sv-plate-section /></div>
    <div class="section" data-testid="right-section-mesh" [hidden]="shown() !== 'mesh'"><sv-mesh-section /></div>
    <div class="section" data-testid="right-section-bim" [hidden]="shown() !== 'bim'"><sv-bim-section /></div>
    @if (shown() === 'models' || shown() === 'library') {
      <div class="section fill" [attr.data-testid]="'right-section-' + shown()">
        @if (storageBlocked(); as reason) {
          <div class="gate" data-testid="model3d-storage-gate">
            <p>{{ i18n.t('model3d.storage.' + reason) }}</p>
            @if (reason === 'authRequired') {
              <button type="button" class="btn" data-testid="model3d-storage-auth" (click)="storage.startAuth()">{{ i18n.t('model3d.storage.login') }}</button>
            } @else {
              <button type="button" class="btn" data-testid="model3d-storage-retry" (click)="storage.refreshStatus()">{{ i18n.t('notice.retry') }}</button>
            }
          </div>
        } @else if (shown() === 'models') {
          @if (site.selectedSite() === null) {
            <!-- サイトを開いていないときも 3D モデルの設定(末尾の「CAD 変換の部品 [管理]」)へ届く(機能設計 §67.5) -->
            <div class="no-site-head">
              <button type="button" class="head-btn" data-testid="model3d-settings-open" [class.on]="noSiteSettings()" [title]="i18n.t('model3d.panel.settings')" [attr.aria-label]="i18n.t('model3d.panel.settings')" [attr.aria-expanded]="noSiteSettings()" (pointerdown)="$event.stopPropagation()" (click)="noSiteSettings.set(!noSiteSettings())"><sv-m3d-icon name="settings" /></button>
              @if (noSiteSettings()) {
                <sv-model3d-settings (closed)="noSiteSettings.set(false)" />
              }
            </div>
            <p class="gate" data-testid="model3d-no-site">{{ i18n.t('model3d.tabs.noSite') }}</p>
          } @else {
            <sv-model3d-panel class="grow" />
          }
        } @else {
          <sv-library-panel class="grow" />
        }
      </div>
    }
    <!-- 推論の部品の画面は区画の外に 1 つ置く(隠した区画の中のモーダルは見えないため。機能設計 §21.9) -->
    <sv-inference-dialog />
    <sv-cad-convert-dialog />
  `,
  styles: `
    :host { display: flex; flex-direction: column; min-height: 0; flex: 1; }
    .section { flex: 1; min-height: 0; overflow-y: auto; display: flex; flex-direction: column; }
    .section[hidden] { display: none; }
    .section > * { flex: none; }
    .section.fill { overflow: hidden; }
    .section.fill > .grow { flex: 1 1 0; min-height: 0; display: flex; flex-direction: column; }
    .gate { padding: 12px; font-size: 12px; color: var(--muted); }
    .no-site-head { position: relative; display: flex; justify-content: flex-end; padding: 4px 8px 0; }
    .head-btn { flex: none; display: flex; align-items: center; justify-content: center; width: 28px; height: 28px; padding: 0; color: var(--app-fg); background: none; border: none; border-radius: 4px; cursor: pointer; }
    .head-btn:hover, .head-btn.on { background: var(--hover-bg); }
  `,
})
export class RightPanel {
  protected readonly i18n = inject(I18nService);
  protected readonly storage = inject(Model3dStorageService);
  protected readonly site = inject(SiteService);
  /** サイトを開いていないときの 3D モデルの設定の小さな窓(機能設計 §67.5)。 */
  protected readonly noSiteSettings = signal(false);
  readonly #settings = inject(SettingsService);
  readonly #plate = inject(PlateService);
  readonly #mesh = inject(MeshService);
  readonly #hidden = computed(() => hiddenSections({ plate: this.#plate.section().kind, mesh: this.#mesh.kind() }));
  /** 出している区画(右パネルは開いているときだけ置かれる)。開いているサイトが持たない機能の区画は出さず、押せる区画へ寄せる(詳細設計 §72.7.6)。 */
  protected readonly shown = computed<RightSectionId>(() => shownSection(this.#settings.settings().panels.right.section, this.#hidden(), disabledRightSections(this.site.capabilities())));
  /** 保存先が使えない理由(使えるなら null)。 */
  protected readonly storageBlocked = computed(() => {
    const s = this.storage.status();
    if (s === null) return this.storage.statusError() === null ? 'checking' : 'unavailable';
    return s.state === 'ready' ? null : s.state;
  });
}
