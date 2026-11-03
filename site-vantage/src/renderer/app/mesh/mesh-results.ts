// メッシュ化の節の「保存した結果の一覧」(機能設計 §16.8.2・§16.9.2)。名前・面の数・保存した日時を新しい順に出し、行を押すと開く。
// 行のメニューに削除を持ち、読めない結果は「読めません」を添えて削除だけを受ける。実行の間は開けない。
import { ChangeDetectionStrategy, Component, inject, signal } from '@angular/core';
import { I18nService } from '../../services/i18n.service.ts';
import { MeshService } from '../../services/mesh.service.ts';
import { MeshTiledService } from '../../services/mesh-tiled.service.ts';
import { formatDate } from '../volume-panel.ts';

@Component({
  selector: 'sv-mesh-results',
  changeDetection: ChangeDetectionStrategy.OnPush,
  template: `
    <div class="head">{{ i18n.t('mesh.listTitle') }}</div>
    @if (svc.items().length === 0) {
      <div class="muted" data-testid="mesh-list-empty">{{ i18n.t('mesh.listEmpty') }}</div>
    }
    <ul class="list" data-testid="mesh-list">
      @for (item of svc.items(); track item.id) {
        <li class="row" [class.open]="svc.result()?.resultId === item.id" [attr.data-testid]="'mesh-list-row'">
          <button type="button" class="main" [disabled]="!item.readable || !svc.listOpenable()" (click)="item.kind === 'meshTiled' ? tiled.load(item.id) : svc.open(item.id)">
            <span class="name">{{ item.name }}</span>
            @if (item.readable) {
              <span class="meta">{{ i18n.t('mesh.listFaces', { faces: item.faces.toLocaleString('en-US') }) }}@if (item.tiles !== undefined) {・{{ i18n.t('meshTiled.listTiles', { count: item.tiles }) }}}・{{ date(item.savedAt) }}</span>
            } @else {
              <span class="meta bad" data-testid="mesh-list-unreadable">{{ i18n.t('mesh.unreadable') }}</span>
            }
          </button>
          <button type="button" class="menu" [attr.aria-label]="i18n.t('mesh.listMenu')" data-testid="mesh-list-menu" (click)="menu.set(menu() === item.id ? null : item.id)">⋮</button>
          @if (menu() === item.id) {
            <div class="pop">
              <button type="button" data-testid="mesh-list-delete" [disabled]="!svc.listOpenable()" (click)="menu.set(null); svc.remove(item.id)">{{ i18n.t('mesh.delete') }}</button>
            </div>
          }
        </li>
      }
    </ul>
  `,
  styles: `
    :host { display: block; margin-top: 8px; }
    .head { font-weight: 600; margin-bottom: 4px; }
    .muted { color: var(--muted); }
    .list { list-style: none; margin: 0; padding: 0; }
    .row { position: relative; display: flex; align-items: center; border-bottom: 1px solid var(--border); }
    .row.open { background: var(--surface); }
    .main { flex: 1; min-width: 0; display: flex; flex-direction: column; align-items: flex-start; padding: 4px; color: var(--app-fg); background: none; border: none; text-align: left; cursor: pointer; }
    .main:disabled { cursor: default; }
    .name { font-weight: 600; overflow-wrap: anywhere; }
    .meta { color: var(--muted); font-size: 11px; }
    .meta.bad { color: var(--state-danger-text); }
    .menu { flex: none; padding: 2px 8px; color: var(--app-fg); background: none; border: none; cursor: pointer; }
    .pop { position: absolute; right: 4px; top: 100%; z-index: 5; padding: 4px; background: var(--surface); border: 1px solid var(--border); border-radius: 4px; }
    .pop button { padding: 3px 10px; color: var(--app-fg); background: none; border: none; cursor: pointer; }
  `,
})
export class MeshResults {
  protected readonly i18n = inject(I18nService);
  protected readonly svc = inject(MeshService);
  protected readonly tiled = inject(MeshTiledService);
  protected readonly menu = signal<string | null>(null);
  protected date = formatDate;
}
