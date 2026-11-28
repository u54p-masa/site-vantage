// データセットの一覧(左の列の上の枠。機能設計 §2.8・詳細設計 §4.46)。行を押すとそのデータセットを選び、下の枠(PanoramaList)へ chosen を渡す。
// 選んだものは今の地点が替わるまで保ち、それ以外は今の地点のデータセットを選ぶ(dataset-open.ts)。今の地点を含む行に ● を付ける。
// 行は選ぶボタンと、点群の目・色の見本・「#」のボタンを並べる(詳細設計 §4.37・§4.45。目・色の見本・「#」は選ぶデータセットを変えない)。
// 目は点群を出す・消すを入れ替え、Alt を押しながらならそのデータセットだけを出す。消しているデータセットの名前は薄くする。
import { ChangeDetectionStrategy, Component, ElementRef, computed, effect, inject, signal, untracked } from '@angular/core';
import { DatasetStyleService } from '../services/dataset-style.service.ts';
import { colorOfDataset } from '../services/dataset-style.ts';
import { closeColorPicker, colorPickerOpen, openColorPicker } from './color-swatch-picker.ts';
import { DatasetColorPicker } from './dataset-color-picker.ts';
import { BundleSession } from '../services/bundle-session.service.ts';
import { I18nService } from '../services/i18n.service.ts';
import { NavigationService } from '../services/navigation.service.ts';
import { FloorService } from '../services/floor.service.ts';
import { chosenDataset, datasetOfKey, offFloorDatasets, type DatasetChoice } from './dataset-open.ts';

