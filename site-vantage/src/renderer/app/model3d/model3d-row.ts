// 「3D モデル」のタブの行(機能設計 §13.10.1。移植元 MM `right-panel/model3d-view.ts` の行)。
// チェック・アイコン(ホバーで拡大)・タイトル・未保存の印・競合の印と、右端から属性編集・表示・ロックのボタン。
// 行の中のボタンとチェックは選択を変えない。読み込みの失敗は赤の覆いと詳細のボタンを、閉じるまで残す。
// 同時変形が ON のとき、ロックを外した行に参照アイテムの印(照準)と左端の帯を出す(詳細設計 §14.8.7。MM の行のリファレンストグル)。
import { ChangeDetectionStrategy, Component, computed, effect, inject, input, output, signal } from '@angular/core';
import { I18nService } from '../../services/i18n.service.ts';
import { NO_IMAGE_URL } from '../../services/library-catalog.service.ts';
import { Model3dStorageService } from '../../services/model3d-storage.service.ts';
import type { SceneRow } from '../../services/model3d-scene.service.ts';

@Component({
  selector: 'sv-model3d-row',
  changeDetection: ChangeDetectionStrategy.OnPush,
  template: `
    @let r = row();
    @let target = simultaneous() && r.visible && !r.locked;
    <div class="row" [class.selected]="selected()" [class.loading]="r.load === 'loading'" [class.target]="target" data-testid="model3d-row" [attr.data-id]="r.id" (click)="pick.emit()" (dblclick)="focus.emit()">
      <input type="checkbox" data-testid="model3d-row-check" [checked]="checked()" (click)="$event.stopPropagation()" (change)="toggleCheck.emit()" />
      <span class="icon">
        @if (iconUrl(); as url) {
          <img [src]="url" alt="" (error)="iconUrl.set(noImage)" />
        }
      </span>
      <span class="title" [class.shown]="r.visible" data-testid="model3d-row-title">{{ r.working.title }}</span>
      @if (r.conflict !== null) {
        <span class="mark conflict" data-testid="model3d-row-conflict" [title]="i18n.t('model3d.row.conflict')">!</span>
      } @else if (r.dirty) {
        <span class="mark dirty" data-testid="model3d-row-dirty" [title]="i18n.t('model3d.row.dirty')"></span>
      }
      @if (r.load === 'loading') {
        <span class="muted">{{ i18n.t('model3d.row.loading') }}</span>
      }
      <span class="buttons" (click)="$event.stopPropagation()" (dblclick)="$event.stopPropagation()">
        @if (target) {
          <button type="button" class="btn btn-sm reference" [class.on]="reference()" data-testid="model3d-row-reference" [attr.aria-pressed]="reference()" [attr.aria-label]="i18n.t(reference() ? 'model3d.row.referenceItem' : 'model3d.row.setAsReferenceItem')" [title]="i18n.t(reference() ? 'model3d.row.referenceItem' : 'model3d.row.setAsReferenceItem')" (click)="setReference.emit()">
            <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" aria-hidden="true">
              <circle cx="12" cy="12" r="7.5" />
              <circle cx="12" cy="12" r="2.8" [attr.fill]="reference() ? 'currentColor' : 'none'" [attr.stroke]="reference() ? 'none' : 'currentColor'" />
              <path d="M12 2.2v3.4M12 18.4v3.4M2.2 12h3.4M18.4 12h3.4" />
            </svg>
          </button>
        }
        <button type="button" class="btn btn-sm" [class.on]="r.locked" data-testid="model3d-row-lock" [disabled]="r.conflict !== null || (r.locked && !writable())" (click)="toggleLock.emit()">{{ i18n.t(r.locked ? 'model3d.row.locked' : 'model3d.row.unlocked') }}</button>
        <button type="button" class="btn btn-sm" [class.on]="r.visible" data-testid="model3d-row-visible" [disabled]="r.conflict !== null" (click)="toggleVisible.emit()">{{ i18n.t('model3d.row.visible') }}</button>
        @if (writable()) {
          <button type="button" class="btn btn-sm" data-testid="model3d-row-edit" [disabled]="!canWrite() || r.conflict !== null" (click)="edit.emit()">{{ i18n.t('model3d.row.edit') }}</button>
        }
      </span>
      @if (r.load === 'failed' && !errorClosed()) {
        <span class="failed" (click)="$event.stopPropagation()">
          <span>{{ i18n.t('model3d.row.failed') }}</span>
          <button type="button" class="btn btn-sm" data-testid="model3d-row-details" (click)="details.emit()">{{ i18n.t('model3d.row.details') }}</button>
          <button type="button" class="btn btn-sm" (click)="errorClosed.set(true)">×</button>
        </span>
      }
    </div>
  `,
  styles: `
    .row { position: relative; display: flex; align-items: center; gap: 6px; min-height: 30px; padding: 2px 6px; font-size: 12px; border-bottom: 1px solid var(--border); cursor: default; }
    .row:hover { background: var(--hover-bg); }
    .row.selected { background: var(--active-bg); }
    .row.loading { opacity: 0.6; }
    .row.target::before { content: ''; position: absolute; top: 0; bottom: 0; left: 0; width: 4px; background: var(--accent); }
    .reference { display: inline-flex; align-items: center; padding: 0 3px; color: var(--muted); }
    .reference svg { width: 16px; height: 16px; }
    .reference.on { color: var(--accent); }
    .icon { flex: none; width: 22px; height: 22px; background: var(--surface); border: 1px solid var(--border); border-radius: 3px; }
    .icon img { width: 100%; height: 100%; object-fit: contain; transition: transform 0.1s; }
    .icon:hover img { position: relative; z-index: 2; transform: scale(4); transform-origin: left center; background: var(--panel-bg); }
    .title { flex: 1; min-width: 0; overflow: hidden; white-space: nowrap; text-overflow: ellipsis; }
    .title.shown { color: var(--accent); }
    .mark.dirty { flex: none; width: 8px; height: 8px; background: var(--accent); border-radius: 50%; }
    .mark.conflict { flex: none; padding: 0 4px; color: var(--on-emphasis); background: var(--state-danger); border-radius: 3px; font-weight: 700; }
    .muted { color: var(--muted); }
    .buttons { flex: none; display: flex; gap: 2px; }
    .on { color: var(--accent); border-color: var(--accent); }
    .failed { position: absolute; inset: 0; display: flex; align-items: center; justify-content: flex-end; gap: 6px; padding: 0 6px; color: var(--state-danger-text); background: color-mix(in srgb, var(--state-danger) 18%, var(--panel-bg)); border: 1px solid var(--state-danger); }
    .failed span { flex: 1; }
  `,
})
export class Model3dRow {
  protected readonly i18n = inject(I18nService);
  readonly #storage = inject(Model3dStorageService);
  readonly row = input.required<SceneRow>();
  readonly selected = input(false);
  readonly checked = input(false);
  /** 保存先に書けて、知っている版の記録。 */
  readonly writable = input(false);
  /** 書き込みの操作が途中でない。 */
  readonly canWrite = input(true);
  /** 開いているサイトの取り回し番号(アイコンを読む)。 */
  readonly handle = input<number | null>(null);
  /** 同時変形が ON(参照アイテムの印と帯を出す)。 */
  readonly simultaneous = input(false);
  /** この行が参照アイテム。 */
  readonly reference = input(false);
  readonly setReference = output();
  protected readonly noImage = NO_IMAGE_URL;
  readonly pick = output();
  readonly focus = output();
  readonly toggleCheck = output();
  readonly toggleVisible = output();
  readonly toggleLock = output();
  readonly edit = output();
  readonly details = output();
  protected readonly iconUrl = signal<string | null>(null);
  protected readonly errorClosed = signal(false);
  readonly #iconKey = computed(
    () => {
      const r = this.row();
      const handle = this.handle();
      return r.record.hasIcon && handle !== null ? { handle, id: r.id, version: r.version } : null;
    },
    { equal: (a, b) => a?.handle === b?.handle && a?.id === b?.id && a?.version === b?.version },
  );

  constructor() {
    // アイコンは保存先から読む(読めなければアプリの既定の画像。詳細設計 §14.8.8)。版が変われば読み直す。
    effect((onCleanup) => {
      const key = this.#iconKey();
      if (key === null) return;
      let url: string | null = null;
      let alive = true;
      void this.#storage.readFile({ area: 'placementIcon', handle: key.handle, id: key.id }).then((res) => {
        if (!alive) return;
        if (!res.ok) {
          this.iconUrl.set(NO_IMAGE_URL);
          return;
        }
        url = URL.createObjectURL(new Blob([res.value.bytes as Uint8Array<ArrayBuffer>], { type: 'image/png' }));
        this.iconUrl.set(url);
      });
      onCleanup(() => {
        alive = false;
        if (url !== null) URL.revokeObjectURL(url);
      });
    });
    effect(() => {
      if (this.row().load !== 'failed') this.errorClosed.set(false);
    });
  }
}
