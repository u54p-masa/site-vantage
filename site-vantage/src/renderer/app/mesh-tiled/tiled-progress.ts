// タイル化メッシュの進捗・地図・結果の操作(機能設計 §18.8.4・§18.8.5・§18.8.6・§18.9.3)。範囲全体の進捗(状態ごとの数・残り)と実行中のタイルの行、
// タイルの地図、結果の操作(見比べ・元に戻す・選んだタイルをやり直す・保存・ライブラリへ登録・PLY・閉じる・捨てる)を出す。
// 見比べは対象のタイルの名前と写真を出し、タイルが済んでいなければ「このタイルにはメッシュがありません」を出す。
import { ChangeDetectionStrategy, Component, computed, effect, inject, signal } from '@angular/core';
import { MESH_MARK_KINDS, type MeshMarkKind } from '../../../shared/mesh-api.ts';
import type { ResultError } from '../../../shared/result.ts';
import { ConfirmRequests } from '../confirm-dialog.ts';
import { I18nService } from '../../services/i18n.service.ts';
import { MeshTiledService } from '../../services/mesh-tiled.service.ts';
import { TileMap } from './tile-map.ts';
import { tiledErrorText, type Translate } from './tiled-range.ts';

@Component({
  selector: 'sv-mesh-tiled-progress',
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [TileMap],
  template: `
    @if (svc.work(); as w) {
      <div class="progress" data-testid="mesh-tiled-progress" [attr.data-state]="svc.runState()">
        @if (svc.running()) {
          <div class="sub">{{ i18n.t('meshTiled.progress.head', { count: w.tiles.length, n: svc.concurrency()?.n ?? '-' }) }}</div>
        } @else {
          <div class="sub">{{ w.name ?? i18n.t('meshTiled.result.unsaved') }}</div>
        }
        <div data-testid="mesh-tiled-counts">
          {{ i18n.t('meshTiled.progress.counts', { done: svc.counts().done, failed: svc.counts().failed, skipped: svc.counts().skipped, running: svc.runningTiles().length, wait: svc.counts().wait }) }}
        </div>
        @if (svc.running()) {
          @if (svc.remainingSec(); as s) {
            <div class="muted">{{ i18n.t('meshTiled.progress.remaining', { min: round(s / 60) }) }}</div>
          }
          <div class="bar"><div class="fill" [style.width.%]="ratio()"></div></div>
          @for (r of svc.runningTiles(); track r.name) {
            <div class="row" data-testid="mesh-tiled-running">
              <span class="tile">{{ r.name }}</span>
              <span class="step">{{ r.stage === null ? i18n.t('meshTiled.progress.step.' + r.step) : i18n.t('mesh.stage.' + stageOf(r.stage)) }}</span>
              <span class="mini"><span class="fill" [style.width.%]="r.ratio * 100"></span></span>
            </div>
          }
        }
        @if (svc.stopReason(); as reason) {
          <div class="error" data-testid="mesh-tiled-stopped">{{ i18n.t('meshTiled.progress.stopped', { reason: i18n.t('meshTiled.reason.' + reason) }) }}</div>
        }
        @if (svc.failure(); as f) {
          <div class="error">{{ i18n.t('meshTiled.failed', { reason: errorText(f) }) }}</div>
        }
        <sv-mesh-tile-map />
        <label class="field">
          <input type="checkbox" data-testid="mesh-tiled-outline" [checked]="svc.outline()" (change)="svc.setOutline($any($event.target).checked)" />
          {{ i18n.t('meshTiled.map.outline') }}
        </label>
        @if (svc.running()) {
          <button type="button" class="btn" data-testid="mesh-tiled-cancel" [disabled]="svc.phase() === 'cancelling'" (click)="svc.cancel()">
            {{ svc.phase() === 'cancelling' ? i18n.t('meshTiled.progress.cancelling') : i18n.t('meshTiled.progress.cancel') }}
          </button>
        } @else {
          @if (svc.selected().size > 0) {
            <div data-testid="mesh-tiled-selected">{{ i18n.t('meshTiled.result.selected', { names: selectedNames() }) }}</div>
          }
          @for (k of markKinds; track k) {
            <label class="mark">
              <input type="checkbox" [checked]="svc.markVisible()[k]" (change)="svc.setMarkVisible(k, $any($event.target).checked)" />
              {{ i18n.t('mesh.mark.' + k) }}
            </label>
          }
          <div class="btn-row left wrap">
            @if (svc.usable()) {
              <button type="button" class="btn btn-sm" data-testid="mesh-tiled-compare" [disabled]="!svc.ops().compare || w.panoramas.length === 0" (click)="compare()">{{ i18n.t('meshTiled.result.compare') }}</button>
              <button type="button" class="btn btn-sm" data-testid="mesh-tiled-undo" [disabled]="!svc.ops().undo" (click)="svc.undo()">{{ i18n.t('meshTiled.result.undo') }}</button>
              <button type="button" class="btn btn-sm" data-testid="mesh-tiled-redo" [disabled]="!svc.ops().redo" (click)="svc.redo()">{{ i18n.t('meshTiled.result.redo') }}</button>
            }
            <button type="button" class="btn btn-sm" data-testid="mesh-tiled-save" [disabled]="!svc.ops().save" (click)="saving.set(svc.suggestedName())">{{ i18n.t('meshTiled.result.save') }}</button>
            <button type="button" class="btn btn-sm" data-testid="mesh-tiled-register" [disabled]="!svc.ops().register" (click)="register()">{{ i18n.t('meshTiled.result.register') }}</button>
            <button type="button" class="btn btn-sm" data-testid="mesh-tiled-ply-tile" [disabled]="!svc.ops().plyTile" (click)="ply(true)">{{ i18n.t('meshTiled.result.plyTile') }}</button>
            <button type="button" class="btn btn-sm" data-testid="mesh-tiled-ply-all" [disabled]="!svc.ops().plyAll" (click)="ply(false)">{{ i18n.t('meshTiled.result.plyAll') }}</button>
            <button type="button" class="btn btn-sm" data-testid="mesh-tiled-close" [disabled]="!svc.ops().close" (click)="svc.close()">{{ i18n.t('meshTiled.result.close') }}</button>
            <button type="button" class="btn btn-sm" data-testid="mesh-tiled-discard-result" [disabled]="!svc.ops().discard" (click)="svc.discard()">{{ i18n.t('meshTiled.result.discard') }}</button>
          </div>
          @if (saving() !== null) {
            <div class="field">
              <input type="text" class="text" maxlength="100" data-testid="mesh-tiled-save-name" [value]="saving()" (input)="saving.set($any($event.target).value)" (keydown.enter)="submitSave()" />
              <button type="button" class="btn btn-primary btn-sm" data-testid="mesh-tiled-save-submit" [disabled]="trimmed() === ''" (click)="submitSave()">{{ i18n.t('meshTiled.result.save') }}</button>
              <button type="button" class="btn btn-sm" (click)="saving.set(null)">{{ i18n.t('dialog.cancel') }}</button>
            </div>
          }
          @if (svc.libraryPrepared(); as lp) {
            <div class="muted" data-testid="mesh-tiled-registered">{{ i18n.t('meshTiled.result.registered', { count: lp.files.length + 1 }) }}</div>
          }
        }
        @if (svc.op(); as op) {
          <div class="muted" data-testid="mesh-tiled-op">{{ i18n.t('meshTiled.op.' + op) }}</div>
        }
        @if (svc.opError(); as e) {
          <div class="error" data-testid="mesh-tiled-op-error">{{ i18n.t('meshTiled.opFailed', { reason: errorText(e) }) }}</div>
        }
        @if (svc.comparing(); as c) {
          <div class="compare" data-testid="mesh-tiled-compare-panel">
            <div class="sub">{{ i18n.t('meshTiled.result.compareTile', { tile: c.tile ?? '-' }) }}</div>
            @if (c.glb === null) {
              <div class="muted" data-testid="mesh-tiled-compare-nomesh">{{ i18n.t('meshTiled.result.noMesh', { state: i18n.t('meshTiled.map.state.' + (c.tileState ?? 'wait')) }) }}</div>
            }
            @if (photoUrl(); as u) {
              <img class="photo" alt="" [src]="u" />
            }
            <button type="button" class="btn btn-sm" (click)="svc.closeCompare()">{{ i18n.t('meshTiled.result.closeCompare') }}</button>
          </div>
        }
      </div>
    }
  `,
  styles: `
    :host { display: block; }
    .progress { margin: 6px 0; }
    .sub { font-weight: 600; margin: 4px 0; }
    .muted { margin: 2px 0; color: var(--muted); }
    .error { margin: 4px 0; color: var(--state-danger-text); }
    .bar, .mini { display: block; height: 8px; background: var(--surface); border: 1px solid var(--border); border-radius: 4px; overflow: hidden; }
    .bar { margin: 4px 0; }
    .mini { flex: 1; height: 6px; }
    .fill { display: block; height: 100%; background: var(--accent); }
    .row { display: flex; align-items: center; gap: 6px; margin: 2px 0; }
    .tile { width: 3em; font-weight: 600; }
    .step { flex: 2; }
    .field { display: flex; align-items: center; gap: 6px; margin: 4px 0; }
    .mark { display: inline-flex; align-items: center; gap: 3px; margin-right: 8px; font-size: 11px; }
    .text { flex: 1; min-width: 0; padding: 3px 6px; color: var(--app-fg); background: var(--app-bg); border: 1px solid var(--control-border); border-radius: 4px; }
    .btn-row.left { justify-content: flex-start; margin-top: 6px; gap: 4px; }
    .btn-row.wrap { flex-wrap: wrap; }
    .compare { margin-top: 8px; padding: 6px; border: 1px solid var(--border); border-radius: 4px; }
    .photo { display: block; max-width: 100%; margin: 4px 0; }
  `,
})
export class TiledProgress {
  protected readonly i18n = inject(I18nService);
  protected readonly svc = inject(MeshTiledService);
  readonly #confirm = inject(ConfirmRequests);
  protected readonly markKinds: readonly MeshMarkKind[] = MESH_MARK_KINDS;
  protected readonly saving = signal<string | null>(null);
  protected readonly trimmed = computed(() => (this.saving() ?? '').trim());
  protected readonly selectedNames = computed(() => [...this.svc.selected()].join('・'));
  protected readonly ratio = computed(() => {
    const c = this.svc.counts();
    const total = c.wait + c.done + c.failed + c.skipped;
    return total === 0 ? 0 : ((c.done + c.failed + c.skipped) / total) * 100;
  });
  protected readonly photoUrl = signal<string | null>(null);
  protected round = Math.round;

