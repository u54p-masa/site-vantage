// 右パネル「ビュープリセット」の区画(機能設計 §70.3、詳細設計 §70.9)。型はスペースクリアの区画(hide-volume-panel.ts)と同じで、
// 上から 見出し(題・i アイコン・名前の絞り込み欄)・コマンドバー・一覧・保存と編集のパネルの埋め込み(分割ハンドル付き)・知らせの行を置く。
// 一覧の状態(選択・並べ替え・名前の文字列・再現した行の印)は ViewPresetService が持ち、この部品は埋め込みの高さのドラッグの暫定値とサムネイルの拡大表示だけを持つ。
import { ChangeDetectionStrategy, Component, DestroyRef, ElementRef, computed, inject, signal } from '@angular/core';
import type { ViewPreset } from '../../shared/view-preset-api.ts';
import { I18nService } from '../services/i18n.service.ts';
import { SettingsService } from '../services/settings.service.ts';
import { SiteService } from '../services/site.service.ts';
import { ViewPresetService } from '../services/view-preset.service.ts';
import { HIDE_EMBED_SPLIT, HIDE_SORT_ICONS, HIDE_VOLUME_ICONS, resolveHideEmbedHeight } from './hide-volume-ui.ts';
import { Model3dIcon } from './model3d/model3d-icon.ts';
import { SvTooltip } from './tooltip.ts';
import { ViewPresetEditor } from './view-preset-editor.ts';

/** 並べ替えのボタンのツールチップ(機能設計 §70.3.2)。 */
const SORT_LABEL_KEYS = { default: 'viewPreset.sort.default', asc: 'viewPreset.sort.asc', desc: 'viewPreset.sort.desc' } as const;
/** サムネイルの拡大表示までの指し続ける時間(ms)・アイコンからの空き(px)・画面の端からの空き(px)(機能設計 §70.3.4)。 */
export const ZOOM_DELAY_MS = 1000;
export const ZOOM_GAP_PX = 8;
export const ZOOM_SIZE_PX = 256;

/** 拡大表示の置き場(左に収まれば左、だめなら右、どちらもだめなら画面の右端から 8 px。上下は画面に収める)。 */
export function zoomPlacement(icon: { readonly left: number; readonly right: number; readonly top: number }, size: number, viewport: { readonly width: number; readonly height: number }): { readonly left: number; readonly top: number } {
  const s = Math.min(size, viewport.width - 2 * ZOOM_GAP_PX, viewport.height - 2 * ZOOM_GAP_PX);
  let left = icon.left - ZOOM_GAP_PX - s;
  if (left < ZOOM_GAP_PX) left = icon.right + ZOOM_GAP_PX + s <= viewport.width - ZOOM_GAP_PX ? icon.right + ZOOM_GAP_PX : viewport.width - ZOOM_GAP_PX - s;
  const top = Math.min(Math.max(icon.top, ZOOM_GAP_PX), viewport.height - ZOOM_GAP_PX - s);
  return { left, top };
}

