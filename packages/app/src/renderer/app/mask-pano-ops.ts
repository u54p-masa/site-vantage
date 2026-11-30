// パノラマの 2D マスクの操作パネルの中身(詳細設計 §73.22、統合の手順 4 の設計 §5.11)。スペースクリアの操作パネル(hide-volume-ops-panel.ts)の宿に、
// よそのセッション(HideForeignSession.body。§62.28.7)として置かれる。上から モードの欄・案内文・形の欄・知らせの行・[キャンセル][保存]。
// 見た目の class と値はスペースクリアの操作パネルと同じ(HIDE_OPS_PANEL_CSS を共有し、新しい色・大きさを足さない)。モードの欄は スペースクリアの並び・アイコン・文言の定数と ▲▼・すべて表示の算出をそのまま使い、
// 部品として切り出されていないので同じ作りをこの部品が持つ。パノラマの処理の欄は 3D のマスクの属性の欄と共有する部品(mask-panorama-process.ts)に、方式を 3 つ(なし を除く)に絞って渡す。
// 状態は MaskService.panoSession() の MaskPanoSession を読み、操作はその口を呼ぶ。押せないボタンは aria-disabled で描き、クリックのハンドラの先頭で捨てる。
import { ChangeDetectionStrategy, Component, DestroyRef, ElementRef, computed, inject, linkedSignal, signal, untracked, viewChild, type AfterViewChecked } from '@angular/core';
import type { Mask2dPanorama, VolumePanorama, VolumePanoramaMethod } from '../../shared/be-core.ts';
import { I18nService } from '../services/i18n.service.ts';
import { MaskService } from '../services/mask.service.ts';
import { type MaskPanoMode, type MaskPanoNotice, type MaskPanoSaveBlock } from '../services/mask-pano-session.ts';
import { nameIssue, type HideOpMode } from '../view/hide-volume-session.ts';
import { FitTextDirective } from './model3d/fit-text.ts';
import { MODE_SHORTCUT_ROW_STEP, modeShortcutRowFor, modeShortcutVisible, modeShortcutWheel, modeShortcutsPerRow } from './model3d/mode-shortcut-layout.ts';
import { Model3dIcon } from './model3d/model3d-icon.ts';
import { HIDE_OPS_PANEL_CSS, HIDE_MODE_ICONS, HIDE_MODE_LABEL_KEYS, HIDE_MODE_SHORTCUTS, HIDE_SAVE_BLOCK_KEYS, deletePointReasonKey } from './hide-volume-ops-panel.ts';
import { MaskPanoramaProcess } from './mask-panorama-process.ts';
import { SvTooltip } from './tooltip.ts';

/** パノラマのマスクで使えないモード(回転・再配置。パノラマの上には 3 次元の位置が無い)。 */
export const MASK_PANO_UNUSABLE_MODES: ReadonlySet<HideOpMode> = new Set<HideOpMode>(['rotate', 'relocate']);
/** パノラマの処理の方式の欄に出す方式(なし を除く)。 */
export const MASK_PANO_METHODS: readonly VolumePanoramaMethod[] = ['gaussian', 'mosaic', 'fill'];

/** 知らせの行の文言の鍵。 */
export const MASK_PANO_NOTICE_KEYS: Readonly<Record<MaskPanoNotice, string>> = {
  selfIntersect: 'mask.pano.notice.selfIntersect',
  pole: 'mask.pano.notice.pole',
  limit: 'mask.pano.notice.limit',
  tooFew: 'mask.pano.notice.tooFew',
  tooSmall: 'mask.pano.notice.tooSmall',
  lonSpan: 'mask.pano.notice.lonSpan',
  panoChanged: 'mask.pano.notice.panoChanged',
  saveFailed: 'mask.pano.notice.saveFailed',
};

