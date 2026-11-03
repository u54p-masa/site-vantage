// AI のラベルの一覧(機能設計 §14.5.5、詳細設計 §15.10.1)。行は色の見本・表示の入切・名前・点数・範囲・行のメニュー(名前の変更と削除)。
// 一部の点群が変わった・確かめられないラベルは行に添え、全部がそうなものと読めないものは灰色の行に理由を出してメニューを削除だけにする。
// 実行の間(toggleOnly)は表示の入切だけを受ける。削除は確認のダイアログ(ConfirmRequests)で名前を出して確かめる。
import { ChangeDetectionStrategy, Component, inject, input, signal } from '@angular/core';
import { AI_LIMITS, type LabelBounds } from '../../shared/ai-api.ts';
import { labelColorHex } from '../ai/label-colors.ts';
import { I18nService } from '../services/i18n.service.ts';
import { LabelService, type LabelItem } from '../services/label.service.ts';
import { ConfirmRequests } from './confirm-dialog.ts';

/** 範囲の幅 × 奥行き × 高さ(小数 1 桁)。 */
export function extentOf(b: LabelBounds | null): { readonly x: string; readonly y: string; readonly z: string } | null {
  if (b === null) return null;
  const f = (i: number): string => (b.max[i]! - b.min[i]!).toFixed(1);
  return { x: f(0), y: f(1), z: f(2) };
}

/** 削除だけを受ける行(全部の分の点群が変わった・記録を読めない)。 */
export const deleteOnly = (item: LabelItem): boolean => item.state === 'stale' || item.state === 'unreadable';

@Component({
  selector: 'sv-ai-label-list',
  changeDetection: ChangeDetectionStrategy.OnPush,
  host: { '(document:keydown.escape)': 'menuFor.set(null)' },
  template: `
    <div class="sub" data-testid="ai-label-list-title">{{ i18n.t('aiLabel.list.title', { count: labels.items().length }) }}</div>
    @if (labels.listError(); as e) {
      <div class="error" data-testid="ai-label-list-error">{{ i18n.t('aiLabel.list.failed', { reason: i18n.t('errors.' + e) }) }}</div>
    }
    @if (actionError(); as e) {
      <div class="error" data-testid="ai-label-action-error">{{ e }}</div>
    }
    <ul class="rows" data-testid="ai-label-list">
      @for (item of labels.items(); track item.row.id) {
        <li class="row" data-testid="ai-label-row" [attr.data-label-id]="item.row.id" [attr.data-state]="item.state" [class.gray]="grayed(item)">
          <span class="swatch" data-testid="ai-label-row-color" [style.background]="grayed(item) ? 'var(--faint)' : color(item.row.color)"></span>
          <input type="checkbox" data-testid="ai-label-row-toggle" [title]="i18n.t('aiLabel.list.toggle')" [attr.aria-label]="i18n.t('aiLabel.list.toggle')" [checked]="item.visible" [disabled]="grayed(item)" (change)="labels.setVisible(item.row.id, $any($event.target).checked)" />
          @if (renaming() === item.row.id) {
            <span class="rename">
              <input
                type="text"
                class="text"
                data-testid="ai-label-rename-input"
                [maxLength]="nameMax + 8"
                [value]="draft()"
                (input)="draft.set($any($event.target).value)"
                (keydown.enter)="commitRename(item)"
                (keydown.escape)="cancelRename()"
                (blur)="cancelRename()"
              />
              @if (renameError(); as e) {
                <span class="error" data-testid="ai-label-rename-error">{{ e }}</span>
              }
            </span>
          } @else {
            <span class="name" data-testid="ai-label-row-name">{{ item.row.name }}</span>
            @if (grayed(item)) {
              <span class="bad" data-testid="ai-label-row-state">{{ i18n.t('aiLabel.list.' + item.state) }}</span>
            } @else {
              <span class="num" data-testid="ai-label-row-points">{{ i18n.t('aiLabel.list.points', { count: item.row.pointCount.toLocaleString('en-US') }) }}</span>
              @if (extent(item); as x) {
                <span class="extent">{{ i18n.t('aiLabel.list.extent', x) }}</span>
              }
              @if (item.state === 'partial' || item.state === 'loading') {
                <span class="note" data-testid="ai-label-row-state">{{ i18n.t('aiLabel.list.' + item.state) }}</span>
              }
            }
          }
          @if (!toggleOnly()) {
            <button type="button" class="cmd-btn" data-testid="ai-label-row-menu" [title]="i18n.t('aiLabel.list.menu')" [attr.aria-label]="i18n.t('aiLabel.list.menu')" (click)="toggleMenu(item.row.id)">⋮</button>
            @if (menuFor() === item.row.id) {
              <div class="menu" data-testid="ai-label-row-menu-items">
                @if (!deleteOnly(item)) {
                  <button type="button" class="btn btn-sm" data-testid="ai-label-row-rename" (click)="startRename(item)">{{ i18n.t('aiLabel.list.rename') }}</button>
                }
                <button type="button" class="btn btn-sm" data-testid="ai-label-row-delete" (click)="remove(item)">{{ i18n.t('aiLabel.list.delete') }}</button>
              </div>
            }
          }
        </li>
      } @empty {
        <li class="muted" data-testid="ai-label-list-empty">{{ i18n.t('aiLabel.list.empty') }}</li>
      }
    </ul>
  `,
  styles: `
    .sub { margin: 10px 0 4px; font-weight: 600; }
    .rows { list-style: none; margin: 0; padding: 0; }
    .row { position: relative; display: flex; align-items: center; gap: 6px; padding: 3px 0; }
    .row.gray .name { color: var(--faint); }
    .swatch { flex: none; width: 12px; height: 12px; border-radius: 2px; }
    .row input[type='checkbox'] { flex: none; margin: 0; accent-color: var(--accent); }
    .name { flex: 1; min-width: 0; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
    .num, .extent { flex: none; color: var(--muted); }
    .note { flex: none; color: var(--state-warning-text); }
    .bad { flex: none; color: var(--state-danger-text); }
    .rename { flex: 1; min-width: 0; display: flex; flex-direction: column; }
    .text { min-width: 0; padding: 2px 4px; color: var(--app-fg); background: var(--app-bg); border: 1px solid var(--control-border); border-radius: 4px; font: inherit; }
    .error { color: var(--state-danger-text); }
    .muted { color: var(--muted); }
    .menu { position: absolute; right: 0; top: 100%; z-index: var(--z-menu); display: flex; flex-direction: column; gap: 4px; padding: 4px; background: var(--panel-bg); border: 1px solid var(--border); border-radius: 4px; }
  `,
})
export class AiLabelList {
  protected readonly i18n = inject(I18nService);
  protected readonly labels = inject(LabelService);
  readonly #confirm = inject(ConfirmRequests);
  /** 表示の入切だけを受ける(実行の間)。 */
  readonly toggleOnly = input(false);
  protected readonly nameMax = AI_LIMITS.labelNameMax;
  protected readonly menuFor = signal<string | null>(null);
  protected readonly renaming = signal<string | null>(null);
  protected readonly draft = signal('');
  protected readonly renameError = signal<string | null>(null);
  protected readonly actionError = signal<string | null>(null);
  protected readonly deleteOnly = deleteOnly;
  protected readonly grayed = deleteOnly;

