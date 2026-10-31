// データセットとパノラマの一覧(機能設計 §2.8・§2.22 の「● N」)。開閉と階は dataset-open.ts(既定は畳み、今の地点を含むデータセットを広げる。
// 1 つの階を選んでいるときは他の階の行と、選んだ階の地点を持たないデータセットの見出しを薄くする)。
// 見出しの行は畳む・広げるのボタンと、点群の目・色の見本・「#」のボタンを並べる(詳細設計 §4.37・§4.45。目・色の見本・「#」は畳む・広げるを切り替えない)。
// 目は点群を出す・消すを入れ替え、Alt を押しながらならそのデータセットだけを出す。消しているデータセットの名前は薄くする。
import { ChangeDetectionStrategy, Component, ElementRef, computed, effect, inject, signal, untracked } from '@angular/core';
import { DatasetStyleService } from '../services/dataset-style.service.ts';
import { colorOfDataset } from '../services/dataset-style.ts';
import { closeColorPicker, colorPickerOpen, openColorPicker } from './color-swatch-picker.ts';
import { DatasetColorPicker } from './dataset-color-picker.ts';
import type { SummaryPanorama } from '../../shared/summary.ts';
import { BundleSession } from '../services/bundle-session.service.ts';
import { panoMarks } from '../edit/mask-list.ts';
import { EditStore } from '../services/edit-store.service.ts';
import { HitCountService } from '../services/hit-count.service.ts';
import { I18nService } from '../services/i18n.service.ts';
import { NavigationService } from '../services/navigation.service.ts';
import { FloorService } from '../services/floor.service.ts';
import { NO_OPEN, isRowDimmed, offFloorDatasets, openOf, toggled, withCurrent, withFloor, type DatasetOpenState } from './dataset-open.ts';

