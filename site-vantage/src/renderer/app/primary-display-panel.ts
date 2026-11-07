// 右パネルの「表示」の区画(機能設計 §21.11・§47.2)。プライマリビューの表示設定 = AppSettings の同じ名前の項目を、表示設定のパネル(display-panel.ts)に渡して変更を保存する。
// 2026-11-07 に表示設定をペインごとにしたとき、パネルを入出力の形に分けてこの包みを足した(副ペインは帯の「⋯」のフローティングから同じパネルを使う。§58.14)。
import { ChangeDetectionStrategy, Component, computed, inject } from '@angular/core';
import { type PaneDisplayPatch, type SharedDisplay, paneDisplayOf } from '../../shared/pane-display.ts';
import { SettingsService } from '../services/settings.service.ts';
import { DisplayPanel } from './display-panel.ts';

@Component({
  selector: 'sv-primary-display-panel',
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [DisplayPanel],
  template: `<sv-display-panel [display]="display()" [shared]="shared()" (displayChange)="patch($event)" (sharedChange)="patch($event)" />`,
})
export class PrimaryDisplayPanel {
  readonly #settings = inject(SettingsService);
  protected readonly display = computed(() => paneDisplayOf(this.#settings.settings()));
  protected readonly shared = computed<SharedDisplay>(() => ({ pointBudget: this.#settings.settings().pointBudget, markerOcclusion: this.#settings.settings().markerOcclusion }));

  protected patch(p: PaneDisplayPatch | Partial<SharedDisplay>): void {
    void this.#settings.patch(p);
  }
}
