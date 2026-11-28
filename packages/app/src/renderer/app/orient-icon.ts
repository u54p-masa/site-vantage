// 向きのボタンのアイコン(詳細設計 §45.7、機能設計 §45.5)。移植元は BE の app/bar-icon.ts の BAR_ICONS の top・bottom・side・bird。
// 20 × 20 の線画で、色は文字の色に従う(ライト・ダークの両方で読める)。fill の形は見る面を塗る。
import { ChangeDetectionStrategy, Component, computed, input } from '@angular/core';
import type { OrientButton } from '../view/cloud-preset.ts';

interface IconPath {
  readonly d: string;
  readonly fill?: boolean;
}

const CUBE_TOP = 'M10 2 17 6 10 10 3 6Z';
const CUBE_LEFT = 'M3 6 10 10V18L3 14Z';
const CUBE_RIGHT = 'M17 6V14L10 18V10Z';
const CUBE = 'M10 2 17 6V14L10 18 3 14V6ZM3 6 10 10 17 6M10 10V18';

export const ORIENT_ICONS: Readonly<Record<OrientButton, readonly IconPath[]>> = {
  top: [{ d: CUBE_TOP, fill: true }, { d: CUBE }],
  bottom: [{ d: 'M10 18 3 14 10 10 17 14Z', fill: true }, { d: 'M10 2 17 6V14L10 18 3 14V6ZM3 14 10 10 17 14M10 10V2' }],
  side: [{ d: CUBE_LEFT, fill: true }, { d: CUBE }],
  bird: [{ d: CUBE_RIGHT, fill: true }, { d: CUBE_TOP, fill: true }, { d: CUBE }],
};

@Component({
  selector: 'sv-orient-icon',
  changeDetection: ChangeDetectionStrategy.OnPush,
  template: `
    <svg viewBox="0 0 20 20" width="18" height="18" aria-hidden="true">
      @for (p of paths(); track p.d) {
        <path [attr.d]="p.d" [class.fill]="p.fill === true" />
      }
    </svg>
  `,
  styles: `
    :host { display: inline-flex; }
    path { fill: none; stroke: currentColor; stroke-width: 1.4; stroke-linejoin: round; stroke-linecap: round; }
    path.fill { fill: currentColor; fill-opacity: 0.55; stroke: none; }
  `,
})
export class OrientIcon {
  readonly name = input.required<OrientButton>();
  protected readonly paths = computed((): readonly IconPath[] => ORIENT_ICONS[this.name()]);
}
