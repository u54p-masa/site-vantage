// 「3D モデル」の区画の最下部の「簡易物理」の節(機能設計 §65.4・§65.9、詳細設計 §65.14)。
// 状態はすべて ModelPhysicsService が持ち、この部品は描くだけ。数値の欄は打った都度、受けられる値だけをサービスへ渡し、受けない値では欄の文字を残す(§61.8 と同じ)。
// v・クリアランス・段差・格子は cm、割合は % で見せ、保存は m と 0〜1。
import { ChangeDetectionStrategy, Component, computed, inject, signal } from '@angular/core';
import { MODEL_PHYSICS_LIMITS, isPhysicsIndexMode, isPhysicsVoxel, type ModelPhysicsPatch, type PhysicsFallback, type PhysicsIndexMode, type PhysicsOutside } from '../../../shared/model-physics.ts';
import type { IndexRunProgress } from '../../physics/index-run.ts';
import { I18nService } from '../../services/i18n.service.ts';
import { ModelPhysicsService } from '../../services/model-physics.service.ts';

/** cm・% の欄の受け方(範囲の外・数でないは null)。 */
function parseScaled(raw: string, scale: number, range: { readonly min: number; readonly max: number }, integer = false): number | null {
  if (raw.trim() === '') return null;
  const n = Number(raw);
  if (!Number.isFinite(n) || (integer && !Number.isInteger(n))) return null;
  const v = Math.round((n / scale) * 1e6) / 1e6;
  return v >= range.min && v <= range.max ? v : null;
}

/**
 * 構築の %(§65.14)。タイルがあれば (終えたタイルの数 + 今のタイルの割合) / タイルの数で、タイルを等分する(今のタイルの割合は voxel 以外の段の done / total、hierarchy の段は 0)。
 * タイルが無ければ段の done / total。voxel の段は終われば 100、それまで 99。100 は voxel の段の終わりだけ。
 */
export function physicsBuildPercent(p: IndexRunProgress | null): number {
  if (p === null) return 0;
  if (p.stage === 'voxel') return p.done >= p.total ? 100 : 99;
  const part = p.total > 0 ? Math.min(1, p.done / p.total) : 0;
  if (p.tile !== undefined && p.tile.total > 0) {
    const within = p.stage === 'hierarchy' ? 0 : part;
    return Math.min(99, Math.floor((100 * (p.tile.done + within)) / p.tile.total));
  }
  return Math.min(99, Math.floor(100 * part));
}

