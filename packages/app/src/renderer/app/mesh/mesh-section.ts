// 右パネルの「メッシュ化」の節(機能設計 §16.8.2・§16.8.4・§16.8.7・§16.10、詳細設計 §17.5)。出すかどうかと操作の可否は MeshService の状態に従う。
// 文言の組み立て(統計・進捗・段階の予定)はこのファイルの純関数に置く。一覧は mesh-results.ts、見比べの画面は mesh-compare.ts。
import { ChangeDetectionStrategy, Component, computed, inject, signal } from '@angular/core';
import { MESH_MARK_KINDS, MESH_STAGES, type MeshMarkKind, type MeshPlanItem, type MeshRecordConditions, type MeshStage, type MeshStats, type MeshVariant } from '../../../shared/mesh-api.ts';
import type { ResultError } from '../../../shared/result.ts';
import type { MeshRunProgress } from '../../mesh/mesh-run.ts';
import { AiStatusService } from '../../services/ai-status.service.ts';
import { CropService } from '../../services/crop.service.ts';
import { I18nService } from '../../services/i18n.service.ts';
import { MeshService, type MeshDisplay, type MeshResultView } from '../../services/mesh.service.ts';
import { MESH_MARK_COLORS } from '../../view/mesh/mesh-layer.ts';
import { ItemDialog, type ItemDialogRequest } from '../model3d/item-dialog.ts';
import { MeshResults } from './mesh-results.ts';
import { formatDate } from '../volume-panel.ts';
import { MeshTiledService } from '../../services/mesh-tiled.service.ts';
import { TiledConfirm } from '../mesh-tiled/tiled-confirm.ts';
import { TiledProgress } from '../mesh-tiled/tiled-progress.ts';
import { TiledRange } from '../mesh-tiled/tiled-range.ts';

export type Translate = (key: string, params?: Readonly<Record<string, unknown>>) => string;

/** 失敗の文言(mesh の理由のコードがあればそれ、無ければ種別)。 */
export function meshErrorText(e: ResultError, t: Translate): string {
  if (e.kind === 'mesh' && e.reason !== undefined) return t(`mesh.reason.${e.reason}`);
  return t(`errors.${e.kind}`);
}

/** 進捗の段階(推論の部品の normals は段階 2 として数える)。 */
export const progressStage = (p: MeshRunProgress): MeshStage => (p.stage === 'normals' ? 'thin' : (p.stage as MeshStage));

/** 「済んだ段階 / 行う段階の数」(飛ばす段階は数えない)。 */
export function stageCounts(plan: readonly MeshPlanItem[], stage: MeshStage): { done: number; total: number } {
  const run = MESH_STAGES.filter((s) => plan.find((p) => p.stage === s)?.state !== 'skip');
  const at = run.indexOf(stage);
  return { done: Math.max(0, at), total: run.length };
}

const pct = (n: number, d: number): string => (d > 0 ? ((n / d) * 100).toFixed(1) : '0.0');

/** 統計の条件の欄に出す、結果の控え(機能設計 §16.8.2 の「条件」)。 */
export interface MeshStatsInfo {
  readonly conditions: MeshRecordConditions;
  readonly datasetNames: readonly string[];
  readonly ranAt: string;
  readonly variant: MeshVariant;
  readonly form: 'native' | 'wsl' | null;
}

const PANO_USES = ['membrane', 'holes', 'pointing'] as const;

