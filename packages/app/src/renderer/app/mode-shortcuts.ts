// 操作モードのショートカットの欄(詳細設計 §14.14.7)。3D モデルの操作パネル(model3d-ops-panel.ts)・スペースクリアの操作パネル(hide-volume-ops-panel.ts)・
// パノラマの 2D マスクの操作パネル(mask-pano-ops.ts)が同じ作りで持っていた、ボタンの格子・右の ▲▼・下端の「すべて表示」・ホイールの送り・区切り線を 1 つの部品にした。
// 並べ方の算出は mode-shortcut-layout.ts、並べる箱の測り(ResizeObserver)・見せる行・ホイールの間隔はこの部品が持つ。どのモードを出し、どれを押せるか・押した後は使う側が決める。
// 宿の縦並び(.menu-root の flex の列)の中にそのまま並ぶよう、宿の要素は display: contents にする。見た目の値は 3 つの操作パネルが持っていた値のまま。
import { ChangeDetectionStrategy, Component, DestroyRef, ElementRef, computed, inject, input, linkedSignal, output, signal, untracked, viewChild, type AfterViewInit, type WritableSignal } from '@angular/core';
import { I18nService } from '../services/i18n.service.ts';
import { FitTextDirective } from './model3d/fit-text.ts';
import { MODE_SHORTCUT_ROW_STEP, modeShortcutRowFor, modeShortcutVisible, modeShortcutWheel, modeShortcutsPerRow } from './model3d/mode-shortcut-layout.ts';
import { Model3dIcon } from './model3d/model3d-icon.ts';
import type { M3dIconName } from './model3d/model3d-ui.ts';
import { SvTooltip } from './tooltip.ts';

/** ショートカットの 1 つ。 */
export interface ModeShortcutItem {
  /** モード(data-testid の後ろと、pick で返す値)。 */
  readonly id: string;
  readonly icon: M3dIconName;
  /** 文言の鍵。 */
  readonly labelKey: string;
  /** 押せない(aria-disabled で描き、押下は pick を出さない)。 */
  readonly disabled: boolean;
  /** ボタンのツールチップ(押せない理由など。無ければ null)。 */
  readonly tip: string | null;
}

/** 見せる行を決めた源(選んでいるモードの位置・数・1 行の数)。 */
interface RowSource {
  readonly index: number;
  readonly count: number;
  readonly perRow: number;
}

/**
 * 欄の覚え(宿が持つ)。宿の @if で部品が作り直されても(3D モデルのロックと解除など)、すべて表示・1 行の数・見せる行を前のまま残す。
 * すべて表示と 1 行の数は部品がじかに読み書きし、見せる行は部品が破棄のときに源と一緒に書き、作り直したときに源が同じならその行から始める。
 */
export class ModeShortcutsMemory {
  readonly expanded = signal(false);
  readonly perRow = signal(4);
  /** 破棄のときの見せる行と、その源(まだ無ければ null)。 */
  row: { readonly value: number; readonly source: RowSource } | null = null;
}

