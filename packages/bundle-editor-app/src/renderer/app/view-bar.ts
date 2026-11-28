// ビューの上端の行と回り込みの行(詳細設計 §1.13・§1.31・§4.33・§4.60、機能設計 §2.7・§2.7.1・§2.10.6・§2.10.7)。Viewport の上端に重ねる。
// 上端の行: 左の枠に表示の切り替え(一番左)・Viewport から射影した中身・クロップと投影、中央の枠にフロアセレクタ、右の枠に向きと Viewport から射影した歯車を置く。
// 視点の欄: クロップ・パースペクティブ / オルソ・向きのボタン(トップ・ボトム・サイド・バード)をアイコンで出し、向きのボタンは右へ寄せる。回り込みの行: ラベル・スライダ(−180〜180・1°)・角度・[OK(確定)]。
// 行を開いている間は window の capture 段の keydown を orbitRowKeyAction で振り分け(通す・行の中で巡回・Esc で確定して閉じる・止める)、
// 開いたらスライダにフォーカスを置き、閉じたら開いたボタンへフォーカスを戻す。
import { ChangeDetectionStrategy, Component, DestroyRef, ElementRef, computed, effect, inject, untracked, viewChild, viewChildren } from '@angular/core';
import { BundleSession } from '../services/bundle-session.service.ts';
import { CloudViewService } from '../services/cloud-view.service.ts';
import { FloorService } from '../services/floor.service.ts';
import { I18nService } from '../services/i18n.service.ts';
import { NavigationService } from '../services/navigation.service.ts';
import type { CloudProjection } from '../view/cloud-camera.ts';
import { ORIENT_BUTTONS, orbitRowKeyAction, type OrientButton, type RowFocus } from '../view/cloud-preset.ts';
import { BarIcon } from './bar-icon.ts';
import { EditViewRef } from './edit-view-ref.ts';

