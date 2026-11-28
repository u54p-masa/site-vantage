import {
  ChangeDetectionStrategy,
  Component,
  ElementRef,
  Signal,
  computed,
  effect,
  inject,
  viewChild,
} from '@angular/core';
import { TranslocoPipe, TranslocoService } from '@jsverse/transloco';
import { LibTooltip } from 'lib';
import { activeTranslationSignal } from '../active-translation';
import { CarryinRouteIcon } from './carryin-route-icon';
import { ModelCollisionSession } from './model-collision-session.service';

/** 説明の要素の id の連番(モジュールスコープ)。 */
let modelCollisionPanelSeq = 0;

/**
 * 操作モード「干渉チェック」の中身(kepco のリボン `subpanel-kansho` のモデル干渉検出グループの移植)。
 * 配置済みモデル単体を、その場で実測点群と干渉チェックする。
 *
 * **2026-09-07 の操作モード化(REQ-46)で、本部品は「操作パネル最下部の別枠(折りたたみ)」から
 * 「操作モードの `@switch` の `'collision'` の枝」へ移り、状態の大半を宿
 * ({@link ModelCollisionSession}。詳細設計 §3.11)へ譲った。**
 *
 * **役割は「干渉チェック」モードの中身を描き、宿が持つ判定結果を文言へ写すことだけである。**
 * **設定値・判定結果・実行中・記録・トークンは1つも持たない**(すべて宿の読み通し)。
 * **2026-09-07 に、最後まで枝に残っていた判定結果と「結果クリア」も宿へ移した**
 * (器の描画条件で枝だけが破棄される経路があり、結果が失われた: 要件 §6.1 B-17 / 総合 ST-36)。
 * **`OnDestroy` を実装しない** —— 枝の破棄では何もしない(離脱の後始末は宿が同期に済ませており、
 * 姿の切替・選択解除での残留は要件 §6.1 B-14 のままである)。
 *
 * 宿は `providedIn: 'root'` ではないので、宿の外でこの部品を立てると DI エラーになる
 * (**枝であることが DI で担保される**)。
 */
