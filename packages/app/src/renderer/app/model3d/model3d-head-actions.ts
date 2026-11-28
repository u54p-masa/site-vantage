// 3D モデルの操作パネルの見出しのボタン(ロック・表示。詳細設計 §14.14.7、§64.5)。mmview2 `cad-model-float-menu.ts` の `.header-row` の写し。
// 埋め込みの見出しの行と浮いた窓の移動ハンドルの両方が同じ 2 つを置くので、1 つの部品にする。ゴースト意匠で、ON(アンロック中・表示中)は塗り。
import { ChangeDetectionStrategy, Component, computed, inject, input } from '@angular/core';
import { I18nService } from '../../services/i18n.service.ts';
import { type SceneRow, Model3dSceneService } from '../../services/model3d-scene.service.ts';
import { Model3dStorageService } from '../../services/model3d-storage.service.ts';
import { PlacementCatalogService } from '../../services/placement-catalog.service.ts';
import { Model3dIcon } from './model3d-icon.ts';

@Component({
  selector: 'sv-model3d-head-actions',
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [Model3dIcon],
  template: `
    @let r = row();
    <!-- ロックトグルは表示中 ∧ 書けるときだけ描く。アンロック中(動かせる状態)を青(on)で示す -->
    @if (r.visible && writable()) {
      <button type="button" class="icon-btn" [class.on]="!r.locked" data-testid="model3d-ops-lock" [title]="i18n.t(r.locked ? 'model3d.ops.unlock' : 'model3d.ops.lock')" [attr.aria-label]="i18n.t(r.locked ? 'model3d.ops.unlock' : 'model3d.ops.lock')" (pointerdown)="$event.stopPropagation()" (click)="scene.setLocked(r.id, !r.locked)">
        <sv-m3d-icon class="icon" [name]="r.locked ? 'lock' : 'unlock'" />
      </button>
    }
    <button type="button" class="icon-btn" [class.on]="r.visible" data-testid="model3d-ops-visible" [title]="i18n.t(r.visible ? 'model3d.ops.hide' : 'model3d.ops.show')" [attr.aria-label]="i18n.t(r.visible ? 'model3d.ops.hide' : 'model3d.ops.show')" (pointerdown)="$event.stopPropagation()" (click)="catalog.setVisible(r.id, !r.visible)">
      <sv-m3d-icon class="icon" [name]="r.visible ? 'show' : 'hide'" />
    </button>
  `,
  styles: `
    :host { display: flex; align-items: center; gap: 2px; }
    /* バーに馴染むゴーストスタイル(枠・背景なし、ホバーで色付け)。ON(塗りの面)の枠は替えない */
    .icon-btn { flex: none; display: flex; align-items: center; justify-content: center; width: 24px; height: 22px; padding: 0; border: 1px solid transparent; border-radius: 4px; background: transparent; color: var(--muted); cursor: pointer; transition: transform 0.05s ease, background-color 0.1s ease, border-color 0.1s ease, color 0.1s ease; }
    .icon-btn:hover:not([aria-disabled='true']):not(.on) { border-color: var(--accent); color: var(--accent); }
    .icon-btn:active:not([aria-disabled='true']) { transform: scale(0.9); }
    .icon-btn.on { background: var(--accent-emphasis); border-color: var(--accent-emphasis); color: #fff; }
    .icon-btn.on:hover:not([aria-disabled='true']) { background-image: linear-gradient(rgb(0 0 0 / 10%), rgb(0 0 0 / 10%)); }
    .icon-btn .icon { width: 14px; height: 14px; }
    .icon-btn:focus-visible { box-shadow: inset 0 0 0 2px var(--accent); outline: none; }
    .icon-btn.on:focus-visible { box-shadow: inset 0 0 0 2px var(--surface); }
  `,
})
export class Model3dHeadActions {
  protected readonly i18n = inject(I18nService);
  protected readonly scene = inject(Model3dSceneService);
  protected readonly catalog = inject(PlacementCatalogService);
  readonly #storage = inject(Model3dStorageService);
  readonly row = input.required<SceneRow>();
  protected readonly writable = computed(() => (this.#storage.status()?.placementsWritable ?? false) && this.row().writable);
}
