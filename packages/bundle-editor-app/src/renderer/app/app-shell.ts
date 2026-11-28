// 全体(詳細設計 §4.22・§4.26)。格子・キー・ウィンドウの題と、編集のサービスへ値・地点・表示・ヘルパーの状態の変化を渡す配線。
// 編集のキーは入力欄にフォーカスがあるとき・書き出し中は EditStore へ渡さない。
import { ChangeDetectionStrategy, Component, DestroyRef, computed, effect, inject, signal, untracked } from '@angular/core';
import { EditStore, textEntryFocused, toolFitsMode } from '../services/edit-store.service.ts';
import { ExportSession } from '../services/export-session.service.ts';
import { HitCountService } from '../services/hit-count.service.ts';
import { NavigationService } from '../services/navigation.service.ts';
import { CloudViewService } from '../services/cloud-view.service.ts';
import { OverlayService } from '../services/overlay.service.ts';
import { PreviewService } from '../services/preview.service.ts';
import { CloudPreviewService } from '../services/cloud-preview.service.ts';
import { ExportDialog } from './export-dialog.ts';
import { AppInfoService } from '../services/app-info.service.ts';
import { BRIDGE } from '../app.config.ts';
import { BundleSession } from '../services/bundle-session.service.ts';
import { I18nService } from '../services/i18n.service.ts';
import { ProjectStore } from '../services/project-store.service.ts';
import { DatasetList } from './dataset-list.ts';
import { PanoramaList } from './panorama-list.ts';
import { bottomPaneRatio, dragColumnWidth, fitColumns, readRatio, readWidth, topPaneRatio, trackSplitDrag, writeRatio, writeWidth } from './split-ratio.ts';
import { MapPanel } from './map-panel.ts';
import { PanoThumb } from './pano-thumb.ts';
import { MaskPanel } from './mask-panel.ts';
import { StatusPanel } from './status-panel.ts';
import { TopBar } from './top-bar.ts';
import { Viewport } from './viewport.ts';
import { WarningsDialog } from './warnings-dialog.ts';

/** 境目の太さと、中央の列のビュー・地図それぞれに残す最小の高さ(px)。 */
const SPLITTER_PX = 6;
const MIN_PANE_PX = 120;
const MAP_RATIO_KEY = 'bundle-editor.mapRatio';
const MAP_RATIO_DEFAULT = 0.3;
/** 左の列の上の枠(データセット)の比率の既定と、上下の枠それぞれに残す最小の高さ(px)。詳細設計 §2.20・§4.47。 */
const MIN_LIST_PX = 80;
const LIST_RATIO_KEY = 'bundle-editor.listRatio';
const LIST_RATIO_DEFAULT = 0.35;
/** 左の列の下の枠(パノラマの全周)の比率の既定と、下の枠に残す最小の高さ(px)。上側は一覧 2 つと境目が入る高さを残す。機能設計 §2.6.1。 */
const THUMB_RATIO_KEY = 'bundle-editor.thumbRatio';
const THUMB_RATIO_DEFAULT = 0.22;
const MIN_THUMB_PX = 100;
const MIN_UPPER_PX = 2 * MIN_LIST_PX + SPLITTER_PX;
/** 左右の列の幅(px)。最小は、左が一覧の行(番号と名前)、右がマスクの属性の入力欄が崩れない幅。機能設計 §2.6.1。 */
const LEFT_WIDTH_KEY = 'bundle-editor.leftWidth';
const RIGHT_WIDTH_KEY = 'bundle-editor.rightWidth';
const LEFT_WIDTH_DEFAULT = 260;
const RIGHT_WIDTH_DEFAULT = 360;
const COLUMN_LIMITS = { minLeft: 200, minRight: 300, minCenter: 320, splitters: 2 * SPLITTER_PX };

