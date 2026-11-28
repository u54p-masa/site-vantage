// 道具の列と知らせの行(機能設計 §2.17・§2.19・§2.21・§2.21.1・§2.21.2)。表示ごとの道具と、点の強調・ぼかしのプレビューの切り替え(作っている間は右に回る印。詳細設計 §4.22)、
// パノラマ表示ではその右にぼかしの設定(PanoBlurSettings。詳細設計 §4.41)、点群表示では点群のプレビューの切り替えと選択中のボリュームの点群への処理
// (CloudProcessSettings。詳細設計 §4.54)。
import { afterNextRender, ChangeDetectionStrategy, Component, computed, DestroyRef, ElementRef, inject, signal } from '@angular/core';
import { EditStore, type EditTool } from '../services/edit-store.service.ts';
import { ExportSession, nodeShortText } from '../services/export-session.service.ts';
import { I18nService } from '../services/i18n.service.ts';
import { NavigationService } from '../services/navigation.service.ts';
import { BarIcon, type BarIconName } from './bar-icon.ts';
import { PreviewService } from '../services/preview.service.ts';
import { CloudPreviewService } from '../services/cloud-preview.service.ts';
import { CloudProcessSettings } from './cloud-process-settings.ts';
import { PanoBlurSettings } from './pano-blur-settings.ts';

/** 道具のアイコン。 */
const TOOL_ICON: Partial<Record<EditTool, BarIconName>> = {
  select: 'select',
  volumeRect: 'volumeRect',
  volumeVertical: 'volumeVertical',
  volumeFree: 'volumeFree',
  maskRect: 'maskRect',
  maskPolygon: 'maskPolygon',
};

/** 表示ごとの道具の列。hint はツールチップの辞書のキー(機能設計 §2.30.1)。 */
const TOOLS: Record<'pano' | 'cloud', readonly { readonly tool: EditTool; readonly key: string; readonly hint?: string }[]> = {
  cloud: [
    { tool: 'select', key: 'edit.toolSelect' },
    { tool: 'volumeRect', key: 'edit.toolVolumeRect', hint: 'edit.toolVolumeRectHint' },
    { tool: 'volumeVertical', key: 'edit.toolVolumeVertical', hint: 'edit.toolVolumeVerticalHint' },
    { tool: 'volumeFree', key: 'edit.toolVolumeFree', hint: 'edit.toolVolumeFreeHint' },
  ],
  pano: [
    { tool: 'select', key: 'edit.toolSelect' },
    { tool: 'maskRect', key: 'edit.toolMaskRect' },
    { tool: 'maskPolygon', key: 'edit.toolMaskPolygon' },
  ],
};

const NOTICE_KEYS = {
  selfIntersect: 'edit.rejectSelfIntersect',
  pole: 'edit.rejectPole',
  limit: 'edit.rejectLimit',
  noPoint: 'edit.rejectNoPoint',
  lonSpan: 'edit.rejectLonSpan',
  verticalStacked: 'edit.rejectVerticalStacked',
  verticalFlat: 'edit.rejectVerticalFlat',
  freeCollinear: 'edit.rejectFreeCollinear',
  freeSmall: 'edit.rejectFreeSmall',
} as const;

@Component({
  selector: 'be-edit-toolbar',
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [PanoBlurSettings, CloudProcessSettings, BarIcon],
  host: { '[style.max-width.px]': 'layout()?.maxWidth ?? null', '[style.bottom.px]': 'layout()?.bottom ?? null' },
  template: `
    @if (notice(); as n) {
      <div class="notice" data-testid="edit-notice">{{ n }}</div>
    }
    <div class="bar">
      @for (t of tools(); track t.tool) {
        <button [attr.data-testid]="'tool-' + t.tool" [attr.title]="i18n.t(t.hint ?? t.key)" [attr.aria-label]="i18n.t(t.key)" [class.active]="edit.tool() === t.tool" [disabled]="edit.readOnly() && t.tool !== 'select'" (click)="edit.setTool(t.tool)">
          <be-bar-icon [name]="iconOf(t.tool)" />
        </button>
      }
      <span class="sep"></span>
      @if (nav.mode() === 'cloud') {
        <button type="button" data-testid="toggle-highlight" [class.active]="edit.highlight()" [attr.aria-pressed]="edit.highlight()" (click)="edit.highlight.set(!edit.highlight())">{{ i18n.t('edit.highlight') }}</button>
        <span class="sep"></span>
        <button type="button" data-testid="toggle-cloud-preview" [title]="previewDisabled() ? previewHint() : ''" [disabled]="previewDisabled()" [class.active]="cloudPreview.enabled()" [attr.aria-pressed]="cloudPreview.enabled()" (click)="cloudPreview.setEnabled(!cloudPreview.enabled())">{{ i18n.t('edit.cloudPreview') }}</button>
        @if (cloudPreview.busy()) {
          <span class="spin" data-testid="cloud-preview-busy-spin" aria-hidden="true"></span>
        }
        <span class="sep"></span>
        <be-cloud-process-settings />
      } @else {
        <button type="button" data-testid="toggle-preview" [title]="previewDisabled() ? previewHint() : ''" [disabled]="previewDisabled()" [class.active]="edit.preview()" [attr.aria-pressed]="edit.preview()" (click)="edit.preview.set(!edit.preview())">{{ i18n.t('edit.preview') }}</button>
        @if (preview.busy()) {
          <span class="spin" data-testid="preview-busy-spin" aria-hidden="true"></span>
        }
        <span class="sep"></span>
        <be-pano-blur-settings />
      }
    </div>
  `,
  styles: `
    :host { position: absolute; left: 8px; bottom: 8px; display: flex; flex-direction: column; gap: 4px; align-items: flex-start; }
    .bar { display: flex; flex-wrap: wrap; gap: 4px; align-items: center; padding: 4px 6px; background: rgba(30, 31, 34, 0.85); border-radius: 4px; }
    .bar button.active { background: var(--accent); color: #fff; }
    .bar button, label { white-space: nowrap; }
    .sep { width: 8px; }
    .notice { padding: 3px 8px; background: rgba(60, 30, 30, 0.9); color: var(--warn); border-radius: 3px; }
    label { display: flex; gap: 4px; align-items: center; }
    .spin { width: 10px; height: 10px; border: 2px solid var(--accent); border-right-color: transparent; border-radius: 50%; animation: be-spin 0.8s linear infinite; }
    @keyframes be-spin { to { transform: rotate(360deg); } }
    @media (prefers-reduced-motion: reduce) { .spin { animation: none; } }
  `,
})
export class EditToolbar {
  protected readonly i18n = inject(I18nService);
  protected readonly nav = inject(NavigationService);
  protected readonly edit = inject(EditStore);
  readonly #export = inject(ExportSession);
  protected readonly preview = inject(PreviewService);