/** 欄の見た目(3 つの操作パネルが持っていた値のまま。ボタンの .reloc-btn・.icon-btn は宿の同じ名前の値と同じ)。 */
export const MODE_SHORTCUTS_CSS = `
    :host { display: contents; }
    .mode-shortcuts, .mode-shortcut-expand, .mode-shortcut-divider { flex: none; }
    .icon-btn { flex: none; display: flex; align-items: center; justify-content: center; width: 24px; height: 22px; padding: 0; border: 1px solid var(--border); border-radius: 4px; background: var(--surface); color: var(--muted); cursor: pointer; transition: transform 0.05s ease, background-color 0.1s ease, border-color 0.1s ease, color 0.1s ease; }
    .icon-btn:hover:not([aria-disabled='true']) { border-color: var(--accent); color: var(--accent); }
    .icon-btn:active:not([aria-disabled='true']) { transform: scale(0.9); }
    .icon-btn[aria-disabled='true'] { opacity: 0.4; cursor: default; }
    .icon-btn sv-m3d-icon { width: 14px; height: 14px; }
    /* 既定は 1 行ぶんの高さで切り、格子を送って見せる行を替える */
    .mode-shortcuts { display: flex; gap: 4px; }
    .mode-shortcut-viewport { flex: 1; min-width: 0; height: 44px; overflow: hidden; }
    .mode-shortcuts.expanded .mode-shortcut-viewport { height: auto; }
    .mode-shortcut-grid { display: grid; grid-template-columns: repeat(4, minmax(0, 1fr)); grid-auto-rows: 44px; gap: 4px; transition: transform 0.15s ease; }
    .mode-shortcut-nav { flex: none; display: flex; flex-direction: column; justify-content: space-between; height: 44px; }
    .mode-shortcut-nav .icon-btn { width: 20px; height: 20px; }
    .mode-shortcut-expand { align-self: stretch; padding: 0; font-size: 12px; color: var(--muted); background: transparent; border: none; cursor: pointer; }
    .mode-shortcut-expand:hover { color: var(--accent); }
    .reloc-btn { flex: 1; min-width: 0; display: flex; flex-direction: column; align-items: center; gap: 2px; padding: 4px 1px 3px; border: 1px solid var(--border); border-radius: 4px; background: var(--surface); color: var(--app-fg); cursor: pointer; transition: transform 0.05s ease, border-color 0.1s ease; }
    .reloc-btn:hover:not(.active):not([aria-disabled='true']) { border-color: var(--accent); }
    .reloc-btn:active:not([aria-disabled='true']) { transform: scale(0.96); }
    .reloc-btn.active { border-color: var(--accent); background: color-mix(in srgb, var(--accent) 18%, var(--surface)); }
    .reloc-btn .reloc-icon { width: 18px; height: 18px; }
    .reloc-btn span { max-width: 100%; white-space: pre-line; overflow-wrap: anywhere; text-align: center; line-height: 1.15; font-size: 10px; color: var(--muted); }
    .reloc-btn.active span { color: var(--app-fg); }
    /* ショートカットの文字は 1 行に収める(収まらなければ svFitText が小さくする) */
    .reloc-btn .mode-shortcut-label { width: 100%; white-space: nowrap; overflow: hidden; }
    .mode-shortcut-divider { width: 100%; margin: 0; border: none; border-top: 1px solid var(--border); }
    .mode-shortcut[aria-disabled='true'] { opacity: 0.4; cursor: default; }
    .icon-btn:focus-visible, .reloc-btn:focus-visible, .mode-shortcut-expand:focus-visible { box-shadow: inset 0 0 0 2px var(--accent); outline: none; }
`;