@Component({
  selector: 'be-app-shell',
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [TopBar, DatasetList, PanoramaList, PanoThumb, Viewport, MaskPanel, MapPanel, StatusPanel, WarningsDialog, ExportDialog],
  host: { '(window:keydown)': 'onKey($event)', '(window:resize)': 'onResize()', '[class.orbit-open]': 'cloudView.orbitRow() !== null', '[style.grid-template-columns]': 'columns()' },
  template: `
    <be-top-bar class="top" />
    <div class="left" #left [style.grid-template-rows]="thumbRows()">
      <div class="upper" #upper [style.grid-template-rows]="leftRows()">
        <be-dataset-list #datasets class="datasets" />
        <div class="splitter" data-testid="left-splitter" (pointerdown)="startListSplit($event, upper)"></div>
        <be-panorama-list class="panos" [dataset]="datasets.chosen()" />
      </div>
      <div class="splitter" data-testid="thumb-splitter" (pointerdown)="startThumbSplit($event, left)"></div>
      <be-pano-thumb class="thumb" />
    </div>
    <div class="splitter-v left-edge" data-testid="left-width-splitter" (pointerdown)="startColumnDrag($event, 'left')"></div>
    <div class="center" #center [style.grid-template-rows]="centerRows()">
      <be-viewport class="view" />
      <div class="splitter" data-testid="center-splitter" (pointerdown)="startSplit($event, center)"></div>
      <be-map-panel class="map" />
    </div>
    <div class="splitter-v right-edge" data-testid="right-width-splitter" (pointerdown)="startColumnDrag($event, 'right')"></div>
    <div class="side">
      <be-mask-panel class="mask" />
      <be-status-panel class="status" (showWarnings)="warningsOpen.set(true)" />
    </div>
    @if (warningsOpen()) {
      <be-warnings-dialog (closed)="warningsOpen.set(false)" />
    }
    @if (exporter.dialogOpen()) {
      <be-export-dialog />
    }
    @if (cloudView.orbitRow() !== null) {
      <!-- 回り込みの行の封じ込め(詳細設計 §4.33): 画面全体を透明な覆いで受け止め、ビュー以外の領域を暗くする。行はこの覆いより上の重なり。 -->
      <div class="orbit-cover" data-testid="orbit-cover" (pointerdown)="$event.preventDefault()" (wheel)="$event.preventDefault()" (contextmenu)="$event.preventDefault()"></div>
    }
  `,
  styles: `
    /* 左の列・中央の列・右の列は上のバーの下から下端まで。中央は 3D のビューと 2D 地図を、左はデータセットとパノラマの一覧を縦に並べ、境目のドラッグで比率を変える(機能設計 §2.6・§2.8)。 */
    :host { display: grid; height: 100vh; grid-template-rows: auto minmax(0, 1fr);
      grid-template-areas: 'top left-edge center right-edge side' 'list left-edge center right-edge side'; }
    .top { grid-area: top; }
    .left { grid-area: list; min-height: 0; min-width: 0; display: grid; grid-template-columns: minmax(0, 1fr); background: var(--panel); }
    .upper { min-height: 0; min-width: 0; display: grid; grid-template-columns: minmax(0, 1fr); }
    .datasets, .panos, .thumb { min-height: 0; min-width: 0; }
    .center { grid-area: center; min-height: 0; min-width: 0; display: grid; grid-template-columns: minmax(0, 1fr); }
    .view, .map { min-height: 0; min-width: 0; }
    .splitter { cursor: row-resize; background: var(--line); }
    .splitter:hover { background: var(--accent); }
    .splitter-v { cursor: col-resize; background: var(--line); touch-action: none; }
    .splitter-v:hover { background: var(--accent); }
    .left-edge { grid-area: left-edge; }
    .right-edge { grid-area: right-edge; }
    .side { grid-area: side; min-height: 0; display: flex; flex-direction: column; background: var(--panel); }
    .mask { flex: 1 1 auto; min-height: 0; }
    .status { flex: 0 0 auto; max-height: 40%; min-height: 0; }
    .orbit-cover { position: fixed; inset: 0; z-index: 50; background: transparent; }
    :host(.orbit-open) .top, :host(.orbit-open) .left, :host(.orbit-open) .side, :host(.orbit-open) .map { filter: brightness(0.55); }
  `,
})
export class AppShell {
  readonly #session = inject(BundleSession);
  readonly #project = inject(ProjectStore);
  readonly #i18n = inject(I18nService);
  readonly #edit = inject(EditStore);
  readonly #nav = inject(NavigationService);
  readonly #overlay = inject(OverlayService);
  readonly #hits = inject(HitCountService);
  readonly #preview = inject(PreviewService);
  readonly #cloudPreview = inject(CloudPreviewService);
  protected readonly exporter = inject(ExportSession);
  protected readonly cloudView = inject(CloudViewService);
  protected readonly warningsOpen = signal(false);
  /** 中央の列で 2D 地図が占める比率(境目のドラッグで変え、localStorage に覚える)。 */
  protected readonly mapRatio = signal(readRatio(MAP_RATIO_KEY, MAP_RATIO_DEFAULT));
  protected readonly centerRows = computed(() => {
    const r = this.mapRatio();
    return `minmax(${MIN_PANE_PX}px, ${1 - r}fr) ${SPLITTER_PX}px minmax(${MIN_PANE_PX}px, ${r}fr)`;
  });

