// 残差の凡例(機能設計 §17.9.5)。中央パネルの右下に −2・0・+2 cm の色の棒を出す。残差の色分けを入れて部材を選んでいる間だけ(vitest の数えない対象)。
import { ChangeDetectionStrategy, Component, computed, inject } from '@angular/core';
import { BimService } from '../../services/bim.service.ts';
import { I18nService } from '../../services/i18n.service.ts';

@Component({
  selector: 'sv-bim-legend',
  changeDetection: ChangeDetectionStrategy.OnPush,
  template: `
    @if (shown()) {
      <div class="legend" data-testid="bim-legend">
        <div class="title">{{ i18n.t('bim.legend') }}</div>
        <div class="bar"></div>
        <div class="ticks"><span>−2</span><span>0</span><span>+2 cm</span></div>
      </div>
    }
  `,
  styles: `
    .legend { position: absolute; right: 12px; bottom: 12px; padding: 6px 8px; font-size: 11px; color: var(--app-fg); background: var(--surface); border: 1px solid var(--border); border-radius: 4px; pointer-events: none; }
    .title { margin-bottom: 4px; }
    .bar { width: 140px; height: 10px; background: linear-gradient(to right, #0000ff, #ffffff, #ff0000); border: 1px solid var(--border); }
    .ticks { display: flex; justify-content: space-between; }
  `,
})
export class BimLegend {
  protected readonly i18n = inject(I18nService);
  readonly #svc = inject(BimService);
  protected readonly shown = computed(() => this.#svc.residual() && this.#svc.selected() !== null);
}
