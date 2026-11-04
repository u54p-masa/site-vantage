// 右パネルの「設定」の区画(機能設計 §21.11、詳細設計 §22.9)。機能に属さないアプリ全体の設定だけを置く。
// 2026-11-05 に点群の表示(display-panel.ts)・断面(clip-panel.ts)・推論の部品の入口(ai-label-section.ts)・プレートのグループ(plate-section.ts)・部材の当てはめの設定(bim/bim-settings.ts)を各区画へ分けた。
// 「POI を表示」(機能設計 §8.4.7)は POI の区画の作り変えで POI のツールへ移す予定。移した後に残る操作が無ければ区画ごと除く。
import { ChangeDetectionStrategy, Component, computed, inject } from '@angular/core';
import { I18nService } from '../services/i18n.service.ts';
import { SettingsService } from '../services/settings.service.ts';

@Component({
  selector: 'sv-settings-panel',
  changeDetection: ChangeDetectionStrategy.OnPush,
  template: `
    <div class="panel-head">{{ i18n.t('settings.title') }}</div>
    <div class="body">
      <label class="field check">
        <input type="checkbox" data-testid="show-pois" [checked]="showPois()" (change)="onShowPois($event)" />
        <span>{{ i18n.t('settings.showPois') }}</span>
      </label>
    </div>
  `,
  styles: `
    .body { padding: 8px; font-size: 12px; }
    .field { display: flex; align-items: center; gap: 8px; margin-bottom: 8px; }
    .check { gap: 6px; cursor: pointer; }
    .check input { flex: none; margin: 0; }
  `,
})
export class SettingsPanel {
  protected readonly i18n = inject(I18nService);
  readonly #settings = inject(SettingsService);
  protected readonly showPois = computed(() => this.#settings.settings().showPois);

  protected onShowPois(e: Event): void {
    void this.#settings.patch({ showPois: (e.target as HTMLInputElement).checked });
  }
}