@Component({
  selector: 'app-model-collision-panel',
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [TranslocoPipe, LibTooltip, CarryinRouteIcon],
  template: `
    <!-- 説明のツールチップ(carryin-collision 詳細設計 §3.2 の〔説明のツールチップ〕): 2ボタンと設定7項目の label 全体。
         「実行」は塞がれている間だけ理由に替わる(吹き出しは1つ)。説明は見た目だけで aria-describedby に結ばない -->
    <div class="op-block collision-block">
      <div class="btn-row">
        <button
          type="button"
          class="btn run-btn"
          [attr.aria-disabled]="running() || !canStartRun() || null"
          [libTooltip]="runBlockedTooltip() ?? ('carryinRoute.tooltipModelCheckRun' | transloco)"
          [attr.aria-describedby]="runBlockedTooltip() ? runReasonId : null"
          (click)="onClickRun()"
        >
          <!-- 待機中は再生アイコン、実行中はスピナー(ラベルは替えない: 詳細設計 §3.2 の〔再生アイコンとスピナー〕) -->
          @if (running()) {
            <span class="spinner"></span>
          } @else {
            <app-carryin-route-icon class="run-icon" name="play" />
          }
          {{ 'carryinRoute.runCheck' | transloco }}
        </button>
        <!-- 「結果クリア」は実行中も押せる(無効にせず包みも持たない: §4.16.6) -->
        <button
          type="button"
          class="btn"
          [libTooltip]="'carryinRoute.tooltipModelCheckClear' | transloco"
          (click)="clearResults()"
        >
          {{ 'carryinRoute.clearResults' | transloco }}
        </button>
      </div>
      <!-- 塞がれている理由の説明の要素(aria-describedby の指す先)。画面には出さない。
           ツールチップ(libTooltip)は見た目だけで説明にならないため、title が担っていた説明をここで保つ
           (app-shell 詳細設計 §1.20)。 -->
      @if (runBlockedTooltip(); as reason) {
        <span class="run-reason" [id]="runReasonId">{{ reason }}</span>
      }

      <!-- 結果メッセージ(または先の結果の取得中の行)→ 付記の行 / 判定中の行(詳細設計 §3.22)。
           自動実行のボタンはここに置かない(浮遊メニューの下の段: §3.23) -->
      @if (resultMessage(); as message) {
        <p class="result" [class.hit]="hasCollision()">{{ message }}</p>
      } @else if (interimClearLine(); as interimClear) {
        <p class="result interim">{{ interimClear }}</p>
      }
      @if (noteLine(); as note) {
        <p class="note">{{ note }}</p>
      } @else if (pendingLine(); as pending) {
        <p class="pending">{{ pending }}</p>
      }

      <label class="num-field" [libTooltip]="'carryinRoute.tooltipModelCheckGroundMargin' | transloco">
        <span>{{ 'carryinRoute.groundMargin' | transloco }}</span>
        <input
          #groundMarginField
          type="number"
          step="0.01"
          min="0"
          (input)="session.setGroundMargin($any($event.target).value)"
        />
      </label>
      <label class="num-field" [libTooltip]="'carryinRoute.tooltipModelCheckSphereRadius' | transloco">
        <span>{{ 'carryinRoute.sphereRadius' | transloco }}</span>
        <input
          #sphereRadiusField
          type="number"
          step="0.005"
          min="0.005"
          max="0.1"
          (input)="session.setSphereRadius($any($event.target).value)"
        />
      </label>
      <label class="num-field" [libTooltip]="'carryinRoute.tooltipModelCheckBboxMargin' | transloco">
        <span>{{ 'carryinRoute.bboxMargin' | transloco }}</span>
        <input
          #bboxMarginField
          type="number"
          step="0.01"
          (input)="session.setBboxMargin($any($event.target).value)"
        />
      </label>

      <label class="check" [libTooltip]="'carryinRoute.tooltipModelCheckExcludeBottom' | transloco">
        <input
          type="checkbox"
          [checked]="excludeBottom()"
          (change)="session.setExcludeBottom($any($event.target).checked)"
        />
        <span>{{ 'carryinRoute.excludeBottom' | transloco }}</span>
      </label>
      <label class="check" [libTooltip]="'carryinRoute.tooltipModelCheckMarginPreview' | transloco">
        <input
          type="checkbox"
          [checked]="previewEnabled()"
          (change)="session.setPreviewEnabled($any($event.target).checked)"
        />
        <span>{{ 'carryinRoute.marginPreview' | transloco }}</span>
      </label>
      <label class="check" [libTooltip]="'carryinRoute.tooltipModelCheckHideModel' | transloco">
        <input
          type="checkbox"
          [checked]="hideModel()"
          (change)="session.setHideModel($any($event.target).checked)"
        />
        <span>{{ 'carryinRoute.hideModel' | transloco }}</span>
      </label>
      <label class="check" [libTooltip]="'carryinRoute.tooltipModelCheckFlashSpheres' | transloco">
        <input
          type="checkbox"
          [checked]="flashing()"
          (change)="session.setFlashing($any($event.target).checked)"
        />
        <span>{{ 'carryinRoute.flashSpheres' | transloco }}</span>
      </label>
    </div>
  `,
  styles: `
    /* 宿(3Dモデル操作パネル)の縦並びの中で**つぶれない**(宿の \`.menu-root > *\` の \`flex: none\` と同じ値)。
       2026-09-25 から本部品は口 \`cadOpMode\` 経由で宿の子の injector に動的に生成され、ホストが宿の
       スタイルの encapsulation の印を持たないので、宿の規則が当たらない。体裁は本部品が持つ
       (build-profiles 詳細設計 §3.3 の \`cadOpMode\` の行) */
    :host {
      flex: none;
    }

    /* 他モードの操作ブロックと同じ地・同じ余白にそろえる(宿の .op-block と同じ値)。
       中身が縦並びである点だけが違う(.reloc-block と同じ扱い) */
    /* 3Dモデルのフローティングパネルの文字の段にそろえる(本文 13px・補助の説明文 12px) */
    .note,
    .pending,
    .result.interim {
      font-size: 12px;
    }

    .op-block {
      display: flex;
      flex-direction: column;
      gap: 4px;
      padding: 5px;
      font-size: 13px;
      color: var(--muted);
      border-radius: 6px;
      background: var(--surface);
    }

    .btn-row {
      display: flex;
      gap: 4px;
    }

    .btn {
      flex: 1;
      display: inline-flex;
      align-items: center;
      justify-content: center;
      gap: 4px;
      padding: 3px 6px;
      font-size: 13px;
      color: var(--app-fg);
      background: var(--app-bg);
      border: 1px solid var(--border);
      border-radius: 3px;
      cursor: pointer;
    }

    .btn:hover:not([aria-disabled='true']) {
      border-color: var(--accent);
      color: var(--accent);
    }

    .btn[aria-disabled='true'] {
      opacity: 0.4;
      cursor: default;
    }

    /* フォーカス表示。outline は IVION の styles.css が !important で殺すので
       box-shadow の内側描画で描く(app-shell 機能設計 §2.10.1 (9))。 */
    .btn:focus-visible {
      box-shadow: inset 0 0 0 2px var(--accent);
    }

    .note,
    .pending {
      margin: 0;
    }

    /* 付記の文面の「表示中 {{local}}」と「API取得」のあいだの2つの空白を詰めない(詳細設計 §3.22 / §6.8) */
    .note {
      white-space: pre-wrap;
    }

    .result {
      margin: 0;
      padding: 3px 6px;
      border-radius: 3px;
      background: var(--hover-bg);
    }

    .result.hit {
      color: #d1242f;
      background: rgba(209, 36, 47, 0.12);
    }

    /* 先の結果で干渉なし(取得中)は確定していないので灰色の文字で出す(機能設計 §2.7.4) */
    .result.interim {
      color: var(--muted);
    }

    .num-field {
      display: flex;
      align-items: center;
      justify-content: space-between;
      gap: 6px;
    }

    .num-field input {
      width: 68px;
      box-sizing: border-box;
      padding: 2px 4px;
      font-size: 13px;
      color: var(--app-fg);
      background: var(--app-bg);
      border: 1px solid var(--border);
      border-radius: 3px;
    }

    .check {
      display: flex;
      align-items: center;
      gap: 5px;
      cursor: pointer;
    }

    /* 「実行」の再生アイコンとスピナー。外寸をそろえ、差し替えでボタンの寸法を動かさない(§3.2)。
       スピナーは経路干渉検査の入口(carryin-route-float-menu.ts)と同じ、一辺を透明にした枠線の円を回すもの。
       クラス名は spinner に固定し pointer-events を宣言しない(当たり判定を外す全体の規則が当たる) */
    .run-icon {
      width: 12px;
      height: 12px;
    }

    .spinner {
      display: inline-block;
      box-sizing: border-box;
      width: 12px;
      height: 12px;
      border: 2px solid currentColor;
      border-top-color: transparent;
      border-radius: 50%;
      animation: model-collision-panel-spin 0.8s linear infinite;
    }

    @keyframes model-collision-panel-spin {
      to {
        transform: rotate(360deg);
      }
    }

    /* 塞がれている理由の説明の要素(aria-describedby の指す先)。画面には出さない(app-shell 詳細設計 §1.20.6) */
    .run-reason {
      display: none;
    }
  `,
})
export class ModelCollisionPanel {
  /** 塞がれている理由の説明の要素の id(生成時に1回だけ振る。枝が複数描かれても重ならない)。 */
  protected readonly runReasonId = `model-collision-run-reason-${++modelCollisionPanelSeq}`;

