// インスタンスの節(機能設計 §2.4.1)。行のクリックは選択だけ、開くボタンとダブルクリックで接続する(機能設計 §57.2・§57.3)。行のキャッシュの大きさと、「⋮」・右クリックのメニューの「キャッシュを削除」(機能設計 §35.1・§35.3)。
// 「bundle を開く」と bundle の行(名前の下にパス、ファイルが無ければその印。ログインとオンラインの印を出さない。詳細設計 §72.7.1)。
// メニューは節のスクロール枠に切られないよう、「⋮」の右下を起点に画面に固定して置く(§35.3。rowMenuAnchor)。
import { ChangeDetectionStrategy, Component, inject, signal } from '@angular/core';
import type { InstanceView } from '../../shared/bridge-api.ts';
import { shortenPath } from '../services/bundle-entry.ts';
import { CacheService, formatCacheSize } from '../services/cache.service.ts';
import { I18nService } from '../services/i18n.service.ts';
import { InstanceService } from '../services/instance.service.ts';
import { type RowMenuAnchor, rowMenuAnchor } from './row-menu.ts';

/** bundle の行に出すパスの字数(左パネルの既定の幅で 1 行に収まる程度)。 */
const PATH_CHARS = 40;

@Component({
  selector: 'sv-instance-panel',
  changeDetection: ChangeDetectionStrategy.OnPush,
  host: { '(document:pointerdown)': 'menuFor.set(null)', '(document:keydown.escape)': 'menuFor.set(null)' },
  template: `
    <div class="panel-head">
      <span>{{ i18n.t('instance.title') }}</span>
      <span class="head-actions">
        <button type="button" class="cmd-btn" data-testid="bundle-open" [title]="i18n.t('bundle.open')" [attr.aria-label]="i18n.t('bundle.open')" (click)="instances.addBundle()">
          <svg viewBox="0 0 16 16" aria-hidden="true"><path d="M2.5 2.5h7l4 4v7h-11zM9.5 2.5v4h4M5 9.5h6M5 11.5h4" fill="none" stroke="currentColor" stroke-width="1.3" /></svg>
        </button>
        <button type="button" class="cmd-btn" data-testid="instance-add" [title]="i18n.t('instance.add')" [attr.aria-label]="i18n.t('instance.add')" (click)="instances.dialog.set({ type: 'add' })">+</button>
      </span>
    </div>
    @if (instances.bundleError(); as e) {
      <div class="notice-box" data-testid="bundle-add-error">{{ i18n.t('bundle.addFailed', { reason: i18n.t('errors.' + e) }) }}</div>
    }
    <ul class="rows" data-testid="instance-list">
      @for (i of instances.instances(); track i.id) {
        <li class="row" [class.selected]="i.id === instances.pickedId()" [class.open]="i.id === instances.selectedId()" [attr.data-state]="i.id === instances.selectedId() ? 'open' : null" [attr.data-kind]="i.kind" data-testid="instance-row" (contextmenu)="openMenu($event, i.id)">
          <button type="button" class="pick" [attr.aria-current]="i.id === instances.selectedId() ? 'true' : null" (click)="instances.pick(i.id)" (dblclick)="connect(i.id)">
            <span class="mark" [class.on]="i.id === instances.selectedId()" aria-hidden="true"></span>
            @if (i.kind === 'bundle') {
              <span class="names">
                <span class="name">{{ i.name }}</span>
                <span class="path" data-testid="bundle-path" [title]="i.path ?? ''">{{ pathText(i.path) }}</span>
                @if (i.missing) {
                  <span class="missing" data-testid="bundle-missing">{{ i18n.t('bundle.missing') }}</span>
                }
              </span>
            } @else {
              <span class="name">{{ i.name }}</span>
            }
          </button>
          @if (sizeText(i.id); as size) {
            <span class="size" data-testid="instance-cache-size">{{ size }}</span>
          }
          <button type="button" class="open-btn" data-testid="instance-open" [title]="i18n.t('instance.open')" [attr.aria-label]="i18n.t('instance.open')" (click)="connect(i.id)">
            <svg viewBox="0 0 16 16" aria-hidden="true"><path d="M5.5 1.5v3M10.5 1.5v3M3.5 4.5h9v2.5a4.5 4.5 0 0 1-9 0zM8 11.5v3" fill="none" stroke="currentColor" stroke-width="1.5" /></svg>
          </button>
          <button type="button" class="more" data-testid="instance-menu" [title]="i18n.t('instance.menu')" [attr.aria-label]="i18n.t('instance.menu')" (pointerdown)="$event.stopPropagation()" (click)="toggleMenu($event, i.id)">⋮</button>
          @if (menuFor() === i.id) {
            <div class="menu" [style.left.px]="menuAt().x" [style.top.px]="menuAt().y" (pointerdown)="$event.stopPropagation()">
              <button type="button" data-testid="instance-cache-delete" [disabled]="!canDelete(i.id)" (click)="askDeleteCache(i)">{{ i18n.t('cache.delete.menu') }}</button>
              <button type="button" data-testid="instance-remove" (click)="askRemove(i)">{{ i18n.t('instance.remove') }}</button>
            </div>
          }
        </li>
      } @empty {
        <li class="status-text">{{ i18n.t('instance.empty') }}</li>
      }
    </ul>
  `,
  styles: `
    :host { flex: none; display: block; max-height: 40%; overflow-y: auto; }
    .rows { list-style: none; margin: 0; padding: 0; }
    .row { position: relative; display: flex; align-items: center; }
    .row:hover { background: var(--hover-bg); }
    .row.selected { background: var(--active-bg); }
    /* 接続しているインスタンス: 選択より目立つ塗り(--accent-emphasis の上の --on-emphasis は両テーマでコントラスト 4.5 以上)と太字(機能設計 §57.3)。 */
    .row.open, .row.open:hover { background: var(--accent-emphasis); }
    .row.open .pick, .row.open .size, .row.open .more, .row.open .open-btn { color: var(--on-emphasis); }
    .row.open .name { font-weight: 700; }
    .row.open .mark.on { background: var(--on-emphasis); border-color: var(--on-emphasis); }
    .rows button { color: var(--app-fg); background: none; border: none; cursor: pointer; }
    .pick { flex: 1; min-width: 0; display: flex; align-items: center; gap: 6px; padding: 5px 8px; font-size: 13px; text-align: left; }
    .mark { flex: none; width: 10px; height: 10px; border: 1px solid var(--control-border); border-radius: 50%; }
    .mark.on { background: var(--accent); border-color: var(--accent); }
    .name { overflow: hidden; white-space: nowrap; text-overflow: ellipsis; }
    .head-actions { display: flex; align-items: center; gap: 2px; }
    .head-actions svg { width: 14px; height: 14px; }
    .names { min-width: 0; display: flex; flex-direction: column; }
    .path { overflow: hidden; white-space: nowrap; text-overflow: ellipsis; font-size: 11px; color: var(--muted); }
    .missing { font-size: 11px; color: var(--state-danger-text); }
    .row.open .path, .row.open .missing { color: var(--on-emphasis); }
    .notice-box { margin: 4px 8px; }
    .size { flex: none; padding: 0 2px; font-size: 11px; color: var(--muted); white-space: nowrap; }
    .more { flex: none; width: 22px; color: var(--muted); }
    .open-btn { flex: none; display: flex; align-items: center; justify-content: center; width: 22px; height: 22px; padding: 0; color: var(--muted); border-radius: 4px; }
    .open-btn svg { width: 14px; height: 14px; }
    .open-btn:hover { color: var(--accent); background: var(--hover-bg); }
    .menu { position: fixed; transform: translateX(-100%); z-index: var(--z-menu); background: var(--panel-bg); border: 1px solid var(--border); border-radius: 4px; box-shadow: 0 8px 24px var(--shadow); }
    .menu button { display: block; width: 100%; padding: 5px 12px; font-size: 12px; text-align: left; white-space: nowrap; }
    .menu button:hover:not(:disabled) { background: var(--hover-bg); }
    .menu button:disabled { opacity: 0.5; cursor: default; }
  `,
})
export class InstancePanel {
  protected readonly i18n = inject(I18nService);
  protected readonly instances = inject(InstanceService);
  protected readonly menuFor = signal<string | null>(null);
  /** 開いているメニューの起点(「⋮」の右下。画面の座標)。 */
  protected readonly menuAt = signal<RowMenuAnchor>({ x: 0, y: 0 });
  readonly #cache = inject(CacheService);