@Component({
  selector: 'sv-model-physics-panel',
  changeDetection: ChangeDetectionStrategy.OnPush,
  template: `
    @let st = svc.indexState();
    @let s = svc.settings();
    <div class="op-block physics-block" data-testid="model-physics" [attr.data-state]="st">
      <div class="head">
        <span class="block-title">{{ i18n.t('modelPhysics.title') }}</span>
        <label class="switch">
          <input type="checkbox" data-testid="model-physics-toggle" [checked]="s.enabled" (change)="toggle($any($event.target))" />
          <span>{{ i18n.t('modelPhysics.toggle') }}</span>
        </label>
      </div>
      @if (svc.needCrop() || st === 'noCrop') {
        <p class="note warn" data-testid="model-physics-need-crop">{{ i18n.t('modelPhysics.needCrop') }}</p>
      }
      <div class="status" data-testid="model-physics-status" [attr.data-state]="st" [attr.data-points]="svc.indexCount()">
        <p class="line" [class.ok]="st === 'ready'" [class.warn]="st === 'stale'" [class.fail]="st === 'failed'">{{ statusText() }}</p>
        @if ((st === 'loading' || st === 'building') && svc.progress(); as p) {
          <div class="bar"><div class="fill" [style.width.%]="percent()"></div></div>
        }
        @if (st === 'failed' && svc.failure(); as f) {
          <p class="line fail" data-testid="model-physics-failure">{{ i18n.t('modelPhysics.failed.' + f) }}</p>
        }
        @if (st === 'ready' && (svc.stats()?.unreadable ?? 0) > 0) {
          <p class="note">{{ i18n.t('modelPhysics.unreadable', { n: svc.stats()!.unreadable }) }}</p>
        }
        @if (svc.judgement(); as j) {
          <p class="line" [class.fail]="j.kind === 'hit'" data-testid="model-physics-judgement" [attr.data-kind]="j.kind" [attr.data-contacts]="j.contacts">
            {{ j.kind === null ? '' : i18n.t('modelPhysics.judgement.' + j.kind, { count: j.contacts }) }}
          </p>
        }
      </div>
      <div class="btn-row">
        @if (st === 'loading' || st === 'building') {
          <button type="button" class="btn" data-testid="model-physics-cancel" (click)="svc.cancel()">{{ i18n.t('modelPhysics.cancel') }}</button>
        } @else {
          <button type="button" class="btn" data-testid="model-physics-rebuild" [attr.aria-disabled]="!s.enabled || st === 'noCrop' || null" (click)="rebuild()">{{ i18n.t('modelPhysics.rebuild') }}</button>
        }
      </div>
      <button type="button" class="fold" data-testid="model-physics-settings" [attr.aria-expanded]="open()" (click)="open.set(!open())">{{ open() ? '▾' : '▸' }} {{ i18n.t('modelPhysics.settings') }}</button>
      @if (open()) {
        <div class="fields">
          <label class="num-field">
            <span>{{ i18n.t('modelPhysics.voxel') }}</span>
            <input type="number" step="1" min="1" max="20" data-testid="model-physics-voxel" [value]="cm(s.voxel)" (input)="voxel($any($event.target).value)" />
          </label>
          <!-- 索引の方式は v と同じく開いているサイトの値(v の隣。機能設計 §65.9.1) -->
          <select data-testid="model-physics-mode" (change)="mode($any($event.target).value)">
            @for (m of modes; track m) {
              <option [value]="m" [selected]="s.mode === m">{{ i18n.t('modelPhysics.mode.' + m) }}</option>
            }
          </select>
          <label class="num-field">
            <span>{{ i18n.t('modelPhysics.occupancy') }}</span>
            <input type="number" step="1" min="1" max="100" data-testid="model-physics-occupancy" [value]="s.occupancyMin" (input)="occupancy($any($event.target).value)" />
          </label>
          <label class="num-field">
            <span>{{ i18n.t('modelPhysics.clearance') }}</span>
            <input type="number" step="0.5" min="0" max="20" data-testid="model-physics-clearance" [value]="cm(s.clearance)" (input)="scaled('clearance', $any($event.target).value, 100)" />
          </label>
          <label class="num-field">
            <span>{{ i18n.t('modelPhysics.step') }}</span>
            <input type="number" step="1" min="0" max="50" data-testid="model-physics-step" [value]="cm(s.stepHeight)" (input)="scaled('stepHeight', $any($event.target).value, 100)" />
          </label>
          <label class="num-field">
            <span>{{ i18n.t('modelPhysics.grid') }}</span>
            <input type="number" step="1" min="1" max="20" data-testid="model-physics-grid" [value]="cm(s.bottomSpacing)" (input)="scaled('bottomSpacing', $any($event.target).value, 100)" />
          </label>
          <label class="num-field">
            <span>{{ i18n.t('modelPhysics.support') }}</span>
            <input type="number" step="1" min="1" max="100" data-testid="model-physics-support" [value]="cm(s.supportRatio)" (input)="scaled('supportRatio', $any($event.target).value, 100)" />
          </label>
          <select data-testid="model-physics-fallback" (change)="set({ fallback: $any($event.target).value })">
            @for (f of fallbacks; track f) {
              <option [value]="f" [selected]="s.fallback === f">{{ i18n.t('modelPhysics.fallback.' + f) }}</option>
            }
          </select>
          <label class="check"><input type="checkbox" data-testid="model-physics-slide" [checked]="s.slide" (change)="set({ slide: $any($event.target).checked })" /><span>{{ i18n.t('modelPhysics.slide') }}</span></label>
          <label class="check"><input type="checkbox" data-testid="model-physics-stack" [checked]="s.stack" (change)="set({ stack: $any($event.target).checked })" /><span>{{ i18n.t('modelPhysics.stack') }}</span></label>
          <label class="check"><input type="checkbox" data-testid="model-physics-target-cloud" [checked]="s.targets.cloud" (change)="set({ targets: { cloud: $any($event.target).checked } })" /><span>{{ i18n.t('modelPhysics.targetCloud') }}</span></label>
          <label class="check"><input type="checkbox" data-testid="model-physics-target-models" [checked]="s.targets.models" (change)="set({ targets: { models: $any($event.target).checked } })" /><span>{{ i18n.t('modelPhysics.targetModels') }}</span></label>
          <!-- 落とす向きは下だけを出す(上・クリックした面へは値として持つが選択欄に出さない。機能設計 §65.9.1) -->
          <select data-testid="model-physics-direction">
            <option value="down" selected>{{ i18n.t('modelPhysics.direction.down') }}</option>
          </select>
          <select data-testid="model-physics-outside" (change)="set({ outside: $any($event.target).value })">
            @for (o of outsides; track o) {
              <option [value]="o" [selected]="s.outside === o">{{ i18n.t('modelPhysics.outside.' + o) }}</option>
            }
          </select>
        </div>
      }
    </div>
  `,
  styles: `
    :host { display: block; padding: 0 6px 6px; background: var(--panel-bg); }
    /* 操作パネルの .op-block と同じ地・余白・文字 */
    .op-block { display: flex; flex-direction: column; gap: 4px; padding: 5px; font-size: 13px; color: var(--muted); border-radius: 6px; background: var(--surface); }
    .head { display: flex; align-items: center; justify-content: space-between; gap: 6px; }
    .block-title { font-size: 12px; font-weight: 600; color: var(--app-fg); }
    .switch, .check { display: flex; align-items: center; gap: 6px; color: var(--app-fg); }
    .status { display: flex; flex-direction: column; gap: 3px; }
    .line { margin: 0; color: var(--app-fg); }
    .line.ok { color: #1a7f37; }
    .line.warn, .note.warn { color: #9a6700; }
    .line.fail { color: #d1242f; }
    .note { margin: 0; font-size: 12px; }
    .bar { height: 6px; border-radius: 3px; background: var(--border); overflow: hidden; }
    .fill { height: 100%; background: var(--accent); }
    .btn-row { display: flex; gap: 4px; }
    .btn { flex: 1; padding: 3px 6px; font-size: 13px; color: var(--app-fg); background: var(--surface); border: 1px solid var(--border); border-radius: 4px; cursor: pointer; }
    .btn:hover:not([aria-disabled='true']) { border-color: var(--accent); }
    .btn[aria-disabled='true'] { opacity: 0.4; cursor: default; }
    .fold { align-self: flex-start; padding: 0; font-size: 12px; color: var(--app-fg); background: none; border: none; cursor: pointer; }
    .fields { display: flex; flex-direction: column; gap: 4px; padding-left: 8px; }
    .num-field { display: flex; align-items: center; justify-content: space-between; gap: 6px; }
    .num-field input { width: 64px; box-sizing: border-box; padding: 2px 4px; font-size: 13px; color: var(--app-fg); background: var(--surface); border: 1px solid var(--border); border-radius: 4px; }
    select { font-size: 13px; color: var(--app-fg); background: var(--surface); border: 1px solid var(--border); border-radius: 4px; }
  `,
})
export class ModelPhysicsPanel {
  protected readonly i18n = inject(I18nService);
  protected readonly svc = inject(ModelPhysicsService);
  /** 設定の折りたたみ(既定は畳む。保存しない)。 */
  protected readonly open = signal(false);
  protected readonly fallbacks: readonly PhysicsFallback[] = ['boxBottom', 'floorZ'];
  protected readonly outsides: readonly PhysicsOutside[] = ['stop', 'free'];
  protected readonly modes: readonly PhysicsIndexMode[] = ['points', 'bitmap'];