/** [保存]を押せない理由の文言の鍵(置く前 → 形 → 名前の順に session.saveBlock が決める)。 */
export const MASK_PANO_SAVE_BLOCK_KEYS: Readonly<Record<MaskPanoSaveBlock, string>> = {
  notPlaced: HIDE_SAVE_BLOCK_KEYS.notPlaced,
  invalid: HIDE_SAVE_BLOCK_KEYS.invalidShape,
  nameEmpty: HIDE_SAVE_BLOCK_KEYS.nameEmpty,
  nameTooLong: HIDE_SAVE_BLOCK_KEYS.nameTooLong,
};

/** モードのボタンを押せない理由の鍵(押せれば null)。置く前は 5 つとも、置いた後は回転・再配置。 */
export function maskPanoModeReasonKey(mode: HideOpMode, placed: boolean): string | null {
  if (!placed) return 'hideVolume.editor.reason.notPlaced';
  return MASK_PANO_UNUSABLE_MODES.has(mode) ? 'mask.pano.modeUnusable' : null;
}

/** 案内文の鍵(置く前は置く形で、置いた後は 1 つ)。 */
export function maskPanoGuideKey(placed: boolean, drawKind: 'rect' | 'polygon'): string {
  if (placed) return 'mask.pano.guide.placed';
  return drawKind === 'rect' ? 'mask.pano.guide.rect' : 'mask.pano.guide.polygon';
}

let reasonSeq = 0;

