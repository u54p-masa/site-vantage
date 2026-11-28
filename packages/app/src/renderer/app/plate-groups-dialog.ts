// グループの編集のダイアログ(機能設計 §15.11.6・§2.8 の意匠のモーダル、詳細設計 §16.11.3)。状態は PlateGroupsService。
// 左にグループの一覧と「追加」「削除」「初めの定義に戻す」、右に選んだグループの欄、下に「書き出す」「読み込む」「閉じる」「保存」を置く。
// 欄の下に checkGroupField の理由を出し、保存は parseGroup が通るときだけ押せる。実行に使っているグループは読みだけ。
// 置かれる場所の規則は先頭の 1 つを欄で直す(2 つ目以降は読み込んだ値のまま残す)。
import { ChangeDetectionStrategy, Component, computed, inject } from '@angular/core';
import { ITEM_COLUMNS, groupDisplayName, type CylinderRule, type DirectionKind, type Facing, type GroupField, type GroupItem, type GroupName, type PlaceRule, type Script, type WallRule } from '../../shared/plate-group.ts';
import { LABEL_COLORS, labelColorHex } from '../ai/label-colors.ts';
import { I18nService } from '../services/i18n.service.ts';
import { DEFAULT_PLACE_RULE, PlateGroupsService } from '../services/plate-groups.service.ts';
import { ConfirmRequests } from './confirm-dialog.ts';
import { plateReasonText } from './plate-section.ts';

const FACINGS: readonly Facing[] = ['any', 'vertical', 'up', 'down'];
const WALLS: readonly WallRule[] = ['any', 'on', 'off'];
const CYLINDERS: readonly CylinderRule[] = ['any', 'required', 'forbidden'];
const SCRIPTS: readonly Script[] = ['latin', 'japanese', 'mixed'];
const DIRECTIONS: readonly DirectionKind[] = ['none', 'flow', 'arrow'];
type RangeKey = 'floorHeight' | 'radius' | 'size';

const asRecord = (v: unknown): Record<string, unknown> => (typeof v === 'object' && v !== null && !Array.isArray(v) ? (v as Record<string, unknown>) : {});
const numOrNull = (s: string): number | null => (s.trim() === '' ? null : Number(s));