/** 統計の行(機能設計 §16.8.2 の表)。manual は今の削った面を足した数。 */
export function statsLines(s: MeshStats, current: number, manual: number, t: Translate, info: MeshStatsInfo): string[] {
  const lines = [
    t('mesh.stats.points', { range: s.points.range.toLocaleString('en-US'), reps: s.points.representatives.toLocaleString('en-US') }),
    t('mesh.stats.faces', { faces: current.toLocaleString('en-US') }),
    t('mesh.stats.removed', { density: s.faces.density, membrane: s.faces.membrane, manual, percent: pct(s.faces.density + s.faces.membrane + manual, s.faces.initial) }),
    t('mesh.stats.filled', { filled: s.faces.filled, percent: pct(s.faces.filled, current) }),
  ];
  if (s.skippedStages.length > 0) lines.push(t('mesh.stats.skipped', { stages: s.skippedStages.map((x) => `${t(`mesh.stage.${x.stage}`)}(${t(`mesh.reason.${x.reason}`)})`).join('・') }));
  if (!s.mask.applied) lines.push(t('mesh.stats.noMask'));
  const panos = (use: (typeof PANO_USES)[number]): string => {
    const items = Object.entries(s.skippedPanoramas[use]).filter(([, n]) => (n ?? 0) > 0);
    return items.length === 0 ? t('mesh.stats.none') : items.map(([reason, count]) => t('mesh.stats.panoCount', { reason: t(`mesh.reason.${reason}`), count })).join('、');
  };
  lines.push(t('mesh.stats.panoSkipped', { membrane: panos('membrane'), holes: panos('holes'), pointing: panos('pointing') }));
  const c = info.conditions;
  lines.push(
    t('mesh.stats.conditions', {
      voxel: Math.round(c.voxelSize * 100),
      depth: c.depthAuto ? t('mesh.stats.depthAuto', { depth: c.depthUsed }) : c.depthUsed,
      density: c.densityPercent,
      distance: Math.round(c.distanceThreshold * 100),
      holeFill: t(c.holeFill ? 'mesh.stats.on' : 'mesh.stats.off'),
    }),
  );
  lines.push(t('mesh.stats.datasets', { names: info.datasetNames.join('、') }));
  const form = [t(`mesh.variant.${info.variant}`), ...(info.form === null ? [] : [t(`mesh.form.${info.form}`)])].join('・');
  lines.push(t('mesh.stats.run', { at: formatDate(info.ranAt), form }));
  lines.push(t('mesh.stats.duration', { seconds: Math.round(s.durationMs / 1000) }));
  return lines;
}

const VOXELS = [0.01, 0.02, 0.03, 0.04, 0.05, 0.06, 0.07, 0.08, 0.09, 0.1];
const DEPTHS = ['auto', 9, 10, 11, 12] as const;
const DENSITIES = Array.from({ length: 21 }, (_, i) => i * 0.5);
const DISTANCES = Array.from({ length: 20 }, (_, i) => (i + 1) / 100);
const OPACITIES = [0.2, 0.3, 0.4, 0.5, 0.6, 0.7, 0.8, 0.9, 1];
const near = (a: number, b: number): boolean => Math.abs(a - b) < 1e-9;