@Component({
  selector: 'sv-mask-pano-ops',
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [Model3dIcon, FitTextDirective, SvTooltip, MaskPanoramaProcess],
  template: `
    @if (session(); as s) {
      @let mode = s.mode();
      @let placed = s.shape() !== null;
      <div class="menu-root">
        <!-- 操作モードのショートカット(スペースクリアの操作パネルと同じ並び・アイコン・文言・▲▼・すべて表示)。置く前は 5 つとも押せず、回転・再配置は置いた後も押せない。理由は各ボタンのツールチップ -->
        <div class="mode-shortcuts" [class.expanded]="shortcutsExpanded()">
          <div #shortcutViewport class="mode-shortcut-viewport" (wheel)="onShortcutWheel($event)">
            <div class="mode-shortcut-grid" [style.grid-template-columns]="'repeat(' + shortcutColumns() + ', minmax(0, 1fr))'" [style.transform]="shortcutsExpanded() ? null : 'translateY(' + -shortcutRow() * SHORTCUT_ROW_STEP + 'px)'">
              @for (m of modes; track m) {
                <button type="button" class="reloc-btn mode-shortcut" [class.active]="mode === m" [attr.aria-pressed]="mode === m" [attr.aria-disabled]="modeReason(m) !== null || null" [svTooltip]="modeReason(m) === null ? null : i18n.t(modeReason(m)!)" [attr.tabindex]="shortcutVisible($index) ? null : -1" [attr.data-testid]="'mask-pano-mode-' + m" (click)="pickMode(m)">
                  <sv-m3d-icon class="reloc-icon" [name]="modeIcons[m]" />
                  <span class="mode-shortcut-label" svFitText>{{ i18n.t(modeLabelKeys[m]) }}</span>
                </button>
              }
            </div>
          </div>
          @if (!shortcutsExpanded() && shortcutRowCount() > 1) {
            <div class="mode-shortcut-nav">
              <button type="button" class="icon-btn" data-testid="mask-pano-mode-prev" [attr.aria-label]="i18n.t('model3d.ops.shortcutPrev')" [attr.aria-disabled]="shortcutRow() === 0 || null" (click)="moveShortcutRow(-1)"><sv-m3d-icon name="shortcutPrev" /></button>
              <button type="button" class="icon-btn" data-testid="mask-pano-mode-next" [attr.aria-label]="i18n.t('model3d.ops.shortcutNext')" [attr.aria-disabled]="shortcutRow() >= shortcutRowCount() - 1 || null" (click)="moveShortcutRow(1)"><sv-m3d-icon name="shortcutNext" /></button>
            </div>
          }
        </div>
        @if (shortcutRowCount() > 1) {
          <button type="button" class="mode-shortcut-expand" data-testid="mask-pano-mode-expand" [attr.aria-expanded]="shortcutsExpanded()" (click)="shortcutsExpanded.set(!shortcutsExpanded())">{{ i18n.t(shortcutsExpanded() ? 'model3d.ops.shortcutCollapse' : 'model3d.ops.shortcutExpand') }}</button>
        }
        <hr class="mode-shortcut-divider" />

        @if (placed && mode === 'attributes') {
          <!-- 属性編集: 名前とパノラマの処理(方式は なし を除く 3 つ。点群の処理と写るパノラマの一覧は持たない) -->
          <div class="op-block attr-block">
            <label class="field name-field">
              <span>{{ i18n.t('hideVolume.editor.nameLabel') }} <span class="required">*</span></span>
              <input type="text" data-testid="mask-pano-name-input" [value]="s.name()" (input)="s.setName(value($event))" />
            </label>
            @if (nameError(); as k) {
              <p class="problem" data-testid="mask-pano-name-error">{{ i18n.t(k) }}</p>
            }
            <sv-mask-panorama-process [value]="s.panorama()" [methods]="methods" (patch)="setPanorama($event)" />
          </div>
        }

        <!-- 案内文(モードの欄の下。置く前の矩形・置く前の多角形・置いた後の 3 種) -->
        <p class="guide" data-testid="mask-pano-guide">{{ i18n.t(guideKey()) }}</p>

        <!-- 形の欄: 矩形で形状編集のとき「領域をポリゴンにする」、多角形で形状編集のとき「選んだ点を削除」 -->
        @if (convertShown()) {
          <div class="shape-block convert-block">
            <button type="button" class="btn convert-polygon" data-testid="mask-pano-convert-polygon" [svTooltip]="i18n.t('hideVolume.editor.convertPolygonTip')" (click)="convert()">
              <sv-m3d-icon class="icon" name="convertPolygon" /><span>{{ i18n.t('hideVolume.editor.convertPolygon') }}</span>
            </button>
          </div>
        }
        @if (deleteShown()) {
          @let reason = deleteReason();
          <div class="op-block deform-block">
            <button type="button" class="reloc-btn delete-selected" data-testid="mask-pano-delete-point" [attr.aria-disabled]="reason !== null || null" [svTooltip]="reason === null ? null : i18n.t(reason)" [attr.aria-describedby]="reason === null ? null : reasonId('deleteSelected')" (click)="deletePoint()">
              <span>{{ i18n.t('hideVolume.editor.deleteSelected') }}</span>
            </button>
          </div>
        }

        <!-- 別のパノラマにあるとき(置いた後で、描く先でないパノラマを見ている。ハンドルと形は出さない) -->
        @if (s.away()) {
          <p class="notice" role="status" data-testid="mask-pano-away">{{ i18n.t('mask.pano.away.message') }}</p>
          <div class="shape-block">
            <button type="button" class="btn convert-polygon" data-testid="mask-pano-away-back" (click)="goBack()"><span>{{ i18n.t('mask.pano.away.back') }}</span></button>
          </div>
        }

        <!-- 知らせの行(形の操作を拒んだ理由・パノラマを移って点を捨てた・保存の失敗) -->
        @if (noticeText(); as n) {
          <p class="notice" role="status" data-testid="mask-pano-notice">{{ n }}</p>
        }

        <!-- 保存とキャンセル(スペースクリアの .save-row と同じ。いつも出す) -->
        <div class="save-row">
          <button type="button" class="save-btn cancel-btn" data-testid="mask-pano-cancel" (click)="s.cancel()">{{ i18n.t('hideVolume.editor.cancel') }}</button>
          <button type="button" class="save-btn" data-testid="mask-pano-save" [attr.aria-disabled]="saveReason() !== null || null" [svTooltip]="saveReason()" svTooltipPosition="above" [attr.aria-describedby]="saveReason() === null ? null : reasonId('save')" (click)="save()">{{ i18n.t('hideVolume.editor.save') }}</button>
        </div>

        <!-- 押せない理由の説明の要素(aria-describedby の指す先。画面には出さない) -->
        @if (deleteShown() && deleteReason(); as reason) {
          <span class="float-btn-reason" [id]="reasonId('deleteSelected')">{{ i18n.t(reason) }}</span>
        }
        @if (saveReason(); as reason) {
          <span class="float-btn-reason" [id]="reasonId('save')">{{ reason }}</span>
        }
      </div>
    }
  `,
  styles: HIDE_OPS_PANEL_CSS,
})
export class MaskPanoOps implements AfterViewChecked {
  protected readonly i18n = inject(I18nService);
  readonly #mask = inject(MaskService);
  readonly #host = inject<ElementRef<HTMLElement>>(ElementRef, { optional: true });
  readonly #reasonPrefix = `sv-mask-pano-reason-${++reasonSeq}`;