  protected iconOf(tool: EditTool): BarIconName {
    return TOOL_ICON[tool] ?? 'select';
  }

  protected readonly cloudPreview = inject(CloudPreviewService);
  protected readonly tools = computed(() => TOOLS[this.nav.mode()]);
  /** 右下の段・点群の設定の表示(view-corner)と重ならない幅と下端からの位置(toolbarLayout)。null は制限なし。 */
  protected readonly layout = signal<ToolbarLayout | null>(null);
  readonly #host = inject<ElementRef<HTMLElement>>(ElementRef);

  constructor() {
    let observer: ResizeObserver | null = null;
    let mutations: MutationObserver | null = null;
    afterNextRender(() => {
      const view = this.#host.nativeElement.closest('be-viewport') as HTMLElement | null;
      if (view === null || typeof ResizeObserver === 'undefined') return;
      const observed = new Set<Element>();
      const update = (): void => {
        const corner = view.querySelector('[data-testid="view-corner"]');
        if (corner !== null && !observed.has(corner)) {
          observed.add(corner);
          observer?.observe(corner);
        }
        const box = corner?.getBoundingClientRect();
        const next = toolbarLayout(view.clientWidth, { width: box?.width ?? 0, height: box?.height ?? 0 }, minContentWidth(bar));
        const prev = this.layout();
        if (prev?.maxWidth !== next.maxWidth || prev?.bottom !== next.bottom) this.layout.set(next);
      };
      // 道具の行の中身(表示の切り替え・ぼかしの設定の方式・回る印)が変わると、折り返しても最も広い 1 つの幅も変わる。
      const bar = this.#host.nativeElement.querySelector<HTMLElement>('.bar');
      observer = new ResizeObserver(update);
      observer.observe(view);
      if (bar !== null) observer.observe(bar);
      // 右下の表示は bundle を開いた後に現れ、表示の切り替えで作り直されるので、ビューの子の出入りでも見直す。
      mutations = new MutationObserver(update);
      mutations.observe(view, { childList: true });
      update();
    });
    inject(DestroyRef).onDestroy(() => {
      observer?.disconnect();
      mutations?.disconnect();
    });
  }
  /** プレビューを押せない理由(Node が使えなければ起こし方で選んだ文言、ヘルパーを待つ間は edit.nodeShort。詳細設計 §3.19)。 */
  protected readonly previewHint = computed(() => nodeShortText(this.#export.node(), (key, params) => this.i18n.t(key, params)) ?? this.i18n.t('edit.nodeShort'));
  protected readonly previewDisabled = computed(() => this.#export.node()?.ok !== true || this.#export.serviceState() !== 'ready');
  protected readonly notice = computed(() => {
    const n = this.edit.notice();
    return n === null ? null : this.i18n.t(NOTICE_KEYS[n]);
  });
}

/** 左の余白 8 px・右の余白 8 px・右下の表示との間 12 px を除いた道具の行の幅(右下の表示が無ければ間も取らない)。 */
export function availableToolbarWidth(viewWidth: number, cornerWidth: number): number {
  return Math.max(0, viewWidth - 16 - (cornerWidth > 0 ? cornerWidth + 12 : 0));
}

export interface ToolbarLayout {
  /** 道具の行の幅の上限(px)。中身はこの幅で折り返す。 */
  readonly maxWidth: number;
  /** ビューの下端から道具の行の下端まで(px)。 */
  readonly bottom: number;
}

/**
 * 道具の行の置き方(機能設計 §2.17)。右下の表示の横に、折り返しても最も広い 1 つ(minContent)が収まる幅が残れば横に置き、
 * 残らなければ右下の表示の上(間 6 px)へ積んでビューの幅いっぱいで折り返す。横に詰めると中身が右下の表示へはみ出して重なり、ボタンが押せなくなるため。
 */
export function toolbarLayout(viewWidth: number, corner: { readonly width: number; readonly height: number }, minContent: number): ToolbarLayout {
  const beside = availableToolbarWidth(viewWidth, corner.width);
  if (corner.width <= 0 || beside >= minContent) return { maxWidth: beside, bottom: 8 };
  return { maxWidth: Math.max(0, viewWidth - 16), bottom: 8 + corner.height + 6 };
}

/** 折り返しても最も広い 1 つの幅(min-content)。今の幅の上限に左右されないよう、幅を一時的に min-content にして測る。 */
function minContentWidth(bar: HTMLElement | null): number {
  if (bar === null) return 0;
  const prev = bar.style.width;
  bar.style.width = 'min-content';
  const width = bar.getBoundingClientRect().width;
  bar.style.width = prev;
  return Math.ceil(width);
}