@Component({
  selector: 'sv-mesh-section',
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [MeshResults, ItemDialog, TiledRange, TiledConfirm, TiledProgress],
  template: `
    @if (kind() !== 'hidden') {
      <div class="panel-head">{{ i18n.t('mesh.title') }}</div>
      <div class="body" data-testid="mesh-section" [attr.data-state]="kind()">
        @if (status(); as s) {
          @if (kind() === 'probing') {
            <div class="status" data-testid="mesh-status">{{ i18n.t('mesh.probing') }}</div>
          } @else if (kind() === 'unusable') {
            <div class="notice-box" data-testid="mesh-unusable">{{ i18n.t('mesh.unusable', { reasons: reasons() }) }}</div>
            <button type="button" class="link" data-testid="mesh-open-setup" (click)="aiStatus.openDialog()">{{ i18n.t('mesh.openSetup') }}</button>
          } @else if (kind() !== 'listOnly') {
            <div class="status" data-testid="mesh-status">{{ statusLine() }}</div>
            @for (n of s.mesh.notices; track n) {
              <div class="muted" data-testid="mesh-notice">{{ i18n.t('mesh.notice.' + n) }}</div>
            }
          }
        }
        @if (controls() || tiled.work() !== null || tiled.workSummary() !== null) {
          <sv-mesh-tiled-range />
        }
        <sv-mesh-tiled-progress />
        @if (controls()) {
          @if (!useTiled() && tiled.rangeKind() === 'box') {
            <div class="field">
              <span class="name">{{ i18n.t('mesh.rangeLabel') }}</span>
              @if (crop.box(); as b) {
                <span data-testid="mesh-range">{{ i18n.t('mesh.rangeSize', { x: b.size[0].toFixed(2), y: b.size[1].toFixed(2), z: b.size[2].toFixed(2) }) }}</span>
              } @else {
                <span class="muted" data-testid="mesh-range-crop">{{ i18n.t('mesh.rangeCrop') }}</span>
              }
            </div>
          }
          <details class="details" data-testid="mesh-conditions">
            <summary>{{ i18n.t('mesh.conditions') }}</summary>
            <label class="field">
              <span class="name">{{ i18n.t('mesh.cond.voxelSize') }}</span>
              <select data-testid="mesh-voxel" [disabled]="!svc.editable()" (change)="svc.setConditions({ voxelSize: +$any($event.target).value })">
                @for (v of voxels; track v) {
                  <option [value]="v" [selected]="same(c().voxelSize, v)">{{ cm(v) }} {{ i18n.t('mesh.unit.cm') }}</option>
                }
              </select>
            </label>
            <label class="field">
              <span class="name">{{ i18n.t('mesh.cond.depth') }}</span>
              <select data-testid="mesh-depth" [disabled]="!svc.editable()" (change)="onDepth($event)">
                @for (d of depths; track d) {
                  <option [value]="d" [selected]="c().depth === d">{{ d === 'auto' ? i18n.t('mesh.cond.depthAuto') : d }}</option>
                }
              </select>
            </label>
            <label class="field">
              <span class="name">{{ i18n.t('mesh.cond.densityPercent') }}</span>
              <select data-testid="mesh-density" [disabled]="!svc.editable()" (change)="svc.setConditions({ densityPercent: +$any($event.target).value })">
                @for (d of densities; track d) {
                  <option [value]="d" [selected]="same(c().densityPercent, d)">{{ d }} {{ i18n.t('mesh.unit.percent') }}</option>
                }
              </select>
            </label>
            <label class="field">
              <span class="name">{{ i18n.t('mesh.cond.distanceThreshold') }}</span>
              <select data-testid="mesh-distance" [disabled]="!svc.editable()" (change)="svc.setConditions({ distanceThreshold: +$any($event.target).value })">
                @for (d of distances; track d) {
                  <option [value]="d" [selected]="same(c().distanceThreshold, d)">{{ cm(d) }} {{ i18n.t('mesh.unit.cm') }}</option>
                }
              </select>
            </label>
            <label class="field">
              <span class="name">{{ i18n.t('mesh.cond.holeFill') }}</span>
              <input type="checkbox" data-testid="mesh-hole-fill" [checked]="c().holeFill" [disabled]="!svc.editable()" (change)="svc.setConditions({ holeFill: $any($event.target).checked })" />
            </label>
          </details>
          <div class="plan" data-testid="mesh-plan">
            <div class="sub">{{ i18n.t('mesh.planTitle') }}</div>
            @for (p of svc.plan().plan; track p.stage) {
              <div [class.skip]="p.state === 'skip'" [attr.data-testid]="'mesh-plan-' + p.stage">
                {{ p.state === 'skip' ? i18n.t('mesh.planSkip', { stage: i18n.t('mesh.stage.' + p.stage), reason: i18n.t('mesh.reason.' + p.reason) }) : i18n.t('mesh.stage.' + p.stage) }}
              </div>
            }
            @if (svc.plan().mask; as m) {
              @if (m.state === 'skip') {
                <div class="skip" data-testid="mesh-plan-mask">{{ i18n.t('mesh.maskSkip', { reason: i18n.t('mesh.reason.' + m.reason) }) }}</div>
              }
            }
          </div>
          @if (!svc.running() && !useTiled()) {
            <button type="button" class="btn btn-primary run" data-testid="mesh-run" [disabled]="!svc.canRun()" (click)="svc.run()">{{ i18n.t('mesh.run') }}</button>
            @if (svc.runBlock(); as b) {
              @if (b !== 'running') {
                <div class="muted" data-testid="mesh-run-block">{{ i18n.t('mesh.block.' + b) }}</div>
              }
            }
          }
        }
        @if (svc.running()) {
          <div class="progress" data-testid="mesh-progress">
            @switch (svc.phase()) {
              @case ('planning') {
                <div>{{ i18n.t('mesh.planning') }}</div>
              }
              @case ('preparing') {
                <div>{{ i18n.t('mesh.preparing') }}</div>
              }
              @case ('cancelling') {
                <div>{{ i18n.t('mesh.cancelling') }}</div>
              }
              @default {
                @if (svc.progress(); as p) {
                  <div data-testid="mesh-stage">{{ progressText(p) }}</div>
                  <div class="bar"><div class="fill" [style.width.%]="p.ratio * 100"></div></div>
                  <div class="muted">{{ i18n.t('mesh.readPoints', { points: p.readPoints.toLocaleString('en-US') }) }}・{{ i18n.t('mesh.panoProgress', { done: p.preparedPanoramas, skipped: p.skippedPanoramas }) }}</div>
                  @if (p.representatives > 0) {
                    <div class="muted">{{ i18n.t('mesh.representatives', { points: p.representatives.toLocaleString('en-US') }) }}</div>
                  }
                }
              }
            }
            <button type="button" class="btn" data-testid="mesh-cancel" [disabled]="svc.phase() === 'cancelling'" (click)="svc.cancel()">{{ i18n.t('mesh.cancel') }}</button>
          </div>
        }
        @if (kind() === 'failed') {
          @if (svc.failure(); as f) {
            <div class="error-box" data-testid="mesh-failure">{{ i18n.t('mesh.failed', { reason: errorText(f) }) }}</div>
          }
          <div class="btn-row left">
            <button type="button" class="btn" data-testid="mesh-close-failure" (click)="svc.close()">{{ i18n.t('mesh.close') }}</button>
          </div>
        }
        @if (svc.result(); as r) {
          <div class="result" data-testid="mesh-result">
            <div class="name-row">
              <span class="name-text" data-testid="mesh-result-name">{{ r.name ?? i18n.t('mesh.unsaved') }}</span>
              @if (svc.op(); as op) {
                <span class="muted" data-testid="mesh-op">{{ i18n.t('mesh.op.' + op) }}</span>
              }
            </div>
            @for (line of stats(r); track $index) {
              <div class="muted">{{ line }}</div>
            }
            <div class="field">
              <span class="name">{{ i18n.t('mesh.display.label') }}</span>
              <div class="seg" role="radiogroup">
                @for (d of displays; track d) {
                  <button type="button" class="seg-btn" role="radio" [attr.data-testid]="'mesh-display-' + d" [class.on]="svc.display() === d" (click)="svc.setDisplay(d)">{{ i18n.t('mesh.display.' + d) }}</button>
                }
              </div>
            </div>
            @if (svc.display() === 'overlay') {
              <label class="field">
                <span class="name">{{ i18n.t('mesh.cond.opacity') }}</span>
                <select data-testid="mesh-opacity" (change)="svc.setConditions({ opacity: +$any($event.target).value })">
                  @for (o of opacities; track o) {
                    <option [value]="o" [selected]="same(c().opacity, o)">{{ round(o * 100) }} {{ i18n.t('mesh.unit.percent') }}</option>
                  }
                </select>
              </label>
            }
            <div class="sub">{{ i18n.t('mesh.marksTitle') }}</div>
            @for (k of markKinds; track k) {
              <div class="mark-row" [attr.data-testid]="'mesh-mark-' + k">
                <span class="swatch" [style.background]="color(k)"></span>
                <span class="mark-name">{{ i18n.t('mesh.mark.' + k) }}</span>
                <span class="count" [attr.data-testid]="'mesh-mark-count-' + k">{{ svc.markCounts()[k] }}</span>
                <input type="checkbox" [checked]="svc.markVisible()[k]" (change)="svc.setMarkVisible(k, $any($event.target).checked)" />
                <button type="button" class="btn btn-sm" [disabled]="!svc.ops().deleteFaces" (click)="svc.selectMark(k)">{{ i18n.t('mesh.selectMark') }}</button>
              </div>
            }
            @if (r.pointedItems.length > 0) {
              <details class="details" data-testid="mesh-pointed-list">
                <summary>{{ i18n.t('mesh.pointedList') }}</summary>
                @for (p of r.pointedItems; track p.id) {
                  <button type="button" class="link" (click)="svc.openCompare(p.imageId)">{{ i18n.t('mesh.pointedItem', { index: panoIndex(r, p.imageId), text: p.text }) }}</button>
                }
              </details>
            }
            @if (svc.selected().size > 0) {
              <div data-testid="mesh-selected">{{ i18n.t('mesh.selectedFaces', { count: svc.selected().size }) }}</div>
            }
            <div class="btn-row left wrap">
              @if (svc.meshUsable()) {
                <button type="button" class="btn btn-sm" data-testid="mesh-compare" [disabled]="!svc.ops().compare" (click)="svc.openCompare()">{{ i18n.t('mesh.compareOpen') }}</button>
              }
              <button type="button" class="btn btn-sm" data-testid="mesh-select-mode" [class.on]="svc.selecting()" [disabled]="!svc.ops().deleteFaces" (click)="svc.setSelecting(!svc.selecting())">{{ i18n.t('mesh.deleteFaces') }}</button>
              <button type="button" class="btn btn-sm" data-testid="mesh-delete-selected" [disabled]="!svc.ops().deleteFaces || svc.selected().size === 0" (click)="svc.deleteFaces()">{{ i18n.t('mesh.deleteSelected') }}</button>
              <button type="button" class="btn btn-sm" data-testid="mesh-undo" [disabled]="!svc.ops().undo" (click)="svc.undo()">{{ i18n.t('mesh.undo') }}</button>
              @if (svc.meshUsable()) {
                <button type="button" class="btn btn-sm" data-testid="mesh-rerun" [disabled]="!svc.ops().rerun" (click)="svc.rerun()">{{ i18n.t('mesh.retry') }}</button>
              }
              <button type="button" class="btn btn-sm" data-testid="mesh-save" [disabled]="!svc.ops().save" (click)="openSave()">{{ i18n.t('mesh.save') }}</button>
              <button type="button" class="btn btn-sm" data-testid="mesh-register" [disabled]="!svc.ops().register" (click)="svc.register()">{{ i18n.t('mesh.register') }}</button>
              <button type="button" class="btn btn-sm" data-testid="mesh-ply" [disabled]="!svc.ops().ply" (click)="svc.exportPly()">{{ i18n.t('mesh.ply') }}</button>
              <button type="button" class="btn btn-sm" data-testid="mesh-close" [disabled]="!svc.ops().close" (click)="svc.close()">{{ i18n.t('mesh.close') }}</button>
            </div>
            @if (saving() !== null) {
              <div class="save" data-testid="mesh-save-form">
                <label class="field">
                  <span class="name">{{ i18n.t('mesh.nameLabel') }}</span>
                  <input type="text" class="text" maxlength="100" data-testid="mesh-save-name" [value]="saving()" (input)="saving.set($any($event.target).value)" (keydown.enter)="submitSave()" />
                </label>
                <div class="btn-row left">
                  <button type="button" class="btn btn-primary btn-sm" data-testid="mesh-save-submit" [disabled]="trimmed() === ''" (click)="submitSave()">{{ i18n.t('mesh.save') }}</button>
                  <button type="button" class="btn btn-sm" (click)="saving.set(null)">{{ i18n.t('dialog.cancel') }}</button>
                </div>
              </div>
            }
            @if (svc.opError(); as e) {
              <div class="error" data-testid="mesh-op-error">{{ i18n.t('mesh.opFailed', { reason: errorText(e) }) }}</div>
            }
          </div>
        }
        <sv-mesh-results />
      </div>
      <sv-mesh-tiled-confirm />
      @if (libraryRequest(); as req) {
        <sv-item-dialog [request]="req" (closed)="svc.libraryFile.set(null)" />
      }
    }
  `,
  styles: `
    .body { padding: 8px; font-size: 12px; }
    .status { margin-bottom: 4px; }
    .muted { margin: 2px 0; color: var(--muted); }
    .error { margin: 4px 0; color: var(--state-danger-text); }
    .error-box { margin: 6px 0; padding: 6px; color: var(--state-danger-text); border: 1px solid var(--state-danger-text); border-radius: 4px; }
    .field { display: flex; align-items: center; gap: 6px; margin-bottom: 6px; flex-wrap: wrap; }
    .name { flex: none; width: 110px; color: var(--muted); }
    select, .text { min-width: 0; padding: 3px 6px; color: var(--app-fg); background: var(--app-bg); border: 1px solid var(--control-border); border-radius: 4px; }
    select { flex: 1; }
    .text { flex: 1; }
    .details { margin: 4px 0 8px; }
    .details summary { margin-bottom: 6px; font-weight: 600; cursor: pointer; }
    .plan { margin: 4px 0 8px; }
    .plan .skip, .skip { color: var(--muted); }
    .sub { font-weight: 600; margin: 6px 0 2px; }
    .run { margin: 4px 0 4px; }
    .progress { margin: 6px 0; }
    .bar { height: 8px; margin: 4px 0; background: var(--surface); border: 1px solid var(--border); border-radius: 4px; overflow: hidden; }
    .bar .fill { height: 100%; background: var(--accent); }
    .result { margin: 6px 0; }
    .name-row { display: flex; gap: 8px; align-items: baseline; margin-bottom: 4px; }
    .name-text { font-weight: 600; }
    .seg { display: inline-flex; border: 1px solid var(--control-border); border-radius: 4px; overflow: hidden; }
    .seg-btn { padding: 3px 10px; color: var(--app-fg); background: var(--app-bg); border: none; cursor: pointer; }
    .seg-btn.on, .btn.on { color: var(--on-emphasis); background: var(--accent); }
    .mark-row { display: flex; align-items: center; gap: 6px; margin: 2px 0; }
    .swatch { width: 12px; height: 12px; border-radius: 2px; }
    .mark-name { flex: 1; }
    .count { min-width: 3em; text-align: right; }
    .btn-row.left { justify-content: flex-start; margin-top: 6px; gap: 4px; }
    .btn-row.wrap { flex-wrap: wrap; }
    .link { display: block; padding: 0; margin: 2px 0; color: var(--accent); background: none; border: none; cursor: pointer; text-decoration: underline; text-align: left; }
    .save { margin-top: 6px; }
  `,
})
export class MeshSection {
  protected readonly i18n = inject(I18nService);
  protected readonly svc = inject(MeshService);
  protected readonly aiStatus = inject(AiStatusService);
  protected readonly tiled = inject(MeshTiledService);
  /** タイル化で流す範囲か(閾値を超える範囲か、階を選んでいない階の全体。詳細設計 §19.5.1)。その間は 1 つの箱のメッシュ化の範囲と実行の欄を出さない。 */
  protected readonly useTiled = computed(() => this.tiled.useTiled());
  protected readonly crop = inject(CropService);
  protected readonly voxels = VOXELS;
  protected readonly depths = DEPTHS;
  protected readonly densities = DENSITIES;
  protected readonly distances = DISTANCES;
  protected readonly opacities = OPACITIES;
  protected readonly markKinds = MESH_MARK_KINDS;
  protected readonly displays: readonly MeshDisplay[] = ['cloud', 'mesh', 'overlay'];
  protected readonly kind = computed(() => this.svc.kind());
  protected readonly status = computed(() => this.svc.status());
  protected readonly c = computed(() => this.svc.conditions());
  /** 範囲・条件・段階の予定・実行の欄を出すか(使える・調べ中・失敗・結果あり)。 */
  protected readonly controls = computed(() => ['usable', 'probing', 'failed', 'done'].includes(this.kind()) && (this.svc.meshUsable() || this.kind() === 'probing') && !this.svc.running());
  /** ライブラリの追加ダイアログの要求(同じファイルには同じ値)。 */
  protected readonly libraryRequest = computed<ItemDialogRequest | null>(() => {
    const f = this.svc.libraryFile();
    return f === null ? null : { type: 'add', file: f };
  });
  protected readonly saving = signal<string | null>(null);
  protected readonly trimmed = computed(() => (this.saving() ?? '').trim());
  protected readonly reasons = computed(() => [...new Set(this.status()?.mesh.reasons ?? [])].map((r) => this.i18n.t(`mesh.reason.${r}`)).join(' '));
  protected readonly statusLine = computed(() => {
    const s = this.status();
    if (s === null) return '';
    const parts = [this.i18n.t(`mesh.variant.${s.mesh.variant}`)];
    if (s.form !== null) parts.push(this.i18n.t(`mesh.form.${s.form}`));
    parts.push(this.i18n.t(`aiLabel.process.${s.process.state}`));
    return parts.join('・');
  });