  readonly #t: Translate = (key, params) => this.i18n.t(key, params ?? {});
  protected errorText = (e: ResultError): string => tiledErrorText(e, this.#t);
  protected stageOf = (s: string): string => (s === 'normals' ? 'thin' : s);

  constructor() {
    effect((onCleanup) => {
      const photo = this.svc.comparing()?.photo ?? null;
      if (photo === null) {
        this.photoUrl.set(null);
        return;
      }
      const url = URL.createObjectURL(new Blob([photo as Uint8Array<ArrayBuffer>], { type: 'image/jpeg' }));
      this.photoUrl.set(url);
      onCleanup(() => URL.revokeObjectURL(url));
    });
  }

  /** 見比べ: 選んだタイルの芯の中のパノラマ、無ければ最初のパノラマ。 */
  protected compare(): void {
    const w = this.svc.work();
    if (w === null) return;
    const selected = this.svc.selected();
    const pano = w.panoramas.find((p) => selected.has(this.svc.tileOfPosition(p.position) ?? '')) ?? w.panoramas[0];
    if (pano !== undefined) void this.svc.openCompare(pano.imageId);
  }

  protected async submitSave(): Promise<void> {
    const name = this.trimmed();
    if (name === '') return;
    if (await this.svc.save(name)) this.saving.set(null);
  }

  protected register(): void {
    void this.svc.register(crypto.randomUUID());
  }

  protected ply(tile: boolean): void {
    const name = tile ? ([...this.svc.selected()][0] ?? null) : null;
    void this.svc.exportPly(name, (faces) =>
      this.#confirm.ask({ title: this.i18n.t('meshTiled.result.plyAll'), body: this.i18n.t('meshTiled.result.plyWarn', { faces: faces.toLocaleString('en-US') }), confirmLabel: this.i18n.t('meshTiled.result.plyAll') }),
    );
  }
}
