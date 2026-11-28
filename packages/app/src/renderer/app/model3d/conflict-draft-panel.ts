// 競合の下書き(機能設計 §13.15.3)。競合の行を選ぶと操作パネルの代わりに出し、理由と「コピーとして保存」「破棄」を置く。変形は続けられない。
// コピーとして保存は読める元(配置の置き場か ref* のアイテム)が無ければ押せず、理由を出す。
import { ChangeDetectionStrategy, Component, computed, effect, inject, input, untracked } from '@angular/core';
import { I18nService } from '../../services/i18n.service.ts';
import { Model3dBusyService } from '../../services/model3d-busy.service.ts';
import type { SceneRow } from '../../services/model3d-scene.service.ts';
import { PlacementCatalogService } from '../../services/placement-catalog.service.ts';
import { ConfirmRequests } from '../confirm-dialog.ts';

@Component({
  selector: 'sv-conflict-draft-panel',
  changeDetection: ChangeDetectionStrategy.OnPush,
  template: `
    @let r = row();
    <div class="box" data-testid="model3d-conflict">
      <div class="title">{{ r.working.title }}</div>
      <p class="reason">{{ i18n.t('model3d.conflict.' + (r.conflict?.reason ?? 'removed')) }}</p>
      @if (source() === null) {
        <p class="muted" data-testid="model3d-conflict-nosource">{{ i18n.t('model3d.conflict.noSource') }}</p>
      }
      <div class="btn-row">
        <button type="button" class="btn btn-sm" data-testid="model3d-conflict-discard" [disabled]="!busy.canWrite()" (click)="discard()">{{ i18n.t('model3d.conflict.discard') }}</button>
        <button type="button" class="btn btn-sm btn-primary" data-testid="model3d-conflict-copy" [disabled]="!busy.canWrite() || !source()" (click)="saveCopy()">{{ i18n.t('model3d.conflict.saveCopy') }}</button>
      </div>
    </div>
  `,
  styles: `
    .box { padding: 8px; font-size: 12px; border-top: 1px solid var(--border); }
    .title { font-weight: 600; margin-bottom: 4px; }
    .reason { margin: 0 0 6px; color: var(--state-warning-text); }
    .muted { margin: 0 0 6px; color: var(--muted); }
  `,
})
export class ConflictDraftPanel {
  protected readonly i18n = inject(I18nService);
  protected readonly busy = inject(Model3dBusyService);
  readonly #catalog = inject(PlacementCatalogService);
  readonly #confirm = inject(ConfirmRequests);
  readonly row = input.required<SceneRow>();
  /** 読める元(undefined は未確認、null は無い)。 */
  protected readonly source = computed(() => {
    const m = this.#catalog.copySources();
    const id = this.row().id;
    return m.has(id) ? m.get(id) ?? null : undefined;
  });

  constructor() {
    const id = computed(() => this.row().id);
    effect(() => {
      const target = id();
      untracked(() => void this.#catalog.checkConflictSource(target));
    });
  }

  protected saveCopy(): void {
    void this.#catalog.saveConflictCopy(this.row().id);
  }

  protected async discard(): Promise<void> {
    const r = this.row();
    const ok = await this.#confirm.ask({ title: this.i18n.t('model3d.confirm.discardTitle'), body: this.i18n.t('model3d.confirm.discardBody', { title: r.working.title }), confirmLabel: this.i18n.t('model3d.conflict.discard') });
    if (ok) await this.#catalog.discardConflict(r.id);
  }
}
