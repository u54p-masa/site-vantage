// マスクの枠(機能設計 §2.6.1・§2.22・§2.23)。上にマスクの一覧、下に選択中のマスクの属性を置き、境目のドラッグで高さの比率を変える。
import { ChangeDetectionStrategy, Component, computed, ElementRef, inject, signal } from '@angular/core';
import { mask2dCenter } from '../edit/mask-list.ts';
import { findMask } from '../edit/mask-ops.ts';
import { panoKeyOfTarget } from '../../shared/edit-keys.ts';
import { BundleSession } from '../services/bundle-session.service.ts';
import { EditStore } from '../services/edit-store.service.ts';
import { EditViewRef } from './edit-view-ref.ts';
import { MaskAttributes } from './mask-attributes.ts';
import { MaskListPanel } from './mask-list-panel.ts';
import { readRatio, topPaneRatio, trackSplitDrag, writeRatio } from './split-ratio.ts';

const SPLITTER_PX = 6;
const MIN_PANE_PX = 80;
const LIST_RATIO_KEY = 'bundle-editor.maskListRatio';
const LIST_RATIO_DEFAULT = 0.55;

@Component({
  selector: 'be-mask-panel',
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [MaskListPanel, MaskAttributes],
  host: { '[style.grid-template-rows]': 'rows()' },
  template: `
    <be-mask-list-panel class="list" (choose)="choose($event)" (jump)="jump($event)" (remove)="remove($event)" (hover)="view.hoverId.set($event)" />
    <div class="splitter" data-testid="mask-splitter" (pointerdown)="startSplit($event)"></div>
    <be-mask-attributes class="attrs" (openPano)="openPano($event)" />
  `,
  styles: `
    :host { display: grid; grid-template-columns: minmax(0, 1fr); background: var(--panel); min-height: 0; }
    .list { min-height: 0; }
    .attrs { min-height: 0; overflow: auto; }
    .splitter { cursor: row-resize; background: var(--line); touch-action: none; }
    .splitter:hover { background: var(--accent); }
  `,
})
export class MaskPanel {
  readonly #edit = inject(EditStore);
  readonly #session = inject(BundleSession);
  protected readonly view = inject(EditViewRef);
  readonly #host = inject<ElementRef<HTMLElement>>(ElementRef);
  /** 枠の中で一覧が占める比率(境目のドラッグで変え、localStorage に覚える)。 */
  protected readonly listRatio = signal(readRatio(LIST_RATIO_KEY, LIST_RATIO_DEFAULT));
  protected readonly rows = computed(() => {
    const r = this.listRatio();
    return `minmax(${MIN_PANE_PX}px, ${r}fr) ${SPLITTER_PX}px minmax(${MIN_PANE_PX}px, ${1 - r}fr)`;
  });

  /** 一覧と属性の境目のドラッグ。上下の枠はそれぞれ MIN_PANE_PX 以上を残す。 */
  protected startSplit(e: PointerEvent): void {
    const grab = e.clientY - (e.target as HTMLElement).getBoundingClientRect().top;
    trackSplitDrag(
      e,
      (ev) => {
        const rect = this.#host.nativeElement.getBoundingClientRect();
        const r = topPaneRatio(ev.clientY, rect.top, rect.height, SPLITTER_PX, MIN_PANE_PX, grab);
        if (r !== null) this.listRatio.set(r);
      },
      () => writeRatio(LIST_RATIO_KEY, this.listRatio()),
    );
  }

  /** 項目をクリック: 選択中にするだけで、表示と視点は動かさない(§2.22)。 */
  protected choose(id: string): void {
    const value = this.#edit.value();
    if (value === null || findMask(value, id) === null) return;
    this.#edit.select(id);
  }

  /** 項目をダブルクリック: 選択中にして、ボリュームは点群表示で全体を収め、2D マスクは対象の地点で中心の方向を向く(§2.22)。 */
  protected jump(id: string): void {
    const value = this.#edit.value();
    const summary = this.#session.summary();
    const found = value === null ? null : findMask(value, id);
    if (found === null || summary === null) return;
    this.#edit.select(id);
    if (found.kind === 'volume') {
      this.view.controller?.focusVolume(found.mask);
      return;
    }
    const key = panoKeyOfTarget(summary, found.mask.target);
    const [lat, lon] = mask2dCenter(found.mask);
    if (key !== null) this.view.controller?.lookAtLatLon(key, lat, lon);
  }

  /** 項目の削除のボタン: 確かめずに消す(取り消しで戻せる。§2.22)。書き出し中は EditStore が受けない。 */
  protected remove(id: string): void {
    this.#edit.remove(id);
  }

  /** 写るパノラマ・対象のパノラマを選ぶ: そのパノラマへ移り、マスクの中心の方向を向く。 */
  protected openPano(event: { key: string; id: string }): void {
    const value = this.#edit.value();
    const found = value === null ? null : findMask(value, event.id);
    if (found === null || event.key === '') return;
    if (found.kind === 'mask2d') {
      const [lat, lon] = mask2dCenter(found.mask);
      this.view.controller?.lookAtLatLon(event.key, lat, lon);
      return;
    }
    this.view.controller?.lookAtVolume(event.key, found.mask);
  }
}