@Component({
  selector: 'sv-mode-shortcuts',
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [Model3dIcon, FitTextDirective, SvTooltip],
  template: `
    <!-- 操作モードのショートカット(MM .mode-shortcuts)。既定は 1 行(4 つ)だけを見せ、右の ▲▼ とホイールで 1 行ずつ送る。下端の切替で全部の行を見せる高さにできる。
         「選べない理由」は包む要素のツールチップ(viewportTip。3D モデルは title の viewportTitle)、ボタンごとの理由はボタンのツールチップ(tip) -->
    <div class="mode-shortcuts" [class.expanded]="expanded()">
      <div #shortcutViewport class="mode-shortcut-viewport" [svTooltip]="viewportTip()" [attr.title]="viewportTitle()" (wheel)="onWheel($event)">
        <div class="mode-shortcut-grid" [style.grid-template-columns]="'repeat(' + columns() + ', minmax(0, 1fr))'" [style.transform]="expanded() ? null : 'translateY(' + -row() * ROW_STEP + 'px)'">
          @for (m of items(); track m.id) {
            <button type="button" class="reloc-btn mode-shortcut" [class.active]="active() === m.id" [attr.aria-pressed]="active() === m.id" [attr.aria-disabled]="m.disabled || null" [svTooltip]="m.tip" [attr.tabindex]="visible($index) ? null : -1" [attr.data-testid]="testIdPrefix() + '-' + m.id" (click)="choose(m)">
              <sv-m3d-icon class="reloc-icon" [name]="m.icon" />
              <span class="mode-shortcut-label" svFitText>{{ i18n.t(m.labelKey) }}</span>
            </button>
          }
        </div>
      </div>
      @if (!expanded() && rowCount() > 1) {
        <div class="mode-shortcut-nav">
          <button type="button" class="icon-btn" [attr.data-testid]="testIdPrefix() + '-prev'" [attr.aria-label]="i18n.t('model3d.ops.shortcutPrev')" [attr.aria-disabled]="row() === 0 || null" (click)="moveRow(-1)"><sv-m3d-icon name="shortcutPrev" /></button>
          <button type="button" class="icon-btn" [attr.data-testid]="testIdPrefix() + '-next'" [attr.aria-label]="i18n.t('model3d.ops.shortcutNext')" [attr.aria-disabled]="row() >= rowCount() - 1 || null" (click)="moveRow(1)"><sv-m3d-icon name="shortcutNext" /></button>
        </div>
      }
    </div>
    @if (rowCount() > 1) {
      <button type="button" class="mode-shortcut-expand" [attr.data-testid]="testIdPrefix() + '-expand'" [attr.aria-expanded]="expanded()" (click)="expanded.set(!expanded())">{{ i18n.t(expanded() ? 'model3d.ops.shortcutCollapse' : 'model3d.ops.shortcutExpand') }}</button>
    }
    <hr class="mode-shortcut-divider" />
  `,
  styles: MODE_SHORTCUTS_CSS,
})
export class ModeShortcuts implements AfterViewInit {
  protected readonly i18n = inject(I18nService);
  protected readonly ROW_STEP = MODE_SHORTCUT_ROW_STEP;

  /** 出すショートカット(並びのまま)。 */
  readonly items = input.required<readonly ModeShortcutItem[]>();
  /** 選んでいるモード(無ければ null)。 */
  readonly active = input<string | null>(null);
  /** data-testid の頭(ボタンは `<頭>-<id>`、▲▼ は `<頭>-prev`・`<頭>-next`、すべて表示は `<頭>-expand`)。 */
  readonly testIdPrefix = input.required<string>();
  /** 包む要素のツールチップ(svTooltip。無ければ null)。 */
  readonly viewportTip = input<string | null>(null);
  /** 包む要素の title(3D モデルの操作パネルが使う。無ければ null)。 */
  readonly viewportTitle = input<string | null>(null);
  /** 宿の外形(1 行の数の基準の幅を測る。測れなければ null)。 */
  readonly panel = input<HTMLElement | null>(null);
  /** 宿が持つ欄の覚え(無ければ部品が自分で持ち、作り直すと既定へ戻る)。 */
  readonly memory = input<ModeShortcutsMemory | null>(null);
  /** 押せるショートカットを押した(押せないものは出さない)。 */
  readonly pick = output<string>();

