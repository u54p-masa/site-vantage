// 右パネルの体積の計測の節(機能設計 §10.4.2・§10.4.5・詳細設計 §11.1)。条件の範囲の判定と結果の表し方はこのファイルの純関数に置く。
import { ChangeDetectionStrategy, Component, computed, effect, inject, signal, untracked } from '@angular/core';
import type { VolumeCeiling, VolumeListItem, VolumeRecordInput } from '../../shared/bridge-api.ts';
import type { Box3 } from '../../shared/node-box.ts';
import { I18nService } from '../services/i18n.service.ts';
import { SiteService } from '../services/site.service.ts';
import { VolumeService, type ConditionState } from '../services/volume.service.ts';
import { planeAt } from '../volume/base-surface.ts';
import { polygonArea, translate } from '../volume/polygon.ts';
import { CEILING_BASE_MAX_M, CEILING_BASE_MIN_M, CELL_SIZES, FILLED_WARN_RATIO, SITE_HEIGHT_MARGIN_M } from '../volume/volume-constants.ts';

export interface ValueRange {
  readonly min: number;
  readonly max: number;
}

/** 0.01 m 刻みへ丸めた値。 */
const centi = (v: number): number => Math.round(v * 100) / 100;

/** サイトの座標の高さで入れる値の範囲(サイトの箱の高さの範囲から ±100 m)。箱が無ければ null。 */
export function siteHeightRange(box: Box3 | null): ValueRange | null {
  if (box === null) return null;
  return { min: centi(box.min[2] - SITE_HEIGHT_MARGIN_M), max: centi(box.max[2] + SITE_HEIGHT_MARGIN_M) };
}

/** 高さの上限の範囲(底面からは 0.1〜1,000 m、サイトの座標の高さは箱の範囲 ±100 m)。 */
export function ceilingRange(ref: 'base' | 'site', box: Box3 | null): ValueRange | null {
  return ref === 'base' ? { min: CEILING_BASE_MIN_M, max: CEILING_BASE_MAX_M } : siteHeightRange(box);
}

export const inRange = (v: number | null, r: ValueRange | null): boolean => v !== null && Number.isFinite(v) && r !== null && centi(v) >= r.min && centi(v) <= r.max;

/** 範囲の外の欄(欄の下に受ける範囲を出す)。どちらも null なら計算を押せる。 */
export interface ConditionIssues {
  readonly horizontal: ValueRange | null;
  readonly ceiling: ValueRange | null;
}

export function conditionIssues(c: ConditionState, box: Box3 | null): ConditionIssues {
  const fallback: ValueRange = { min: Number.NaN, max: Number.NaN };
  let horizontal: ValueRange | null = null;
  if (c.base === 'horizontal' && c.horizontal === 'value') {
    const r = siteHeightRange(box);
    if (!inRange(c.horizontalValue, r)) horizontal = r ?? fallback;
  }
  let ceiling: ValueRange | null = null;
  if (c.ceilingOn) {
    const r = ceilingRange(c.ceilingRef, box);
    if (!inRange(c.ceilingValue, r)) ceiling = r ?? fallback;
  }
  return { horizontal, ceiling };
}

export const conditionsValid = (i: ConditionIssues): boolean => i.horizontal === null && i.ceiling === null;

/** 数値は小数 2 桁(3 桁ごとの区切りあり)。 */
export function formatNumber(v: number, digits = 2): string {
  return v.toLocaleString('en-US', { minimumFractionDigits: digits, maximumFractionDigits: digits });
}

/** 補った割合は %、小数 1 桁。 */
export const formatRatio = (r: number): string => (r * 100).toFixed(1);

/** 補った割合が 20% を超えたら注意の印を添える。 */
export const filledWarning = (r: number): boolean => r > FILLED_WARN_RATIO;

export type Translate = (key: string, params?: Readonly<Record<string, unknown>>) => string;

/** 結果の条件の高さの上限(なし・底面から 6.00 m・サイトの座標の高さ 12.50 m)。 */
export function ceilingText(c: VolumeCeiling, t: Translate): string {
  if (c === null) return t('volume.ceilingNone');
  return c.ref === 'base' ? t('volume.ceilingBaseValue', { height: formatNumber(c.height) }) : t('volume.ceilingSiteValue', { z: formatNumber(c.z) });
}