  /** 境目のドラッグ。ビューと地図はそれぞれ MIN_PANE_PX 以上を残す。 */
  protected startSplit(e: PointerEvent, center: HTMLElement): void {
    if (e.button !== 0) return;
    e.preventDefault();
    const target = e.target as HTMLElement;
    target.setPointerCapture(e.pointerId);
    // 押した位置と境目の上端のずれを保ち、境目を動かした量だけ動かす(つかんだ所で跳ねない)。
    const grab = e.clientY - target.getBoundingClientRect().top;
    const move = (ev: PointerEvent): void => {
      const rect = center.getBoundingClientRect();
      const usable = rect.height - SPLITTER_PX;
      if (usable <= 2 * MIN_PANE_PX) return;
      const mapPx = Math.min(Math.max(rect.bottom - (ev.clientY - grab) - SPLITTER_PX, MIN_PANE_PX), usable - MIN_PANE_PX);
      this.mapRatio.set(mapPx / usable);
    };
    const up = (): void => {
      target.removeEventListener('pointermove', move);
      target.removeEventListener('pointerup', up);
      target.removeEventListener('pointercancel', up);
      writeRatio(MAP_RATIO_KEY, this.mapRatio());
    };
    target.addEventListener('pointermove', move);
    target.addEventListener('pointerup', up);
    target.addEventListener('pointercancel', up);
  }

  /** 左の列で上の枠(データセットの一覧)が占める比率(境目のドラッグで変え、localStorage に覚える)。 */
  protected readonly listRatio = signal(readRatio(LIST_RATIO_KEY, LIST_RATIO_DEFAULT));
  protected readonly leftRows = computed(() => {
    const r = this.listRatio();
    return `minmax(${MIN_LIST_PX}px, ${r}fr) ${SPLITTER_PX}px minmax(${MIN_LIST_PX}px, ${1 - r}fr)`;
  });

  /** 左の列の境目のドラッグ。上下の枠はそれぞれ MIN_LIST_PX 以上を残す(中央の列の境目と同じ作り)。 */
  protected startListSplit(e: PointerEvent, left: HTMLElement): void {
    if (e.button !== 0) return;
    e.preventDefault();
    const target = e.target as HTMLElement;
    target.setPointerCapture(e.pointerId);
    const grab = e.clientY - target.getBoundingClientRect().top;
    const move = (ev: PointerEvent): void => {
      const rect = left.getBoundingClientRect();
      const r = topPaneRatio(ev.clientY, rect.top, rect.height, SPLITTER_PX, MIN_LIST_PX, grab);
      if (r !== null) this.listRatio.set(r);
    };
    const up = (): void => {
      target.removeEventListener('pointermove', move);
      target.removeEventListener('pointerup', up);
      target.removeEventListener('pointercancel', up);
      writeRatio(LIST_RATIO_KEY, this.listRatio());
    };
    target.addEventListener('pointermove', move);
    target.addEventListener('pointerup', up);
    target.addEventListener('pointercancel', up);
  }