  protected color = labelColorHex;
  protected extent = (item: LabelItem): ReturnType<typeof extentOf> => extentOf(item.row.bounds);

  protected toggleMenu(id: string): void {
    this.menuFor.set(this.menuFor() === id ? null : id);
  }

  protected startRename(item: LabelItem): void {
    this.menuFor.set(null);
    this.renaming.set(item.row.id);
    this.draft.set(item.row.name);
    this.renameError.set(null);
  }

  protected cancelRename(): void {
    this.renaming.set(null);
    this.renameError.set(null);
  }

  protected async commitRename(item: LabelItem): Promise<void> {
    const result = await this.labels.rename(item.row.id, this.draft());
    if (result === null) {
      this.cancelRename();
      return;
    }
    this.renameError.set(
      result === 'empty' || result === 'tooLong' || result === 'duplicate' ? this.i18n.t(`aiLabel.list.renameError.${result}`) : this.i18n.t('aiLabel.list.renameError.failed', { reason: this.i18n.t(`errors.${result}`) }),
    );
  }

  protected async remove(item: LabelItem): Promise<void> {
    this.menuFor.set(null);
    const ok = await this.#confirm.ask({
      title: this.i18n.t('aiLabel.list.confirmDeleteTitle'),
      body: this.i18n.t('aiLabel.list.confirmDeleteBody', { name: item.row.name }),
      confirmLabel: this.i18n.t('aiLabel.list.delete'),
    });
    if (!ok) return;
    const failed = await this.labels.remove(item.row.id);
    this.actionError.set(failed === null ? null : this.i18n.t('aiLabel.list.deleteFailed', { reason: this.i18n.t(`errors.${failed}`) }));
  }
}
