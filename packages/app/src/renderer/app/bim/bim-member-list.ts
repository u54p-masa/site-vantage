// 部材の一覧(機能設計 §17.9.3、詳細設計 §18.5.7)。絞り込みの小札(3D の重ねの入切を兼ねる)・確度の下限・並び・件数・行・まとめての操作。
// 絞り込みと並びと主な寸法は bim-list.ts の純関数(vitest の数えない対象)。オブジェクト(機能設計 §19.8.3)は種類 object の行として並べ、
// まとめての操作に「つなぐ」(チェックがオブジェクトだけで 2〜20 個、却下と形を読めないものを含まないときだけ)を足す。
import { ChangeDetectionStrategy, Component, computed, inject } from '@angular/core';
import { BIM_COLORS, BIM_STATES, type BimRecordMember, type BimState } from '../../../shared/bim-api.ts';
import { objectDisplayName } from '../../../shared/bim-object-api.ts';
import { BIM_LIST_KINDS, BIM_OBJECT_COLOR, type BimListKind, type BimSort, type ConfidenceFloor, confidenceLevel, summaryOf } from '../../bim/bim-list.ts';
import { BimService } from '../../services/bim.service.ts';
import { I18nService } from '../../services/i18n.service.ts';

/** 1,000 行までは全部を描く(超える分は先頭から 1,000 行を描き、件数の行に出す。仮想スクロールは未実装)。 */
const ROWS_MAX = 1000;

@Component({
  selector: 'sv-bim-member-list',
  changeDetection: ChangeDetectionStrategy.OnPush,
  template: `
    <div class="chips" data-testid="bim-filter-kinds">
      @for (k of kinds; track k) {
        <button type="button" class="chip" [class.on]="svc.filter().kinds.has(k)" (click)="toggleKind(k)">{{ i18n.t('bim.kind.' + k) }}</button>
      }
    </div>
    <div class="chips" data-testid="bim-filter-states">
      @for (s of states; track s) {
        <button type="button" class="chip" [class.on]="svc.filter().states.has(s)" (click)="toggleState(s)">{{ i18n.t('bim.state.' + s) }}</button>
      }
    </div>
    <div class="field">
      <select data-testid="bim-filter-confidence" (change)="setConfidence($any($event.target).value)">
        @for (c of floors; track c) {
          <option [value]="c" [selected]="svc.filter().confidence === c">{{ i18n.t('bim.confidenceFloor.' + c) }}</option>
        }
      </select>
      <select data-testid="bim-sort" (change)="svc.sort.set($any($event.target).value)">
        @for (s of sorts; track s) {
          <option [value]="s" [selected]="svc.sort() === s">{{ i18n.t('bim.sort.' + s) }}</option>
        }
      </select>
    </div>
    <div class="muted" data-testid="bim-count">{{ i18n.t('bim.count', { total: svc.listed().total, shown: svc.listed().shown }) }}</div>
    @if (svc.checked().size > 0) {
      <div class="btn-row" data-testid="bim-bulk">
        <button type="button" class="btn" (click)="svc.bulk(svc.checked(), 'approve')">{{ i18n.t('bim.op.approve') }}</button>
        <button type="button" class="btn" (click)="svc.bulk(svc.checked(), 'reject')">{{ i18n.t('bim.op.reject') }}</button>
        <button type="button" class="btn" (click)="svc.bulk(svc.checked(), 'revert')">{{ i18n.t('bim.op.revert') }}</button>
        <button type="button" class="btn" data-testid="bim-join" [disabled]="!svc.canJoin() || svc.editBlock() !== null" (click)="svc.runJoin()">{{ i18n.t('bim.object.join') }}</button>
      </div>
    }
    <div class="rows">
      @for (m of rows(); track m.id) {
        <div class="row" data-testid="bim-member-row" [attr.data-id]="m.id" [class.unsaved]="svc.unsavedIds().has(m.id)" (click)="svc.select(m.id, true)">
          <input type="checkbox" [checked]="svc.checked().has(m.id)" (click)="$event.stopPropagation()" (change)="svc.setChecked(m.id, $any($event.target).checked)" />
          <span class="swatch" [style.background]="color(m.kind)"></span>
          <span class="mname">{{ nameOf(m) }}</span>
          <span class="dims">{{ dims(m) }}</span>
          @if (m.kind !== 'object' && m.defaultThickness) {
            <span class="mark" [title]="i18n.t('bim.defaultMark')">{{ i18n.t('bim.defaultShort') }}</span>
          }
          @if (svc.unreadable().get(m.id); as why) {
            <span class="mark warn" data-testid="bim-object-unreadable">{{ i18n.t('bim.object.unreadable.' + why) }}</span>
          }
          <span class="conf">{{ i18n.t('bim.confidence.' + level(m)) }} {{ m.evidence.confidence.toFixed(2) }}</span>
          <span class="state">{{ i18n.t('bim.state.' + m.state) }}</span>
        </div>
      }
    </div>
    @if (svc.listed().shown > rowsMax) {
      <div class="muted">{{ i18n.t('bim.rowsCut', { max: rowsMax }) }}</div>
    }
  `,
  styles: `
    .chips { display: flex; flex-wrap: wrap; gap: 4px; margin: 4px 0; }
    .chip { padding: 2px 8px; font-size: 11px; color: var(--muted); background: var(--app-bg); border: 1px solid var(--control-border); border-radius: 10px; cursor: pointer; }
    .chip.on { color: var(--on-emphasis); background: var(--accent); }
    .field { display: flex; gap: 6px; margin: 4px 0; }
    select { flex: 1; min-width: 0; padding: 3px 6px; color: var(--app-fg); background: var(--app-bg); border: 1px solid var(--control-border); border-radius: 4px; }
    .muted { margin: 2px 0; color: var(--muted); }
    .btn-row { display: flex; gap: 4px; margin: 4px 0; }
    .rows { display: flex; flex-direction: column; gap: 2px; }
    .row { display: flex; align-items: center; gap: 6px; padding: 3px 4px; border: 1px solid var(--border); border-radius: 4px; cursor: pointer; }
    .row.unsaved { border-color: var(--state-danger-text); }
    .swatch { width: 10px; height: 10px; border-radius: 2px; flex: none; }
    .mname { flex: none; min-width: 3.5em; }
    .dims { flex: 1; color: var(--muted); }
    .mark { font-size: 10px; padding: 0 3px; border: 1px solid var(--control-border); border-radius: 3px; }
    .mark.warn { color: var(--state-danger-text); border-color: var(--state-danger-text); }
    .conf, .state { flex: none; }
  `,
})
export class BimMemberList {
  protected readonly i18n = inject(I18nService);
  protected readonly svc = inject(BimService);
  protected readonly kinds = BIM_LIST_KINDS;
  protected readonly states = BIM_STATES;
  protected readonly floors: readonly ConfidenceFloor[] = ['all', 'medium', 'high'];
  protected readonly sorts: readonly BimSort[] = ['confidenceAsc', 'confidenceDesc', 'kind'];
  protected readonly rowsMax = ROWS_MAX;
  protected readonly rows = computed(() => this.svc.listed().members.slice(0, ROWS_MAX));

