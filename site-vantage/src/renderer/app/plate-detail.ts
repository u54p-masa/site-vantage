// プレートの記録の詳細と直し(機能設計 §15.11.4、詳細設計 §16.11.2)。上に「一覧へ」と前・次、代表の読みの切り出しと周りの見え、読みの表、直す欄、情報を置く。
// 直す欄の入力は、記録を替えた・読み直した・保存した(PlateRecordsService.editEpoch が進んだ)ときに捨てる。先に変わっていたら理由を出す。
// パノラマの表示を持たない版なので、飛ぶと同時に詳細の画像で代える(§16.11.4)。
import { ChangeDetectionStrategy, Component, computed, effect, inject, signal, untracked } from '@angular/core';
import { DIRECTION_CLASSES, type DirectionClass, type PlateUpdateOp, type ReadingDetail, type RecordDetail } from '../../shared/plate-api.ts';
import { groupDisplayName, type GroupName } from '../../shared/plate-group.ts';
import { I18nService } from '../services/i18n.service.ts';
import { PlateGroupsService } from '../services/plate-groups.service.ts';
import { PlateRecordsService } from '../services/plate-records.service.ts';
import { plateReasonText } from './plate-section.ts';

const fmt = (v: number, digits = 2): string => v.toFixed(digits);