  protected readonly percent = computed(() => physicsBuildPercent(this.svc.progress()));

  protected readonly statusText = computed(() => {
    this.i18n.language();
    const st = this.svc.indexState();
    switch (st) {
      case 'loading':
      case 'building': {
        const p = this.svc.progress();
        const stageText = p === null ? '' : this.i18n.t('modelPhysics.stage.' + p.stage);
        // タイルがあれば段階を「{stage}・タイル {i} / {n}」で包む(i は終えたタイルの数 + 1 で n を超えない)。
        const tiled = p?.tile !== undefined && p.tile.total > 0 ? this.i18n.t('modelPhysics.stage.tile', { stage: stageText, i: Math.min(p.tile.done + 1, p.tile.total), n: p.tile.total }) : stageText;
        const stage = p === null ? '' : `(${tiled})`;
        return `${this.i18n.t('modelPhysics.status.building', { percent: this.percent() })}${stage}`;
      }
      case 'ready': {
        // 設定の値でなく、出来ている索引の方式で文言を選ぶ(作り直しの間に古い索引の文言が設定と食い違わないため。§65.14)。
        const key = this.svc.stats()?.kind === 'bitmap' ? 'modelPhysics.status.readyBitmap' : 'modelPhysics.status.ready';
        return this.i18n.t(key, { count: this.svc.indexCount().toLocaleString('en-US'), v: this.cm(this.svc.settings().voxel) });
      }
      case 'stale':
        return this.i18n.t('modelPhysics.status.stale');
      case 'noCrop':
        return this.i18n.t('modelPhysics.status.noCrop');
      case 'failed':
        return '';
      default:
        return this.i18n.t('modelPhysics.status.off');
    }
  });

  protected cm(v: number): number {
    return Math.round(v * 1000) / 10;
  }

  protected toggle(input: HTMLInputElement): void {
    this.svc.setEnabled(input.checked);
    // クロップが無くて入れられなかったら、スイッチを切に戻す。
    input.checked = this.svc.settings().enabled && !this.svc.needCrop();
  }

  protected rebuild(): void {
    if (!this.svc.settings().enabled || this.svc.indexState() === 'noCrop') return;
    this.svc.rebuild();
  }

  protected set(patch: ModelPhysicsPatch): void {
    this.svc.setSetting(patch);
  }

  protected voxel(raw: string): void {
    const v = parseScaled(raw, 100, MODEL_PHYSICS_LIMITS.voxel, true);
    if (v !== null && isPhysicsVoxel(v)) this.svc.setVoxel(v);
  }

  protected mode(raw: string): void {
    if (isPhysicsIndexMode(raw)) this.svc.setMode(raw);
  }

  protected occupancy(raw: string): void {
    const v = parseScaled(raw, 1, MODEL_PHYSICS_LIMITS.occupancyMin, true);
    if (v !== null) this.svc.setSetting({ occupancyMin: v });
  }

  protected scaled(key: 'clearance' | 'stepHeight' | 'bottomSpacing' | 'supportRatio', raw: string, scale: number): void {
    const v = parseScaled(raw, scale, MODEL_PHYSICS_LIMITS[key]);
    if (v !== null) this.svc.setSetting({ [key]: v });
  }
}
