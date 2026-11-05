// 左パネルの節の中身(詳細設計 §24.5、機能設計 §23.3・§23.8)。出す節は左ツールバー(left-toolbar.ts)と同じ関数で決める。
// 出し分けの条件を満たす部品は左パネルが開いている間すべて置いたままにし、出していない節は隠す(中身の状態を失わないため)。
import { ChangeDetectionStrategy, Component, computed, inject } from '@angular/core';
import type { LeftSectionId } from '../../shared/left-sections.ts';
import { InstanceService } from '../services/instance.service.ts';
import { SettingsService } from '../services/settings.service.ts';
import { SiteService } from '../services/site.service.ts';
import { DatasetList } from './dataset-list.ts';
import { InstancePanel } from './instance-panel.ts';
import { disabledLeftSections, leftPanelParts, shownLeftSection } from './left-toolbar-layout.ts';
import { LoginSection } from './login-section.ts';
import { PoiTree } from './poi-tree.ts';
import { SiteList } from './site-list.ts';

@Component({
  selector: 'sv-left-panel',
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [InstancePanel, LoginSection, SiteList, DatasetList, PoiTree],
  template: `
    <div class="section" data-testid="left-section-site" [hidden]="shown() !== 'site'">
      <sv-instance-panel />
      @if (parts().login) {
        <!-- ログインが無くてもオフラインで開ける PIN があれば、ログインの節をサイトの節の上に置く(機能設計 §7.15.6)。 -->
        <sv-login-section />
      }
      @if (parts().sites) {
        <sv-site-list class="grow" />
      }
    </div>
    <div class="section" data-testid="left-section-dataset" [hidden]="shown() !== 'dataset'">
      @if (parts().sites) {
        <sv-dataset-list class="grow" />
      }
    </div>
    <div class="section" data-testid="left-section-poi" [hidden]="shown() !== 'poi'">
      <sv-poi-tree class="grow" />
    </div>
  `,
  styles: `
    :host { display: flex; flex-direction: column; min-height: 0; flex: 1; }
    .section { flex: 1; min-height: 0; display: flex; flex-direction: column; }
    .section[hidden] { display: none; }
    .grow { flex: 1 1 0; min-height: 0; display: flex; flex-direction: column; }
  `,
})
export class LeftPanel {
  readonly #settings = inject(SettingsService);
  readonly #instances = inject(InstanceService);
  readonly #site = inject(SiteService);
  protected readonly parts = computed(() => {
    const s = this.#instances.selected();
    return leftPanelParts({ selected: s !== null, loggedIn: s?.auth === 'loggedIn', offlineSites: this.#site.sites().length > 0 || this.#site.selectedSite() !== null });
  });
  /** 出している節(左パネルは開いているときだけ置かれる)。 */
  protected readonly shown = computed<LeftSectionId>(() => shownLeftSection(this.#settings.settings().panels.left.section, disabledLeftSections(this.parts(), this.#site.selectedSite() !== null)));
}