@Component({
  selector: 'sv-plate-groups-dialog',
  changeDetection: ChangeDetectionStrategy.OnPush,
  host: { '(document:keydown.escape)': 'onEscape()' },
  template: `
    @if (svc.dialogOpen()) {
      <div class="modal-backdrop" (pointerdown)="close()"></div>
      <div class="modal wide" role="dialog" aria-modal="true" data-testid="plate-groups-dialog">
        <h2 class="modal-title">{{ i18n.t('plates.groupsDialog.title') }}</h2>
        @if (svc.loadFailed()) {
          <div class="error" data-testid="plate-groups-load-failed">{{ i18n.t('plates.reason.groupsBroken') }}</div>
        }
        @if (svc.actionError(); as e) {
          <div class="error" data-testid="plate-groups-error">{{ reasonText(e.reason, e.kind) }}</div>
        }
        @if (transferText(); as t) {
          <div class="muted" data-testid="plate-groups-transfer">{{ t }}</div>
        }
        @if (svc.importQuestion(); as q) {
          <div class="question" data-testid="plate-groups-import-question" [attr.data-group-id]="q.preview.duplicates[q.index]">
            <p>{{ i18n.t('plates.groupsDialog.importDuplicate', { id: q.preview.duplicates[q.index], index: q.index + 1, count: q.preview.duplicates.length }) }}</p>
            <div class="btn-row left">
              <button type="button" class="btn btn-primary" data-testid="plate-groups-import-replace" (click)="svc.answerDuplicate('replace')">{{ i18n.t('plates.groupsDialog.importReplace') }}</button>
              <button type="button" class="btn" data-testid="plate-groups-import-add" (click)="svc.answerDuplicate('add')">{{ i18n.t('plates.groupsDialog.importAdd') }}</button>
              <button type="button" class="btn" data-testid="plate-groups-import-cancel" (click)="svc.abortImport()">{{ i18n.t('dialog.cancel') }}</button>
            </div>
          </div>
        }
        <div class="cols">
          <div class="left">
            <ul class="list" data-testid="plate-groups-list">
              @for (g of svc.groups(); track g.id) {
                <li class="item" data-testid="plate-groups-item" [attr.data-group-id]="g.id" [class.on]="svc.selectedId() === g.id" (click)="svc.select(g.id)">
                  <span class="swatch" [style.background]="color(g.color)"></span>
                  <span class="gname">{{ name(g.name) }}{{ g.builtin ? ' ◆' : '' }}</span>
                  <span class="muted">{{ g.enabled ? '☑' : '☐' }}</span>
                </li>
              }
              @if (svc.isNew()) {
                <li class="item on" data-testid="plate-groups-item-new">{{ i18n.t('plates.groupsDialog.newGroup') }}</li>
              }
            </ul>
            <div class="btn-row left">
              <button type="button" class="btn btn-sm" data-testid="plate-groups-add" (click)="svc.add()">{{ i18n.t('plates.groupsDialog.add') }}</button>
              <button type="button" class="btn btn-sm" data-testid="plate-groups-remove" [disabled]="svc.selected() === null || svc.selected()!.builtin || svc.readOnly()" (click)="svc.remove()">{{ i18n.t('plates.groupsDialog.remove') }}</button>
              <button type="button" class="btn btn-sm" data-testid="plate-groups-reset" [disabled]="svc.selected() === null || !svc.selected()!.builtin || svc.readOnly()" (click)="svc.reset()">{{ i18n.t('plates.groupsDialog.reset') }}</button>
            </div>
          </div>
          @if (svc.draft(); as d) {
            <fieldset class="right" data-testid="plate-groups-form" [disabled]="svc.readOnly()">
              @if (svc.readOnly()) {
                <div class="muted" data-testid="plate-groups-read-only">{{ i18n.t('plates.groupsDialog.readOnly') }}</div>
              }
              @if (svc.isNew()) {
                <label class="field">
                  <span class="name">{{ i18n.t('plates.groupsDialog.id') }}</span>
                  <input type="text" class="text" data-testid="plate-groups-id" [value]="str(d.id)" (input)="set('id', $any($event.target).value)" />
                </label>
                @if (issue('id'); as t) {
                  <div class="error" data-testid="plate-groups-issue-id">{{ t }}</div>
                }
              }
              <label class="field check">
                <input type="checkbox" data-testid="plate-groups-enabled" [checked]="d.enabled === true" (change)="set('enabled', $any($event.target).checked)" />
                <span>{{ i18n.t('plates.groupsDialog.enabled') }}</span>
              </label>
              <label class="field">
                <span class="name">{{ i18n.t('plates.groupsDialog.name') }}</span>
                <input type="text" class="text" data-testid="plate-groups-name" [value]="nameValue(d.name)" (input)="setName($any($event.target).value)" />
              </label>
              @if (issue('name'); as t) {
                <div class="error" data-testid="plate-groups-issue-name">{{ t }}</div>
              }
              <label class="field">
                <span class="name">{{ i18n.t('plates.groupsDialog.color') }}</span>
                <span class="swatch big" [style.background]="color(+$any(d.color))"></span>
                <select data-testid="plate-groups-color" (change)="set('color', +$any($event.target).value)">
                  @for (c of colors; track $index) {
                    <option [value]="$index" [selected]="d.color === $index">{{ i18n.t('plates.groupsDialog.colorValue', { n: $index + 1 }) }}</option>
                  }
                </select>
              </label>
              @if (issue('color'); as t) {
                <div class="error" data-testid="plate-groups-issue-color">{{ t }}</div>
              }
              <label class="field top">
                <span class="name">{{ i18n.t('plates.groupsDialog.prompt') }}</span>
                <textarea class="text" rows="2" data-testid="plate-groups-prompt" [value]="str(detect(d).prompt)" (input)="setDetect('prompt', $any($event.target).value)"></textarea>
              </label>
              <label class="field">
                <span class="name">{{ i18n.t('plates.groupsDialog.samWord') }}</span>
                <input type="text" class="text" data-testid="plate-groups-sam-word" [value]="str(detect(d).samWord)" (input)="setDetect('samWord', $any($event.target).value)" />
              </label>
              @if (issue('detect'); as t) {
                <div class="error" data-testid="plate-groups-issue-detect">{{ t }}</div>
              }
              <div class="sub">{{ i18n.t('plates.groupsDialog.place') }}</div>
              <label class="field">
                <span class="name">{{ i18n.t('plates.groupsDialog.facing') }}</span>
                <select data-testid="plate-groups-facing" (change)="setRule({ facing: $any($event.target).value })">
                  @for (v of facings; track v) {
                    <option [value]="v" [selected]="rule(d).facing === v">{{ i18n.t('plates.groupsDialog.facingValue.' + v) }}</option>
                  }
                </select>
                <input type="number" class="num" min="0" max="90" step="1" data-testid="plate-groups-tolerance" [title]="i18n.t('plates.groupsDialog.tolerance')" [value]="rule(d).toleranceDeg" (change)="setRule({ toleranceDeg: +$any($event.target).value })" />
                <span>°</span>
              </label>
              <label class="field">
                <span class="name">{{ i18n.t('plates.groupsDialog.wall') }}</span>
                <select data-testid="plate-groups-wall" (change)="setRule({ wall: $any($event.target).value })">
                  @for (v of walls; track v) {
                    <option [value]="v" [selected]="rule(d).wall === v">{{ i18n.t('plates.groupsDialog.wallValue.' + v) }}</option>
                  }
                </select>
              </label>
              <label class="field">
                <span class="name">{{ i18n.t('plates.groupsDialog.cylinder') }}</span>
                <select data-testid="plate-groups-cylinder" (change)="setRule({ cylinder: $any($event.target).value })">
                  @for (v of cylinders; track v) {
                    <option [value]="v" [selected]="rule(d).cylinder === v">{{ i18n.t('plates.groupsDialog.cylinderValue.' + v) }}</option>
                  }
                </select>
              </label>
              @for (k of rangeKeys; track k) {
                <label class="field">
                  <span class="name">{{ i18n.t('plates.groupsDialog.range.' + k) }}</span>
                  <input type="number" class="num" [attr.data-testid]="'plate-groups-' + k + '-min'" [value]="rangeValue(d, k, 0)" (change)="setRange(k, 0, $any($event.target).value)" />
                  <span>〜</span>
                  <input type="number" class="num" [attr.data-testid]="'plate-groups-' + k + '-max'" [value]="rangeValue(d, k, 1)" (change)="setRange(k, 1, $any($event.target).value)" />
                  <span>{{ i18n.t('plates.groupsDialog.unit.' + k) }}</span>
                </label>
              }
              <label class="field">
                <span class="name">{{ i18n.t('plates.groupsDialog.ceilingMax') }}</span>
                <input type="number" class="num" min="0" max="10" step="0.1" data-testid="plate-groups-ceiling-max" [value]="rule(d).ceilingMax ?? ''" (change)="setRule({ ceilingMax: num($any($event.target).value) })" />
                <span>{{ i18n.t('plates.unitM') }}</span>
              </label>
              @if (issue('place'); as t) {
                <div class="error" data-testid="plate-groups-issue-place">{{ t }}</div>
              }
              <div class="sub">{{ i18n.t('plates.groupsDialog.items') }}</div>
              @for (item of items(d); track $index) {
                <div class="field" data-testid="plate-groups-item-row">
                  <input type="text" class="text key" [attr.data-testid]="'plate-groups-item-key-' + $index" [value]="item.key" (input)="setItem($index, { key: $any($event.target).value })" />
                  <input type="text" class="text" [attr.data-testid]="'plate-groups-item-name-' + $index" [value]="item.name" (input)="setItem($index, { name: $any($event.target).value })" />
                  <select [attr.data-testid]="'plate-groups-item-column-' + $index" (change)="setItem($index, { column: $any($event.target).value === '' ? null : $any($event.target).value })">
                    <option value="" [selected]="item.column === null">{{ i18n.t('plates.groupsDialog.columnNone') }}</option>
                    @for (c of columns; track c) {
                      <option [value]="c" [selected]="item.column === c">{{ i18n.t('plates.column.' + c) }}</option>
                    }
                  </select>
                  <button type="button" class="btn btn-sm" [attr.data-testid]="'plate-groups-item-remove-' + $index" [disabled]="items(d).length <= 1" (click)="removeItem($index)">×</button>
                </div>
              }
              <button type="button" class="btn btn-sm" data-testid="plate-groups-item-add" [disabled]="items(d).length >= 16" (click)="addItem()">{{ i18n.t('plates.groupsDialog.addItem') }}</button>
              @if (issue('items'); as t) {
                <div class="error" data-testid="plate-groups-issue-items">{{ t }}</div>
              }
              <div class="sub">{{ i18n.t('plates.groupsDialog.hint') }}</div>
              <label class="field top">
                <span class="name">{{ i18n.t('plates.groupsDialog.hintText') }}</span>
                <textarea class="text" rows="2" data-testid="plate-groups-hint" [value]="str(hint(d).text)" (input)="setHint({ text: $any($event.target).value })"></textarea>
              </label>
              <label class="field">
                <span class="name">{{ i18n.t('plates.groupsDialog.script') }}</span>
                <select data-testid="plate-groups-script" (change)="setHint({ script: $any($event.target).value })">
                  @for (v of scripts; track v) {
                    <option [value]="v" [selected]="hint(d).script === v">{{ i18n.t('plates.groupsDialog.scriptValue.' + v) }}</option>
                  }
                </select>
                <label class="check">
                  <input type="checkbox" data-testid="plate-groups-vertical" [checked]="hint(d).vertical === true" (change)="setHint({ vertical: $any($event.target).checked })" />
                  {{ i18n.t('plates.groupsDialog.vertical') }}
                </label>
              </label>
              @if (issue('hint'); as t) {
                <div class="error" data-testid="plate-groups-issue-hint">{{ t }}</div>
              }
              <label class="field">
                <span class="name">{{ i18n.t('plates.groupsDialog.direction') }}</span>
                <select data-testid="plate-groups-direction" (change)="set('direction', $any($event.target).value)">
                  @for (v of directions; track v) {
                    <option [value]="v" [selected]="d.direction === v">{{ i18n.t('plates.groupsDialog.directionValue.' + v) }}</option>
                  }
                </select>
              </label>
              @if (issue('direction') ?? wholeIssue(); as t) {
                <div class="error" data-testid="plate-groups-issue-direction">{{ t }}</div>
              }
            </fieldset>
          }
        </div>
        <div class="btn-row">
          <button type="button" class="btn" data-testid="plate-groups-export" (click)="svc.exportGroups(null)">{{ i18n.t('plates.groupsDialog.export') }}</button>
          <button type="button" class="btn" data-testid="plate-groups-import" (click)="svc.startImport()">{{ i18n.t('plates.groupsDialog.import') }}</button>
          <span class="grow"></span>
          <button type="button" class="btn" data-testid="plate-groups-close" (click)="close()">{{ i18n.t('plates.groupsDialog.close') }}</button>
          <button type="button" class="btn btn-primary" data-testid="plate-groups-save" [disabled]="!svc.canSave()" (click)="svc.save()">{{ i18n.t('plates.groupsDialog.save') }}</button>
        </div>
      </div>
    }
  `,
  styles: `
    .modal.wide { width: min(860px, calc(100vw - 32px)); max-height: calc(100vh - 48px); overflow-y: auto; font-size: 12px; }
    .cols { display: flex; gap: 12px; align-items: flex-start; }
    .left { flex: none; width: 220px; }
    .right { flex: 1; min-width: 0; margin: 0; padding: 0; border: none; }
    .list { list-style: none; margin: 0 0 6px; padding: 0; border: 1px solid var(--border); border-radius: 4px; max-height: 360px; overflow-y: auto; }
    .item { display: flex; align-items: center; gap: 6px; padding: 4px 6px; cursor: pointer; }
    .item.on { background: var(--hover-bg); }
    .gname { flex: 1; min-width: 0; overflow: hidden; white-space: nowrap; text-overflow: ellipsis; }
    .swatch { flex: none; width: 10px; height: 10px; border-radius: 2px; }
    .swatch.big { width: 16px; height: 16px; }
    .field { display: flex; align-items: center; gap: 6px; margin-bottom: 6px; }
    .field.top { align-items: flex-start; }
    .name { flex: none; width: 110px; color: var(--muted); }
    .text { flex: 1; min-width: 0; box-sizing: border-box; padding: 4px 6px; color: var(--app-fg); background: var(--app-bg); border: 1px solid var(--control-border); border-radius: 4px; font: inherit; }
    .key { flex: none; width: 90px; }
    select, .num { min-width: 0; padding: 3px 6px; color: var(--app-fg); background: var(--app-bg); border: 1px solid var(--control-border); border-radius: 4px; }
    .num { width: 72px; }
    .check { display: inline-flex; align-items: center; gap: 4px; }
    .sub { margin: 10px 0 6px; font-weight: 600; }
    .muted { margin: 2px 0 6px; color: var(--muted); }
    .error { margin: 0 0 6px; color: var(--state-danger-text); }
    .question { margin: 6px 0; padding: 6px; border: 1px solid var(--border); border-radius: 4px; }
    .btn-row { display: flex; align-items: center; gap: 6px; margin-top: 8px; }
    .btn-row.left { justify-content: flex-start; }
    .grow { flex: 1; }
  `,
})
export class PlateGroupsDialog {
  protected readonly i18n = inject(I18nService);
  protected readonly svc = inject(PlateGroupsService);
  readonly #confirm = inject(ConfirmRequests);
  protected readonly colors = LABEL_COLORS;
  protected readonly facings = FACINGS;
  protected readonly walls = WALLS;
  protected readonly cylinders = CYLINDERS;
  protected readonly scripts = SCRIPTS;
  protected readonly directions = DIRECTIONS;
  protected readonly columns = ITEM_COLUMNS;
  protected readonly rangeKeys: readonly RangeKey[] = ['floorHeight', 'radius', 'size'];
  protected readonly transferText = computed(() => {
    const t = this.svc.lastTransfer();
    if (t === null) return null;
    return t.kind === 'exported' ? this.i18n.t('plates.groupsDialog.exported', { count: t.written }) : this.i18n.t('plates.groupsDialog.imported', { added: t.added, replaced: t.replaced });
  });
  /** 欄をまたぐ規則の理由(流れは円筒の上のときだけ、など)。 */
  protected readonly wholeIssue = computed(() => {
    const p = this.svc.parsed();
    return p === null || p.ok || p.issue.key !== 'direction' ? null : this.#issueText(p.issue.key, p.issue.reason);
  });

