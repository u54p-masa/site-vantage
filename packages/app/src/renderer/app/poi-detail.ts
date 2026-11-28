// 右パネルの POI の詳細(機能設計 §8.4.4、詳細設計 §9.4.3)。説明は HTML を除いた文を文字の差し込みで出し(HTML として組み込まない)、改行は white-space: pre-line で見せる。
import { ChangeDetectionStrategy, Component, computed, inject } from '@angular/core';
import { I18nService } from '../services/i18n.service.ts';
import { PoiService } from '../services/poi.service.ts';
import { formatUpdated } from '../services/poi-text.ts';

@Component({
  selector: 'sv-poi-detail',
  changeDetection: ChangeDetectionStrategy.OnPush,
  template: `
    <div class="panel-head">
      <span>{{ i18n.t('poiDetail.title') }}</span>
      <button type="button" class="cmd-btn" data-testid="poi-detail-close" [title]="i18n.t('poiDetail.close')" [attr.aria-label]="i18n.t('poiDetail.close')" (click)="poi.select(null)">
        <svg viewBox="0 0 16 16" aria-hidden="true"><path d="M4 4l8 8M12 4l-8 8" fill="none" stroke="currentColor" stroke-width="1.5" /></svg>
      </button>
    </div>
    @if (poi.detail(); as d) {
      <div class="body" data-testid="poi-detail">
        <div class="name">
          <span class="icon" aria-hidden="true">
            @if (d.iconUrl; as url) {
              <img [src]="url" alt="" />
            } @else {
              <span class="dot"></span>
            }
          </span>
          <span data-testid="poi-detail-title">{{ d.title }}</span>
        </div>
        <dl>
          <dt>{{ i18n.t('poiDetail.type') }}</dt>
          <dd data-testid="poi-detail-type">{{ d.typeName === '' ? i18n.t('poiDetail.none') : d.typeName }}</dd>
          <dt>{{ i18n.t('poiDetail.group') }}</dt>
          <dd data-testid="poi-detail-group">{{ d.groupName === '' ? i18n.t('poiDetail.none') : d.groupName }}</dd>
          <dt>{{ i18n.t('poiDetail.updated') }}</dt>
          <dd data-testid="poi-detail-updated">{{ updated() ?? i18n.t('poiDetail.none') }}</dd>
        </dl>
        <div class="label">{{ i18n.t('poiDetail.description') }}</div>
        <div class="desc" data-testid="poi-detail-description">{{ d.description === '' ? i18n.t('poiDetail.none') : d.description }}</div>
        <button type="button" class="btn focus" data-testid="poi-focus" (click)="poi.open(d.id)">{{ i18n.t('poiDetail.focus') }}</button>
      </div>
    }
  `,
  styles: `
    .cmd-btn svg { width: 12px; height: 12px; }
    .body { padding: 8px; font-size: 12px; }
    .name { display: flex; align-items: center; gap: 8px; margin-bottom: 8px; font-size: 14px; font-weight: 600; overflow-wrap: anywhere; }
    .icon { flex: none; display: flex; align-items: center; justify-content: center; width: 24px; height: 24px; }
    .icon img { max-width: 24px; max-height: 24px; }
    .dot { width: 10px; height: 10px; border-radius: 50%; background: var(--accent); }
    dl { display: grid; grid-template-columns: 100px minmax(0, 1fr); gap: 6px 8px; margin: 0 0 8px; }
    dt, .label { color: var(--muted); }
    dd { margin: 0; overflow-wrap: anywhere; }
    .desc { max-height: 160px; margin: 4px 0 8px; padding: 6px 8px; overflow-y: auto; white-space: pre-line; overflow-wrap: anywhere; border: 1px solid var(--border); border-radius: 4px; }
    .focus { display: block; }
  `,
})
export class PoiDetail {
  protected readonly i18n = inject(I18nService);
  protected readonly poi = inject(PoiService);
  protected readonly updated = computed(() => formatUpdated(this.poi.detail()?.updatedAt ?? null, this.i18n.language()));
}
