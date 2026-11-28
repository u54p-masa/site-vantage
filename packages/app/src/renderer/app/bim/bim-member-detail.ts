// 部材の詳細と直し(機能設計 §17.9.4、詳細設計 §18.5.7)。一覧へ・前と次・状態と操作・数値の欄(Enter とフォーカスが外れたときに確かめて保存)・
// 開口と頂点の足し消し・根拠・証拠のパノラマ・ギズモの切り替え・残差の色分け。欄の表し方と読みは bim-fields.ts の純関数(vitest の数えない対象)。
import { ChangeDetectionStrategy, Component, computed, inject, signal } from '@angular/core';
import { OPENING_KINDS, applyChange, type BimMember, type BimOp, type OpeningKind } from '../../../shared/bim-api.ts';
import { type BimFieldEdit, fieldsOf, paramsFromFields } from '../../bim/bim-fields.ts';
import { confidenceLevel } from '../../bim/bim-list.ts';
import { BimService, type BimGizmoMode } from '../../services/bim.service.ts';
import { I18nService } from '../../services/i18n.service.ts';

const OPS: readonly BimOp[] = ['approve', 'reject', 'revert'];

@Component({
  selector: 'sv-bim-member-detail',
  changeDetection: ChangeDetectionStrategy.OnPush,
  template: `
    @if (member(); as m) {
      <div class="nav">
        <button type="button" class="link" data-testid="bim-back" (click)="svc.select(null)">{{ i18n.t('bim.back') }}</button>
        <span>
          <button type="button" class="link inline" data-testid="bim-prev" [disabled]="neighbor(-1) === null" (click)="go(-1)">‹</button>
          <button type="button" class="link inline" data-testid="bim-next" [disabled]="neighbor(1) === null" (click)="go(1)">›</button>
        </span>
      </div>
      <div class="head" data-testid="bim-detail" [attr.data-id]="m.id">
        <span class="mname">{{ i18n.t('bim.kind.' + m.kind) }} {{ m.seq }}</span>
        <span class="state">{{ i18n.t('bim.state.' + m.state) }}</span>
        @for (op of ops; track op) {
          @if (canDo(m, op)) {
            <button type="button" class="btn" [attr.data-testid]="'bim-op-' + op" (click)="svc.change(m.id, op)">{{ i18n.t('bim.op.' + op) }}</button>
          }
        }
        <button type="button" class="btn" data-testid="bim-op-delete" (click)="svc.remove({ ids: [m.id] })">{{ i18n.t('bim.op.delete') }}</button>
      </div>
      <div class="fields">
        @for (f of fields().numbers; track f.key) {
          <label class="field">
            <span class="name">{{ fieldName(f.key) }}</span>
            <input class="num" [attr.data-key]="f.key" [value]="f.value" (keydown.enter)="commit(f.key, $any($event.target))" (blur)="commit(f.key, $any($event.target))" />
            <span class="unit">{{ f.unit === 'deg' ? '°' : f.unit }}</span>
            @if (f.defaultMark) {
              <span class="mark">{{ i18n.t('bim.defaultMark') }}</span>
            }
            @if (f.fitted !== null && f.fitted !== f.value) {
              <span class="fitted">{{ i18n.t('bim.fitted', { value: f.fitted }) }}</span>
            }
          </label>
        }
        @if (fieldError(); as e) {
          <div class="error" data-testid="bim-field-error">{{ i18n.t('bim.param.' + e) }}</div>
        }
        @if (m.kind === 'wall') {
          <div class="sub">{{ i18n.t('bim.openings') }}
            <select data-testid="bim-opening-add" (change)="addOpening($any($event.target))">
              <option value="">+</option>
              @for (k of openingKinds; track k) {
                <option [value]="k">{{ i18n.t('bim.openingKind.' + k) }}</option>
              }
            </select>
          </div>
          @for (o of fields().openingKinds; track o.key; let i = $index) {
            <div class="field">
              <select (change)="edit([{ op: 'kind', index: i, value: $any($event.target).value }])">
                @for (k of openingKinds; track k) {
                  <option [value]="k" [selected]="o.value === k">{{ i18n.t('bim.openingKind.' + k) }}</option>
                }
              </select>
              <button type="button" class="link inline" (click)="edit([{ op: 'removeOpening', index: i }])">{{ i18n.t('bim.remove') }}</button>
            </div>
          }
        }
        @if (m.kind === 'floor' || m.kind === 'ceiling' || m.kind === 'pipe') {
          <button type="button" class="link" data-testid="bim-vertex-add" (click)="edit([{ op: 'addVertex' }])">{{ i18n.t('bim.addVertex') }}</button>
        }
      </div>
      <div class="sub">{{ i18n.t('bim.evidence') }}</div>
      <div class="muted" data-testid="bim-evidence">
        <div>{{ i18n.t('bim.ev.confidence', { level: i18n.t('bim.confidence.' + level(m)), value: m.evidence.confidence.toFixed(2), points: m.evidence.points.toLocaleString('en-US') }) }}</div>
        <div>{{ i18n.t('bim.ev.residual', { rms: m.evidence.rmsMm.toFixed(1), p95: m.evidence.p95Mm.toFixed(1) }) }}</div>
        <div>{{ i18n.t('bim.ev.coverage', { coverage: (m.evidence.coverage * 100).toFixed(0), label: m.evidence.labelRatio === null ? '—' : (m.evidence.labelRatio * 100).toFixed(0) + ' %' }) }}</div>
        @if (m.defaultThickness) {
          <div>{{ i18n.t('bim.ev.defaultThickness') }}</div>
        }
        @if (m.evidence.hullOutline) {
          <div>{{ i18n.t('bim.ev.hullOutline') }}</div>
        }
      </div>
      <div class="sub">{{ i18n.t('bim.panoramas') }}</div>
      @if (m.evidence.panoramas.length === 0) {
        <div class="muted" data-testid="bim-no-panoramas">{{ i18n.t('bim.noPanoramas') }}</div>
      }
      @for (p of m.evidence.panoramas; track p.imageId) {
        <button type="button" class="pano" data-testid="bim-panorama" [disabled]="svc.panoramaPosition(p.imageId) === null" (click)="svc.openPanorama(p.imageId)">
          {{ i18n.t('bim.panoramaRow', { id: p.imageId, visible: (p.visibleRatio * 100).toFixed(0), distance: p.distance.toFixed(1) }) }}
        </button>
      }
      <div class="field">
        <span class="name">{{ i18n.t('bim.gizmo') }}</span>
        <span class="seg">
          @for (g of gizmos; track g) {
            <button type="button" class="seg-btn" [class.on]="svc.gizmo() === g" [attr.data-testid]="'bim-gizmo-' + g" (click)="svc.setGizmo(g)">{{ i18n.t('bim.gizmoMode.' + g) }}</button>
          }
        </span>
      </div>
      <label class="check">
        <input type="checkbox" data-testid="bim-residual" [checked]="svc.residual()" (change)="svc.setResidual($any($event.target).checked)" />
        {{ i18n.t('bim.residual') }}
      </label>
    }
  `,
  styles: `
    .nav { display: flex; justify-content: space-between; align-items: center; }
    .head { display: flex; align-items: center; gap: 6px; flex-wrap: wrap; margin: 4px 0; }
    .mname { font-weight: 600; }
    .state { padding: 0 4px; border: 1px solid var(--control-border); border-radius: 3px; }
    .field { display: flex; align-items: center; gap: 6px; margin: 3px 0; flex-wrap: wrap; }
    .name { flex: none; width: 80px; color: var(--muted); }
    .num { width: 80px; padding: 2px 4px; color: var(--app-fg); background: var(--app-bg); border: 1px solid var(--control-border); border-radius: 4px; text-align: right; }
    .unit { color: var(--muted); }
    .fitted { color: var(--muted); font-size: 11px; }
    .mark { font-size: 10px; padding: 0 3px; border: 1px solid var(--control-border); border-radius: 3px; }
    .sub { font-weight: 600; margin: 8px 0 2px; }
    .muted { color: var(--muted); }
    .error { color: var(--state-danger-text); }
    .pano { display: block; width: 100%; margin: 2px 0; padding: 3px 4px; text-align: left; color: var(--app-fg); background: var(--app-bg); border: 1px solid var(--border); border-radius: 4px; cursor: pointer; }
    .seg { display: inline-flex; border: 1px solid var(--control-border); border-radius: 4px; overflow: hidden; }
    .seg-btn { padding: 3px 10px; color: var(--app-fg); background: var(--app-bg); border: none; cursor: pointer; }
    .seg-btn.on { color: var(--on-emphasis); background: var(--accent); }
    .check { display: inline-flex; align-items: center; gap: 4px; margin-top: 6px; }
    .link { padding: 0; color: var(--accent); background: none; border: none; cursor: pointer; text-decoration: underline; }
    .link.inline { margin: 0 2px; }
    select { padding: 2px 4px; color: var(--app-fg); background: var(--app-bg); border: 1px solid var(--control-border); border-radius: 4px; }
  `,
})
export class BimMemberDetail {
  protected readonly i18n = inject(I18nService);
  protected readonly svc = inject(BimService);
  protected readonly ops = OPS;
  protected readonly openingKinds = OPENING_KINDS;
  protected readonly gizmos: readonly BimGizmoMode[] = ['none', 'move', 'rotate'];
  protected readonly member = computed(() => this.svc.selectedMember());
  protected readonly fields = computed(() => {
    const m = this.member();
    return m === null ? { numbers: [], openingKinds: [] } : fieldsOf(m);
  });
  protected readonly fieldError = signal<string | null>(null);

