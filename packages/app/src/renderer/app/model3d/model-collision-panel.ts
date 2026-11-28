// 操作モード「干渉チェック」の中身(機能設計 §61.4、詳細設計 §61.8)。mmview2 `carryin-route/model-collision-panel.ts` のテンプレートと CSS の写し。
// 状態はすべて ModelCollisionService が持ち、この部品は描くだけ。数値の欄の文字は、読んだ値がサービスの値と違うときだけ書く(mmview2 syncFieldText)。
// ツールチップは mmview2 の libTooltip の文言を title に出す(SiteVantage は吹き出しを持たない)。
// 方式の切り替え(簡易 / 高精度)・高精度の判定の帯・クラスターの行は origin/moha-devel-main の mmview2 `melco-collision/melco-collision-panel.ts` の KS-S01 P01・KS-S03 の写し(詳細設計 §61.8・§61.13)。
import { ChangeDetectionStrategy, Component, ElementRef, type Signal, computed, effect, inject, viewChild } from '@angular/core';
import { verdictKind, verdictLine } from '../../model-collision/collision-clusters.ts';
import { SPHERE_RADIUS_RANGE } from '../../model-collision/collision-judge.ts';
import { I18nService } from '../../services/i18n.service.ts';
import { ModelCollisionService } from '../../services/model-collision.service.ts';
import { Model3dIcon } from './model3d-icon.ts';

const n = (v: number): string => v.toLocaleString('en-US');