  /** 左の列で下の枠(パノラマの全周)が占める比率。 */
  protected readonly thumbRatio = signal(readRatio(THUMB_RATIO_KEY, THUMB_RATIO_DEFAULT));
  protected readonly thumbRows = computed(() => {
    const r = this.thumbRatio();
    return `minmax(${MIN_UPPER_PX}px, ${1 - r}fr) ${SPLITTER_PX}px minmax(${MIN_THUMB_PX}px, ${r}fr)`;
  });

  /** 一覧と全周の境目のドラッグ。 */
  protected startThumbSplit(e: PointerEvent, left: HTMLElement): void {
    const grab = e.clientY - (e.target as HTMLElement).getBoundingClientRect().top;
    trackSplitDrag(
      e,
      (ev) => {
        const rect = left.getBoundingClientRect();
        const r = bottomPaneRatio(ev.clientY, rect.top, rect.height, SPLITTER_PX, MIN_UPPER_PX, MIN_THUMB_PX, grab);
        if (r !== null) this.thumbRatio.set(r);
      },
      () => writeRatio(THUMB_RATIO_KEY, this.thumbRatio()),
    );
  }

  /** ウィンドウの幅(縮めたら列の幅を収め直す)。 */
  protected readonly windowWidth = signal(innerWidth);
  protected onResize(): void {
    this.windowWidth.set(innerWidth);
  }

  /** 左右の列の幅(ドラッグで変え、localStorage に覚える)。 */
  protected readonly leftWidth = signal(readWidth(LEFT_WIDTH_KEY, LEFT_WIDTH_DEFAULT));
  protected readonly rightWidth = signal(readWidth(RIGHT_WIDTH_KEY, RIGHT_WIDTH_DEFAULT));
  readonly #fitted = computed(() => fitColumns(this.windowWidth(), this.leftWidth(), this.rightWidth(), COLUMN_LIMITS));
  protected readonly columns = computed(() => {
    const { left, right } = this.#fitted();
    return `${left}px ${SPLITTER_PX}px minmax(0, 1fr) ${SPLITTER_PX}px ${right}px`;
  });

  /** 左右の列の境目のドラッグ。もう一方の列はそのまま、中央の列に最小の幅を残す。 */
  protected startColumnDrag(e: PointerEvent, side: 'left' | 'right'): void {
    const start = this.#fitted();
    const startWidth = start[side];
    const other = side === 'left' ? start.right : start.left;
    const min = side === 'left' ? COLUMN_LIMITS.minLeft : COLUMN_LIMITS.minRight;
    const target = side === 'left' ? this.leftWidth : this.rightWidth;
    const startX = e.clientX;
    trackSplitDrag(
      e,
      (ev) => {
        const moved = side === 'left' ? ev.clientX - startX : startX - ev.clientX;
        target.set(dragColumnWidth(startWidth + moved, min, this.windowWidth(), other, COLUMN_LIMITS));
      },
      () => writeWidth(side === 'left' ? LEFT_WIDTH_KEY : RIGHT_WIDTH_KEY, target()),
    );
  }

