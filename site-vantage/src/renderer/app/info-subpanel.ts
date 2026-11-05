// 左パネルの節の下部の情報のサブパネル(機能設計 §57.4、詳細設計 §57.5)。インスタンスの情報とサイトの情報が同じ見た目で使う。
import { ChangeDetectionStrategy, Component, input } from '@angular/core';
import type { InfoRow } from './info-rows.ts';

@Component({
  selector: 'sv-info-subpanel',
  changeDetection: ChangeDetectionStrategy.OnPush,
  template: `
    <div class="panel-head">{{ heading() }}</div>
    <div class="body">
      @if (rows(); as list) {
        <dl [attr.data-testid]="testId()">
          @for (r of list; track r.key) {
            <dt>{{ r.label }}</dt><dd [attr.data-testid]="testId() + '-' + r.key">{{ r.value }}</dd>
          }
        </dl>
        @if (note(); as n) {
          <p class="note" [attr.data-testid]="testId() + '-note'">{{ n }}</p>
        }
      } @else {
        <p class="status-text" [attr.data-testid]="testId() + '-none'">{{ empty() }}</p>
      }
    </div>
  `,
  styles: `
    :host { flex: 1 1 auto; display: flex; flex-direction: column; min-height: 0; }
    .body { flex: 1 1 auto; min-height: 0; overflow-y: auto; }
    dl { display: grid; grid-template-columns: 100px minmax(0, 1fr); gap: 4px 8px; margin: 0; padding: 6px 8px; font-size: 12px; }
    dt { color: var(--muted); }
    dd { margin: 0; overflow-wrap: anywhere; }
    .note { margin: 0; padding: 0 8px 6px; font-size: 12px; color: var(--muted); }
  `,
})
export class InfoSubpanel {
  readonly heading = input.required<string>();
  /** 出す行。null なら empty の案内を出す。 */
  readonly rows = input.required<readonly InfoRow[] | null>();
  /** 行の下に添える案内(無ければ null)。 */
  readonly note = input<string | null>(null);
  readonly empty = input.required<string>();
  /** dl の data-testid。値の要素は `<testId>-<key>`、案内は `<testId>-none`・`<testId>-note`。 */
  readonly testId = input.required<string>();
}