@Component({
  selector: 'sv-model-collision-panel',
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [Model3dIcon],
  template: `
    @let cond = svc.conditions();
    <div class="op-block collision-block" data-testid="model-collision" [attr.data-state]="svc.state()" [attr.data-mode]="cond.meshMode ? 'mesh' : 'box'">
      <div class="seg">
        <button type="button" class="seg-btn" data-testid="model-collision-mode-box" [class.on]="!cond.meshMode" [attr.aria-pressed]="!cond.meshMode" [title]="i18n.t('model3d.collision.tooltipBoxMode')" (click)="svc.setMeshMode(false)">{{ i18n.t('model3d.collision.boxMode') }}</button>
        <button type="button" class="seg-btn" data-testid="model-collision-mode-mesh" [class.on]="cond.meshMode" [attr.aria-pressed]="cond.meshMode" [title]="i18n.t('model3d.collision.tooltipMeshMode')" (click)="svc.setMeshMode(true)">{{ i18n.t('model3d.collision.meshMode') }}</button>
      </div>
      <div class="btn-row">
        <button type="button" class="btn run-btn" data-testid="model-collision-run" [attr.aria-disabled]="svc.running() || svc.blocked() !== null || null" [title]="runTitle()" (click)="run()">
          @if (svc.running()) {
            <span class="spinner"></span>
          } @else {
            <sv-m3d-icon class="run-icon" name="play" />
          }
          {{ i18n.t('model3d.collision.run') }}
        </button>
        <button type="button" class="btn" data-testid="model-collision-clear" [title]="i18n.t('model3d.collision.tooltipClear')" (click)="svc.clear()">{{ i18n.t('model3d.collision.clear') }}</button>
      </div>

      @if (resultMessage(); as message) {
        <p class="result" data-testid="model-collision-result" [class.hit]="hasCollision()" [class.kind-ok]="meshVerdict() === 'ok'" [class.kind-incomplete]="meshVerdict() === 'incomplete'" [attr.data-verdict]="verdict()" [attr.data-hits]="svc.result()?.hits ?? null" [attr.data-drawn]="svc.drawn()">{{ message }}</p>
      }
      @if (noteLine(); as note) {
        <p class="note" data-testid="model-collision-note">{{ note }}</p>
      } @else if (svc.pending()) {
        <p class="pending" data-testid="model-collision-pending">{{ i18n.t('model3d.collision.pending') }}</p>
      }
      @if (svc.result()?.clusters; as clusters) {
        @if (clusters.length > 0) {
          <ul class="list" data-testid="model-collision-clusters">
            @for (c of clusters; track c.id) {
              <li class="row" data-testid="model-collision-cluster" [class.on]="svc.hoveredCluster() === c.id" [attr.data-count]="c.count" (mouseenter)="svc.hoverCluster(c.id)" (mouseleave)="svc.hoverCluster(null)">
                <span class="row-name">{{ i18n.t('model3d.collision.cluster', { id: pad(c.id) }) }}</span>
                <button type="button" class="icon-btn" data-testid="model-collision-zoom" [title]="i18n.t('model3d.collision.tooltipZoom')" [attr.aria-label]="i18n.t('model3d.collision.tooltipZoom')" (click)="svc.focusCluster(c.id)">⌖</button>
              </li>
            }
          </ul>
        }
      }

      <label class="num-field" [title]="i18n.t('model3d.collision.tooltipGroundMargin')">
        <span>{{ i18n.t('model3d.collision.groundMargin') }}</span>
        <input #groundMarginField type="number" step="0.01" min="0" data-testid="model-collision-ground" (input)="svc.setGroundMargin($any($event.target).value)" />
      </label>
      <label class="num-field" [title]="i18n.t('model3d.collision.tooltipSphereRadius')">
        <span>{{ i18n.t('model3d.collision.sphereRadius') }}</span>
        <input #sphereRadiusField type="number" [step]="radiusRange.step" [min]="radiusRange.min" [max]="radiusRange.max" data-testid="model-collision-radius" (input)="svc.setSphereRadius($any($event.target).value)" />
      </label>
      <label class="num-field" [title]="i18n.t(cond.meshMode ? 'model3d.collision.tooltipSurfaceMargin' : 'model3d.collision.tooltipBboxMargin')">
        <span>{{ i18n.t(cond.meshMode ? 'model3d.collision.surfaceMargin' : 'model3d.collision.bboxMargin') }}</span>
        <input #bboxMarginField type="number" step="0.01" data-testid="model-collision-margin" (input)="svc.setBoxMargin($any($event.target).value)" />
      </label>

      <label class="check" [title]="i18n.t('model3d.collision.tooltipExcludeBottom')">
        <input type="checkbox" data-testid="model-collision-exclude-bottom" [checked]="cond.excludeBottom" (change)="svc.setExcludeBottom($any($event.target).checked)" />
        <span>{{ i18n.t('model3d.collision.excludeBottom') }}</span>
      </label>
      <label class="check" [title]="i18n.t('model3d.collision.tooltipMarginPreview')">
        <input type="checkbox" data-testid="model-collision-preview" [checked]="cond.previewEnabled" (change)="svc.setPreviewEnabled($any($event.target).checked)" />
        <span>{{ i18n.t('model3d.collision.marginPreview') }}</span>
      </label>
      <label class="check" [title]="i18n.t('model3d.collision.tooltipHideModel')">
        <input type="checkbox" data-testid="model-collision-hide-model" [checked]="svc.hideModel()" (change)="svc.setHideModel($any($event.target).checked)" />
        <span>{{ i18n.t('model3d.collision.hideModel') }}</span>
      </label>
      <label class="check" [title]="i18n.t('model3d.collision.tooltipFlashSpheres')">
        <input type="checkbox" data-testid="model-collision-flash" [checked]="cond.flashing" (change)="svc.setFlashing($any($event.target).checked)" />
        <span>{{ i18n.t('model3d.collision.flashSpheres') }}</span>
      </label>
    </div>
  `,
  styles: `
    /* 宿(操作パネル)の縦並びの中でつぶれない(宿の .menu-root > * の flex: none と同じ値) */
    :host { flex: none; }
    /* 他モードの操作ブロックと同じ地・同じ余白(宿の .op-block と同じ値)。本文 13px・補助の説明文 12px */
    .note, .pending, .result.interim { font-size: 12px; }
    .op-block { display: flex; flex-direction: column; gap: 4px; padding: 5px; font-size: 13px; color: var(--muted); border-radius: 6px; background: var(--surface); }
    .btn-row { display: flex; gap: 4px; }
    .btn { flex: 1; display: inline-flex; align-items: center; justify-content: center; gap: 4px; padding: 3px 6px; font-size: 13px; color: var(--app-fg); background: var(--app-bg); border: 1px solid var(--border); border-radius: 3px; cursor: pointer; }
    .btn:hover:not([aria-disabled='true']) { border-color: var(--accent); color: var(--accent); }
    .btn[aria-disabled='true'] { opacity: 0.4; cursor: default; }
    .btn:focus-visible { box-shadow: inset 0 0 0 2px var(--accent); }
    .note, .pending { margin: 0; }
    /* 付記の文面の 2 つの空白を詰めない */
    .note { white-space: pre-wrap; }
    .result { margin: 0; padding: 3px 6px; border-radius: 3px; background: var(--hover-bg); }
    .result.hit { color: #d1242f; background: rgba(209, 36, 47, 0.12); }
    .result.interim { color: var(--muted); }
    /* 高精度の判定の帯(melco の kind-ok は緑、kind-incomplete は赤) */
    .result.kind-ok { color: #1a7f37; background: rgba(26, 127, 55, 0.12); }
    .result.kind-incomplete { color: #d1242f; background: rgba(209, 36, 47, 0.12); }
    /* 方式の切り替え(melco の .seg・.seg-btn) */
    .seg { display: flex; gap: 2px; }
    .seg-btn { flex: 1; padding: 3px 4px; font-size: 13px; color: var(--app-fg); background: var(--app-bg); border: 1px solid var(--border); border-radius: 3px; cursor: pointer; }
    .seg-btn.on { border-color: var(--accent-emphasis); color: var(--accent); background: color-mix(in srgb, var(--accent-emphasis) 12%, var(--app-bg)); }
    .seg-btn:focus-visible, .icon-btn:focus-visible { box-shadow: inset 0 0 0 2px var(--accent); }
    /* クラスターの行(melco の .list・.row・.icon-btn。重ねた行は .on) */
    .list { list-style: none; margin: 0; padding: 0; display: flex; flex-direction: column; gap: 2px; max-height: 220px; overflow-y: auto; }
    .row { display: flex; align-items: center; gap: 4px; padding: 2px 4px; border-radius: 3px; background: var(--app-bg); color: var(--app-fg); }
    .row:hover, .row.on { background: var(--hover-bg); }
    .row-name { flex: 1; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; max-width: 100%; }
    .icon-btn { flex: none; width: 22px; height: 22px; display: inline-flex; align-items: center; justify-content: center; padding: 0; color: var(--app-fg); background: none; border: 1px solid transparent; border-radius: 3px; cursor: pointer; }
    .icon-btn:hover { border-color: var(--accent); color: var(--accent); }
    .num-field { display: flex; align-items: center; justify-content: space-between; gap: 6px; }
    .num-field input { width: 68px; box-sizing: border-box; padding: 2px 4px; font-size: 13px; color: var(--app-fg); background: var(--app-bg); border: 1px solid var(--border); border-radius: 3px; }
    .check { display: flex; align-items: center; gap: 5px; cursor: pointer; }
    /* 「実行」の再生アイコンとスピナー。外寸をそろえ、差し替えでボタンの寸法を動かさない */
    .run-icon { width: 12px; height: 12px; }
    .spinner { display: inline-block; box-sizing: border-box; width: 12px; height: 12px; border: 2px solid currentColor; border-top-color: transparent; border-radius: 50%; animation: model-collision-panel-spin 0.8s linear infinite; }
    @keyframes model-collision-panel-spin { to { transform: rotate(360deg); } }
  `,
})
export class ModelCollisionPanel {
  protected readonly i18n = inject(I18nService);
  protected readonly svc = inject(ModelCollisionService);
  protected readonly radiusRange = SPHERE_RADIUS_RANGE;