  readonly #t: Translate = (key, params) => this.i18n.t(key, params ?? {});

  protected same = near;
  protected round = Math.round;
  protected cm = (m: number): number => Math.round(m * 100);
  protected color = (k: MeshMarkKind): string => `#${MESH_MARK_COLORS[k].toString(16).padStart(6, '0')}`;
  protected errorText = (e: ResultError): string => meshErrorText(e, this.#t);
  protected stats = (r: MeshResultView): string[] => statsLines(r.stats, this.svc.faceCount() - this.svc.deletedCount(), r.stats.faces.manual + this.svc.deletedCount(), this.#t, r);
  protected panoIndex = (r: MeshResultView, imageId: number): number => r.panoramas.findIndex((p) => p.imageId === imageId) + 1;
  protected progressText = (p: MeshRunProgress): string => {
    const stage = progressStage(p);
    const { done, total } = stageCounts(this.svc.plan().plan, stage);
    const elapsed = Math.round((Date.now() - p.startedAt) / 1000);
    return `${this.i18n.t('mesh.progress', { stage: this.i18n.t(`mesh.stage.${stage}`), done, total })}・${this.i18n.t('mesh.elapsed', { seconds: elapsed })}`;
  };

  protected onDepth(e: Event): void {
    const v = (e.target as HTMLSelectElement).value;
    this.svc.setConditions({ depth: v === 'auto' ? 'auto' : Number(v) });
  }

  protected openSave(): void {
    this.saving.set(this.svc.suggestedName());
  }

  protected async submitSave(): Promise<void> {
    const name = this.trimmed();
    if (name === '') return;
    if (await this.svc.save(name)) this.saving.set(null);
  }
}