@Component({
  selector: 'be-dataset-list',
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [DatasetColorPicker],
  template: `
    <div class="title">{{ i18n.t('list.title') }}</div>
    @if (groups().length === 0) {
      <div class="empty">{{ i18n.t('list.empty') }}</div>
    }
    @if (groups().length >= 2) {
      <div class="ds-all">
        <span class="all-name">{{ i18n.t('list.allDatasets') }}</span>
        <button
          class="cloud"
          [class.off]="anyCloudHidden()"
          [attr.aria-pressed]="anyCloudHidden() ? 'false' : 'true'"
          data-testid="dataset-cloud-all"
          [title]="i18n.t('list.cloudAllTitle')"
          [attr.aria-label]="i18n.t('list.cloudAllTitle')"
          (click)="toggleAllClouds()"
        >
          <svg viewBox="0 0 16 16" width="14" height="14" aria-hidden="true">
            <path d="M1 8c1.8-3.2 4.2-4.8 7-4.8s5.2 1.6 7 4.8c-1.8 3.2-4.2 4.8-7 4.8S2.8 11.2 1 8z" fill="none" stroke="currentColor" stroke-width="1.4" />
            <circle cx="8" cy="8" r="2.2" fill="currentColor" />
            @if (anyCloudHidden()) {
              <line x1="2" y1="14" x2="14" y2="2" stroke="currentColor" stroke-width="1.6" />
            }
          </svg>
        </button>
      </div>
    }
    @for (g of groups(); track g.position) {
      <div
        class="ds-row"
        [attr.data-testid]="'dataset-' + g.position"
        [class.chosen]="g.position === chosen()"
        [attr.aria-current]="g.position === chosen() ? 'true' : null"
        [class.dim]="offFloor().has(g.position)"
      >
        <button class="pick" [attr.data-testid]="'dataset-pick-' + g.position" (click)="choose(g.position)">
          <span class="here" [attr.data-testid]="g.position === currentDataset() ? 'dataset-here-' + g.position : null" [title]="g.position === currentDataset() ? i18n.t('list.currentTitle') : ''">{{ g.position === currentDataset() ? '●' : '' }}</span>
          <span class="name" [class.cloud-off]="!cloudShown(g.position)">{{ g.name }}</span>
          <span class="count">{{ i18n.t('list.count', { count: g.count }) }}</span>
        </button>
        <button
          class="cloud"
          [class.off]="!cloudShown(g.position)"
          [attr.aria-pressed]="cloudShown(g.position) ? 'true' : 'false'"
          [attr.data-testid]="'dataset-cloud-' + g.position"
          [title]="i18n.t('list.cloudTitle')"
          [attr.aria-label]="i18n.t('list.cloudTitle')"
          (click)="toggleCloud(g.position, $event)"
        >
          <svg viewBox="0 0 16 16" width="14" height="14" aria-hidden="true">
            <path d="M1 8c1.8-3.2 4.2-4.8 7-4.8s5.2 1.6 7 4.8c-1.8 3.2-4.2 4.8-7 4.8S2.8 11.2 1 8z" fill="none" stroke="currentColor" stroke-width="1.4" />
            <circle cx="8" cy="8" r="2.2" fill="currentColor" />
            @if (!cloudShown(g.position)) {
              <line x1="2" y1="14" x2="14" y2="2" stroke="currentColor" stroke-width="1.6" />
            }
          </svg>
        </button>
        <button
          #swatch
          class="color"
          [attr.data-testid]="'dataset-color-' + g.position"
          [attr.data-color]="colorOf(g.position)"
          [style.background]="colorOf(g.position)"
          [title]="i18n.t('list.colorTitle')"
          [attr.aria-label]="i18n.t('list.colorTitle')"
          (click)="togglePicker(g.position, swatch)"
        ></button>
        <button
          class="numbers"
          [class.on]="numbersOn(g.position)"
          [attr.aria-pressed]="numbersOn(g.position) ? 'true' : 'false'"
          [attr.data-testid]="'dataset-numbers-' + g.position"
          [title]="i18n.t('list.numbersTitle')"
          (click)="toggleNumbers(g.position)"
        >#</button>
      </div>
    }
    @if (picker(); as p) {
      <be-dataset-color-picker [position]="p.position" [anchor]="p.anchor" (closed)="closePicker()" />
    }
  `,
  styles: `
    :host { display: block; overflow: auto; background: var(--panel); }
    .title { padding: 8px 10px; color: var(--muted); font-weight: 600; position: sticky; top: 0; z-index: 1; background: var(--panel); }
    .empty { padding: 8px 10px; color: var(--muted); }
    button { display: flex; width: 100%; gap: 6px; border: none; border-radius: 0; background: transparent; text-align: left; }
    .ds-row { display: flex; align-items: center; gap: 4px; padding-right: 6px; }
    .ds-row.chosen { background: var(--panel-2); box-shadow: inset 3px 0 0 var(--accent); }
    .pick { flex: 1; min-width: 0; padding: 5px 8px 5px 4px; font-weight: 600; }
    .pick:hover { background: var(--panel-2); }
    .here { flex: none; width: 12px; color: var(--accent); text-align: center; }
    .color { flex: none; width: 12px; height: 12px; padding: 0; border: 1px solid var(--line); border-radius: 2px; }
    .numbers { flex: none; width: auto; padding: 0 5px; border: 1px solid transparent; border-radius: 3px; color: var(--muted); font-weight: 600; font-size: 12px; line-height: 16px; }
    .ds-all { display: flex; align-items: center; gap: 4px; padding: 2px 8px; border-bottom: 1px solid var(--line); color: var(--muted); }
    .all-name { flex: 1; }
    .cloud { flex: none; width: auto; padding: 0 2px; color: var(--text); line-height: 0; }
    .cloud.off { color: var(--muted); }
    .pick .name.cloud-off { opacity: 0.45; }
    .numbers.on { background: var(--accent); color: #fff; }
    .pick .name { flex: 1; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
    .count { color: var(--muted); font-weight: normal; }
    .dim { opacity: 0.45; }
  `,
})
export class DatasetList {
  protected readonly i18n = inject(I18nService);
  protected readonly nav = inject(NavigationService);
  readonly #session = inject(BundleSession);
  readonly #host = inject(ElementRef<HTMLElement>);
  /** 上の枠で選んだデータセット(今の地点が替わると null へ戻す。詳細設計 §2.20)。 */
  readonly #choice = signal<DatasetChoice | null>(null);
  readonly #floors = inject(FloorService);
  readonly #style = inject(DatasetStyleService);
  /** 色を選ぶ枠(開いた要約・位置・見本。同時に開くのは 1 つ)。 */
  readonly #picker = signal<{ readonly source: unknown; readonly position: number; readonly anchor: HTMLElement } | null>(null);
  /** フロアセレクタの選択(全階は null)。 */
  protected readonly floor = computed(() => this.#floors.selectedFloors());
  /** 行を薄くするデータセット。 */
  protected readonly offFloor = computed(() => {
    const summary = this.#session.summary();
    if (summary === null) return new Set<number>();
    return offFloorDatasets(this.floor(), summary.panoramas, summary.datasets.map((d) => d.position));
  });
  /** 今の地点を含むデータセット(● を付ける行)。 */
  protected readonly currentDataset = computed(() => {
    const key = this.nav.current();
    return key === null ? null : datasetOfKey(key);
  });
  /** 選んでいるデータセットの位置(下の枠へ渡す)。 */
  readonly chosen = computed(() => {
    const summary = this.#session.summary();
    if (summary === null) return null;
    return chosenDataset(this.#choice(), summary, this.nav.current(), summary.datasets.map((d) => d.position));
  });

  /** 開いている色を選ぶ枠(要約が替わったら閉じる)。 */
  protected readonly picker = computed(() => {
    const p = this.#picker();
    return p !== null && p.source === this.#session.summary() && colorPickerOpen(this) ? p : null;
  });

  protected readonly groups = computed(() => {
    const summary = this.#session.summary();
    if (summary === null) return [];
    return summary.datasets.map((d) => ({
      position: d.position,
      name: d.displayName,
      count: summary.panoramas.filter((p) => p.dataset === d.position).length,
    }));
  });

  constructor() {
    // 今の地点が替わるたびに上の枠の選択を外し(今の地点のデータセットを選ぶ)、選んでいる行を見える範囲へ送る。
    effect(() => {
      const key = this.nav.current();
      if (key === null) return;
      untracked(() => this.#choice.set(null));
      requestAnimationFrame(() => {
        const el = (this.#host.nativeElement as HTMLElement).querySelector(`[data-testid="dataset-${this.chosen()}"]`);
        el?.scrollIntoView({ block: 'nearest' });
      });
    });
  }

  /** 行の選ぶボタン: そのデータセットを選ぶ(表示と地点は動かさない)。 */
  protected choose(position: number): void {
    this.#choice.set({ source: this.#session.summary(), key: this.nav.current(), position });
  }

  /** データセットの色(色の見本)。 */
  protected colorOf(position: number): string {
    return colorOfDataset(this.#style.colors(), position);
  }

  /** 「#」が ON か。 */
  protected numbersOn(position: number): boolean {
    return this.#style.numbered().has(position);
  }

  /** 点群を出しているか。 */
  protected cloudShown(position: number): boolean {
    return !this.#style.hiddenClouds().has(position);
  }

  /** 消しているデータセットが 1 つでもあるか。 */
  protected anyCloudHidden(): boolean {
    return this.#style.hiddenClouds().size > 0;
  }

  /** すべての目: 1 つでも消していれば全部出し、全部出していれば全部消す(選ぶデータセットは変えない。§2.11.3)。 */
  protected toggleAllClouds(): void {
    this.#style.setAllClouds(this.anyCloudHidden());
  }

  /** 目: 点群を出す・消すを入れ替え、Alt を押していればそのデータセットだけを出す(選ぶデータセットは変えない)。 */
  protected toggleCloud(position: number, event: Pick<MouseEvent, 'altKey'>): void {
    this.#style.toggleCloud(position, event.altKey);
  }

  protected toggleNumbers(position: number): void {
    this.#style.toggleNumbers(position);
  }

  /** 色の見本: 同じ見本なら閉じ、別の見本ならそちらへ開き直す。 */
  protected togglePicker(position: number, anchor: HTMLElement): void {
    if (this.picker()?.position === position) {
      this.closePicker();
      return;
    }
    this.#picker.set({ source: this.#session.summary(), position, anchor });
    openColorPicker(this);
  }

  protected closePicker(): void {
    closeColorPicker(this);
    this.#picker.set(null);
  }
}