  /** 宿(ホストのコンポーネントレベル provider から解決される)。 */
  protected readonly session = inject(ModelCollisionSession);
  private readonly transloco = inject(TranslocoService);

  /**
   * **有効な言語の辞書が読み込み終わったこと**の signal(`app/active-translation.ts`。app-shell 詳細設計 §1.7 (4-e))。
   * **値そのものは使わない** —— 下の派生が言語の切替に追随するための依存として読むだけである
   * (`translate()` は関数呼び出しであってシグナルではないので、これを読まないと切替に追随しない)。
   */
  private readonly activeTranslation = activeTranslationSignal(this.transloco);

  /**
   * 結果メッセージ(§3.2 / §4.16.5 / 詳細設計 §3.22)。**宿の `lastResult()` から導く派生であり、枝は状態を持たない。**
   * **文言を組み立てるのはこの1か所だけである**(**辞書を引くのは画面の側の仕事で、宿は文言を持たない**)。
   * 先の結果で干渉ありは今の「干渉あり({n}点)」の形、干渉なしは結果メッセージの代わりに {@link interimClearLine} を出す。
   * **言語を切り替えると引き直される**(`activeTranslation()` を依存に読む。2026-09-21 に是正)。
   */
  protected readonly resultMessage = computed(() => {
    this.activeTranslation(); // 言語の切替に追随するための依存(値は使わない)
    const result = this.session.lastResult();
    if (result === null) {
      return null;
    }
    switch (result.kind) {
      case 'aborted-removed':
        return this.transloco.translate('carryinRoute.checkAbortedModelRemoved');
      case 'error':
      case 'failed':
        return this.transloco.translate('carryinRoute.checkFailed', { error: result.detail });
      case 'interim':
        return result.pointCount > 0
          ? this.transloco.translate('carryinRoute.checkHit', { count: result.pointCount })
          : null;
      case 'done':
        return result.pointCount > 0
          ? this.transloco.translate('carryinRoute.checkHit', { count: result.pointCount })
          : this.transloco.translate('carryinRoute.checkClear');
    }
  });

