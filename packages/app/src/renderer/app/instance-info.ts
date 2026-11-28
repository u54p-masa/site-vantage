// インスタンスの情報のサブパネル(機能設計 §57.4)。内容は一覧で選んだインスタンス(接続していなくても出す)。
// 見た目はサイトの情報と同じ部品(info-subpanel.ts)。見出しで開閉する(機能設計 §57.7)。
import { ChangeDetectionStrategy, Component, computed, inject } from '@angular/core';
import { CacheService, formatCacheSize } from '../services/cache.service.ts';
import { I18nService } from '../services/i18n.service.ts';
import { InstanceService } from '../services/instance.service.ts';
import { LeftInfoService } from '../services/left-info.service.ts';
import { instanceInfoRows } from './info-rows.ts';
import { InfoSubpanel } from './info-subpanel.ts';

@Component({
  selector: 'sv-instance-info',
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [InfoSubpanel],
  template: `<sv-info-subpanel testId="instance-info" [collapsible]="true" [(open)]="info.instanceOpen" [heading]="i18n.t('instanceInfo.title')" [rows]="rows()" [empty]="i18n.t('instanceInfo.none')" />`,
  styles: `
    :host { flex: none; display: flex; flex-direction: column; max-height: 30%; min-height: 0; }
  `,
})
export class InstanceInfo {
  protected readonly i18n = inject(I18nService);
  protected readonly info = inject(LeftInfoService);
  readonly #instances = inject(InstanceService);
  readonly #cache = inject(CacheService);
  readonly #t = (key: string, params?: Readonly<Record<string, unknown>>): string => this.i18n.t(key, params);
  protected readonly rows = computed(() => {
    const p = this.#instances.picked();
    const cache = p === null ? null : formatCacheSize(this.#cache.sizeOf({ instanceId: p.id, siteId: null }));
    return instanceInfoRows(p, this.#instances.pickedAuth(), p !== null && p.id === this.#instances.selectedId(), cache, this.#t);
  });
}