  /** 「干渉あり」の見た目(赤字・薄赤背景)。 */
  protected readonly hasCollision = computed(() => (this.svc.result()?.hits ?? 0) > 0);

  /** 判定の帯の種類(結果があるときだけ。高精度の帯の色に使う。簡易の見た目は hit だけで決める)。 */
  protected readonly verdict = computed(() => {
    const r = this.svc.result();
    return r === null ? null : verdictKind(r.clusters.length, r.unreadable);
  });

  /** 高精度の結果のときだけの判定の帯の種類(帯の色)。 */
  protected readonly meshVerdict = computed(() => (this.svc.result()?.mesh ? this.verdict() : null));

  /** 結果メッセージ(mmview2 `resultMessage`: 干渉あり({count}点)/ 干渉はありませんでした。/ 失敗: 理由)。 */
  protected readonly resultMessage = computed(() => {
    this.i18n.language();
    const failure = this.svc.failure();
    if (failure !== null) return this.i18n.t('model3d.collision.failed', { error: this.i18n.t(`model3d.collision.failedReason.${failure}`) });
    const r = this.svc.result();
    if (r === null) return null;
    // 高精度は melco の判定の帯(干渉があり(N クラスター)/ 判定できた範囲では干渉なし / 干渉なし)。
    if (r.mesh) return verdictLine(r, (key, params) => this.i18n.t(key, params), n);
    return r.hits > 0 ? this.i18n.t('model3d.collision.hit', { count: n(r.hits) }) : this.i18n.t('model3d.collision.clearResult');
  });