  readonly #ownMemory = new ModeShortcutsMemory();
  #mem(): ModeShortcutsMemory {
    return this.memory() ?? this.#ownMemory;
  }
  /** 1 行に並ぶ数(並べる箱の幅から求める。測れないあいだは 4。覚えに置く)。 */
  get perRow(): WritableSignal<number> {
    return this.#mem().perRow;
  }
  readonly rowCount = computed(() => Math.ceil(this.items().length / this.perRow()));
  /** 格子の列の数: 1 行の数とショートカットの数の小さいほう(1 行に全部が入る幅でも空の列を作らない)。 */
  readonly columns = computed(() => Math.min(this.perRow(), Math.max(1, this.items().length)));
  /** 全部の行を見せるか(既定は 1 行。覚えに置く)。 */
  get expanded(): WritableSignal<boolean> {
    return this.#mem().expanded;
  }
  /** 見せる行の源: 選んでいるモードの位置・数・1 行の数(どれかが替わったときだけ見せる行を決め直す。ボタンの押せる・押せないの替わりでは送らない)。 */
  readonly #rowSource = computed(
    () => ({ index: this.items().findIndex((m) => m.id === this.active()), count: this.items().length, perRow: this.perRow() }),
    { equal: (a, b) => a.index === b.index && a.count === b.count && a.perRow === b.perRow },
  );
  /** 1 行のときに見せている行。選んでいるモードが変わったら、その行が見えるように送る。作り直した直後は、覚えの源が今と同じなら覚えの行から始める。 */
  readonly row = linkedSignal<RowSource, number>({
    source: this.#rowSource,
    computation: (source, previous) => {
      const saved = previous === undefined ? untracked(() => this.#mem().row) : null;
      if (saved !== null && saved.source.index === source.index && saved.source.count === source.count && saved.source.perRow === source.perRow) return saved.value;
      return modeShortcutRowFor(source.index, source.perRow, previous?.value ?? saved?.value ?? null, untracked(() => this.rowCount()));
    },
  });
  #wheelAt = 0;
  private readonly viewport = viewChild<ElementRef<HTMLElement>>('shortcutViewport');

  /** 並べる箱の幅から 1 行の数を求める(窓の伸縮に追随)。箱は @if の外なので、描いた後に 1 度 observe すればよい(observe すると 1 度測りの呼び出しが来る)。 */
  readonly #observer = typeof ResizeObserver === 'undefined' ? null : new ResizeObserver(() => this.#measure());

  constructor() {
    inject(DestroyRef).onDestroy(() => {
      this.#observer?.disconnect();
      // 見せる行を源と一緒に覚えへ書く(作り直したときに同じ源ならそこから始める)。
      untracked(() => (this.#mem().row = { value: this.row(), source: this.#rowSource() }));
    });
  }

  ngAfterViewInit(): void {
    const el = this.viewport()?.nativeElement;
    if (el !== undefined) this.#observer?.observe(el);
  }

  #measure(): void {
    const el = this.viewport()?.nativeElement;
    if (el === undefined) return;
    const navShown = !this.expanded() && this.rowCount() > 1;
    const panel = this.panel()?.getBoundingClientRect().width ?? 0;
    const next = modeShortcutsPerRow(el.clientWidth, navShown, panel > 0 ? panel : null);
    if (next !== this.perRow()) this.perRow.set(next);
  }

  /** 1 行表示のときのマウスホイール: 送れる向きのときだけ既定のスクロールを止めて 1 行送る。 */
  onWheel(event: WheelEvent): void {
    const decision = modeShortcutWheel({ expanded: this.expanded(), deltaY: event.deltaY, row: this.row(), rowCount: this.rowCount(), timeStamp: event.timeStamp, lastAt: this.#wheelAt });
    if (decision.kind === 'ignore') return;
    event.preventDefault();
    if (decision.kind === 'move') {
      this.#wheelAt = decision.at;
      this.row.set(decision.row);
    }
  }

  /** ▲▼: 1 行送る(端より先へは送らない)。 */
  moveRow(delta: number): void {
    const next = this.row() + delta;
    if (next >= 0 && next < this.rowCount()) this.row.set(next);
  }

  /** その位置のボタンが見えるか(見えないボタンはタブで止まらない)。 */
  visible(index: number): boolean {
    return modeShortcutVisible(index, this.perRow(), this.row(), this.expanded());
  }

  /** ショートカットの押下: 押せないものは捨てる。 */
  choose(item: ModeShortcutItem): void {
    if (!item.disabled) this.pick.emit(item.id);
  }
}
