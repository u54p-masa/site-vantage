// 「3D モデル」の区画の行(機能設計 §13.10.1・§13.27、詳細設計 §14.14.6。移植元 MM `right-panel/model3d-view.ts` の .model-row)。
// チェック・28 px の丸いアイコン(1 秒指すと元の大きさで拡大)・タイトルと未保存の印・メモ、右端に参照アイテム・ロック・表示・属性編集のアイコンのボタン。
// 行の中のボタンとチェックは選択を変えない。読み込み中は半透明にして回る印を重ね、読み込みの失敗は赤の覆いと詳細・閉じるを、閉じるまで残す。
// 同時変形が ON のとき、表示中でロックを外した行に参照アイテムの印と左端の帯を出す(詳細設計 §14.8.7。MM の行のリファレンストグル)。
// 描画モデル(.svdraw)で書ける行には属性編集の左に「描画を編集」を出す。押せるのは表示中・読み込み済みのとき(詳細設計 §69.9)。
import { ChangeDetectionStrategy, Component, DestroyRef, computed, effect, inject, input, output, signal, untracked } from '@angular/core';
import { HideVolumeService } from '../../services/hide-volume.service.ts';
import { I18nService } from '../../services/i18n.service.ts';
import { FILE_NAME_ATTRIBUTE } from '../../services/model-load.service.ts';
import { isDrawModelFile } from '../../view/model3d/draw-model.ts';
import { NO_IMAGE_URL } from '../../services/library-catalog.service.ts';
import { Model3dStorageService } from '../../services/model3d-storage.service.ts';
import { type SceneRow, attributeOf } from '../../services/model3d-scene.service.ts';
import { Model3dIcon } from './model3d-icon.ts';
import { Model3dUiState } from './model3d-ops-panel.ts';

/** アイコンを指してから拡大するまで(MM と同じ 1 秒)。 */
const ICON_ZOOM_DELAY_MS = 1000;
/** 拡大の上限(長辺)。 */
const ICON_ZOOM_MAX = 256;
/** 行のアイコンの大きさ(これ以下の画像は拡大しない)。 */
const ICON_SIZE = 28;

interface IconZoom {
  readonly url: string;
  readonly top: number;
  readonly left: number;
  readonly width: number;
  readonly height: number;
}

