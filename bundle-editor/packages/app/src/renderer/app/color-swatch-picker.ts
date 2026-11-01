// 色を選ぶ枠(詳細設計 §4.41・§4.37・機能設計 §2.21.1)。見本の表と書き込み先を入力で受ける部品で、塗りつぶしの色(道具の行・属性の欄・
// 書き出しのダイアログ)とデータセットの色が共有する。見本 2 行 × 5 列(今の色に印)と「その他の色…」・「既定に戻す」。
// 選んだ値は開いた側が書き込む(この部品は値を出すだけ)。同時に開くのは画面に 1 つ(openColorPicker で開いた側だけが開いている)。
import {
  afterNextRender,
  ChangeDetectionStrategy,
  Component,
  computed,
  DestroyRef,
  ElementRef,
  inject,
  input,
  output,
  signal,
  viewChild,
} from '@angular/core';

/** 枠の見本 1 つ(値と表示名)。average は斜線の模様に label を重ねて描く。 */
export interface PickerSwatch {
  readonly value: string;
  readonly label: string;
}

/** 開いている枠の持ち主(画面に 1 つ)。 */
const activeOwner = signal<object | null>(null);

/** owner の枠を開く(ほかの持ち主の枠は閉じる)。 */
export function openColorPicker(owner: object): void {
  activeOwner.set(owner);
}

/** owner の枠が開いていれば閉じる。 */
export function closeColorPicker(owner: object): void {
  if (activeOwner() === owner) activeOwner.set(null);
}

/** owner の枠が開いているか(signals で読む)。 */
export function colorPickerOpen(owner: object): boolean {
  return activeOwner() === owner;
}

/** 枠の高さの目安(上に収まるかの判定)。 */
export const PICKER_HEIGHT = 140;
/** 見本と枠の間。 */
const GAP = 4;

/** 上に開くか: 向きの入力が up で、見本の上端より上に枠が収まるとき(収まらなければ下に開く)。 */
export function opensUp(direction: 'up' | 'down', anchorTop: number): boolean {
  return direction === 'up' && anchorTop >= PICKER_HEIGHT + GAP;
}

/** 印を付ける見本の位置(今の値と同じ値の見本)。 */
export function markedSwatches(swatches: readonly PickerSwatch[], current: string): number[] {
  return swatches.flatMap((s, i) => (s.value === current ? [i] : []));
}

