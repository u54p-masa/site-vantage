// キャッシュのインスタンス単位・サイト単位の削除の確認のダイアログ(機能設計 §35.4〜§35.6、詳細設計 §35.4)。
// 対象は CacheService.deleteTarget に置かれ、ここで確認・進み具合・結果を出す。消す判断(対象の記録の選び方・PIN の扱い)はメインが持つ。
import { ChangeDetectionStrategy, Component, computed, effect, inject, signal } from '@angular/core';
import type { ErrorKind } from '../../shared/result.ts';
import { CacheService, closesOfflineSite, deleteSummary, formatCacheSize, formatGb } from '../services/cache.service.ts';
import { I18nService } from '../services/i18n.service.ts';
import { InstanceService } from '../services/instance.service.ts';
import { SiteService } from '../services/site.service.ts';

type Phase = 'confirm' | 'running' | 'done' | 'failed';

/** 大きさの文言(0 でも出す)。 */
const sizeText = (bytes: number): string => formatCacheSize(bytes) ?? '0 MB';

@Component({
  selector: 'sv-cache-delete-dialog',
  changeDetection: ChangeDetectionStrategy.OnPush,
  host: { '(document:keydown.escape)': 'close()' },
  template: `
    @if (cache.deleteTarget(); as t) {
      <div class="modal-backdrop" (pointerdown)="close()"></div>
      <div class="modal" role="dialog" aria-modal="true" data-testid="cache-delete-dialog">
        <h2 class="modal-title">{{ i18n.t('cache.delete.title') }}</h2>
        <p class="body" data-testid="cache-delete-target">
          {{ t.siteId === null ? i18n.t('cache.delete.targetInstance', { instance: t.instanceName }) : i18n.t('cache.delete.targetSite', { site: t.siteName ?? '', instance: t.instanceName }) }}
        </p>
        @if (phase() === 'confirm') {
          <p class="body" data-testid="cache-delete-size">{{ i18n.t('cache.delete.size', { size: size(summary().deleteBytes) }) }}</p>
          @if (summary().pinCount > 0) {
            <p class="body" data-testid="cache-delete-pins">{{ i18n.t('cache.delete.pins', { count: summary().pinCount, size: size(summary().pinBytes) }) }}</p>
            <label class="keep">
              <input type="checkbox" data-testid="cache-delete-keep-pins" [checked]="keepPins()" (change)="keepPins.set($any($event.target).checked)" />
              <span>{{ i18n.t('cache.delete.keepPins') }}</span>
            </label>
          }
          @if (closesOffline()) {
            <p class="body warn" data-testid="cache-delete-offline-warning">{{ i18n.t('cache.delete.closesOffline') }}</p>
          }
          <p class="body muted">{{ i18n.t('cache.delete.keepsUserData') }}</p>
          <div class="btn-row">
            <button type="button" class="btn" data-testid="cache-delete-cancel" (click)="close()">{{ i18n.t('dialog.cancel') }}</button>
            <button type="button" class="btn btn-danger" data-testid="cache-delete-confirm" [disabled]="summary().deleteBytes <= 0" (click)="run()">{{ i18n.t('cache.delete.confirm') }}</button>
          </div>
        } @else if (phase() === 'running') {
          <p class="body" data-testid="cache-delete-progress">{{ i18n.t('cache.delete.progress', { done: gb(progress().done), total: gb(progress().total) }) }}</p>
          <div class="btn-row">
            <button type="button" class="btn" disabled>{{ i18n.t('cache.delete.close') }}</button>
          </div>
        } @else {
          @if (phase() === 'done') {
            <p class="body" data-testid="cache-delete-done">{{ i18n.t('cache.delete.done', { size: size(deletedBytes()) }) }}</p>
          } @else {
            <p class="body warn" data-testid="cache-delete-failed">{{ i18n.t('cache.delete.failed', { reason: i18n.t('errors.' + (failure() ?? 'invalidArgument')) }) }}</p>
          }
          <div class="btn-row">
            <button type="button" class="btn" data-testid="cache-delete-close" (click)="close()">{{ i18n.t('cache.delete.close') }}</button>
          </div>
        }
      </div>
    }
  `,
  styles: `
    .body { margin: 0 0 6px; font-size: 13px; }
    .muted { color: var(--muted); }
    .warn { color: var(--state-warning-text); }
    .keep { display: flex; align-items: center; gap: 6px; margin: 4px 0 8px; font-size: 13px; cursor: pointer; }
  `,
})
export class CacheDeleteDialog {
  protected readonly i18n = inject(I18nService);
  protected readonly cache = inject(CacheService);
  readonly #instances = inject(InstanceService);
  readonly #site = inject(SiteService);
  protected readonly keepPins = signal(true);
  protected readonly phase = signal<Phase>('confirm');
  protected readonly deletedBytes = signal(0);
  protected readonly failure = signal<ErrorKind | null>(null);
  protected readonly summary = computed(() => {
    const t = this.cache.deleteTarget();
    if (t === null) return { deleteBytes: 0, pinCount: 0, pinBytes: 0 };
    return deleteSummary(this.cache.usage(), this.cache.view()?.pins ?? [], t, this.keepPins());
  });
  protected readonly closesOffline = computed(() => {
    const t = this.cache.deleteTarget();
    const open = this.#site.selectedSite();
    const instanceId = this.#instances.selectedId();
    const offlineOpen = this.#site.offline() !== null && open !== null && instanceId !== null ? { instanceId, siteId: open.id } : null;
    return t !== null && closesOfflineSite({ scope: t, keepPins: this.keepPins(), offlineOpen, pins: this.cache.view()?.pins ?? [] });
  });
  protected readonly progress = computed(() => {
    const d = this.cache.view()?.deleting ?? null;
    return { done: d?.doneBytes ?? 0, total: d?.totalBytes ?? this.summary().deleteBytes };
  });

  constructor() {
    // 対象が替わったら確認からやり直す(PIN を残すは既定に戻す)。
    effect(() => {
      this.cache.deleteTarget();
      this.keepPins.set(true);
      this.phase.set('confirm');
      this.failure.set(null);
    });
  }

  protected size(bytes: number): string {
    return sizeText(bytes);
  }

  protected gb(bytes: number): string {
    return `${formatGb(bytes)} GB`;
  }

  protected close(): void {
    if (this.phase() === 'running' || this.cache.deleteTarget() === null) return;
    this.cache.deleteTarget.set(null);
  }

  protected async run(): Promise<void> {
    const t = this.cache.deleteTarget();
    if (t === null || this.phase() !== 'confirm') return;
    this.phase.set('running');
    const result = await this.cache.deleteScope({ instanceId: t.instanceId, siteId: t.siteId, keepPins: this.keepPins() });
    if (result.ok) {
      this.deletedBytes.set(result.value.deletedBytes);
      this.phase.set('done');
    } else {
      this.failure.set(result.error.kind);
      this.phase.set('failed');
    }
  }
}