  constructor() {
    const bridge = inject(BRIDGE);
    const off = bridge.onSaveBeforeClose(() => {
      // 閉じる前の保存の確かめの前に、置いている途中・ドラッグ中のものを捨てる(詳細設計 §5.21)。
      this.#edit.cancelPending();
      return this.#project.save();
    });
    inject(DestroyRef).onDestroy(off);
    void this.exporter.loadNodeStatus();
    void inject(AppInfoService).load();
    // 値の変化: 重ね表示は形・高さ・処理の変化で、数え上げは新しい鍵で、プレビューはマスクとその処理の変化で求め直す。
    effect(() => {
      this.#edit.value();
      untracked(() => {
        this.#overlay.valueChanged();
        this.#hits.valueChanged();
        this.#preview.refresh();
        this.#cloudPreview.refresh();
      });
    });
    // 地点と表示: パノラマ表示で最下段を出した後に重ね表示を求め、ほかでは捨てる。プレビューは今の地点で作り直す。
    effect(() => {
      const key = this.#nav.current();
      const pano = this.#nav.mode() === 'pano' && !this.#nav.moving() && key !== null ? key : null;
      untracked(() => {
        if (pano === null) this.#overlay.leave();
        else this.#overlay.panoShown(pano);
        this.#preview.setPano(pano);
      });
    });
    // 左の列の全周は表示によらず今の地点を出す(点群表示でもプレビューを求める。移動中は求めない)。
    effect(() => {
      const selected = this.#nav.moving() ? null : this.#nav.current();
      untracked(() => this.#preview.setSelected(selected));
    });
    // 置く道具を選んだまま表示を切り替えると、道具は「選ぶ」へ戻る(機能設計 §2.17)。戻すのは切り替え後の表示に無い道具だけで、
    // 「+ ボリューム」「+ 2D マスク」が切り替えと一緒に選んだ道具は残す(この effect は setTool の後に走るため)。
    effect(() => {
      const mode = this.#nav.mode();
      untracked(() => {
        if (!toolFitsMode(this.#edit.tool(), mode)) this.#edit.setTool('select');
      });
    });
    effect(() => {
      const on = this.#edit.preview();
      untracked(() => this.#preview.setEnabled(on));
    });
    // プレビューの既定は ON。Node が使えず押せないときは OFF へ落とす(マスクが輪郭だけのまま戻せなくなるため)。
    effect(() => {
      if (this.#edit.preview() && this.exporter.node()?.ok === false) untracked(() => this.#edit.preview.set(false));
    });
    effect(() => {
      if (this.#session.summary() === null) {
        untracked(() => {
          this.#overlay.leave();
          this.#preview.reset();
          this.#hits.reset();
        });
      }
    });
    // 点群のプレビューは bundle ごと(開く・開き直す・閉じるで OFF にして塗り方の控えを捨てる。詳細設計 §5.43)。
    effect(() => {
      this.#session.summary();
      untracked(() => this.#cloudPreview.reset());
    });
    // ヘルパーの状態(後半で読み取りプロセスの知らせにつなぐ。今は ExportSession の値)。
    effect(() => {
      const state = this.exporter.serviceState();
      untracked(() => {
        this.#overlay.setServiceState(state);
        this.#hits.setServiceState(state);
        this.#preview.setServiceState(state);
        this.#cloudPreview.setServiceState(state);
      });
    });
    effect(() => {
      const summary = this.#session.summary();
      document.title =
        summary === null
          ? this.#i18n.t('app.title')
          : this.#i18n.t('app.titleWithBundle', { dirty: this.#project.dirty() ? '*' : '', fileName: summary.bundle.fileName });
    });
  }

  protected onKey(event: KeyboardEvent): void {
    const typing = textEntryFocused(event.target as HTMLInputElement | null);
    if (!typing && !this.#edit.readOnly() && !this.exporter.dialogOpen() && this.#session.summary() !== null && this.#edit.handleKey(event)) {
      event.preventDefault();
      return;
    }
    if (this.#edit.readOnly()) return;
    if (!(event.ctrlKey || event.metaKey)) return;
    const k = event.key.toLowerCase();
    if (k === 'o') {
      event.preventDefault();
      this.#edit.cancelPending();
      void this.#session.openBundle();
    } else if (k === 's' && this.#session.summary() !== null) {
      event.preventDefault();
      void (event.shiftKey ? this.#project.saveAs() : this.#project.save());
    }
  }
}