  protected readonly modes = HIDE_MODE_SHORTCUTS;
  protected readonly modeIcons = HIDE_MODE_ICONS;
  protected readonly modeLabelKeys = HIDE_MODE_LABEL_KEYS;
  protected readonly methods = MASK_PANO_METHODS;
  protected readonly SHORTCUT_ROW_STEP = MODE_SHORTCUT_ROW_STEP;

  protected readonly session = this.#mask.panoSession;
  protected readonly guideKey = computed(() => {
    const s = this.session();
    if (s === null) return maskPanoGuideKey(false, 'rect');
    return maskPanoGuideKey(s.shape() !== null, s.draft().kind);
  });
  /** 知らせの行の文言(無ければ null)。 */
  protected readonly noticeText = computed(() => {
    const n = this.session()?.notice() ?? null;
    return n === null ? null : this.i18n.t(MASK_PANO_NOTICE_KEYS[n]);
  });
  protected readonly nameError = computed(() => {
    const k = nameIssue(this.session()?.name() ?? '');
    return k === null ? null : HIDE_SAVE_BLOCK_KEYS[k];
  });
  protected readonly convertShown = computed(() => {
    const s = this.session();
    return s !== null && s.mode() === 'shape' && s.shape()?.type === 'rect';
  });
  protected readonly deleteShown = computed(() => {
    const s = this.session();
    return s !== null && s.mode() === 'shape' && s.shape()?.type === 'polygon';
  });
  protected readonly deleteReason = computed(() => {
    const s = this.session();
    const shape = s?.shape();
    return deletePointReasonKey(s?.selected() ?? null, shape?.type === 'polygon' ? shape.points.length : 0);
  });
  /** [保存]を押せない理由の文(押せれば null)。 */
  protected readonly saveReason = computed(() => {
    const b = this.session()?.saveBlock() ?? null;
    return b === null ? null : this.i18n.t(MASK_PANO_SAVE_BLOCK_KEYS[b]);
  });

  /** 1 行に並ぶ数(並べる箱の幅から求める。測れないあいだは 4)。 */
  protected readonly shortcutsPerRow = signal(4);
  private readonly shortcutViewport = viewChild<ElementRef<HTMLElement>>('shortcutViewport');
  protected readonly shortcutRowCount = computed(() => Math.ceil(HIDE_MODE_SHORTCUTS.length / this.shortcutsPerRow()));
  protected readonly shortcutColumns = computed(() => Math.min(this.shortcutsPerRow(), HIDE_MODE_SHORTCUTS.length));
  protected readonly shortcutsExpanded = signal(false);
  /** 1 行のときに見せている行。選んでいるモードが変わったら、その行が見えるように送る。 */
  protected readonly shortcutRow = linkedSignal<{ mode: MaskPanoMode | null; perRow: number }, number>({
    source: () => ({ mode: this.session()?.mode() ?? null, perRow: this.shortcutsPerRow() }),
    computation: ({ mode, perRow }, previous) =>
      modeShortcutRowFor(mode === null ? null : HIDE_MODE_SHORTCUTS.indexOf(mode), perRow, previous?.value ?? null, untracked(() => this.shortcutRowCount())),
  });
  #wheelAt = 0;