/** 結果の条件の底面(当てはめた面なら頂点の高さとの差の最大)。 */
export function baseText(r: VolumeRecordInput, t: Translate): string {
  const [ox, oy, oz] = r.grid.origin;
  const plane = r.result.plane;
  if (r.conditions.base === 'surface') {
    let diff = 0;
    for (const v of r.vertices) if (v.z !== null) diff = Math.max(diff, Math.abs(v.z - oz - planeAt(plane, v.x - ox, v.y - oy)));
    return t('volume.condBaseSurface', { diff: formatNumber(diff) });
  }
  const z = formatNumber(plane.c + oz);
  return r.conditions.height === null ? t('volume.condBaseLowest', { z }) : t('volume.condBaseValue', { z });
}

/** 計算した日時(YYYY-MM-DD hh:mm。この PC の時刻)。 */
export function formatDate(iso: string | Date): string {
  const d = typeof iso === 'string' ? new Date(iso) : iso;
  const p = (n: number): string => String(n).padStart(2, '0');
  return `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())} ${p(d.getHours())}:${p(d.getMinutes())}`;
}

/** 一覧の日付(MM-DD)。 */
export function shortDate(iso: string | null): string {
  if (iso === null) return '';
  const d = new Date(iso);
  return `${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
}

/** 入力欄の数値(空・数でなければ null)。 */
export function parseInput(text: string): number | null {
  if (text.trim() === '') return null;
  const v = Number(text);
  return Number.isFinite(v) ? v : null;
}

@Component({
  selector: 'sv-volume-panel',
  changeDetection: ChangeDetectionStrategy.OnPush,
  host: { '(document:keydown.escape)': 'escape()' },
  template: `
    <div class="panel-head">{{ i18n.t('volume.title') }}</div>
    <div class="body" data-testid="volume-panel">
      @if (site.selectedSite() === null) {
        <p class="status-text">{{ i18n.t('volume.none') }}</p>
      } @else {
        @switch (v.mode()) {
          @case ('idle') {
            <button type="button" class="btn btn-primary" data-testid="volume-start" (click)="v.start()">{{ i18n.t('volume.start') }}</button>
          }
          @case ('calc') {
            @if (v.progress(); as p) {
              <div class="stage" data-testid="volume-stage">{{ i18n.t('volume.stage.' + p.stage, { step: p.step }) }}</div>
              <div class="bar"><div class="fill" [style.width.%]="p.fraction * 100"></div></div>
              <div class="muted" data-testid="volume-progress">{{ i18n.t('volume.progress', { percent: (p.fraction * 100).toFixed(0), points: p.points.toLocaleString('en-US') }) }}</div>
            }
            <button type="button" class="btn" data-testid="volume-cancel" (click)="v.cancel()">{{ i18n.t('volume.cancel') }}</button>
          }
          @default {
            @if (v.saving(); as s) {
              @if (v.result(); as r) {
                <div class="muted">{{ i18n.t('volume.fill') }} {{ fmt(r.record.result.fill) }} m³</div>
              }
              <label class="form-field">
                <span>{{ i18n.t('volume.saveName') }}</span>
                <input type="text" data-testid="volume-save-name" maxlength="100" [value]="s.name" (input)="saveName.set($any($event.target).value)" />
              </label>
              @if (v.saveError(); as e) {
                <div class="error" data-testid="volume-save-error">{{ i18n.t('volume.saveFailed', { reason: i18n.t('errors.' + e) }) }}</div>
              }
              <div class="btn-row">
                <button type="button" class="btn btn-primary" data-testid="volume-save-ok" [attr.aria-disabled]="!nameValid()" (click)="nameValid() && v.save(saveName())">{{ i18n.t('volume.save') }}</button>
                <button type="button" class="btn" data-testid="volume-save-cancel" (click)="v.saveCancel()">{{ i18n.t('dialog.cancel') }}</button>
              </div>
            } @else {
              @if (v.result(); as r) {
                <div class="hero" data-testid="volume-result">
                  <span>{{ i18n.t('volume.fill') }}</span>
                  <strong data-testid="volume-fill">{{ fmt(r.record.result.fill) }} m³</strong>
                </div>
                <dl class="values">
                  <dt>{{ i18n.t('volume.cut') }}</dt><dd data-testid="volume-cut">{{ fmt(r.record.result.cut) }} m³</dd>
                  <dt>{{ i18n.t('volume.area') }}</dt><dd data-testid="volume-area">{{ fmt(r.record.result.area) }} m²</dd>
                  <dt>{{ i18n.t('volume.maxHeight') }}</dt><dd data-testid="volume-max-height">{{ fmt(r.record.result.maxHeight) }} m</dd>
                  <dt>{{ i18n.t('volume.points') }}</dt><dd data-testid="volume-points">{{ r.record.result.points.toLocaleString('en-US') }}</dd>
                  @if (r.record.conditions.ceiling !== null) {
                    <dt>{{ i18n.t('volume.excluded') }}</dt><dd data-testid="volume-excluded">{{ r.record.result.excluded.toLocaleString('en-US') }}</dd>
                  }
                  <dt>{{ i18n.t('volume.filled') }}</dt>
                  <dd data-testid="volume-filled">
                    @if (warn(r.record.result.filledRatio)) {
                      <span class="warn" [title]="i18n.t('volume.filledWarn')" data-testid="volume-filled-warn">⚠</span>
                    }
                    {{ ratio(r.record.result.filledRatio) }} %
                  </dd>
                </dl>
                <div class="sub">{{ i18n.t('volume.conditions') }}</div>
                <dl class="conds" data-testid="volume-conditions">
                  <dt>{{ i18n.t('volume.condCell') }}</dt><dd>{{ r.record.conditions.cellSize }} m</dd>
                  <dt>{{ i18n.t('volume.condBase') }}</dt><dd>{{ base(r.record) }}</dd>
                  <dt>{{ i18n.t('volume.condCeiling') }}</dt><dd data-testid="volume-cond-ceiling">{{ ceiling(r.record.conditions.ceiling) }}</dd>
                  <dt>{{ i18n.t('volume.condDatasets') }}</dt><dd>{{ datasetNames(r.record) }}</dd>
                  <dt>{{ i18n.t('volume.condComputed') }}</dt><dd>{{ date(r.record.computedAt) }}</dd>
                </dl>
                <label class="check">
                  <input type="checkbox" data-testid="volume-overlay" [checked]="v.showOverlay()" (change)="v.setShowOverlay($any($event.target).checked)" />
                  {{ i18n.t('volume.overlay') }}
                </label>
              } @else {
                @if (v.failure(); as f) {
                  <div class="notice-box" data-testid="volume-failure">
                    {{ failureText(f) }}
                    @if (f.retry) {
                      <button type="button" class="btn btn-primary" data-testid="volume-retry" (click)="v.retry()">{{ i18n.t('volume.retry') }}</button>
                    }
                  </div>
                }
                <p class="guide" data-testid="volume-guide">{{ i18n.t(v.editor().closed ? 'volume.guideEdit' : 'volume.guideDraw') }}</p>
                @if (!v.plan()) {
                  <p class="guide">{{ i18n.t('volume.guidePlan') }}</p>
                }
                <div class="field">
                  <span class="name">{{ i18n.t('volume.base') }}</span>
                  <select data-testid="volume-base" (change)="set({ base: $any($event.target).value })">
                    <option value="surface" [selected]="c().base === 'surface'">{{ i18n.t('volume.baseSurface') }}</option>
                    <option value="horizontal" [selected]="c().base === 'horizontal'">{{ i18n.t('volume.baseHorizontal') }}</option>
                  </select>
                </div>
                <div class="field">
                  <span class="name" [class.off]="c().base !== 'horizontal'">{{ i18n.t('volume.horizontalHeight') }}</span>
                  <select data-testid="volume-horizontal" [disabled]="c().base !== 'horizontal'" (change)="set({ horizontal: $any($event.target).value })">
                    <option value="lowest" [selected]="c().horizontal === 'lowest'">{{ i18n.t('volume.horizontalLowest') }}</option>
                    <option value="value" [selected]="c().horizontal === 'value'">{{ i18n.t('volume.horizontalValue') }}</option>
                  </select>
                  @if (c().base === 'horizontal' && c().horizontal === 'value') {
                    <input type="number" step="0.01" class="num" data-testid="volume-horizontal-value" [value]="c().horizontalValue ?? ''" (change)="set({ horizontalValue: num($event) })" />
                    <span>{{ i18n.t('volume.unitM') }}</span>
                  }
                </div>
                @if (issues().horizontal; as r) {
                  <div class="error" data-testid="volume-horizontal-range">{{ i18n.t('volume.range', { min: fmt(r.min), max: fmt(r.max) }) }}</div>
                }
                <div class="field">
                  <span class="name">{{ i18n.t('volume.cellSize') }}</span>
                  <select data-testid="volume-cell" (change)="set({ cellSize: +$any($event.target).value })">
                    @for (s of cellSizes; track s) {
                      <option [value]="s" [selected]="c().cellSize === s">{{ i18n.t('volume.cellSizeValue', { size: s }) }}</option>
                    }
                  </select>
                </div>
                <div class="field">
                  <span class="name">{{ i18n.t('volume.ceiling') }}</span>
                  <label class="check">
                    <input type="checkbox" data-testid="volume-ceiling-on" [checked]="c().ceilingOn" (change)="set({ ceilingOn: $any($event.target).checked })" />
                    {{ i18n.t('volume.ceilingOn') }}
                  </label>
                  <select data-testid="volume-ceiling-ref" [disabled]="!c().ceilingOn" (change)="set({ ceilingRef: $any($event.target).value })">
                    <option value="base" [selected]="c().ceilingRef === 'base'">{{ i18n.t('volume.ceilingBase') }}</option>
                    <option value="site" [selected]="c().ceilingRef === 'site'">{{ i18n.t('volume.ceilingSite') }}</option>
                  </select>
                  <input type="number" step="0.01" class="num" data-testid="volume-ceiling-value" [disabled]="!c().ceilingOn" [value]="c().ceilingValue ?? ''" (change)="set({ ceilingValue: num($event) })" />
                  <span>{{ i18n.t('volume.unitM') }}</span>
                </div>
                @if (issues().ceiling; as r) {
                  <div class="error" data-testid="volume-ceiling-range">{{ i18n.t('volume.range', { min: fmt(r.min), max: fmt(r.max) }) }}</div>
                }
                <div class="muted" data-testid="volume-summary">{{ i18n.t('volume.summary', { count: v.editor().vertices.length, area: fmt(area()) }) }}</div>
              }
              @if (v.rejected(); as reason) {
                <div class="error" data-testid="volume-reject">{{ i18n.t('volume.reject.' + reason) }}</div>
              }
              @if (v.mode() === 'edit' && v.blocked() === 'preparing') {
                <div class="muted" data-testid="volume-preparing">{{ i18n.t('volume.preparing') }}</div>
              }
              <div class="btn-row left">
                @if (v.mode() === 'done') {
                  <button type="button" class="btn btn-primary" data-testid="volume-save" (click)="startSave()">{{ i18n.t('volume.save') }}</button>
                }
                <button type="button" class="btn" [class.btn-primary]="v.mode() !== 'done'" data-testid="volume-compute" [attr.aria-disabled]="!canCompute()" (click)="canCompute() && v.compute()">{{ i18n.t('volume.compute') }}</button>
                <button type="button" class="btn" data-testid="volume-clear" (click)="v.clearPolygon()">{{ i18n.t('volume.clear') }}</button>
                <button type="button" class="btn" data-testid="volume-finish" (click)="v.finish()">{{ i18n.t('volume.finish') }}</button>
              </div>
            }
          }
        }
        <div class="sub">{{ i18n.t('volume.records') }}</div>
        @if (v.listReset()) {
          <div class="muted" data-testid="volume-list-reset">{{ i18n.t('volume.listReset') }}</div>
        }
        @if (v.listError(); as e) {
          <div class="error">{{ i18n.t('volume.listFailed', { reason: i18n.t('errors.' + e) }) }}</div>
        }
        <ul class="records" data-testid="volume-records">
          @for (r of v.records(); track r.id) {
            <li class="record" data-testid="volume-record" [class.unreadable]="!r.readable">
              <button type="button" class="pick" [disabled]="!r.readable || v.mode() === 'calc'" (click)="v.openRecord(r)">
                <span class="name">{{ r.name }}</span>
                @if (r.readable) {
                  <span class="num">{{ fmt(r.fill ?? 0) }} m³</span>
                } @else {
                  <span class="bad" data-testid="volume-record-unreadable">{{ i18n.t('volume.unreadable') }}</span>
                }
                <span class="date">{{ short(r.savedAt) }}</span>
              </button>
              <button type="button" class="cmd-btn" data-testid="volume-record-menu" [title]="i18n.t('volume.recordMenu')" [attr.aria-label]="i18n.t('volume.recordMenu')" (click)="toggleMenu(r.id)">⋮</button>
              @if (menuFor() === r.id) {
                <div class="menu"><button type="button" class="btn btn-sm" data-testid="volume-record-delete" (click)="remove(r)">{{ i18n.t('volume.delete') }}</button></div>
              }
            </li>
          } @empty {
            <li class="muted">{{ i18n.t('volume.recordsEmpty') }}</li>
          }
        </ul>
      }
    </div>
    @if (v.confirm(); as q) {
      <div class="modal-backdrop" (pointerdown)="v.answer(false)"></div>
      <div class="modal" role="dialog" aria-modal="true" data-testid="volume-dialog">
        @switch (q.kind) {
          @case ('discard') {
            <h2 class="modal-title">{{ i18n.t('volume.confirmDiscardTitle') }}</h2>
            <p class="dialog-body">{{ i18n.t('volume.confirmDiscardBody') }}</p>
          }
          @case ('overwrite') {
            <h2 class="modal-title">{{ i18n.t('volume.confirmOverwriteTitle') }}</h2>
            <p class="dialog-body">{{ i18n.t('volume.confirmOverwriteBody', { name: q.name }) }}</p>
          }
          @case ('delete') {
            <h2 class="modal-title">{{ i18n.t('volume.confirmDeleteTitle') }}</h2>
            <p class="dialog-body">{{ i18n.t('volume.confirmDeleteBody', { name: q.name }) }}</p>
          }
        }
        <div class="btn-row">
          <button type="button" class="btn" data-testid="volume-dialog-cancel" (click)="v.answer(false)">{{ i18n.t('dialog.cancel') }}</button>
          <button type="button" class="btn" [class.btn-danger]="q.kind !== 'overwrite'" [class.btn-primary]="q.kind === 'overwrite'" data-testid="volume-dialog-ok" (click)="v.answer(true)">
            {{ i18n.t(q.kind === 'discard' ? 'volume.discard' : q.kind === 'overwrite' ? 'volume.overwrite' : 'volume.delete') }}
          </button>
        </div>
      </div>
    }
  `,
  styles: `
    .body { padding: 8px; font-size: 12px; }
    .field { display: flex; align-items: center; gap: 6px; margin-bottom: 6px; flex-wrap: wrap; }
    .name { flex: none; width: 82px; color: var(--muted); }
    .name.off { opacity: 0.6; }
    select, .num { min-width: 0; padding: 3px 6px; color: var(--app-fg); background: var(--app-bg); border: 1px solid var(--control-border); border-radius: 4px; }
    select { flex: 1; }
    select:disabled, .num:disabled { opacity: 0.6; }
    .num { width: 72px; }
    .check { display: inline-flex; align-items: center; gap: 4px; }
    .guide { margin: 0 0 8px; color: var(--muted); }
    .muted { margin: 4px 0; color: var(--muted); }
    .error { margin: 0 0 6px; color: var(--state-danger-text); }
    .warn { color: var(--state-warning-text); }
    .stage { margin-bottom: 6px; }
    .bar { height: 8px; margin-bottom: 4px; background: var(--surface); border: 1px solid var(--border); border-radius: 4px; overflow: hidden; }
    .bar .fill { height: 100%; background: var(--accent); }
    .btn-row.left { justify-content: flex-start; flex-wrap: wrap; margin-top: 8px; }
    .hero { display: flex; align-items: baseline; justify-content: space-between; margin: 4px 0 8px; }
    .hero strong { font-size: 20px; }
    dl { display: grid; grid-template-columns: 100px minmax(0, 1fr); gap: 4px 8px; margin: 0 0 6px; }
    dt { color: var(--muted); }
    dd { margin: 0; overflow-wrap: anywhere; }
    .values dd { text-align: right; }
    .sub { margin: 10px 0 4px; font-weight: 600; }
    .records { list-style: none; margin: 0; padding: 0; }
    .record { position: relative; display: flex; align-items: center; gap: 4px; }
    .pick { flex: 1; min-width: 0; display: flex; gap: 8px; align-items: center; padding: 4px 2px; color: inherit; background: none; border: none; text-align: left; cursor: pointer; }
    .pick:hover:not(:disabled) { background: var(--hover-bg); }
    .pick:disabled { cursor: default; }
    .pick .name { flex: 1; width: auto; min-width: 0; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; color: inherit; }
    .unreadable .name { color: var(--faint); }
    .bad { color: var(--state-danger-text); }
    .date { color: var(--faint); }
    .menu { position: absolute; right: 0; top: 100%; z-index: var(--z-menu); padding: 4px; background: var(--panel-bg); border: 1px solid var(--border); border-radius: 4px; }
    .dialog-body { margin: 0; font-size: 13px; }
    .form-field { display: block; margin-bottom: 6px; }
  `,
})
export class VolumePanel {
  protected readonly i18n = inject(I18nService);
  protected readonly site = inject(SiteService);
  protected readonly v = inject(VolumeService);
  protected readonly cellSizes = CELL_SIZES;
  protected readonly c = computed(() => this.v.conditions());
  protected readonly issues = computed(() => conditionIssues(this.c(), this.site.bounds()));
  protected readonly canCompute = computed(() => this.v.blocked() === null && conditionsValid(this.issues()));
  protected readonly area = computed(() => {
    const e = this.v.editor();
    if (!e.closed || e.vertices.length < 3) return 0;
    const [ox, oy] = e.vertices[0]!;
    return polygonArea(translate(e.vertices, ox, oy));
  });
  protected readonly saveName = signal('');
  protected readonly nameValid = computed(() => this.saveName().trim().length > 0 && this.saveName().length <= 100);
  protected readonly menuFor = signal<string | null>(null);

  constructor() {
    // サイトを開いたら記録の一覧を読む。
    effect(() => {
      const ready = this.site.datasetsState() === 'ready' && this.site.selectedSite() !== null;
      if (ready) untracked(() => void this.v.loadList());
    });
  }

  protected readonly t: Translate = (key, params) => this.i18n.t(key, params ?? {});
  protected fmt = (n: number): string => formatNumber(n);
  protected ratio = formatRatio;
  protected warn = filledWarning;
  protected date = formatDate;
  protected short = shortDate;
  protected ceiling = (c: VolumeCeiling): string => ceilingText(c, this.t);
  protected base = (r: VolumeRecordInput): string => baseText(r, this.t);
  protected datasetNames = (r: VolumeRecordInput): string => r.datasets.map((d) => d.name).join('、');

  protected failureText(f: { readonly reason: string; readonly kind?: string; readonly vertex?: number }): string {
    if (f.reason === 'read') return f.kind === 'invalid' ? this.i18n.t('volume.fail.invalid') : this.i18n.t('volume.fail.read', { reason: this.i18n.t(`errors.${f.kind ?? 'invalid'}`) });
    return this.i18n.t(`volume.fail.${f.reason}`, { vertex: (f.vertex ?? 0) + 1 });
  }

  protected num(e: Event): number | null {
    return parseInput((e.target as HTMLInputElement).value);
  }

  protected set(patch: Partial<ConditionState>): void {
    this.v.setConditions(patch);
  }

  protected startSave(): void {
    this.v.saveStart();
    this.saveName.set(this.v.saving()?.name ?? '');
  }

  protected toggleMenu(id: string): void {
    this.menuFor.set(this.menuFor() === id ? null : id);
  }

  protected remove(r: VolumeListItem): void {
    this.menuFor.set(null);
    void this.v.deleteRecord(r);
  }

  protected escape(): void {
    if (this.v.confirm() !== null) this.v.answer(false);
    this.menuFor.set(null);
  }
}
