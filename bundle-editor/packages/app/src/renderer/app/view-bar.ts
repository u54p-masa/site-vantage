// 点群表示の視点の欄と回り込みの行(詳細設計 §1.13・§4.33、機能設計 §2.10.6・§2.10.7)。Viewport の上端の左に重ねる。
// 視点の欄: クロップ・パースペクティブ / オルソ・向きのボタン(トップ・ボトム・サイド・バード)をアイコンで出し、向きのボタンは右へ寄せる。回り込みの行: ラベル・スライダ(−180〜180・1°)・角度・[OK(確定)]。
// 行を開いている間は window の capture 段の keydown を orbitRowKeyAction で振り分け(通す・行の中で巡回・Esc で確定して閉じる・止める)、
// 開いたらスライダにフォーカスを置き、閉じたら開いたボタンへフォーカスを戻す。
import { ChangeDetectionStrategy, Component, DestroyRef, ElementRef, effect, inject, untracked, viewChild, viewChildren } from '@angular/core';
import { CloudViewService } from '../services/cloud-view.service.ts';
import { I18nService } from '../services/i18n.service.ts';
import type { CloudProjection } from '../view/cloud-camera.ts';
import { ORIENT_BUTTONS, orbitRowKeyAction, type OrientButton, type RowFocus } from '../view/cloud-preset.ts';
import { BarIcon } from './bar-icon.ts';
import { EditViewRef } from './edit-view-ref.ts';

@Component({
  selector: 'be-view-bar',
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [BarIcon],
  template: `
    <div class="bar" data-testid="cloud-view-bar">
      <span class="group">
        <button type="button" data-testid="cloud-crop" [class.on]="view.crop() !== null" [attr.aria-pressed]="view.crop() !== null" [title]="i18n.t('cloud.view.cropTitle')" [attr.aria-label]="i18n.t('cloud.view.crop')" (click)="crop()"><be-bar-icon name="crop" /></button>
      </span>
      <span class="group">
        <button type="button" data-testid="cloud-perspective" [class.on]="view.projection() === 'perspective'" [title]="i18n.t('cloud.view.perspective')" [attr.aria-label]="i18n.t('cloud.view.perspective')" (click)="projection('perspective')"><be-bar-icon name="perspective" /></button>
        <button type="button" data-testid="cloud-ortho" [class.on]="view.projection() === 'ortho'" [title]="i18n.t('cloud.view.ortho')" [attr.aria-label]="i18n.t('cloud.view.ortho')" (click)="projection('ortho')"><be-bar-icon name="ortho" /></button>
      </span>
      <span class="group orient">
        @for (b of buttons; track b) {
          <button #orientButton type="button" [attr.data-testid]="'cloud-orient-' + b" [title]="i18n.t('cloud.view.' + b + 'Title')" [attr.aria-label]="i18n.t('cloud.view.' + b)" (click)="orient(b)"><be-bar-icon [name]="b" /></button>
        }
      </span>
    </div>
    @if (view.orbitRow(); as row) {
      <div class="row" data-testid="cloud-orbit-row">
        <span class="label">{{ i18n.t('cloud.view.orbit') }}</span>
        <span class="slider">
          <input #slider type="range" min="-180" max="180" step="1" data-testid="cloud-orbit-slider" [value]="row.angle" (input)="input($event)" />
          <span class="ends"><span>−180°</span><span>+180°</span></span>
        </span>
        <span class="angle" data-testid="cloud-orbit-angle">{{ angleText(row.angle) }}</span>
        <button #ok type="button" class="ok" data-testid="cloud-orbit-ok" (click)="close()">{{ i18n.t('cloud.view.ok') }}</button>
      </div>
    }
  `,
  styles: `
    :host { position: absolute; left: 8px; right: 8px; top: 8px; display: flex; flex-direction: column; gap: 6px; align-items: flex-start; pointer-events: none; }
    /* 狭いビューではグループの切れ目で折り返し、ボタンの文字は折らない(機能設計 §2.10.10)。 */
    .bar { display: flex; flex-wrap: wrap; gap: 4px 8px; align-items: center; width: 100%; }
    /* グループごとに地を敷き、グループの間のビューの操作は通す。 */
    .group { display: flex; flex-wrap: wrap; gap: 0; padding: 4px 6px; background: rgba(30, 31, 34, 0.85); border-radius: 4px; pointer-events: auto; }
    .orient { margin-left: auto; }
    .bar button { display: inline-flex; padding: 3px 5px; }
    .group button + button { margin-left: -1px; }
    button.on { background: var(--accent); color: #fff; }
    /* 回り込みの行は AppShell の覆い(z-index 50)より上に置く。祖先は重ね合わせ文脈を作らない(詳細設計 §4.33)。 */
    .row { pointer-events: auto; position: relative; z-index: 60; display: flex; gap: 12px; align-items: center; flex-wrap: wrap; padding: 6px 12px; background: #f4f5f7; color: #222;
      border-radius: 4px; box-shadow: 0 1px 4px rgba(0, 0, 0, 0.5); }
    .label { font-weight: bold; }
    .slider { display: flex; flex-direction: column; }
    .slider input { width: 220px; }
    .ends { display: flex; justify-content: space-between; font-size: 10px; color: #777; }
    .angle { min-width: 44px; font-weight: bold; text-align: right; }
    .ok { background: #1f6fd1; color: #fff; padding: 4px 18px; }
  `,
})
export class ViewBar {
  protected readonly i18n = inject(I18nService);
  protected readonly view = inject(CloudViewService);
  readonly #ref = inject(EditViewRef);
  protected readonly buttons = ORIENT_BUTTONS;
  private readonly slider = viewChild<ElementRef<HTMLInputElement>>('slider');
  private readonly ok = viewChild<ElementRef<HTMLButtonElement>>('ok');
  private readonly orientButtons = viewChildren<ElementRef<HTMLButtonElement>>('orientButton');
  #keys: ((e: KeyboardEvent) => void) | null = null;