  protected color = (i: number): string => labelColorHex(Number.isFinite(i) ? i : 0);
  protected name = (n: GroupName): string => groupDisplayName(n, this.#lang());
  protected str = (v: unknown): string => (typeof v === 'string' ? v : '');
  protected num = numOrNull;
  protected reasonText = (reason: string | undefined, kind: string): string => plateReasonText(reason, kind, (k, p) => this.i18n.t(k, p ?? {}));
  protected detect = (d: { readonly detect: unknown }): Record<string, unknown> => asRecord(d.detect);
  protected hint = (d: { readonly hint: unknown }): Record<string, unknown> => asRecord(d.hint);
  protected rule = (d: { readonly place: unknown }): PlaceRule => (Array.isArray(d.place) && d.place.length > 0 ? (d.place[0] as PlaceRule) : DEFAULT_PLACE_RULE);
  protected items = (d: { readonly items: unknown }): GroupItem[] => (Array.isArray(d.items) ? (d.items as GroupItem[]) : []);

  #lang(): 'ja' | 'en' {
    return this.i18n.language() === 'en' ? 'en' : 'ja';
  }

  #issueText(key: string, reason: string): string {
    return this.i18n.t(`plates.groupIssue.${reason}`, { key });
  }

  protected issue(field: GroupField): string | null {
    const i = this.svc.issues()[field];
    return i === null ? null : this.#issueText(i.key, i.reason);
  }

  protected nameValue(name: unknown): string {
    if (typeof name === 'string') return name;
    const o = asRecord(name);
    return this.str(o[this.#lang()]);
  }

  protected set(field: GroupField, value: unknown): void {
    this.svc.setField(field, value);
  }

  /** 初めのグループの名前は今の言語の側だけを直す。 */
  protected setName(value: string): void {
    const d = this.svc.draft();
    if (d === null) return;
    this.svc.setField('name', typeof d.name === 'object' && d.name !== null ? { ...asRecord(d.name), [this.#lang()]: value } : value);
  }

  protected setDetect(key: 'prompt' | 'samWord', value: string): void {
    const d = this.svc.draft();
    if (d !== null) this.svc.setField('detect', { ...asRecord(d.detect), [key]: value });
  }

  protected setHint(patch: Record<string, unknown>): void {
    const d = this.svc.draft();
    if (d !== null) this.svc.setField('hint', { ...asRecord(d.hint), ...patch });
  }

  protected setRule(patch: Partial<Record<keyof PlaceRule, unknown>>): void {
    const d = this.svc.draft();
    if (d === null) return;
    const place = Array.isArray(d.place) && d.place.length > 0 ? [...(d.place as PlaceRule[])] : [DEFAULT_PLACE_RULE];
    place[0] = { ...place[0]!, ...patch } as PlaceRule;
    this.svc.setField('place', place);
  }

  protected rangeValue(d: { readonly place: unknown }, key: RangeKey, i: 0 | 1): string {
    const r = this.rule(d)[key];
    return r === null || r === undefined ? '' : String(r[i]);
  }

  /** 範囲の欄: 両方空なら null、片方だけ空なら他方と同じ値として組む。 */
  protected setRange(key: RangeKey, i: 0 | 1, text: string): void {
    const d = this.svc.draft();
    if (d === null) return;
    const current = this.rule(d)[key];
    const pair: [number | null, number | null] = current === null ? [null, null] : [current[0], current[1]];
    pair[i] = numOrNull(text);
    const value = pair[0] === null && pair[1] === null ? null : [pair[0] ?? pair[1], pair[1] ?? pair[0]];
    this.setRule({ [key]: value });
  }

  protected setItem(index: number, patch: Partial<GroupItem>): void {
    const d = this.svc.draft();
    if (d === null) return;
    const list = [...this.items(d)];
    list[index] = { ...list[index]!, ...patch };
    this.svc.setField('items', list);
  }

  protected addItem(): void {
    const d = this.svc.draft();
    if (d === null) return;
    const list = this.items(d);
    this.svc.setField('items', [...list, { key: `item${list.length + 1}`, name: '', column: null }]);
  }

  protected removeItem(index: number): void {
    const d = this.svc.draft();
    if (d === null) return;
    this.svc.setField('items', this.items(d).filter((_, i) => i !== index));
  }

  protected close(): void {
    void this.svc.close();
  }

  protected onEscape(): void {
    // 捨てるかの確かめを出している間は、その確かめのダイアログが Escape を受ける。
    if (!this.svc.dialogOpen() || this.#confirm.current() !== null) return;
    if (this.svc.importQuestion() !== null) this.svc.abortImport();
    else this.close();
  }
}