@Component({
  selector: 'be-dataset-list',
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [DatasetColorPicker],
  template: `
    <div class="title">{{ i18n.t('list.title') }}</div>
    @if (groups().length === 0) {
      <div class="empty">{{ i18n.t('list.empty') }}</div>
    }
    @for (g of groups(); track g.position) {
      <div class="dataset" [attr.data-testid]="'dataset-' + g.position">
        <div class="head-row" [class.dim]="offFloor().has(g.position)">
          <button class="head" (click)="toggle(g.position)">
            <span class="caret">{{ isOpen(g.position) ? '▾' : '▸' }}</span>
            <span class="name" [class.cloud-off]="!cloudShown(g.position)">{{ g.name }}</span>
            <span class="count">{{ i18n.t('list.count', { count: g.panoramas.length }) }}</span>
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
        @if (isOpen(g.position)) {
          @for (p of g.panoramas; track p.key) {
            <button
              class="pano"
              [attr.data-testid]="'pano-' + p.key"
              [attr.data-key]="p.key"
              [class.selected]="p.key === nav.current()"
              [class.gray]="p.hidden || !p.hasNvr"
              [class.dim]="isRowDimmed(floor(), p.floor)"
              [disabled]="!p.hasNvr"
              (click)="nav.moveTo(p.key)"
            >
              {{ p.name }}
              @if (marks().get(p.key); as n) {
                <span class="mark" [attr.data-testid]="'mark-' + p.key">{{ i18n.t('maskList.mark', { count: n }) }}</span>
              }
              @if (p.hidden) {
                <span class="note">{{ i18n.t('list.hidden') }}</span>
              }
              @if (!p.hasNvr) {
                <span class="note">{{ i18n.t('list.noImage') }}</span>
              }
            </button>
          }
        }
      </div>
    }
    @if (picker(); as p) {
      <be-dataset-color-picker [position]="p.position" [anchor]="p.anchor" (closed)="closePicker()" />
    }
  `,
  styles: `
    :host { display: block; overflow: auto; background: var(--panel); border-right: 1px solid var(--line); }
    .title { padding: 8px 10px; color: var(--muted); font-weight: 600; position: sticky; top: 0; background: var(--panel); }
    .empty { padding: 8px 10px; color: var(--muted); }
    button { display: flex; width: 100%; gap: 6px; border: none; border-radius: 0; background: transparent; text-align: left; }
    .head-row { display: flex; align-items: center; gap: 4px; padding-right: 6px; }
    .head { flex: 1; min-width: 0; padding: 5px 8px; font-weight: 600; }
    .color { flex: none; width: 12px; height: 12px; padding: 0; border: 1px solid var(--line); border-radius: 2px; }
    .numbers { flex: none; width: auto; padding: 0 5px; border: 1px solid transparent; border-radius: 3px; color: var(--muted); font-weight: 600; font-size: 12px; line-height: 16px; }
    .cloud { flex: none; width: auto; padding: 0 2px; color: var(--text); line-height: 0; }
    .cloud.off { color: var(--muted); }
    .head .name.cloud-off { opacity: 0.45; }
    .numbers.on { background: var(--accent); color: #fff; }
    .head .name { flex: 1; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
    .count { color: var(--muted); font-weight: normal; }
    .pano { padding: 3px 8px 3px 28px; font-variant-numeric: tabular-nums; }
    .pano:hover:not(:disabled) { background: var(--panel-2); }
    .pano.selected { background: var(--accent); color: #fff; }
    .gray { color: var(--muted); }
    .dim { opacity: 0.45; }
    .note { font-size: 11px; }
    .mark { margin-left: auto; color: var(--warn); font-size: 11px; }
  `,
})
export class DatasetList {
  protected readonly i18n = inject(I18nService);
  protected readonly nav = inject(NavigationService);
  readonly #session = inject(BundleSession);
  readonly #host = inject(ElementRef<HTMLElement>);
  readonly #open = signal<DatasetOpenState>(NO_OPEN);
  readonly #edit = inject(EditStore);
  readonly #hits = inject(HitCountService);
  readonly #floors = inject(FloorService);
  readonly #style = inject(DatasetStyleService);
  /** 色を選ぶ枠(開いた要約・位置・見本。同時に開くのは 1 つ)。 */
  readonly #picker = signal<{ readonly source: unknown; readonly position: number; readonly anchor: HTMLElement } | null>(null);
  protected readonly isRowDimmed = isRowDimmed;
  /** フロアセレクタの選択(全階は null)。 */
  protected readonly floor = computed(() => this.#floors.selected());
  /** 見出しを薄くするデータセット。 */
  protected readonly offFloor = computed(() => {
    const summary = this.#session.summary();
    if (summary === null) return new Set<number>();
    return offFloorDatasets(this.floor(), summary.panoramas, summary.datasets.map((d) => d.position), this.nav.current());
  });
  /** 効くマスクのある地点の「● N」(機能設計 §2.22)。 */
  protected readonly marks = computed(() => {
    const value = this.#edit.value();
    const summary = this.#session.summary();
    return value === null || summary === null ? new Map<string, number>() : panoMarks(value, this.#hits.results(), summary, this.#hits.availability());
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
      panoramas: summary.panoramas.filter((p: SummaryPanorama) => p.dataset === d.position),
    }));
  });

  constructor() {
    // 今の地点が替わるたびに、その地点を含むデータセットを広げ、行を見える範囲へ送る。
    // 開閉は今の地点の変化だけで追い(開閉と要約は untracked で読む)、利用者が畳んだものを地点が替わるまで広げ直さない。
    effect(() => {
      const key = this.nav.current();
      if (key === null) return;
      untracked(() => this.#open.set(withCurrent(this.#open(), this.#session.summary(), key)));
      requestAnimationFrame(() => {
        const el = (this.#host.nativeElement as HTMLElement).querySelector(`[data-key="${key}"]`);
        el?.scrollIntoView({ block: 'nearest' });
      });
    });
    // フロアセレクタの選択が変わった時点で、選んだ階の地点を持たず今の地点も含まないデータセットを畳む(他の開閉は変えない)。
    effect(() => {
      const floor = this.floor();
      untracked(() => {
        const summary = this.#session.summary();
        if (summary === null) return;
        const off = offFloorDatasets(floor, summary.panoramas, summary.datasets.map((d) => d.position), this.nav.current());
        this.#open.set(withFloor(this.#open(), summary, off));
      });
    });
  }

  protected isOpen(position: number): boolean {
    return openOf(this.#open(), this.#session.summary()).has(position);
  }

  protected toggle(position: number): void {
    this.#open.set(toggled(this.#open(), this.#session.summary(), position));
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

  /** 目: 点群を出す・消すを入れ替え、Alt を押していればそのデータセットだけを出す(畳む・広げるは切り替えない)。 */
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