  protected color(kind: BimListKind): string {
    return kind === 'object' ? BIM_OBJECT_COLOR : BIM_COLORS[kind];
  }

  protected level(m: BimRecordMember): string {
    return confidenceLevel(m.evidence.confidence);
  }

  protected nameOf(m: BimRecordMember): string {
    return m.kind === 'object' ? objectDisplayName(m, this.i18n.t('bim.object.word')) : `${this.i18n.t('bim.kind.' + m.kind)} ${m.seq}`;
  }

  protected dims(m: BimRecordMember): string {
    return summaryOf(m)
      .values.map((v) => (v.unit === 'mm' ? `${v.value.toFixed(0)} mm` : v.unit === 'm2' ? `${v.value.toFixed(1)} m²` : `${v.value.toFixed(2)} m`))
      .join(' × ');
  }

  protected toggleKind(k: BimListKind): void {
    const f = this.svc.filter();
    const kinds = new Set(f.kinds);
    if (kinds.has(k)) kinds.delete(k);
    else kinds.add(k);
    this.svc.setFilter({ ...f, kinds });
  }

  protected toggleState(s: BimState): void {
    const f = this.svc.filter();
    const states = new Set(f.states);
    if (states.has(s)) states.delete(s);
    else states.add(s);
    this.svc.setFilter({ ...f, states });
  }

  protected setConfidence(c: ConfidenceFloor): void {
    this.svc.setFilter({ ...this.svc.filter(), confidence: c });
  }
}