@Component({
  selector: 'sv-plate-detail',
  changeDetection: ChangeDetectionStrategy.OnPush,
  template: `
    <div class="nav">
      <button type="button" class="btn btn-sm" data-testid="plate-detail-back" (click)="records.select(null)">{{ i18n.t('plates.detail.back') }}</button>
      <span class="grow"></span>
      <button type="button" class="btn btn-sm" data-testid="plate-detail-prev" [title]="i18n.t('plates.detail.prev')" [attr.aria-label]="i18n.t('plates.detail.prev')" [disabled]="records.selectedIndex() <= 0" (click)="records.step(-1)">‹</button>
      <button type="button" class="btn btn-sm" data-testid="plate-detail-next" [title]="i18n.t('plates.detail.next')" [attr.aria-label]="i18n.t('plates.detail.next')" [disabled]="records.selectedIndex() < 0 || records.selectedIndex() >= records.rows().length - 1" (click)="records.step(1)">›</button>
    </div>
    @if (records.detailError(); as e) {
      <div class="error" data-testid="plate-detail-error">{{ i18n.t('plates.detail.failed', { reason: i18n.t('errors.' + e) }) }}</div>
    }
    @if (records.detail(); as d) {
      <div class="detail" data-testid="plate-detail" [attr.data-record-id]="d.id" [attr.data-updated-at]="d.updatedAt">
        <div class="image" [class.zoom]="zoom()" data-testid="plate-detail-crop-box" (click)="zoom.set(!zoom())">
          @if (records.images().crop; as url) {
            <img data-testid="plate-detail-crop" [src]="url" [alt]="i18n.t('plates.detail.crop')" />
          } @else {
            <span class="muted">{{ i18n.t('plates.detail.noImage') }}</span>
          }
        </div>
        <div class="image context">
          @if (records.images().context; as url) {
            <img data-testid="plate-detail-context" [src]="url" [alt]="i18n.t('plates.detail.context')" />
          } @else {
            <span class="muted">{{ i18n.t('plates.detail.noImage') }}</span>
          }
        </div>
        <div class="sub">{{ i18n.t('plates.detail.readings') }}</div>
        <table class="readings" data-testid="plate-readings">
          <thead>
            <tr>
              <th></th>
              <th>{{ i18n.t('plates.detail.colPano') }}</th>
              <th>{{ i18n.t('plates.detail.colDistance') }}</th>
              <th>{{ i18n.t('plates.detail.colVlm') }}</th>
              <th>{{ i18n.t('plates.detail.colOcr') }}</th>
              <th>{{ i18n.t('plates.detail.colConfidence') }}</th>
            </tr>
          </thead>
          <tbody>
            @for (r of d.readings; track r.id) {
              <tr data-testid="plate-reading-row" [attr.data-reading-id]="r.id" [class.on]="records.readingId() === r.id" (click)="records.showReading(r.id)">
                <td data-testid="plate-reading-rep">{{ r.id === d.representativeId ? '★' : '' }}</td>
                <td>{{ r.imageId }}</td>
                <td>{{ i18n.t('plates.detail.distanceAngle', { distance: fmt(r.distance, 1), angle: fmt(r.viewAngleDeg, 0) }) }}</td>
                <td>{{ vlmText(r) }}</td>
                <td>{{ ocrText(r) }}</td>
                <td>{{ i18n.t('plates.confidence.' + r.confidence) }}</td>
              </tr>
            }
          </tbody>
        </table>
        <div class="row">
          <span class="muted">{{ i18n.t('plates.detail.readingHint') }}</span>
          <button type="button" class="btn btn-sm" data-testid="plate-set-representative" [disabled]="records.readingId() === null || records.readingId() === d.representativeId" (click)="setRepresentative()">{{ i18n.t('plates.detail.representative') }}</button>
        </div>
        <div class="sub">{{ i18n.t('plates.detail.edit') }}</div>
        @if (records.conflict()) {
          <div class="error" data-testid="plate-conflict">{{ i18n.t('plates.detail.conflict') }}</div>
        }
        @if (records.actionError(); as e) {
          <div class="error" data-testid="plate-action-error">{{ reasonText(e.reason, e.kind) }}</div>
        }
        <label class="field top">
          <span class="name">{{ i18n.t('plates.detail.text') }}</span>
          <textarea class="text" rows="3" data-testid="plate-edit-text" [value]="text()" (input)="text.set($any($event.target).value)"></textarea>
        </label>
        @for (item of d.snapshot.def.items; track item.key) {
          <label class="field">
            <span class="name">{{ item.name || item.key }}</span>
            <input type="text" class="text" [attr.data-testid]="'plate-edit-item-' + item.key" [maxLength]="500" [value]="items()[item.key] ?? ''" (input)="setItem(item.key, $any($event.target).value)" />
          </label>
        }
        <label class="field">
          <span class="name">{{ i18n.t('plates.detail.group') }}</span>
          <select data-testid="plate-edit-group" (change)="groupId.set($any($event.target).value)">
            @for (g of groupChoices(); track g.id) {
              <option [value]="g.id" [selected]="groupId() === g.id">{{ name(g.name) }}</option>
            }
          </select>
        </label>
        @if (d.direction.kind !== 'none') {
          <label class="field">
            <span class="name">{{ i18n.t('plates.detail.direction') }}</span>
            <select data-testid="plate-edit-direction" (change)="direction.set($any($event.target).value)">
              @for (c of directionClasses; track c) {
                <option [value]="c" [selected]="direction() === c">{{ i18n.t('plates.directionClass.' + c) }}</option>
              }
            </select>
          </label>
        }
        <div class="btn-row left">
          <button type="button" class="btn btn-primary" data-testid="plate-edit-save" [disabled]="!dirty() || text().trim() === ''" (click)="save(d)">{{ i18n.t('plates.detail.save') }}</button>
          <button type="button" class="btn" data-testid="plate-confirm" [disabled]="d.review !== 'unconfirmed'" (click)="records.update({ op: 'confirm' })">{{ i18n.t('plates.detail.confirm') }}</button>
          <span class="grow"></span>
          @if (d.state === 'excluded') {
            <button type="button" class="btn" data-testid="plate-unexclude" (click)="records.update({ op: 'unexclude' })">{{ i18n.t('plates.detail.unexclude') }}</button>
          } @else {
            <button type="button" class="btn" data-testid="plate-exclude" (click)="records.update({ op: 'exclude' })">{{ i18n.t('plates.detail.exclude') }}</button>
          }
        </div>
        <div class="info" data-testid="plate-info">
          <div data-testid="plate-info-state">{{ i18n.t('plates.detail.infoState', { confidence: i18n.t('plates.confidence.' + d.confidence), review: i18n.t('plates.review.' + d.review) }) }}{{ d.conflict ? ' ' + i18n.t('plates.detail.conflictMark') : '' }}</div>
          <div data-testid="plate-info-center">{{ i18n.t('plates.detail.infoCenter', { x: fmt(d.center[0]), y: fmt(d.center[1]), z: fmt(d.center[2]), w: fmt(d.width), h: fmt(d.height) }) }}</div>
          <div data-testid="plate-info-place">{{ i18n.t('plates.detail.infoPlace', { floor: d.floorHeight === null ? dash : fmt(d.floorHeight), place: i18n.t('plates.place.' + d.place), direction: i18n.t('plates.directionClass.' + d.direction.class) }) }}</div>
          @if (d.unknown.length > 0) {
            <div data-testid="plate-info-unknown">{{ i18n.t('plates.detail.infoUnknown', { names: unknownText(d) }) }}</div>
          }
          @if (d.nearPanos !== null && d.nearPanos.length > 0) {
            <div data-testid="plate-info-near">{{ i18n.t('plates.detail.infoNear', { panos: nearText(d) }) }}</div>
          }
          <div data-testid="plate-info-refs">{{ i18n.t('plates.detail.infoRefs', { equipment: d.equipmentKey ?? dash, poi: d.poiId ?? dash, label: d.labelRef ?? dash }) }}</div>
        </div>
      </div>
    } @else if (records.detailError() === null) {
      <div class="muted" data-testid="plate-detail-loading">{{ i18n.t('plates.detail.loading') }}</div>
    }
  `,
  styles: `
    :host { display: block; margin-top: 8px; }
    .nav { display: flex; align-items: center; gap: 4px; margin-bottom: 6px; }
    .grow { flex: 1; }
    .image { display: flex; align-items: center; justify-content: center; min-height: 80px; margin-bottom: 6px; background: var(--surface); border: 1px solid var(--border); border-radius: 4px; overflow: hidden; cursor: zoom-in; }
    .image img { display: block; max-width: 100%; max-height: 220px; }
    .image.zoom img { max-height: none; }
    .image.context { cursor: default; }
    .sub { margin: 8px 0 4px; font-weight: 600; }
    .readings { width: 100%; border-collapse: collapse; font-size: 11px; }
    .readings th { text-align: left; color: var(--muted); font-weight: normal; }
    .readings td, .readings th { padding: 2px 4px; }
    .readings tr.on td { background: var(--hover-bg); }
    .readings tbody tr { cursor: pointer; }
    .row { display: flex; align-items: center; gap: 6px; margin: 4px 0; }
    .field { display: flex; align-items: center; gap: 6px; margin-bottom: 6px; }
    .field.top { align-items: flex-start; }
    .name { flex: none; width: 70px; color: var(--muted); }
    .text { flex: 1; min-width: 0; box-sizing: border-box; padding: 4px 6px; color: var(--app-fg); background: var(--app-bg); border: 1px solid var(--control-border); border-radius: 4px; font: inherit; }
    select { flex: 1; min-width: 0; padding: 3px 6px; color: var(--app-fg); background: var(--app-bg); border: 1px solid var(--control-border); border-radius: 4px; }
    .btn-row.left { display: flex; justify-content: flex-start; gap: 6px; margin: 6px 0; }
    .muted { color: var(--muted); }
    .error { margin: 0 0 6px; color: var(--state-danger-text); }
    .info { margin-top: 8px; line-height: 1.6; }
  `,
})
export class PlateDetail {
  protected readonly i18n = inject(I18nService);
  protected readonly records = inject(PlateRecordsService);
  readonly #groups = inject(PlateGroupsService);
  protected readonly directionClasses = DIRECTION_CLASSES;
  protected readonly dash = '—';
  protected readonly zoom = signal(false);
  protected readonly text = signal('');
  protected readonly items = signal<Readonly<Record<string, string>>>({});
  protected readonly groupId = signal('');
  protected readonly direction = signal<DirectionClass>('absent');
  protected readonly fmt = fmt;
  /** 選べるグループ(定義の一覧。記録のグループが一覧に無ければ写しを先頭に)。 */
  protected readonly groupChoices = computed(() => {
    const d = this.records.detail();
    const list = this.#groups.groups().map((g) => ({ id: g.id, name: g.name }));
    if (d !== null && !list.some((g) => g.id === d.groupId)) list.unshift({ id: d.groupId, name: d.snapshot.def.name });
    return list;
  });
  protected readonly dirty = computed(() => {
    const d = this.records.detail();
    if (d === null) return false;
    const itemsChanged = Object.entries(this.items()).some(([k, v]) => v !== (d.items[k] ?? ''));
    return this.text() !== d.text || itemsChanged || this.groupId() !== d.groupId || (d.direction.kind !== 'none' && this.direction() !== d.direction.class);
  });

