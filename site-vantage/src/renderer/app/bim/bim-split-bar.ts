// 分ける平面の操作の帯(機能設計 §19.8.6、詳細設計 §20.5.5)。向きの選び・縦の平面の回しの角・両側の頂点の数・「ここで分ける」・「やめる」(vitest の数えない対象)。
// 平面の移動は 3D のギズモ(bim-split-view.ts)で行い、角はこの帯の欄でも直せる。実行の間は変えられない。
import { ChangeDetectionStrategy, Component, computed, inject } from '@angular/core';
import type { SplitOrientation } from '../../bim/bim-split-plane.ts';
import { BimService } from '../../services/bim.service.ts';
import { I18nService } from '../../services/i18n.service.ts';

@Component({
  selector: 'sv-bim-split-bar',
  changeDetection: ChangeDetectionStrategy.OnPush,
  template: `
    @if (svc.split(); as sp) {
      <div class="bar" data-testid="bim-split-bar">
        <label class="field">
          <span class="name">{{ i18n.t('bim.object.split.orientation') }}</span>
          <select data-testid="bim-split-orientation" [disabled]="svc.running()" (change)="setOrientation($any($event.target).value)">
            @for (o of orientations; track o) {
              <option [value]="o" [selected]="sp.orientation === o">{{ i18n.t('bim.object.split.' + o) }}</option>
            }
          </select>
        </label>
        @if (sp.orientation !== 'horizontal') {
          <label class="field">
            <span class="name">{{ i18n.t('bim.object.split.angle') }}</span>
            <input class="num" type="number" step="1" min="-90" max="90" data-testid="bim-split-angle" [disabled]="svc.running()" [value]="angleDeg()" (change)="setAngle($any($event.target).value)" />
            <span>°</span>
          </label>
        }
        <label class="field">
          <span class="name">{{ i18n.t('bim.object.split.offset') }}</span>
          <input class="num" type="number" step="0.01" data-testid="bim-split-offset" [disabled]="svc.running()" [value]="sp.offset.toFixed(3)" (change)="svc.setSplitPlane({ offset: +$any($event.target).value })" />
          <span>m</span>
        </label>
        @if (svc.splitSides(); as s) {
          <div class="muted" data-testid="bim-split-sides">{{ i18n.t('bim.object.split.sides', { front: s.front, back: s.back }) }}</div>
        }
        <button type="button" class="btn" data-testid="bim-split-run" [disabled]="!(svc.splitSides()?.splittable ?? false) || svc.editBlock() !== null" (click)="svc.runSplit()">{{ i18n.t('bim.object.split.run') }}</button>
        <button type="button" class="btn" data-testid="bim-split-cancel" [disabled]="svc.running()" (click)="svc.cancelSplit()">{{ i18n.t('bim.object.split.cancel') }}</button>
      </div>
    }
  `,
  styles: `
    .bar { margin: 6px 0; padding: 6px; border: 1px solid #1a73e8; border-radius: 4px; }
    .field { display: flex; align-items: center; gap: 6px; margin: 3px 0; }
    .name { flex: none; width: 80px; color: var(--muted); }
    .num { width: 80px; padding: 2px 4px; text-align: right; color: var(--app-fg); background: var(--app-bg); border: 1px solid var(--control-border); border-radius: 4px; }
    select { flex: 1; padding: 2px 4px; color: var(--app-fg); background: var(--app-bg); border: 1px solid var(--control-border); border-radius: 4px; }
    .muted { color: var(--muted); margin: 4px 0; }
  `,
})
export class BimSplitBar {
  protected readonly i18n = inject(I18nService);
  protected readonly svc = inject(BimService);
  protected readonly orientations: readonly SplitOrientation[] = ['long', 'short', 'horizontal'];
  protected readonly angleDeg = computed(() => ((this.svc.split()?.angle ?? 0) * 180) / Math.PI);

  protected setOrientation(o: SplitOrientation): void {
    this.svc.setSplitPlane({ orientation: o });
  }

  protected setAngle(deg: string): void {
    this.svc.setSplitPlane({ angle: (Number(deg) * Math.PI) / 180 });
  }
}