@Component({
  selector: 'sv-model3d-row',
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [Model3dIcon],
  template: `
    @let r = row();
    @let target = simultaneous() && r.visible && !r.locked;
    @let loading = r.load === 'loading';
    <div class="model-row" [class.selected]="selected()" [class.loading]="loading" [class.multi-target]="target" data-testid="model3d-row" [attr.data-id]="r.id" (click)="pick.emit()" (dblclick)="focus.emit()">
      <div class="model-row-top">
        <input type="checkbox" class="row-check" data-testid="model3d-row-check" [checked]="checked()" [disabled]="loading" (click)="$event.stopPropagation()" (change)="toggleCheck.emit()" />
        @if (iconUrl(); as url) {
          <img class="poi-icon" [src]="url" alt="" (error)="iconUrl.set(noImage)" (pointerenter)="zoomEnter($event, url)" (pointerleave)="zoomHide()" />
        } @else {
          <span class="poi-icon poi-icon-fallback"></span>
        }
        <div class="model-info">
          <div class="model-title-line">
            <span class="model-title" [class.shown]="r.visible" data-testid="model3d-row-title">{{ r.working.title }}</span>
            @if (r.conflict !== null) {
              <span class="conflict-mark" data-testid="model3d-row-conflict" [title]="i18n.t('model3d.row.conflict')">!</span>
            } @else if (r.dirty) {
              <span class="dirty-mark" role="img" data-testid="model3d-row-dirty" [attr.aria-label]="i18n.t('model3d.row.dirty')" [title]="i18n.t('model3d.row.dirty')"></span>
            }
          </div>
          @if (r.working.description) {
            <span class="model-content" data-testid="model3d-row-memo">{{ r.working.description }}</span>
          }
        </div>
        <div class="model-status" (click)="$event.stopPropagation()" (dblclick)="$event.stopPropagation()">
          @if (target) {
            <button type="button" class="status-icon reference-toggle" [class.on]="reference()" data-testid="model3d-row-reference" [attr.aria-pressed]="reference()" [attr.aria-label]="i18n.t(reference() ? 'model3d.row.referenceItem' : 'model3d.row.setAsReferenceItem')" [title]="i18n.t(reference() ? 'model3d.row.referenceItem' : 'model3d.row.setAsReferenceItem')" [attr.aria-disabled]="loading || null" (click)="!loading && setReference.emit()">
              <sv-m3d-icon [name]="reference() ? 'referenceOn' : 'reference'" />
            </button>
          }
          <!-- ロックは表示中で書ける行にだけ描く(MM app-shell REQ-101。アンロック中はアクセント色) -->
          @if (r.visible && writable()) {
            <button type="button" class="status-icon" [class.on]="!r.locked" data-testid="model3d-row-lock" [attr.aria-label]="i18n.t(r.locked ? 'model3d.row.unlock' : 'model3d.row.lock')" [title]="i18n.t(r.locked ? 'model3d.row.unlock' : 'model3d.row.lock')" [attr.aria-disabled]="loading || r.conflict !== null || null" (click)="!loading && r.conflict === null && toggleLock.emit()">
              <sv-m3d-icon [name]="r.locked ? 'lock' : 'unlock'" />
            </button>
          }
          <button type="button" class="status-icon" [class.on]="r.visible" data-testid="model3d-row-visible" [attr.aria-label]="i18n.t(r.visible ? 'model3d.row.hide' : 'model3d.row.show')" [title]="i18n.t(r.visible ? 'model3d.row.hide' : 'model3d.row.show')" [attr.aria-disabled]="loading || r.conflict !== null || null" (click)="!loading && r.conflict === null && toggleVisible.emit()">
            <sv-m3d-icon [name]="r.visible ? 'show' : 'hide'" />
          </button>
          @if (writable() && drawable()) {
            <button type="button" class="status-icon" data-testid="model3d-row-draw-edit" [attr.aria-label]="i18n.t('model3d.row.drawEdit')" [title]="i18n.t('model3d.row.drawEdit')" [attr.aria-disabled]="drawEditDisabled() || null" (click)="!drawEditDisabled() && drawEdit.emit()">
              <sv-m3d-icon name="drawEdit" />
            </button>
          }
          @if (writable()) {
            <button type="button" class="status-icon attr-edit-btn" data-testid="model3d-row-edit" [attr.aria-label]="i18n.t('model3d.row.edit')" [title]="i18n.t('model3d.row.edit')" [attr.aria-disabled]="editDisabled() || null" (click)="!editDisabled() && edit.emit()">
              <sv-m3d-icon name="edit" />
            </button>
          }
        </div>
      </div>
      @if (loading) {
        <div class="row-loading-overlay" data-testid="model3d-row-loading"><sv-m3d-icon class="spinner" name="spinner" /></div>
      }
      @if (r.load === 'failed' && !errorClosed()) {
        <div class="row-error-overlay" (click)="$event.stopPropagation()" (dblclick)="$event.stopPropagation()">
          <span class="row-error-text">{{ i18n.t('model3d.row.failed') }}</span>
          <button type="button" class="row-error-detail" data-testid="model3d-row-details" [title]="i18n.t('model3d.row.details')" [attr.aria-label]="i18n.t('model3d.row.details')" (click)="details.emit()"><sv-m3d-icon name="info" /></button>
          <button type="button" class="row-error-close" data-testid="model3d-row-error-close" [title]="i18n.t('model3d.row.close')" [attr.aria-label]="i18n.t('model3d.row.close')" (click)="errorClosed.set(true)"><sv-m3d-icon name="close" /></button>
        </div>
      }
    </div>
    @if (zoom(); as z) {
      <div class="icon-zoom" role="tooltip" [style.top.px]="z.top" [style.left.px]="z.left">
        <img [src]="z.url" alt="" [style.width.px]="z.width" [style.height.px]="z.height" />
      </div>
    }
  `,
  styles: `
    :host { display: block; }
    /* MM .model-row ほか(行の高さはダブルクリックでタイトルの文字選択を起こさない) */
    .model-row { position: relative; display: flex; flex-direction: column; gap: 4px; padding: 7px 8px; border-bottom: 1px solid var(--border); cursor: pointer; user-select: none; }
    .model-row:hover { background: var(--hover-bg); }
    .model-row.selected { background: var(--active-bg); }
    .model-row.multi-target { box-shadow: inset 4px 0 0 var(--accent); }
    .model-row.loading { pointer-events: none; cursor: default; }
    .model-row.loading .model-row-top { opacity: 0.45; }
    .row-loading-overlay { position: absolute; inset: 0; display: flex; align-items: center; justify-content: center; background: color-mix(in srgb, var(--panel-bg) 55%, transparent); }
    .spinner { width: 18px; height: 18px; color: var(--accent); animation: m3d-row-spin 0.8s linear infinite; }
    @keyframes m3d-row-spin { to { transform: rotate(360deg); } }
    .row-error-overlay { position: absolute; inset: 0; display: flex; align-items: center; gap: 4px; padding: 0 6px; background: color-mix(in srgb, #8f1420 58%, transparent); backdrop-filter: blur(1px); cursor: default; }
    .row-error-text { flex: 1; min-width: 0; padding: 2px 6px; border-radius: 4px; background: rgba(0, 0, 0, 0.28); font-size: 11px; font-weight: 700; color: #fff; text-shadow: 0 1px 1px rgba(0, 0, 0, 0.6); overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
    .row-error-detail, .row-error-close { flex: none; display: flex; align-items: center; justify-content: center; width: 22px; height: 22px; padding: 0; border: none; border-radius: 50%; background: rgba(0, 0, 0, 0.28); color: #fff; cursor: pointer; }
    .row-error-detail:hover, .row-error-close:hover { background: rgba(0, 0, 0, 0.48); }
    .row-error-detail sv-m3d-icon, .row-error-close sv-m3d-icon { width: 14px; height: 14px; filter: drop-shadow(0 1px 1px rgba(0, 0, 0, 0.5)); }
    .model-row-top { display: flex; align-items: center; gap: 6px; min-width: 0; }
    .row-check { flex: none; margin: 0; }
    .poi-icon { flex: none; width: 28px; height: 28px; border-radius: 50%; object-fit: contain; }
    .poi-icon-fallback { background: var(--border); }
    .model-info { display: flex; flex-direction: column; min-width: 0; flex: 1; }
    .model-title-line { display: flex; align-items: center; gap: 5px; min-width: 0; }
    .model-title { min-width: 0; font-size: 13px; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
    .model-title.shown { color: var(--accent); }
    .dirty-mark { flex: none; width: 7px; height: 7px; border-radius: 50%; background: var(--accent); }
    .conflict-mark { flex: none; padding: 0 4px; font-size: 10px; font-weight: 700; line-height: 14px; color: #fff; background: #d1242f; border-radius: 3px; }
    .model-content { font-size: 11px; color: var(--faint); overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
    .model-status { flex: none; display: flex; align-items: center; gap: 4px; }
    .status-icon { display: flex; align-items: center; justify-content: center; width: 20px; height: 20px; padding: 0; border: none; border-radius: 4px; background: none; color: var(--muted); cursor: pointer; transition: background-color 0.1s ease, color 0.1s ease; }
    .status-icon:hover:not([aria-disabled='true']) { color: var(--accent); background: var(--hover-bg); }
    .status-icon[aria-disabled='true'] { opacity: 0.4; cursor: default; }
    .status-icon:focus-visible { box-shadow: inset 0 0 0 2px var(--accent); outline: none; }
    .status-icon.on { color: var(--accent); }
    .icon-zoom { position: fixed; z-index: var(--z-menu, 30); pointer-events: none; padding: 4px; background: var(--app-bg); border: 1px solid var(--border); box-shadow: 0 8px 24px var(--shadow); }
    .icon-zoom img { display: block; object-fit: contain; }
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
  readonly drawEdit = output();
  readonly details = output();
  protected readonly iconUrl = signal<string | null>(null);
  protected readonly errorClosed = signal(false);
  protected readonly zoom = signal<IconZoom | null>(null);
  #zoomTimer: ReturnType<typeof setTimeout> | null = null;
  protected readonly editDisabled = computed(() => !this.canWrite() || this.row().conflict !== null || this.row().load === 'loading');
  /** 描画モデルの行(mmviewCadFilename が .svdraw)。 */
  protected readonly drawable = computed(() => isDrawModelFile(attributeOf(this.row().working, FILE_NAME_ATTRIBUTE) ?? ''));
  /** スペースクリアのセッション(詳細設計 §62.22。提供されていなければ無いとみなす)。 */
  readonly #hide = inject(HideVolumeService, { optional: true });
  /** 描画を編集はスペースクリアのセッション・よそのセッション(パノラマのマスク)の間も押せない(§62.22・§62.28.7)。 */
  protected readonly drawEditDisabled = computed(() => this.editDisabled() || !this.row().visible || this.row().load !== 'ready' || (this.#hide?.busySession() ?? false));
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
        this.zoomHide();
        if (url !== null) URL.revokeObjectURL(url);
      });
    });
    effect(() => {
      if (this.row().load !== 'failed') this.errorClosed.set(false);
    });
    // 区画の一覧をスクロールしたら拡大を閉じる(MM `(scroll)="iconZoom.hide()"`)。
    const ui = inject(Model3dUiState);
    effect(() => {
      ui.listScrolled();
      untracked(() => this.zoomHide());
    });
    inject(DestroyRef).onDestroy(() => this.zoomHide());
  }

  /** 1 秒指したら、元の大きさ(長辺 256 px まで)が 28 px より大きいときだけ行のアイコンの右に拡大を出す(MM `iconZoom.enter`)。 */
  protected zoomEnter(event: PointerEvent, url: string): void {
    this.zoomHide();
    const img = event.currentTarget as HTMLImageElement;
    this.#zoomTimer = setTimeout(() => {
      this.#zoomTimer = null;
      const w = img.naturalWidth;
      const h = img.naturalHeight;
      if (Math.max(w, h) <= ICON_SIZE) return;
      const k = Math.min(1, ICON_ZOOM_MAX / Math.max(w, h));
      const rect = img.getBoundingClientRect();
      this.zoom.set({ url, top: rect.top, left: rect.right + 8, width: Math.round(w * k), height: Math.round(h * k) });
    }, ICON_ZOOM_DELAY_MS);
  }

  protected zoomHide(): void {
    if (this.#zoomTimer !== null) clearTimeout(this.#zoomTimer);
    this.#zoomTimer = null;
    this.zoom.set(null);
  }
}
