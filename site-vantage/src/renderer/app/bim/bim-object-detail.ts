// オブジェクトの詳細(機能設計 §19.8.4、詳細設計 §20.5.6)。状態と操作(承認・却下・候補へ戻す・分ける・消す)・名前の欄(Enter とフォーカスが
// 外れたときに確かめて保存)・名前の候補・外接箱・接している部材・根拠・印の行(入切は保存しない)。形を読めないものは「分ける」と印の行を出さない
// (vitest の数えない対象)。
import { ChangeDetectionStrategy, Component, computed, inject, signal } from '@angular/core';
import { applyChange } from '../../../shared/bim-api.ts';
import { type BimObject, normalizeObjectName, objectDisplayName } from '../../../shared/bim-object-api.ts';
import { confidenceLevel } from '../../bim/bim-list.ts';
import { OBJECT_MARK_KINDS, markCounts, type ObjectMarkKind } from '../../bim/bim-object-mesh.ts';
import { BimService } from '../../services/bim.service.ts';
import { I18nService } from '../../services/i18n.service.ts';
import { BimSplitBar } from './bim-split-bar.ts';

const OPS = ['approve', 'reject', 'revert'] as const;
/** 印の色の見本(機能設計 §16.8.4)。 */
const MARK_SWATCH: Readonly<Record<ObjectMarkKind, string>> = { far: '#ff8c00', filled: '#22aa44', suspect: '#9b3fd6' };