  /** 「干渉あり」の見た目(赤字・薄赤背景)。**宿の派生の読み通し**(§3.11)。 */
  protected readonly hasCollision = this.session.hasCollision;

  // 宿の読み通し(`computed()` で包み直さない = 実体を2つ作らない)
  protected readonly canRun = this.session.canRun;
  protected readonly canStartRun = this.session.canStartRun;
  protected readonly running = this.session.running;
  protected readonly groundMargin = this.session.groundMargin;
  protected readonly sphereRadius = this.session.sphereRadius;
  protected readonly bboxMargin = this.session.bboxMargin;
  protected readonly excludeBottom = this.session.excludeBottom;
  protected readonly previewEnabled = this.session.previewEnabled;
  protected readonly hideModel = this.session.hideModel;
  protected readonly flashing = this.session.flashing;

  // --- 自動判定の結果の行(詳細設計 §3.22。枝は状態を持たず、宿の読み通しから作る)---------

  /** 先の結果の取得中の行(先の結果で干渉なしのとき、結果メッセージの代わりに灰色で出す)。 */
  protected readonly interimClearLine = computed(() => {
    this.activeTranslation(); // 言語の切替に追随するための依存(値は使わない)
    const result = this.session.lastResult();
    if (result?.kind !== 'interim' || result.pointCount > 0) {
      return null;
    }
    return this.transloco.translate('carryinRoute.modelCheckInterimClear', {
      remaining: this.formatNumber(result.remainingNodes),
    });
  });

  /**
   * 付記の行。完了は `modelCheckNote` に、手元の節が 0 で理由があればその理由を続ける(en は本文との間に空白を1つ置き、ja は空白を
   * 置かない。括弧は ja・en とも半角: §6.8)。先の結果で干渉ありは `modelCheckInterimHit`。点数・節の数は有効な言語の数値の書式で桁区切り。
   */
  protected readonly noteLine = computed(() => {
    this.activeTranslation(); // 言語の切替に追随するための依存(値は使わない)
    const result = this.session.lastResult();
    if (result?.kind === 'interim') {
      return result.pointCount > 0
        ? this.transloco.translate('carryinRoute.modelCheckInterimHit', {
            remaining: this.formatNumber(result.remainingNodes),
          })
        : null;
    }
    if (result?.kind !== 'done') {
      return null;
    }
    const { localNodes, fetchedNodes, checkedPoints, allFetchedReason } = result.note;
    const body = this.transloco.translate('carryinRoute.modelCheckNote', {
      local: this.formatNumber(localNodes),
      fetched: this.formatNumber(fetchedNodes),
      count: this.formatNumber(checkedPoints),
    });
    if (localNodes !== 0 || allFetchedReason === null) {
      return body;
    }
    const reason = this.transloco.translate(
      allFetchedReason === 'unreachable'
        ? 'carryinRoute.modelCheckNoteAllFetchedUnreachable'
        : 'carryinRoute.modelCheckNoteAllFetchedNotPointCloudView',
    );
    const separator = this.transloco.getActiveLang().startsWith('ja') ? '' : ' ';
    return `${body}${separator}${reason}`;
  });

