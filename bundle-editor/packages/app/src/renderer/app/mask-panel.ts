// マスクの枠(機能設計 §2.6・§2.22・§2.23)。マスクの一覧が残りの高さを使い、その下に選択中のマスクの属性を中身の高さで出す。
import { ChangeDetectionStrategy, Component, inject } from '@angular/core';
import { mask2dCenter } from '../edit/mask-list.ts';
import { findMask } from '../edit/mask-ops.ts';
import { panoKeyOfTarget } from '../../shared/edit-keys.ts';
import { BundleSession } from '../services/bundle-session.service.ts';
import { EditStore } from '../services/edit-store.service.ts';
import { EditViewRef } from './edit-view-ref.ts';
import { MaskAttributes } from './mask-attributes.ts';
import { MaskListPanel } from './mask-list-panel.ts';

@Component({
  selector: 'be-mask-panel',
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [MaskListPanel, MaskAttributes],
  template: `
    <be-mask-list-panel class="list" (choose)="choose($event)" (jump)="jump($event)" (remove)="remove($event)" (hover)="view.hoverId.set($event)" />
    <be-mask-attributes class="attrs" (openPano)="openPano($event)" />
  `,
  styles: `
    :host { display: flex; flex-direction: column; background: var(--panel); border-left: 1px solid var(--line); min-height: 0; }
    .list { flex: 1 1 auto; min-height: 0; }
    .attrs { flex: 0 0 auto; max-height: 50%; overflow: auto; border-top: 1px solid var(--line); }
  `,
})
export class MaskPanel {
  readonly #edit = inject(EditStore);
  readonly #session = inject(BundleSession);
  protected readonly view = inject(EditViewRef);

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