  /** 付記の行(mmview2 `noteLine`: 読んだノードと判定した点。読めないノードがあれば括弧で続ける。ja は空白を置かず、en は 1 つ置く)。 */
  protected readonly noteLine = computed(() => {
    this.i18n.language();
    const r = this.svc.result();
    if (r === null) return null;
    const body = this.i18n.t('model3d.collision.note', { nodes: n(r.nodes), count: n(r.points) });
    if (r.unreadable === 0) return body;
    const separator = this.i18n.language().startsWith('ja') ? '' : ' ';
    return `${body}${separator}${this.i18n.t('model3d.collision.noteUnreadable', { count: n(r.unreadable) })}`;
  });

  /** 「実行」のツールチップ(塞がれている間だけ理由に替わる)。 */
  protected readonly runTitle = computed(() => {
    this.i18n.language();
    const b = this.svc.blocked();
    return b === null ? this.i18n.t('model3d.collision.tooltipRun') : this.i18n.t(`model3d.collision.blocked.${b}`);
  });

  private readonly groundMarginField = viewChild<ElementRef<HTMLInputElement>>('groundMarginField');
  private readonly sphereRadiusField = viewChild<ElementRef<HTMLInputElement>>('sphereRadiusField');
  private readonly bboxMarginField = viewChild<ElementRef<HTMLInputElement>>('bboxMarginField');

  constructor() {
    // 欄の文字は、読んだ値がサービスの値と違うときだけ書く(打っている途中の「0.」を書き直さず、捨てた入力では打った文字が残る)。欄ごとに別の effect。
    syncFieldText(this.groundMarginField, computed(() => this.svc.conditions().groundMargin));
    syncFieldText(this.sphereRadiusField, computed(() => this.svc.conditions().sphereRadius));
    syncFieldText(this.bboxMarginField, computed(() => this.svc.conditions().boxMargin));
  }

  /** クラスターの番号の 2 桁(melco `pad`)。 */
  protected pad(id: number): string {
    return id < 10 ? `0${id}` : String(id);
  }

  protected run(): void {
    if (this.svc.running() || this.svc.blocked() !== null) return;
    void this.svc.run();
  }
}

/** 欄の文字をサービスの値へ合わせる effect を張る(mmview2 `syncFieldText`。`!==` は受け付けた −0 を 0 と同じと見る)。 */
function syncFieldText(field: Signal<ElementRef<HTMLInputElement> | undefined>, value: Signal<number>): void {
  effect(() => {
    const input = field()?.nativeElement;
    const current = value();
    if (input && Number.parseFloat(input.value) !== current) input.value = String(current);
  });
}
