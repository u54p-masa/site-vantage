// 処理中の札(機能設計 §13.12.3。移植元 MM `cad/cad-upload-progress.ts`)。3D 表示の上端の中央に出し、押下を受けない。
// 見出しに段階、準備と写しは進みの帯と「済んだ MB / 全体の MB」、一括の操作は「i / N」を出す。
import { ChangeDetectionStrategy, Component, computed, inject } from '@angular/core';
import { I18nService } from '../../services/i18n.service.ts';
import { Model3dBusyService, formatMb } from '../../services/model3d-busy.service.ts';

@Component({
  selector: 'sv-busy-card',
  changeDetection: ChangeDetectionStrategy.OnPush,
  template: `
    @if (busy.card(); as c) {
      <div class="card" data-testid="model3d-busy">
        <div class="head">{{ i18n.t('model3d.busy.' + c.stage) }}</div>
        @if (c.total !== null && c.done !== null) {
          <div class="bar"><div class="fill" [style.width.%]="percent()"></div></div>
          <div class="text">{{ mb(c.done) }} / {{ mb(c.total) }} MB</div>
        }
        @if (c.index !== null && c.count !== null) {
          <div class="text">{{ c.index }} / {{ c.count }}</div>
        }
      </div>
    }
  `,
  styles: `
    :host { display: contents; }
    .card { min-width: 240px; padding: 8px 12px; font-size: 12px; background: var(--panel-bg); border: 1px solid var(--border); border-radius: 4px; box-shadow: 0 4px 16px var(--shadow); pointer-events: none; }
    .head { font-weight: 600; margin-bottom: 4px; }
    .bar { height: 6px; background: var(--surface); border-radius: 3px; overflow: hidden; }
    .fill { height: 100%; background: var(--accent); }
    .text { margin-top: 4px; color: var(--muted); }
  `,
})
export class BusyCard {
  protected readonly i18n = inject(I18nService);
  protected readonly busy = inject(Model3dBusyService);
  protected readonly mb = formatMb;
  protected readonly percent = computed(() => {
    const c = this.busy.card();
    return c === null || c.total === null || c.done === null || c.total === 0 ? 0 : (c.done / c.total) * 100;
  });
}
