// 道具の列と知らせの行(機能設計 §2.17・§2.19・§2.21・§2.21.1)。表示ごとの道具と、点の強調・ぼかしのプレビューの切り替え(作っている間は右に回る印。詳細設計 §4.22)、
// パノラマ表示ではその右にぼかしの設定(PanoBlurSettings。詳細設計 §4.41)。
import { afterNextRender, ChangeDetectionStrategy, Component, computed, DestroyRef, ElementRef, inject, signal } from '@angular/core';
import { EditStore, type EditTool } from '../services/edit-store.service.ts';
import { ExportSession, nodeShortText } from '../services/export-session.service.ts';
import { I18nService } from '../services/i18n.service.ts';
import { NavigationService } from '../services/navigation.service.ts';
import { PreviewService } from '../services/preview.service.ts';
import { PanoBlurSettings } from './pano-blur-settings.ts';

const TOOLS: Record<'pano' | 'cloud', readonly { readonly tool: EditTool; readonly key: string }[]> = {
  cloud: [
    { tool: 'select', key: 'edit.toolSelect' },
    { tool: 'volumeRect', key: 'edit.toolVolumeRect' },
    { tool: 'volumePolygon', key: 'edit.toolVolumePolygon' },
  ],
  pano: [
    { tool: 'select', key: 'edit.toolSelect' },
    { tool: 'maskRect', key: 'edit.toolMaskRect' },
    { tool: 'maskPolygon', key: 'edit.toolMaskPolygon' },
  ],
};

const NOTICE_KEYS = { selfIntersect: 'edit.rejectSelfIntersect', pole: 'edit.rejectPole', limit: 'edit.rejectLimit', noPoint: 'edit.rejectNoPoint', lonSpan: 'edit.rejectLonSpan' } as const;

@Component({
  selector: 'be-edit-toolbar',
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [PanoBlurSettings],
  host: { '[style.max-width.px]': 'maxWidth()' },
  template: `
    @if (notice(); as n) {
      <div class="notice" data-testid="edit-notice">{{ n }}</div>
    }
    <div class="bar">
      @for (t of tools(); track t.tool) {
        <button [attr.data-testid]="'tool-' + t.tool" [class.active]="edit.tool() === t.tool" [disabled]="edit.readOnly() && t.tool !== 'select'" (click)="edit.setTool(t.tool)">
          {{ i18n.t(t.key) }}
        </button>
      }
      <span class="sep"></span>
      @if (nav.mode() === 'cloud') {
        <label><input type="checkbox" data-testid="toggle-highlight" [checked]="edit.highlight()" (change)="edit.highlight.set(!edit.highlight())" />{{ i18n.t('edit.highlight') }}</label>
      } @else {
        <label [title]="previewDisabled() ? previewHint() : ''">
          <input type="checkbox" data-testid="toggle-preview" [disabled]="previewDisabled()" [checked]="edit.preview()" (change)="edit.preview.set(!edit.preview())" />{{ i18n.t('edit.preview') }}
        </label>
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
  protected readonly tools = computed(() => TOOLS[this.nav.mode()]);
  /** 右下の段・点群の設定の表示(view-corner)と重ならない幅。幅が足りなければ道具の行は折り返す(機能設計 §2.21.1)。null は制限なし。 */
  protected readonly maxWidth = signal<number | null>(null);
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
        this.maxWidth.set(availableToolbarWidth(view.clientWidth, corner?.getBoundingClientRect().width ?? 0));
      };
      observer = new ResizeObserver(update);
      observer.observe(view);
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
