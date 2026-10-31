// 道具の列と知らせの行(機能設計 §2.17・§2.19・§2.21)。表示ごとの道具と、点の強調・ぼかしのプレビューの切り替え。
import { ChangeDetectionStrategy, Component, computed, inject } from '@angular/core';
import { EditStore, type EditTool } from '../services/edit-store.service.ts';
import { ExportSession, nodeShortText } from '../services/export-session.service.ts';
import { I18nService } from '../services/i18n.service.ts';
import { NavigationService } from '../services/navigation.service.ts';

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

const NOTICE_KEYS = { selfIntersect: 'edit.rejectSelfIntersect', pole: 'edit.rejectPole', limit: 'edit.rejectLimit', noPoint: 'edit.rejectNoPoint' } as const;

@Component({
  selector: 'be-edit-toolbar',
  changeDetection: ChangeDetectionStrategy.OnPush,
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
      }
    </div>
  `,
  styles: `
    :host { position: absolute; left: 8px; bottom: 8px; display: flex; flex-direction: column; gap: 4px; align-items: flex-start; }
    .bar { display: flex; gap: 4px; align-items: center; padding: 4px 6px; background: rgba(30, 31, 34, 0.85); border-radius: 4px; }
    .bar button.active { background: var(--accent); color: #fff; }
    .sep { width: 8px; }
    .notice { padding: 3px 8px; background: rgba(60, 30, 30, 0.9); color: var(--warn); border-radius: 3px; }
    label { display: flex; gap: 4px; align-items: center; }
  `,
})
export class EditToolbar {
  protected readonly i18n = inject(I18nService);
  protected readonly nav = inject(NavigationService);
  protected readonly edit = inject(EditStore);
  readonly #export = inject(ExportSession);
  protected readonly tools = computed(() => TOOLS[this.nav.mode()]);
  /** プレビューを押せない理由(Node が使えなければ起こし方で選んだ文言、ヘルパーを待つ間は edit.nodeShort。詳細設計 §3.19)。 */
  protected readonly previewHint = computed(() => nodeShortText(this.#export.node(), (key, params) => this.i18n.t(key, params)) ?? this.i18n.t('edit.nodeShort'));
  protected readonly previewDisabled = computed(() => this.#export.node()?.ok !== true || this.#export.serviceState() !== 'ready');
  protected readonly notice = computed(() => {
    const n = this.edit.notice();
    return n === null ? null : this.i18n.t(NOTICE_KEYS[n]);
  });
}