  protected level(m: BimMember): string {
    return confidenceLevel(m.evidence.confidence);
  }

  protected canDo(m: BimMember, op: BimOp): boolean {
    return applyChange(m, { op }, m.changedAt).ok;
  }

  /** 欄の名前(場所の鍵の最後の語と番号)。 */
  protected fieldName(key: string): string {
    const parts = key.split('.');
    const label = this.i18n.t(`bim.field.${parts[0]}`);
    return parts.length > 1 ? `${label} ${parts.slice(1).join('.')}` : label;
  }

  protected neighbor(step: -1 | 1): string | null {
    const list = this.svc.listed().members;
    const i = list.findIndex((m) => m.id === this.svc.selected());
    return i < 0 ? null : (list[i + step]?.id ?? null);
  }

  protected go(step: -1 | 1): void {
    const id = this.neighbor(step);
    if (id !== null) this.svc.select(id, true);
  }

  /** 欄の値を確かめ、受け付けたら保存する。受け付けない値は理由を出して直前の値へ戻す。 */
  protected commit(key: string, input: HTMLInputElement): void {
    const m = this.member();
    if (m === null) return;
    const before = this.fields().numbers.find((f) => f.key === key)?.value ?? '';
    if (input.value === before) return;
    if (!this.edit([{ op: 'set', key, value: input.value }])) input.value = before;
  }

  protected addOpening(select: HTMLSelectElement): void {
    const kind = select.value as OpeningKind | '';
    select.value = '';
    if (kind !== '') this.edit([{ op: 'addOpening', kind }]);
  }

  protected edit(edits: readonly BimFieldEdit[]): boolean {
    const m = this.member();
    if (m === null) return false;
    const r = paramsFromFields(m, edits);
    if (!r.ok) {
      this.fieldError.set(r.reason);
      return false;
    }
    this.fieldError.set(null);
    void this.svc.change(m.id, 'edit', r.params);
    return true;
  }
}