  /** 並べる箱の幅から 1 行の数を求める(窓の伸縮に追随。スペースクリアの操作パネルと同じ)。箱は @if の中なので、描き直すたびに箱が替わったかを見る。 */
  readonly #observer = typeof ResizeObserver === 'undefined' ? null : new ResizeObserver(() => this.#measureShortcuts());
  #observed: HTMLElement | null = null;

  constructor() {
    inject(DestroyRef).onDestroy(() => this.#observer?.disconnect());
  }

  ngAfterViewChecked(): void {
    const el = this.shortcutViewport()?.nativeElement ?? null;
    if (el === this.#observed) return;
    this.#observed = el;
    this.#observer?.disconnect();
    // observe すると 1 度測りの呼び出しが来る。
    if (el !== null) this.#observer?.observe(el);
  }

  #measureShortcuts(): void {
    const el = this.shortcutViewport()?.nativeElement;
    if (el === undefined) return;
    const navShown = !this.shortcutsExpanded() && this.shortcutRowCount() > 1;
    const panel = this.#host?.nativeElement.getBoundingClientRect().width ?? 0;
    const next = modeShortcutsPerRow(el.clientWidth, navShown, panel > 0 ? panel : null);
    if (next !== this.shortcutsPerRow()) this.shortcutsPerRow.set(next);
  }

  protected onShortcutWheel(event: WheelEvent): void {
    const decision = modeShortcutWheel({ expanded: this.shortcutsExpanded(), deltaY: event.deltaY, row: this.shortcutRow(), rowCount: this.shortcutRowCount(), timeStamp: event.timeStamp, lastAt: this.#wheelAt });
    if (decision.kind === 'ignore') return;
    event.preventDefault();
    if (decision.kind === 'move') {
      this.#wheelAt = decision.at;
      this.shortcutRow.set(decision.row);
    }
  }

  protected moveShortcutRow(delta: number): void {
    const next = this.shortcutRow() + delta;
    if (next >= 0 && next < this.shortcutRowCount()) this.shortcutRow.set(next);
  }

  protected shortcutVisible(index: number): boolean {
    return modeShortcutVisible(index, this.shortcutsPerRow(), this.shortcutRow(), this.shortcutsExpanded());
  }

  /** モードのボタンを押せない理由の鍵(押せれば null)。 */
  protected modeReason(mode: HideOpMode): string | null {
    return maskPanoModeReasonKey(mode, this.session()?.shape() != null);
  }

  /** ショートカット: 押せないモードは捨てる(回転・再配置は MaskPanoMode に無い)。 */
  protected pickMode(mode: HideOpMode): void {
    if (this.modeReason(mode) !== null) return;
    this.session()?.setMode(mode as MaskPanoMode);
  }

  protected convert(): void {
    this.session()?.toPolygon();
  }

  protected deletePoint(): void {
    if (this.deleteReason() !== null) return;
    this.session()?.removeSelected();
  }

  /** 処理の欄の変更(共有の部品は なし を含む型で返すが、方式を 3 つに絞っているので Mask2dPanorama の値になる)。 */
  protected setPanorama(patch: Partial<VolumePanorama>): void {
    this.session()?.setPanorama(patch as Partial<Mask2dPanorama>);
  }

  /** 「そのパノラマへ戻る」: 描く先のパノラマを開き、形の中心を向く。 */
  protected goBack(): void {
    this.session()?.view();
  }

  /** [保存]: 押せない理由があれば捨てる。 */
  protected save(): void {
    if (this.saveReason() !== null) return;
    void this.session()?.save();
  }

  protected value(e: Event): string {
    return (e.target as HTMLInputElement).value;
  }

  /** 押せない理由の要素の ID。 */
  protected reasonId(name: 'deleteSelected' | 'save'): string {
    return `${this.#reasonPrefix}-${name}`;
  }
}