@Component({
  selector: 'sv-view-preset-panel',
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [Model3dIcon, SvTooltip, ViewPresetEditor],
  template: `
    <div class="head" data-testid="view-preset-panel-head">
      <span class="head-title">{{ i18n.t('viewPreset.title') }}</span>
      <span class="head-info" data-testid="view-preset-info" [svTooltip]="i18n.t('viewPreset.info')" [attr.aria-label]="i18n.t('viewPreset.info')" tabindex="0">
        <svg class="icon" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" aria-hidden="true"><circle cx="12" cy="12" r="9" /><path d="M12 11v6M12 7.5v.01" /></svg>
      </span>
      <div class="head-search-wrap">
        <input type="text" class="head-search" data-testid="view-preset-search" [placeholder]="i18n.t('viewPreset.filter')" [value]="presets.query()" (input)="presets.query.set($any($event.target).value)" />
        @if (presets.query()) {
          <button type="button" class="head-search-clear" data-testid="view-preset-search-clear" [svTooltip]="i18n.t('model3d.panel.clearSearch')" [attr.aria-label]="i18n.t('model3d.panel.clearSearch')" (click)="presets.query.set('')">
            <svg class="icon" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" aria-hidden="true">@for (d of icons.close; track $index) {<path [attr.d]="d" />}</svg>
          </button>
        }
      </div>
    </div>
    @if (site.openHandle() === null) {
      <p class="empty" data-testid="view-preset-no-site">{{ i18n.t('viewPreset.noSite') }}</p>
    } @else {
      <div class="command-bar">
        <button type="button" class="cmd-btn" data-testid="view-preset-select-all" [svTooltip]="i18n.t('viewPreset.selectAll')" [attr.aria-label]="i18n.t('viewPreset.selectAll')" (click)="presets.selectAll()">
          <svg class="icon" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" aria-hidden="true">@for (d of icons.selectAll; track $index) {<path [attr.d]="d" />}</svg>
        </button>
        <button type="button" class="cmd-btn" data-testid="view-preset-clear-selection" [svTooltip]="i18n.t('viewPreset.clearSelection')" [attr.aria-label]="i18n.t('viewPreset.clearSelection')" (click)="presets.clearChecked()">
          <svg class="icon" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" aria-hidden="true">@for (d of icons.clearSelection; track $index) {<path [attr.d]="d" />}</svg>
        </button>
        <span class="group-gap"></span>
        <button type="button" class="cmd-btn" data-testid="view-preset-sort" [class.active]="presets.sort() !== 'default'" [attr.data-sort]="presets.sort()" [svTooltip]="i18n.t(sortLabel())" [attr.aria-label]="i18n.t(sortLabel())" (click)="presets.cycleSort()">
          <svg class="icon" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" aria-hidden="true">@for (d of icons[sortIcons[presets.sort()]]; track $index) {<path [attr.d]="d" />}</svg>
        </button>
        <span class="spacer"></span>
        @if (presets.presets().length > 0) {
          <button type="button" class="cmd-btn" data-testid="view-preset-delete-selected" [svTooltip]="i18n.t('viewPreset.remove.button')" [attr.aria-label]="i18n.t('viewPreset.remove.button')" [attr.aria-disabled]="presets.checked().size === 0 || null" (click)="remove()">
            <svg class="icon" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" aria-hidden="true">@for (d of icons.trash; track $index) {<path [attr.d]="d" />}</svg>
          </button>
          <span class="group-gap"></span>
        }
        <button type="button" class="cmd-btn" data-testid="view-preset-add" [svTooltip]="i18n.t('viewPreset.add')" [attr.aria-label]="i18n.t('viewPreset.add')" [attr.aria-disabled]="saving() || null" (click)="add()">
          <svg class="icon" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" aria-hidden="true">@for (d of icons.add; track $index) {<path [attr.d]="d" />}</svg>
        </button>
      </div>
      @if (presets.state() === 'ready' && presets.presets().length === 0) {
        <p class="empty" data-testid="view-preset-empty">{{ i18n.t('viewPreset.empty') }}</p>
      } @else if (presets.state() === 'ready' && presets.rows().length === 0) {
        <p class="empty" data-testid="view-preset-no-match">{{ i18n.t('viewPreset.noMatch') }}</p>
      } @else {
        <ul class="list" data-testid="view-preset-list" (scroll)="hideZoom()">
          @for (p of presets.rows(); track p.id) {
            <li class="row" data-testid="view-preset-row" [attr.data-id]="p.id" [class.restored]="presets.restoredId() === p.id" [class.checked]="presets.checked().has(p.id)" (click)="onRowClick(p, $event)">
              <input type="checkbox" class="row-check" data-testid="view-preset-row-check" [checked]="presets.checked().has(p.id)" [attr.aria-label]="i18n.t('viewPreset.check')" (change)="presets.toggleChecked(p.id)" />
              @if (p.thumb !== null) {
                <img class="thumb" data-testid="view-preset-thumb" [src]="p.thumb" alt="" (mouseenter)="startZoom(p, $event)" (mouseleave)="hideZoom()" />
              } @else {
                <span class="thumb thumb-fallback" data-testid="view-preset-thumb-none" [attr.aria-label]="i18n.t('viewPreset.noThumb')"></span>
              }
              <div class="info">
                <span class="name" data-testid="view-preset-row-name">{{ p.name }}</span>
                <span class="meta">{{ i18n.t(p.state.display === 'pano' ? 'viewPreset.summary.pano' : 'viewPreset.summary.cloud') }}</span>
                @if (p.memo !== '') {
                  <span class="memo" data-testid="view-preset-row-memo">{{ p.memo }}</span>
                }
              </div>
              <button type="button" class="status-icon" data-testid="view-preset-edit" [attr.aria-disabled]="saving() || null" [svTooltip]="i18n.t('viewPreset.edit')" svTooltipPosition="left" [attr.aria-label]="i18n.t('viewPreset.edit')" (click)="edit(p.id)">
                <svg class="icon" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" aria-hidden="true">@for (d of icons.edit; track $index) {<path [attr.d]="d" />}</svg>
              </button>
            </li>
          }
        </ul>
      }
      @if (embedShown()) {
        @if (embedHeight(); as h) {
          <div class="embed-splitter" data-testid="view-preset-embed-split" role="separator" aria-orientation="horizontal" (pointerdown)="startSplit($event)"></div>
          <div class="embed-host" data-testid="view-preset-embed" [style.height.px]="h">
            <div class="embed-header">
              <span class="embed-title" data-testid="view-preset-embed-title">{{ embedTitle() }}</span>
              <button type="button" class="embed-btn pop" data-testid="view-preset-panel-float" [svTooltip]="i18n.t('model3d.dock.undock')" svTooltipPosition="left" [attr.aria-label]="i18n.t('model3d.dock.undock')" (click)="undock()"><sv-m3d-icon name="undock" /></button>
              <button type="button" class="embed-btn" data-testid="view-preset-embed-close" [svTooltip]="i18n.t('viewPreset.editor.close')" svTooltipPosition="left" [attr.aria-label]="i18n.t('viewPreset.editor.close')" (click)="presets.cancel()">
                <svg class="close-icon" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" aria-hidden="true">@for (d of icons.close; track $index) {<path [attr.d]="d" />}</svg>
              </button>
            </div>
            <div class="embed-body"><sv-view-preset-editor /></div>
          </div>
        }
      }
      @if (presets.message(); as m) {
        <p class="notice" role="status" data-testid="view-preset-notice">{{ i18n.t(m.key, m.params) }}</p>
      }
    }
    @if (zoom(); as z) {
      <img class="zoom" data-testid="view-preset-thumb-zoom" [src]="z.src" alt="" [style.left.px]="z.left" [style.top.px]="z.top" [style.width.px]="z.size" [style.height.px]="z.size" />
    }
  `,
  styles: `
    :host { display: flex; flex-direction: column; flex: 1; min-height: 0; }
    .head { flex: none; display: flex; align-items: center; height: 34px; padding: 0 6px 0 12px; font-size: 13px; font-weight: 600; border-bottom: 1px solid var(--border); }
    .head-title { flex: none; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
    .head-info { flex: none; display: flex; align-items: center; margin-left: 4px; color: var(--muted); }
    .head-info .icon { width: 15px; height: 15px; }
    .head-search-wrap { flex: 1; min-width: 40px; display: flex; align-items: center; gap: 2px; margin: 0 6px; }
    .head-search { flex: 1; min-width: 0; height: 24px; box-sizing: border-box; padding: 0 8px; font-size: 12px; font-weight: 400; color: var(--app-fg); background: var(--surface); border: 1px solid var(--border); border-radius: 4px; }
    .head-search-clear { flex: none; display: flex; align-items: center; justify-content: center; width: 20px; height: 20px; padding: 0; color: var(--muted); background: none; border: none; border-radius: 4px; cursor: pointer; }
    .head-search-clear .icon { width: 13px; height: 13px; pointer-events: none; }
    .command-bar { flex: none; display: flex; flex-wrap: wrap; align-items: center; gap: 2px; margin: 8px 8px 6px; }
    .cmd-btn { display: flex; align-items: center; justify-content: center; width: 26px; height: 26px; padding: 0; color: var(--muted); background: none; border: 1px solid var(--border); border-radius: 4px; cursor: pointer; }
    .cmd-btn .icon { width: 15px; height: 15px; pointer-events: none; }
    .cmd-btn:hover:not([aria-disabled='true']) { color: var(--accent); border-color: var(--accent); background: var(--hover-bg); }
    .cmd-btn.active { color: var(--accent); border-color: var(--accent); }
    .cmd-btn[aria-disabled='true'] { opacity: 0.4; cursor: default; }
    .group-gap { flex: none; width: 4px; }
    .spacer { flex: 1; }
    .empty { margin: 8px; font-size: 12px; color: var(--muted); }
    .list { list-style: none; margin: 0; padding: 0; border-top: 1px solid var(--border); overflow-y: auto; flex: 1; min-height: 0; }
    .row { position: relative; display: flex; align-items: center; gap: 6px; padding: 7px 8px; border-bottom: 1px solid var(--border); cursor: pointer; user-select: none; }
    .row:hover { background: var(--hover-bg); }
    /* 再現した行: 左端の帯と薄い背景(選択のチェックとは別の印。機能設計 §70.3.1) */
    .row.restored { background: var(--active-bg); }
    .row.restored::before { content: ''; position: absolute; left: 0; top: 0; bottom: 0; width: 3px; background: var(--accent); }
    .row-check { flex: none; }
    .thumb { flex: none; width: 32px; height: 32px; border-radius: 6px; object-fit: cover; }
    .thumb-fallback { background: var(--border); }
    .info { display: flex; flex-direction: column; min-width: 0; flex: 1; }
    .name { min-width: 0; font-size: 13px; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
    .meta, .memo { font-size: 11px; color: var(--muted); overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
    .status-icon { flex: none; display: flex; align-items: center; justify-content: center; width: 20px; height: 20px; padding: 0; border: none; border-radius: 4px; background: none; color: var(--muted); cursor: pointer; }
    .status-icon:hover:not([aria-disabled='true']) { color: var(--accent); background: var(--hover-bg); }
    .status-icon .icon { width: 15px; height: 15px; pointer-events: none; }
    .status-icon[aria-disabled='true'] { opacity: 0.4; cursor: default; }
    .embed-splitter { flex: none; position: relative; height: 10px; margin: -2px 0; cursor: row-resize; touch-action: none; }
    .embed-splitter::before { content: ''; position: absolute; left: 0; right: 0; top: 50%; height: 1px; background: var(--border); }
    .embed-splitter::after { content: ''; position: absolute; left: 50%; top: 50%; width: 24px; height: 2px; margin: -1px 0 0 -12px; border-radius: 1px; background: var(--muted); }
    .embed-host { flex: none; display: flex; flex-direction: column; min-height: 0; background: var(--panel-bg); }
    .embed-header { flex: none; display: flex; align-items: center; gap: 2px; height: 26px; padding: 0 4px 0 6px; border-bottom: 1px solid var(--border); background: var(--surface); }
    .embed-title { flex: 1; min-width: 0; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; font-size: 13px; color: var(--app-fg); }
    .embed-btn { flex: none; display: flex; align-items: center; justify-content: center; width: 22px; height: 22px; padding: 0; border: 1px solid transparent; border-radius: 4px; background: transparent; color: var(--muted); cursor: pointer; }
    .embed-btn.pop { width: 24px; }
    .embed-btn:hover { border-color: var(--accent); color: var(--accent); }
    .embed-btn sv-m3d-icon { width: 14px; height: 14px; }
    .close-icon { width: 13px; height: 13px; pointer-events: none; }
    .embed-body { flex: 1; min-height: 0; display: flex; flex-direction: column; }
    .notice { flex: none; margin: 0; padding: 6px 8px; font-size: 12px; color: var(--app-fg); border-top: 1px solid var(--border); }
    .zoom { position: fixed; z-index: var(--z-menu, 50); border: 1px solid var(--border); border-radius: 6px; background: var(--panel-bg); box-shadow: 0 8px 24px var(--shadow); pointer-events: none; object-fit: contain; }
  `,
})
export class ViewPresetPanel {
  protected readonly i18n = inject(I18nService);
  protected readonly presets = inject(ViewPresetService);
  protected readonly site = inject(SiteService);
  readonly #settings = inject(SettingsService);
  protected readonly icons = HIDE_VOLUME_ICONS;
  protected readonly sortIcons = HIDE_SORT_ICONS;
  protected readonly sortLabel = computed(() => SORT_LABEL_KEYS[this.presets.sort()]);
  protected readonly saving = computed(() => this.presets.session()?.saving === true);
  protected readonly embedTitle = computed(() => this.i18n.t(this.presets.session()?.kind === 'edit' ? 'viewPreset.editor.titleEdit' : 'viewPreset.editor.titleCreate'));
  /** 埋め込みを出すか(パネルを出していて、埋め込みの姿)。 */
  protected readonly embedShown = computed(() => this.presets.session() !== null && this.#settings.settings().panels.viewPreset.dock === 'embed');
  readonly #bodyHeight = signal(0);
  readonly #dragHeight = signal<number | null>(null);
  protected readonly embedHeight = computed(() => resolveHideEmbedHeight(this.#dragHeight() ?? this.#settings.settings().panels.viewPreset.embedHeight, this.#bodyHeight()));
  protected readonly zoom = signal<{ readonly src: string; readonly left: number; readonly top: number; readonly size: number } | null>(null);
  #zoomTimer: ReturnType<typeof setTimeout> | null = null;

  constructor() {
    const host = inject<ElementRef<HTMLElement>>(ElementRef).nativeElement;
    const read = (): void => this.#bodyHeight.set(host.getBoundingClientRect().height);
    const observer = typeof ResizeObserver === 'undefined' ? null : new ResizeObserver(read);
    observer?.observe(host);
    read();
    inject(DestroyRef).onDestroy(() => {
      observer?.disconnect();
      this.hideZoom();
    });
  }

  /** 現在のビューを保存: 保存パネルを開く(出していれば中身を替える)。 */
  protected add(): void {
    if (this.saving()) return;
    this.presets.openCreate();
  }

  protected edit(id: string): void {
    if (this.saving()) return;
    this.presets.openEdit(id);
  }

  protected remove(): void {
    if (this.presets.checked().size === 0) return;
    void this.presets.removeChecked();
  }

  /** 行のクリックで再現する(チェックボックス・ボタンの上は除く)。 */
  protected onRowClick(p: ViewPreset, event: Event): void {
    this.hideZoom();
    if (event.target instanceof Element && event.target.closest('button, input') !== null) return;
    void this.presets.restore(p.id);
  }

  /** サムネイルを 1 秒指し続けたら拡大して出す(マウスだけ)。 */
  protected startZoom(p: ViewPreset, event: MouseEvent): void {
    this.hideZoom();
    if (p.thumb === null) return;
    const el = event.currentTarget as HTMLElement;
    const src = p.thumb;
    this.#zoomTimer = setTimeout(() => {
      this.#zoomTimer = null;
      const r = el.getBoundingClientRect();
      const size = Math.min(ZOOM_SIZE_PX, window.innerWidth - 2 * ZOOM_GAP_PX, window.innerHeight - 2 * ZOOM_GAP_PX);
      const at = zoomPlacement({ left: r.left, right: r.right, top: r.top }, size, { width: window.innerWidth, height: window.innerHeight });
      this.zoom.set({ src, left: at.left, top: at.top, size });
    }, ZOOM_DELAY_MS);
  }

  protected hideZoom(): void {
    if (this.#zoomTimer !== null) clearTimeout(this.#zoomTimer);
    this.#zoomTimer = null;
    if (this.zoom() !== null) this.zoom.set(null);
  }

  /** 分割ハンドルのドラッグ(スペースクリアの区画と同じ): 離す・取り消し・捕捉を失ったときに 1 回だけ保存する。 */
  protected startSplit(e: PointerEvent): void {
    if (e.button !== 0) return;
    e.preventDefault();
    const handle = e.currentTarget as HTMLElement;
    handle.setPointerCapture?.(e.pointerId);
    const startY = e.clientY;
    const start = this.embedHeight() ?? HIDE_EMBED_SPLIT.min;
    this.#dragHeight.set(start);
    let done = false;
    const move = (ev: PointerEvent): void => this.#dragHeight.set(start + (startY - ev.clientY));
    const end = (): void => {
      if (done) return;
      done = true;
      handle.removeEventListener('pointermove', move);
      handle.removeEventListener('pointerup', end);
      handle.removeEventListener('pointercancel', end);
      handle.removeEventListener('lostpointercapture', end);
      const shown = this.embedHeight();
      this.#dragHeight.set(null);
      if (shown !== null) void this.#settings.patch({ panels: { viewPreset: { embedHeight: Math.min(Math.max(Math.round(shown), HIDE_EMBED_SPLIT.min), 20000) } } });
    };
    handle.addEventListener('pointermove', move);
    handle.addEventListener('pointerup', end);
    handle.addEventListener('pointercancel', end);
    handle.addEventListener('lostpointercapture', end);
  }

  protected undock(): void {
    void this.#settings.patch({ panels: { viewPreset: { dock: 'float' } } });
  }
}