@Component({
  selector: 'be-color-swatch-picker',
  changeDetection: ChangeDetectionStrategy.OnPush,
  template: `
    <div class="picker" #box tabindex="-1" [attr.data-testid]="testId() + '-picker'" [style.left.px]="left()" [style.top.px]="top()" [style.bottom.px]="bottom()" (keydown)="keydown($event)">
      <div class="grid">
        @for (s of swatches(); track s.value; let i = $index) {
          <button
            class="swatch"
            [class.current]="s.value === current()"
            [class.average]="s.value === 'average'"
            [class.secret]="s.value === 'secret'"
            [style.background]="s.value === 'average' || s.value === 'secret' ? null : s.value"
            [title]="s.label"
            [attr.aria-label]="s.label"
            [attr.data-testid]="testId() + '-swatch-' + i"
            [attr.data-color]="s.value"
            (click)="picked.emit(s.value)"
          >
            @if (s.value === 'average') {
              <span>{{ averageMark() }}</span>
            } @else if (s.value === 'secret') {
              <span>㊙</span>
            }
          </button>
        }
      </div>
      <div class="actions">
        <button [attr.data-testid]="testId() + '-other'" (click)="other()">{{ otherLabel() }}</button>
        <button [attr.data-testid]="testId() + '-reset'" (click)="reset.emit()">{{ resetLabel() }}</button>
      </div>
      <input #colorInput class="hidden" type="color" tabindex="-1" [value]="otherValue()" (change)="picked.emit($any($event.target).value.toLowerCase())" />
    </div>
  `,
  styles: `
    .picker { position: fixed; z-index: 60; display: flex; flex-direction: column; gap: 8px; padding: 8px; background: var(--panel); border: 1px solid var(--line); border-radius: 4px; box-shadow: 0 2px 8px rgba(0, 0, 0, 0.4); }
    .grid { display: grid; grid-template-columns: repeat(5, 28px); gap: 6px; }
    .swatch { width: 28px; height: 20px; padding: 0; border: 1px solid var(--line); border-radius: 2px; }
    .swatch.current { outline: 2px solid var(--accent); outline-offset: 1px; }
    .swatch.secret { background: #fff; color: #d01818; font-size: 16px; line-height: 1; padding: 0; }
    .swatch.average { background: repeating-linear-gradient(45deg, #d8d8d8 0 3px, #f4f4f4 3px 6px); color: #333; font-size: 9px; }
    .actions { display: flex; gap: 6px; }
    .hidden { position: absolute; width: 0; height: 0; opacity: 0; pointer-events: none; }
  `,
})
export class ColorSwatchPicker {
  /** 見本の表(2 行 × 5 列の順)。 */
  readonly swatches = input.required<readonly PickerSwatch[]>();
  /** 今の値(印を付ける見本)。 */
  readonly current = input.required<string>();
  /** 「その他の色…」の input type=color の初期値(#rrggbb)。 */
  readonly otherValue = input.required<string>();
  /** 開いた見本(位置の基準。枠の外の押下の判定からも除く)。 */
  readonly anchor = input.required<HTMLElement>();
  /** 開く向き(up は見本の上。上に収まらなければ下に開く)。 */
  readonly direction = input<'up' | 'down'>('down');
  /** data-testid の頭(fill-color・dataset-color)。 */
  readonly testId = input.required<string>();
  readonly otherLabel = input.required<string>();
  readonly resetLabel = input.required<string>();
  /** 平均色の見本に重ねる字。 */
  readonly averageMark = input<string>('');
  /** 見本か「その他の色…」で選んだ値。 */
  readonly picked = output<string>();
  /** 「既定に戻す」。 */
  readonly reset = output<void>();
  /** Esc か枠の外の押下(何も変えずに閉じる)。 */
  readonly closed = output<void>();

  readonly #host = inject<ElementRef<HTMLElement>>(ElementRef);
  private readonly boxRef = viewChild.required<ElementRef<HTMLElement>>('box');
  private readonly colorInputRef = viewChild.required<ElementRef<HTMLInputElement>>('colorInput');
  readonly #rect = signal<{ left: number; top: number; bottom: number } | null>(null);
  readonly #up = signal(false);
  protected readonly left = computed(() => this.#rect()?.left ?? 0);
  protected readonly top = computed(() => {
    const rect = this.#rect();
    return rect === null || this.#up() ? null : rect.bottom + GAP;
  });
  protected readonly bottom = computed(() => {
    const rect = this.#rect();
    return rect === null || !this.#up() ? null : window.innerHeight - rect.top + GAP;
  });

  constructor() {
    afterNextRender(() => {
      const rect = this.anchor().getBoundingClientRect();
      this.#rect.set({ left: rect.left, top: rect.top, bottom: rect.bottom });
      this.#up.set(opensUp(this.direction(), rect.top));
      // Esc を枠で受けられるよう、最初の見本へフォーカスを移す。
      (this.boxRef().nativeElement.querySelector('.swatch') as HTMLElement | null)?.focus();
    });
    // 枠の外の押下で閉じる(押下は止めずに通す。開いた見本の押下は開いた側が切り替える)。
    const onPointerDown = (event: PointerEvent): void => {
      const target = event.target as Node | null;
      if (target === null || this.#host.nativeElement.contains(target) || this.anchor().contains(target)) return;
      this.closed.emit();
    };
    document.addEventListener('pointerdown', onPointerDown, true);
    inject(DestroyRef).onDestroy(() => document.removeEventListener('pointerdown', onPointerDown, true));
  }

  /** Esc は枠で受けて伝播を止めて閉じる(AppShell の window の keydown に届くと編集の Esc になるため)。 */
  protected keydown(event: KeyboardEvent): void {
    if (event.key !== 'Escape') return;
    event.stopPropagation();
    event.preventDefault();
    this.closed.emit();
  }

  /** 「その他の色…」: 隠した input type=color を押したことにする(決まった change で選ぶ。途中の input は使わない)。 */
  protected other(): void {
    this.colorInputRef().nativeElement.click();
  }
}