  /** bundle の行のパス(長いときは先頭を省く。全体はツールチップ)。 */
  protected pathText(path: string | undefined): string {
    return shortenPath(path ?? '', PATH_CHARS);
  }

  protected sizeText(instanceId: string): string | null {
    return formatCacheSize(this.#cache.sizeOf({ instanceId, siteId: null }));
  }

  protected canDelete(instanceId: string): boolean {
    return this.#cache.sizeOf({ instanceId, siteId: null }) > 0 && (this.#cache.view()?.deleting ?? null) === null;
  }

  protected toggleMenu(event: Event, id: string): void {
    if (this.menuFor() === id) {
      this.menuFor.set(null);
      return;
    }
    this.menuAt.set(rowMenuAnchor(event.currentTarget));
    this.menuFor.set(id);
  }

  /** 右クリックでも「⋮」と同じメニューを同じ位置に開く。 */
  protected openMenu(event: MouseEvent, id: string): void {
    event.preventDefault();
    this.menuAt.set(rowMenuAnchor((event.currentTarget as HTMLElement | null)?.querySelector('.more') ?? null));
    this.menuFor.set(id);
  }

  /** 接続する(開くボタン・行のダブルクリック)。選択も合わせる(機能設計 §57.2)。 */
  protected connect(id: string): void {
    this.instances.pick(id);
    void this.instances.select(id);
  }

  protected askDeleteCache(instance: InstanceView): void {
    this.menuFor.set(null);
    this.#cache.deleteTarget.set({ instanceId: instance.id, siteId: null, instanceName: instance.name, siteName: null });
  }

  protected askRemove(instance: InstanceView): void {
    this.menuFor.set(null);
    // 選択中のインスタンスは削除の確認より前に未保存の確認を待つ(機能設計 §13.15.2)。
    void this.instances.requestRemove(instance);
  }
}
