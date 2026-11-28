// 左パネルの節の中身(詳細設計 §24.5・§57.5・§63.7、機能設計 §23.3・§23.8・§57.4・§7.10)。出す節は左ツールバー(left-toolbar.ts)と同じ関数で決める。
// 出し分けの条件を満たす部品は左パネルが開いている間すべて置いたままにし、出していない節は隠す(中身の状態を失わないため)。
import { ChangeDetectionStrategy, Component, DestroyRef, computed, effect, inject, untracked } from '@angular/core';
import type { LeftSectionId } from '../../shared/left-sections.ts';
import { InstanceService } from '../services/instance.service.ts';
import { ProjectService } from '../services/project.service.ts';
import { SettingsService } from '../services/settings.service.ts';
import { SiteService } from '../services/site.service.ts';
import { CachePanel } from './cache-panel.ts';
import { DatasetList } from './dataset-list.ts';
import { InstanceInfo } from './instance-info.ts';
import { InstancePanel } from './instance-panel.ts';
import { disabledLeftSections, leftPanelParts, shownLeftSection } from './left-toolbar-layout.ts';
import { LoginSection } from './login-section.ts';
import { PoiTree } from './poi-tree.ts';
import { ProjectExplorer } from './project-explorer.ts';
import { SiteInfo } from './site-info.ts';
import { SiteList } from './site-list.ts';

@Component({
  selector: 'sv-left-panel',
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [InstancePanel, InstanceInfo, LoginSection, SiteList, SiteInfo, DatasetList, PoiTree, ProjectExplorer, CachePanel],
  template: `
    <div class="section" data-testid="left-section-site" [hidden]="shown() !== 'site'">
      <sv-instance-panel />
      @if (hasInstances()) {
        <!-- 選んだインスタンスの情報(機能設計 §57.4) -->
        <sv-instance-info />
      }
      @if (parts().login) {
        <!-- ログインが無くてもオフラインで開ける PIN があれば、ログインの節をサイトの節の上に置く(機能設計 §7.15.6)。 -->
        <sv-login-section />
      }
      @if (parts().sites) {
        <sv-site-list class="grow" />
        <!-- 選んだサイトの情報(機能設計 §57.4。2026-11-06 に右パネルから移した) -->
        <sv-site-info />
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
    <div class="section" data-testid="left-section-project" [hidden]="shown() !== 'project'">
      <!-- プロジェクトエクスプローラー(機能設計 §63.3) -->
      <sv-project-explorer class="grow" />
    </div>
    <div class="section" data-testid="left-section-cache" [hidden]="shown() !== 'cache'">
      <!-- キャッシュ(機能設計 §7.10。2026-11-07 に右パネルから移した) -->
      <sv-cache-panel />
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
  /** インスタンスが 1 件以上あるか(無ければインスタンスの情報のサブパネルを置かない)。 */
  protected readonly hasInstances = computed(() => this.#instances.instances().length > 0);
  /** 出している節(左パネルは開いているときだけ置かれる)。 */
  protected readonly shown = computed<LeftSectionId>(() => shownLeftSection(this.#settings.settings().panels.left.section, disabledLeftSections(this.parts(), this.#site.selectedSite() !== null)));

  constructor() {
    // 区画「プロジェクト」以外を出した・左パネルを閉じた(この部品が消えた)ら、画面から拾うモードを抜ける(機能設計 §63.6.1)。
    const projects = inject(ProjectService);
    effect(() => {
      if (this.shown() !== 'project') untracked(() => projects.setPicking(false));
    });
    inject(DestroyRef).onDestroy(() => projects.setPicking(false));
  }
}
