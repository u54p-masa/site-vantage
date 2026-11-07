// 3D モデルとライブラリの区画のアイコン(詳細設計 §14.14.3)。MM のテンプレートの SVG を写した M3D_ICONS の形を 24 × 24 の線画で描く。
// ホストは押下の当たりを持たない(MM の .icon の pointer-events: none。状態でアイコンを替えても速い 2 回目の押下を落とさない)。
// MM のリボンのアイコン(ribbon-icon.ts)は線の端と角を丸めるので、その写し(M3D_ICON_ROUND)だけ stroke-linecap / stroke-linejoin を round にする。
import { ChangeDetectionStrategy, Component, computed, input } from '@angular/core';
import { M3D_ICONS, M3D_ICON_ROUND, M3D_ICON_STROKE, type M3dIconName } from './model3d-ui.ts';

@Component({
  selector: 'sv-m3d-icon',
  changeDetection: ChangeDetectionStrategy.OnPush,
  template: `
    <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" [attr.stroke-width]="stroke()" [attr.stroke-linecap]="round() ? 'round' : null" [attr.stroke-linejoin]="round() ? 'round' : null" aria-hidden="true" focusable="false">
      @for (s of shapes(); track $index) {
        <path [attr.d]="s.d" [attr.class]="s.cls ?? null" [attr.fill]="s.fill ? 'currentColor' : null" [attr.stroke]="s.fill ? 'none' : null" [attr.stroke-width]="s.width ?? null" [attr.stroke-dasharray]="s.dash ?? null" [attr.opacity]="s.opacity ?? null" />
      }
    </svg>
  `,
  styles: `
    :host { display: inline-flex; flex: none; width: 15px; height: 15px; pointer-events: none; }
    svg { width: 100%; height: 100%; }
    path.axis-x { stroke: var(--axis-x); }
    path.axis-y { stroke: var(--axis-y); }
    path.axis-z { stroke: var(--axis-z); }
  `,
})
export class Model3dIcon {
  readonly name = input.required<M3dIconName>();
  protected readonly shapes = computed(() => M3D_ICONS[this.name()]);
  protected readonly stroke = computed(() => M3D_ICON_STROKE[this.name()] ?? 1.8);
  protected readonly round = computed(() => M3D_ICON_ROUND.has(this.name()));
}