  constructor() {
    // 行を開いたらキーを封じ込めてスライダへフォーカスを置き、閉じたら開いたボタンへ戻す。
    effect(() => {
      const open = this.view.orbitRow() !== null;
      untracked(() => {
        if (open && this.#keys === null) this.#listen();
        else if (!open) this.#unlisten();
      });
    });
    // スライダは行を開いた後の描画で現れる(現れた時に 1 度だけフォーカスを置く)。
    effect(() => {
      const slider = this.slider();
      untracked(() => slider?.nativeElement.focus());
    });
    inject(DestroyRef).onDestroy(() => this.#unlisten());
  }

  #listen(): void {
    const keys = (e: KeyboardEvent): void => {
      const active = document.activeElement;
      const focus: RowFocus = active === this.slider()?.nativeElement ? 'slider' : active === this.ok()?.nativeElement ? 'ok' : 'outside';
      const action = orbitRowKeyAction(e.code, e.shiftKey, focus);
      // 行の外の聞き手(移動のキー・編集のキー・Ctrl+O / Ctrl+S)へは届けない。通すキーは要素の既定の動作だけを残す。
      e.stopPropagation();
      if (action.kind === 'pass') return;
      e.preventDefault();
      if (action.kind === 'cycle') (action.to === 'slider' ? this.slider() : this.ok())?.nativeElement.focus();
      else if (action.kind === 'close') this.close();
    };
    window.addEventListener('keydown', keys, { capture: true });
    this.#keys = keys;
  }

  #unlisten(): void {
    if (this.#keys !== null) window.removeEventListener('keydown', this.#keys, { capture: true });
    this.#keys = null;
  }

  protected crop(): void {
    this.#ref.controller?.toggleCrop();
  }

  protected projection(p: CloudProjection): void {
    this.#ref.controller?.setProjection(p);
  }

  #opener: OrientButton | null = null;

  protected orient(b: OrientButton): void {
    this.#opener = b;
    this.#ref.controller?.orient(b);
  }

  protected input(event: Event): void {
    this.#ref.controller?.orbitRowInput(Number((event.target as HTMLInputElement).value));
  }

  protected close(): void {
    this.#unlisten();
    this.#ref.controller?.closeOrbitRow();
    const opener = this.#opener;
    if (opener !== null) this.orientButtons()[ORIENT_BUTTONS.indexOf(opener)]?.nativeElement.focus();
  }

  /** 符号付きの整数の角度(例「+30°」「−45°」「0°」)。 */
  protected angleText(angle: number): string {
    return angle > 0 ? `+${angle}°` : angle < 0 ? `−${-angle}°` : '0°';
  }
}
