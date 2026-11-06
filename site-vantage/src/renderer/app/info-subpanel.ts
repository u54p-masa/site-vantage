// 左パネルの節の下部の情報のサブパネル(機能設計 §57.4・§57.7、詳細設計 §57.5・§57.10)。インスタンスの情報とサイトの情報が同じ見た目で使う。
// collapsible のときは見出しを開閉のボタンにし、畳むと見出しだけを残す。
import { ChangeDetectionStrategy, Component, input, model } from '@angular/core';
import type { InfoRow } from './info-rows.ts';

@Component({
  selector: 'sv-info-subpanel',
  changeDetection: ChangeDetectionStrategy.OnPush,
  template: `
    @if (collapsible()) {
      <button type="button" class="panel-head toggle" [attr.data-testid]="testId() + '-toggle'" [attr.aria-expanded]="open()" (click)="toggle()">
        <span class="caret" aria-hidden="true">{{ open() ? '▾' : '▸' }}</span><span class="title">{{ heading() }}</span>
      </button>
    } @else {
      <div class="panel-head">{{ heading() }}</div>
    }
    @if (!collapsible() || open()) {
      <div class="body">
        @if (rows(); as list) {
          <dl [attr.data-testid]="testId()">
            @for (r of list; track r.key) {
              <dt>{{ r.label }}</dt><dd [attr.data-testid]="testId() + '-' + r.key" [attr.title]="r.title ?? null">{{ r.value }}</dd>
            }
          </dl>
          @if (note(); as n) {
            <p class="note" [attr.data-testid]="testId() + '-note'">{{ n }}</p>
          }
        } @else {
          <p class="status-text" [attr.data-testid]="testId() + '-none'">{{ empty() }}</p>
        }
      </div>
    }
  `,
  styles: `
    :host { flex: 1 1 auto; display: flex; flex-direction: column; min-height: 0; }
    .toggle { justify-content: flex-start; gap: 4px; width: 100%; color: var(--app-fg); font-family: inherit; text-align: left; border-left: none; border-right: none; border-radius: 0; cursor: pointer; }
    .toggle:focus-visible { outline: 2px solid var(--accent); outline-offset: -2px; }
    .caret { flex: none; width: 12px; font-size: 11px; color: var(--muted); }
    .title { min-width: 0; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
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
  /** dl の data-testid。値の要素は `<testId>-<key>`、案内は `<testId>-none`・`<testId>-note`、開閉のボタンは `<testId>-toggle`。 */
  readonly testId = input.required<string>();
  /** 見出しで開閉できるか(詳細設計 §57.10)。 */
  readonly collapsible = input(false);
  /** 開いているか(collapsible のときだけ意味を持つ)。 */
  readonly open = model(true);

  protected toggle(): void {
    this.open.set(!this.open());
  }
}
