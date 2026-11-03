// インスタンスの節(機能設計 §2.4.1)。
import { ChangeDetectionStrategy, Component, inject, signal } from '@angular/core';
import type { InstanceView } from '../../shared/bridge-api.ts';
import { I18nService } from '../services/i18n.service.ts';
import { InstanceService } from '../services/instance.service.ts';

@Component({
  selector: 'sv-instance-panel',
  changeDetection: ChangeDetectionStrategy.OnPush,
  host: { '(document:pointerdown)': 'menuFor.set(null)' },
  template: `
    <div class="panel-head">
      <span>{{ i18n.t('instance.title') }}</span>
      <button type="button" class="cmd-btn" data-testid="instance-add" [title]="i18n.t('instance.add')" [attr.aria-label]="i18n.t('instance.add')" (click)="instances.dialog.set({ type: 'add' })">+</button>
    </div>
    <ul class="rows" data-testid="instance-list">
      @for (i of instances.instances(); track i.id) {
        <li class="row" [class.selected]="i.id === instances.selectedId()" data-testid="instance-row">
          <button type="button" class="pick" (click)="instances.select(i.id)">
            <span class="mark" [class.on]="i.id === instances.selectedId()" aria-hidden="true"></span>
            <span class="name">{{ i.name }}</span>
          </button>
          <button type="button" class="more" data-testid="instance-menu" [title]="i18n.t('instance.menu')" [attr.aria-label]="i18n.t('instance.menu')" (pointerdown)="$event.stopPropagation()" (click)="menuFor.set(menuFor() === i.id ? null : i.id)">⋮</button>
          @if (menuFor() === i.id) {
            <div class="menu" (pointerdown)="$event.stopPropagation()">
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
    .rows button { color: var(--app-fg); background: none; border: none; cursor: pointer; }
    .pick { flex: 1; min-width: 0; display: flex; align-items: center; gap: 6px; padding: 5px 8px; font-size: 13px; text-align: left; }
    .mark { flex: none; width: 10px; height: 10px; border: 1px solid var(--control-border); border-radius: 50%; }
    .mark.on { background: var(--accent); border-color: var(--accent); }
    .name { overflow: hidden; white-space: nowrap; text-overflow: ellipsis; }
    .more { flex: none; width: 22px; color: var(--muted); }
    .menu { position: absolute; right: 4px; top: 100%; z-index: var(--z-menu); background: var(--panel-bg); border: 1px solid var(--border); border-radius: 4px; box-shadow: 0 8px 24px var(--shadow); }
    .menu button { padding: 5px 12px; font-size: 12px; }
    .menu button:hover { background: var(--hover-bg); }
  `,
})
export class InstancePanel {
  protected readonly i18n = inject(I18nService);
  protected readonly instances = inject(InstanceService);
  protected readonly menuFor = signal<string | null>(null);

  protected askRemove(instance: InstanceView): void {
    this.menuFor.set(null);
    // 選択中のインスタンスは削除の確認より前に未保存の確認を待つ(機能設計 §13.15.2)。
    void this.instances.requestRemove(instance);
  }
}