@Component({
  selector: 'sv-bim-object-detail',
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [BimSplitBar],
  template: `
    @if (object(); as o) {
      <div class="nav">
        <button type="button" class="link" data-testid="bim-back" (click)="svc.select(null)">{{ i18n.t('bim.back') }}</button>
      </div>
      <div class="head" data-testid="bim-object-detail" [attr.data-id]="o.id">
        <span class="mname">{{ displayName(o) }}</span>
        <span class="state">{{ i18n.t('bim.state.' + o.state) }}</span>
        @for (op of ops; track op) {
          @if (canDo(o, op)) {
            <button type="button" class="btn" [attr.data-testid]="'bim-op-' + op" (click)="svc.change(o.id, op)">{{ i18n.t('bim.op.' + op) }}</button>
          }
        }
        @if (unreadable() === null) {
          <button type="button" class="btn" data-testid="bim-op-split" [disabled]="svc.editBlock() !== null || svc.split() !== null" (click)="svc.startSplit()">{{ i18n.t('bim.object.split.start') }}</button>
        }
        <button type="button" class="btn" data-testid="bim-op-delete" (click)="svc.remove({ ids: [o.id] })">{{ i18n.t('bim.op.delete') }}</button>
      </div>
      @if (unreadable(); as why) {
        <div class="error" data-testid="bim-object-unreadable">{{ i18n.t('bim.object.unreadable.' + why) }}</div>
      }
      <sv-bim-split-bar />
      <label class="field">
        <span class="name">{{ i18n.t('bim.object.name') }}</span>
        <input class="text" data-testid="bim-object-name" [value]="o.name ?? ''" [placeholder]="displayName(o)" (keydown.enter)="commitName(o, $any($event.target))" (blur)="commitName(o, $any($event.target))" />
      </label>
      @if (o.nameCandidate; as c) {
        <div class="muted" data-testid="bim-object-candidate">{{ i18n.t('bim.object.candidate', { name: c.name, ratio: (c.ratio * 100).toFixed(0) }) }}</div>
      }
      @if (nameError()) {
        <div class="error" data-testid="bim-object-name-error">{{ i18n.t('bim.object.nameRule') }}</div>
      }
      <div class="sub">{{ i18n.t('bim.object.box') }}</div>
      <div class="muted" data-testid="bim-object-box">
        <div>{{ i18n.t('bim.object.center', { x: o.box.center[0].toFixed(3), y: o.box.center[1].toFixed(3), z: o.box.center[2].toFixed(3) }) }}</div>
        <div>{{ i18n.t('bim.object.size', { x: o.box.size[0].toFixed(3), y: o.box.size[1].toFixed(3), z: o.box.size[2].toFixed(3) }) }}</div>
        <div>{{ i18n.t('bim.object.yaw', { deg: ((o.box.yaw * 180) / pi).toFixed(1) }) }}</div>
      </div>
      <div class="sub">{{ i18n.t('bim.object.touching') }}</div>
      @if (o.touching.length === 0) {
        <div class="muted">—</div>
      }
      @for (id of o.touching; track id) {
        @if (memberName(id); as name) {
          <button type="button" class="link" data-testid="bim-object-touching" (click)="svc.select(id, true)">{{ name }}</button>
        } @else {
          <div class="muted">{{ i18n.t('bim.object.goneMember') }}</div>
        }
      }
      <div class="sub">{{ i18n.t('bim.evidence') }}</div>
      <div class="muted" data-testid="bim-object-evidence">
        <div>{{ i18n.t('bim.ev.confidence', { level: i18n.t('bim.confidence.' + level(o)), value: o.evidence.confidence.toFixed(2), points: o.points.toLocaleString('en-US') }) }}</div>
        <div>{{ i18n.t('bim.object.ev.label', { ratio: o.evidence.labelRatio === null ? '—' : (o.evidence.labelRatio * 100).toFixed(0) + ' %' }) }}</div>
        <div>{{ i18n.t('bim.object.ev.filled', { ratio: (o.evidence.filledRatio * 100).toFixed(0) }) }}</div>
        <div>{{ o.evidence.membrane === null ? i18n.t('bim.object.ev.noMembrane') : i18n.t('bim.object.ev.membrane', { panoramas: o.evidence.membrane.panoramas, removed: o.evidence.membrane.removed }) }}</div>
        <div>{{ i18n.t('bim.object.ev.depth', { depth: o.meshing.depth }) }}</div>
        <div>{{ i18n.t('bim.object.ev.at', { at: runAt(o) }) }}</div>
      </div>
      @if (unreadable() === null) {
        <div class="sub">{{ i18n.t('bim.object.marks') }}</div>
        @for (k of markKinds; track k) {
          <label class="mark-row" [attr.data-testid]="'bim-object-mark-' + k">
            <span class="swatch" [style.background]="swatch[k]"></span>
            <span class="mname">{{ i18n.t('bim.object.mark.' + k) }}</span>
            <span class="muted">{{ counts()[k] }}</span>
            <input type="checkbox" [checked]="svc.markSwitch()[k]" (change)="svc.setMark(k, $any($event.target).checked)" />
          </label>
        }
      }
    }
  `,
  styles: `
    .nav { display: flex; justify-content: space-between; align-items: center; }
    .head { display: flex; align-items: center; gap: 6px; flex-wrap: wrap; margin: 4px 0; }
    .mname { font-weight: 600; }
    .state { padding: 0 4px; border: 1px solid var(--control-border); border-radius: 3px; }
    .field { display: flex; align-items: center; gap: 6px; margin: 3px 0; }
    .name { flex: none; width: 80px; color: var(--muted); }
    .text { flex: 1; min-width: 0; padding: 2px 4px; color: var(--app-fg); background: var(--app-bg); border: 1px solid var(--control-border); border-radius: 4px; }
    .sub { font-weight: 600; margin: 8px 0 2px; }
    .muted { color: var(--muted); }
    .error { color: var(--state-danger-text); }
    .link { display: block; padding: 0; color: var(--accent); background: none; border: none; cursor: pointer; text-decoration: underline; text-align: left; }
    .mark-row { display: flex; align-items: center; gap: 6px; margin: 2px 0; }
    .swatch { width: 10px; height: 10px; border-radius: 2px; flex: none; }
  `,
})
export class BimObjectDetail {
  protected readonly i18n = inject(I18nService);
  protected readonly svc = inject(BimService);
  protected readonly ops = OPS;
  protected readonly markKinds = OBJECT_MARK_KINDS;
  protected readonly swatch = MARK_SWATCH;
  protected readonly pi = Math.PI;
  protected readonly object = computed(() => this.svc.selectedObject());
  protected readonly unreadable = computed(() => {
    const o = this.object();
    return o === null ? null : (this.svc.unreadable().get(o.id) ?? null);
  });
  protected readonly counts = computed(() => {
    const o = this.object();
    const m = o === null ? undefined : this.svc.drawState().marks.get(o.id);
    return m === undefined ? { far: 0, filled: 0, suspect: 0 } : markCounts(m);
  });
  protected readonly nameError = signal(false);

  protected displayName(o: BimObject): string {
    return objectDisplayName(o, this.i18n.t('bim.object.word'));
  }

  protected level(o: BimObject): string {
    return confidenceLevel(o.evidence.confidence);
  }

  protected canDo(o: BimObject, op: (typeof OPS)[number]): boolean {
    return applyChange(o, { op }, o.changedAt).ok;
  }

  /** 接している部材の名前(消えた部材は null)。 */
  protected memberName(id: string): string | null {
    const m = this.svc.members().find((x) => x.id === id);
    return m === undefined ? null : `${this.i18n.t('bim.kind.' + m.kind)} ${m.seq}`;
  }

  protected runAt(o: BimObject): string {
    const r = this.svc.record();
    const run = r.state === 'ok' ? r.runs.find((x) => x.runId === o.runId) : undefined;
    return run === undefined ? '—' : new Date(run.at).toLocaleString();
  }

  /** 名前を確かめて保存する。受け付けない値(100 字を超える)は理由を出して直前の値へ戻す。空は名前なし。 */
  protected commitName(o: BimObject, input: HTMLInputElement): void {
    const before = o.name ?? '';
    if (input.value === before) return;
    const n = normalizeObjectName(input.value);
    if (!n.ok) {
      this.nameError.set(true);
      input.value = before;
      return;
    }
    this.nameError.set(false);
    void this.svc.renameObject(o.id, n.name);
  }
}
