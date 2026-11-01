// 視点の欄と道具の行のアイコン(機能設計 §2.10.6・§2.17)。20 × 20 の線画で、色は文字の色に従う。fill の形は塗る。
import { ChangeDetectionStrategy, Component, computed, input } from '@angular/core';

interface IconPath {
  readonly d: string;
  readonly fill?: boolean;
}

const CUBE_TOP = 'M10 2 17 6 10 10 3 6Z';
const CUBE_LEFT = 'M3 6 10 10V18L3 14Z';
const CUBE_RIGHT = 'M17 6V14L10 18V10Z';
const CUBE = 'M10 2 17 6V14L10 18 3 14V6ZM3 6 10 10 17 6M10 10V18';

export const BAR_ICONS = {
  crop: [{ d: 'M6 2V14H18M2 6H14V18' }],
  perspective: [{ d: 'M3 17 8 4H12L17 17ZM5.5 11H14.5' }],
  ortho: [{ d: 'M4 4H16V16H4ZM4 10H16M10 4V16' }],
  top: [{ d: CUBE_TOP, fill: true }, { d: CUBE }],
  bottom: [{ d: 'M10 18 3 14 10 10 17 14Z', fill: true }, { d: 'M10 2 17 6V14L10 18 3 14V6ZM3 14 10 10 17 14M10 10V2' }],
  side: [{ d: CUBE_LEFT, fill: true }, { d: CUBE }],
  bird: [{ d: CUBE_RIGHT, fill: true }, { d: CUBE_TOP, fill: true }, { d: CUBE }],
  select: [{ d: 'M5 2V16L9 12.5 11.5 18 14 17 11.5 11.5H16Z', fill: true }],
  volumeRect: [{ d: 'M2 14 7 7H18L13 14Z' }],
  volumeVertical: [{ d: 'M5 3 15 5V17L5 15Z' }],
  volumeFree: [{ d: 'M3 13 12 3 18 7 9 17Z' }],
  maskRect: [{ d: 'M3 5H17V15H3Z' }],
  maskPolygon: [{ d: 'M4 6 12 3 17 9 13 17 5 14Z' }],
  settings: [{ d: 'M10 2V4.5M10 15.5V18M2 10H4.5M15.5 10H18M4.3 4.3 6.1 6.1M13.9 13.9 15.7 15.7M4.3 15.7 6.1 13.9M13.9 6.1 15.7 4.3M15.5 10A5.5 5.5 0 1 1 4.5 10A5.5 5.5 0 1 1 15.5 10ZM12 10A2 2 0 1 1 8 10A2 2 0 1 1 12 10Z' }],
} as const satisfies Record<string, readonly IconPath[]>;

export type BarIconName = keyof typeof BAR_ICONS;

@Component({
  selector: 'be-bar-icon',
  changeDetection: ChangeDetectionStrategy.OnPush,
  template: `
    <svg viewBox="0 0 20 20" width="20" height="20" aria-hidden="true">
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
export class BarIcon {
  readonly name = input.required<BarIconName>();
  protected readonly paths = computed((): readonly IconPath[] => BAR_ICONS[this.name()]);
}