@Component({
  selector: 'be-view-bar',
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [BarIcon],
  template: `
    <div class="bar" [attr.data-testid]="cloudMode() ? 'cloud-view-bar' : null">
      <div class="side">
        <div class="group modes">
          <button data-testid="mode-pano" [class.active]="nav.mode() === 'pano'" [disabled]="!hasBundle()" (click)="nav.setMode('pano')">{{ i18n.t('topBar.pano') }}</button>
          <button data-testid="mode-cloud" [class.active]="nav.mode() === 'cloud'" [disabled]="!hasBundle()" (click)="nav.setMode('cloud')">{{ i18n.t('topBar.cloud') }}</button>
        </div>
        <ng-content />
        @if (cloudMode()) {
          <span class="group">
            <button type="button" data-testid="cloud-crop" [class.on]="view.crop() !== null" [attr.aria-pressed]="view.crop() !== null" [title]="i18n.t('cloud.view.cropTitle')" [attr.aria-label]="i18n.t('cloud.view.crop')" (click)="crop()"><be-bar-icon name="crop" /></button>
          </span>
          <span class="group">
            <button type="button" data-testid="cloud-perspective" [class.on]="view.projection() === 'perspective'" [title]="i18n.t('cloud.view.perspective')" [attr.aria-label]="i18n.t('cloud.view.perspective')" (click)="projection('perspective')"><be-bar-icon name="perspective" /></button>
            <button type="button" data-testid="cloud-ortho" [class.on]="view.projection() === 'ortho'" [title]="i18n.t('cloud.view.ortho')" [attr.aria-label]="i18n.t('cloud.view.ortho')" (click)="projection('ortho')"><be-bar-icon name="ortho" /></button>
          </span>
        }
      </div>
      <div class="center">
        @if (floorOptions().length > 0) {
          <label class="group floors">{{ i18n.t('topBar.floor') }}
            <select data-testid="floor-select" (change)="selectFloor($event)">
              @for (o of floorOptions(); track o.value) {
                <option [value]="o.value" [disabled]="o.disabled" [selected]="o.selected" [attr.data-testid]="'floor-option-' + o.value">{{ o.label }}</option>
              }
            </select>
          </label>
        }
      </div>
      <div class="side">
        @if (cloudMode()) {
          <span class="group orient">
            @for (b of buttons; track b) {
              <button #orientButton type="button" [attr.data-testid]="'cloud-orient-' + b" [title]="i18n.t('cloud.view.' + b + 'Title')" [attr.aria-label]="i18n.t('cloud.view.' + b)" (click)="orient(b)"><be-bar-icon [name]="b" /></button>
            }
          </span>
        }
        <ng-content select="[beViewEnd]" />
      </div>
    </div>
    <!-- 札と読み値は行の高さによらず行の下へ流す(行が折り返しても重ならない)。 -->
    <ng-content select="[beViewBelow]" />
    @if (cloudMode()) {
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
    }
  `,
  styles: `
    :host { position: absolute; left: 8px; right: 8px; top: 8px; display: flex; flex-direction: column; gap: 6px; align-items: flex-start; pointer-events: none; }
    /* 左右の枠を同じ幅にしてセレクタをビューの幅の中央に置く。枠の中ではグループの切れ目で折り返し、ボタンの文字は折らない(機能設計 §2.7・§2.10.10)。狭くて収まらないときだけ枠が最小の幅を取り、中央は押されるが重ならない。 */
    .bar { display: grid; grid-template-columns: minmax(min-content, 1fr) minmax(0, auto) minmax(min-content, 1fr); gap: 4px 8px; align-items: start; width: 100%; }
    /* 枠にだけ重なりの順を置く。host と .bar に置くと回り込みの行が覆いの上へ出られない。 */
    .side, .center { position: relative; z-index: 1; display: flex; flex-wrap: wrap; gap: 4px 8px; align-items: flex-start; min-width: 0; }
    /* グループごとに地を敷き、グループの間のビューの操作は通す。 */
    .group { display: flex; flex-wrap: wrap; gap: 0; padding: 4px 6px; background: rgba(30, 31, 34, 0.85); border-radius: 4px; pointer-events: auto; }
    .side:last-child { justify-content: flex-end; }
    .orient { margin-left: auto; }
    .bar button { display: inline-flex; padding: 3px 5px; }
    .group button + button { margin-left: -1px; }
    .modes { flex-wrap: nowrap; }
    .modes button { padding: 3px 10px; white-space: nowrap; }
    .floors { flex-wrap: nowrap; gap: 6px; align-items: center; min-width: 0; color: var(--muted); white-space: nowrap; }
    .floors select { min-width: 0; max-width: 100%; color: var(--text); }
    button.on { background: var(--accent); color: #fff; }
    /* 回り込みの行は向きのボタンの下へ右寄せし、AppShell の覆い(z-index 50)より上に置く。祖先は重ね合わせ文脈を作らない(詳細設計 §4.33)。 */
    .row { pointer-events: auto; align-self: flex-end; position: relative; z-index: 60; display: flex; gap: 12px; align-items: center; flex-wrap: wrap; padding: 6px 12px; background: #f4f5f7; color: #222;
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
  protected readonly nav = inject(NavigationService);
  readonly #session = inject(BundleSession);
  readonly #floors = inject(FloorService);
  readonly #ref = inject(EditViewRef);
  protected readonly hasBundle = computed(() => this.#session.summary() !== null);
  /** 視点の欄と回り込みの行を出すか(bundle を開いた点群表示の間)。 */
  protected readonly cloudMode = computed(() => this.hasBundle() && this.nav.mode() === 'cloud');
  /** フロアセレクタの選択肢(階が 2 つ以上のときだけ。value は全階が "all"、階名は階名の中の位置。階名は任意の文字列なので value に入れない。§4.60)。 */
  protected readonly floorOptions = computed(() => {
    const selected = this.#floors.selected();
    // 先頭が全階なので、階名の中の位置は選択肢の位置 − 1。
    return this.#floors.options().map((o, i) => ({
      value: o.name === null ? 'all' : String(i - 1),
      name: o.name,
      label: o.name === null ? this.i18n.t('topBar.allFloors') : o.name,
      disabled: o.disabled,
      selected: o.name === selected,
    }));
  });
  protected readonly buttons = ORIENT_BUTTONS;
  private readonly slider = viewChild<ElementRef<HTMLInputElement>>('slider');
  private readonly ok = viewChild<ElementRef<HTMLButtonElement>>('ok');
  private readonly orientButtons = viewChildren<ElementRef<HTMLButtonElement>>('orientButton');
  #keys: ((e: KeyboardEvent) => void) | null = null;

  constructor() {
    // 行を開いたらキーを封じ込めてスライダへフォーカスを置き、閉じたら開いたボタンへ戻す。
    effect(() => {
      const open = this.cloudMode() && this.view.orbitRow() !== null;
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

  protected selectFloor(event: Event): void {
    const select = event.target as HTMLSelectElement;
    const option = this.floorOptions().find((o) => o.value === select.value);
    if (option !== undefined) this.#floors.select(option.name);
    // 選べなかった(移れる地点の無い階名など)ときに表示を今の選択へ戻す。
    const selected = this.#floors.selected();
    select.value = this.floorOptions().find((o) => o.name === selected)?.value ?? 'all';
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