  /** 判定中の行(判定中の行の段階が判定中で、先の結果が無いとき「判定中」)。 */
  protected readonly pendingLine = computed(() => {
    this.activeTranslation(); // 言語の切替に追随するための依存(値は使わない)
    if (this.session.pendingPhase() !== 'pending' || this.session.lastResult()?.kind === 'interim') {
      return null;
    }
    return this.transloco.translate('carryinRoute.modelCheckPending');
  });

  // 数値3項目の欄(文字は下の effect が書く。`[value]` で束ねない: §3.2 の〔数値3項目の欄の文字〕)
  private readonly groundMarginField = viewChild<ElementRef<HTMLInputElement>>('groundMarginField');
  private readonly sphereRadiusField = viewChild<ElementRef<HTMLInputElement>>('sphereRadiusField');
  private readonly bboxMarginField = viewChild<ElementRef<HTMLInputElement>>('bboxMarginField');

  constructor() {
    // 欄の文字は、読んだ値が宿の値と違うときだけ書く(§3.2 の〔数値3項目の欄の文字〕)。打っている途中
    // (「-0」「0.」)は宿の値がその文字から読んだ値なので書かず、捨てた入力では宿の値が変わらないので
    // 打った文字が残る。生成時は欄が空(NaN)なので宿の値で埋まる。欄ごとに別の effect にする
    // (1つにすると、他の欄の値の変化で捨てた入力の欄まで書き直す)
    syncFieldText(this.groundMarginField, this.groundMargin);
    syncFieldText(this.sphereRadiusField, this.sphereRadius);
    syncFieldText(this.bboxMarginField, this.bboxMargin);
  }

  /**
   * 判定1回(詳細設計 §4.16.5)。**判定・採否・結果の記録・シーンの操作はすべて宿が持ち、
   * 枝は開始を頼むだけである** —— **`execute()` の戻り値を見ない**(採用なら宿の `lastResult` が
   * 既に更新されており、不採用なら何も変わっていない)。**`await` の続きで枝が触るものが1つも無い。**
   */
  // 無効な間の押下を握り潰す薄い包み(app-shell 機能設計 §2.10.1 (9) / 詳細設計 §3.2)。
  // 共有の口 `ModelCollisionSession` の中へは足さない。
  /** 塞がれている理由を翻訳して出す(**判定は宿が持ち、枝は翻訳して描くだけである**: §3.2)。 */
  protected readonly runBlockedTooltip = computed(() => {
    this.activeTranslation(); // 言語の切替に追随するための依存(値は使わない)
    const key = this.session.runBlockedReason();
    return key === null ? null : this.transloco.translate(key);
  });

  protected onClickRun(): void {
    if (this.running() || !this.canStartRun()) {
      return;
    }
    void this.run();
  }

  protected async run(): Promise<void> {
    const ticket = this.session.beginRun();
    if (ticket === null) {
      return; // 対象なし / 二重起動(ボタンの活性条件で通常は到達しない)
    }
    await this.session.execute(ticket);
  }

  /** 数を有効な言語の数値の書式で桁区切りにする。 */
  private formatNumber(value: number): string {
    return new Intl.NumberFormat(this.transloco.getActiveLang()).format(value);
  }

  /**
   * 結果クリア(REQ-30)。**実体は宿が持つ**(§4.16.6) —— 可視化と結果を消す操作を1本に集める。
   * **離脱の後始末とは別経路であり、「モデルを非表示」は戻さない。**
   */
  protected clearResults(): void {
    this.session.clearResults();
  }
}

/**
 * 欄の文字を宿の値へ合わせる effect を張る(§3.2)。`!==` は受け付けた -0 を 0 と同じと見るため
 * (「-0」と打った欄を「0」へ書き換えない)。injection context(constructor)から呼ぶ。
 */
function syncFieldText(
  field: Signal<ElementRef<HTMLInputElement> | undefined>,
  value: Signal<number>,
): void {
  effect(() => {
    const input = field()?.nativeElement;
    const current = value();
    if (input && Number.parseFloat(input.value) !== current) {
      input.value = String(current);
    }
  });
}
