// ビューの固定のボタンのアイコン(詳細設計 §60.6、機能設計 §60.3)。向きのボタンの立方体(ORIENT_ICONS)を縮めて左上に置き、右下に錠前を描く。
// サイドとバードは立方体の腰に水平の回り込みの弧を足す(バードの立方体は向きのボタンのバードの絵 = 上面と右の側面を塗る)。20 × 20 の線画で、色は文字の色に従う(ライト・ダークの両方で読める)。
import { ChangeDetectionStrategy, Component, computed, input } from '@angular/core';
import { ORIENT_ICONS } from './orient-icon.ts';

export type LockIconName = 'top' | 'bottom' | 'side' | 'bird';

/** 錠前(弧と角丸の本体)。 */
export const LOCK_SHACKLE = 'M14.2 14.2v-1.6a1.8 1.8 0 0 1 3.6 0v1.6';
/** サイド・バードの回り込みの弧(立方体の腰を回る水平の楕円の手前の半分と矢じり)。 */
export const SIDE_ARC = 'M1.2 10.4c1.6 2.4 11.6 2.4 13.2 0M12.6 9.6l1.8.8-.6 1.8';

@Component({
  selector: 'sv-view-lock-icon',
  changeDetection: ChangeDetectionStrategy.OnPush,
  template: `
    <svg viewBox="0 0 20 20" width="18" height="18" aria-hidden="true">
      <g transform="scale(0.78)">
        @for (p of cube(); track p.d) {
          <path [attr.d]="p.d" [class.fill]="p.fill === true" />
        }
      </g>
      @if (name() === 'side' || name() === 'bird') {
        <path class="arc" [attr.d]="arc" />
      }
      <path class="lock" [attr.d]="shackle" />
      <rect class="lock-body" x="13.2" y="14.2" width="5.6" height="4.6" rx="0.8" />
    </svg>
  `,
  styles: `
    :host { display: inline-flex; }
    path { fill: none; stroke: currentColor; stroke-width: 1.4; stroke-linejoin: round; stroke-linecap: round; }
    path.fill { fill: currentColor; fill-opacity: 0.55; stroke: none; }
    path.arc { stroke-width: 1.2; }
    path.lock { stroke-width: 1.3; }
    rect.lock-body { fill: currentColor; stroke: none; }
  `,
})
export class ViewLockIcon {
  readonly name = input.required<LockIconName>();
  protected readonly cube = computed(() => ORIENT_ICONS[this.name()]);
  protected readonly arc = SIDE_ARC;
  protected readonly shackle = LOCK_SHACKLE;
}