  constructor() {
    // 記録を替えた・読み直した・保存したら入力を捨てて記録の値に戻す。
    effect(() => {
      const d = this.records.detail();
      this.records.editEpoch();
      untracked(() => this.#reset(d));
    });
    if (this.#groups.groups().length === 0) void this.#groups.load();
  }

  #reset(d: RecordDetail | null): void {
    this.zoom.set(false);
    this.text.set(d?.text ?? '');
    this.items.set(d === null ? {} : { ...d.items });
    this.groupId.set(d?.groupId ?? '');
    this.direction.set(d?.direction.class ?? 'absent');
  }

  protected name = (n: GroupName): string => groupDisplayName(n, this.i18n.language() === 'en' ? 'en' : 'ja');
  protected vlmText = (r: ReadingDetail): string => (r.vlm.status === 'ok' ? r.vlm.lines.join(' ') || this.dash : this.i18n.t('plates.readerStatus.' + r.vlm.status));
  protected ocrText = (r: ReadingDetail): string => (r.ocr.status === 'ok' ? r.ocr.lines.map((l) => l.text).join(' ') || this.dash : this.i18n.t('plates.readerStatus.' + r.ocr.status));
  protected unknownText = (d: RecordDetail): string => d.unknown.map((u) => this.i18n.t('plates.unknown.' + u)).join('・');
  protected nearText = (d: RecordDetail): string => (d.nearPanos ?? []).map((p) => this.i18n.t('plates.detail.nearPano', { id: p.imageId, distance: fmt(p.distance, 1) })).join('・');
  protected reasonText = (reason: string | undefined, kind: string): string => plateReasonText(reason, kind, (k, p) => this.i18n.t(k, p ?? {}));

  protected setItem(key: string, value: string): void {
    this.items.set({ ...this.items(), [key]: value });
  }

  protected setRepresentative(): void {
    const id = this.records.readingId();
    if (id !== null) void this.records.update({ op: 'representative', readingId: id });
  }

  /** 変えた欄だけを直す(保存で確認の状態を人が直したにする)。 */
  protected save(d: RecordDetail): void {
    const change: { -readonly [K in keyof Extract<PlateUpdateOp, { op: 'edit' }>]?: Extract<PlateUpdateOp, { op: 'edit' }>[K] } = { op: 'edit' };
    if (this.text() !== d.text) change.text = this.text();
    // 項目は 1 つでも変えたら、グループの読む項目の全部を送る(置き換えでも重ねでも同じ結果になる)。
    if (Object.entries(this.items()).some(([k, v]) => v !== (d.items[k] ?? ''))) {
      change.items = Object.fromEntries(d.snapshot.def.items.map((i) => [i.key, this.items()[i.key] ?? d.items[i.key] ?? '']));
    }
    if (this.groupId() !== d.groupId) change.groupId = this.groupId();
    if (d.direction.kind !== 'none' && this.direction() !== d.direction.class) change.direction = this.direction();
    if (Object.keys(change).length < 2) return;
    void this.records.update(change as PlateUpdateOp);
  }
}
