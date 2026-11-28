// シートの先頭の行の見本(機能設計 §26.7)。見出しに A1 起点の列の番号を出す。
import { ChangeDetectionStrategy, Component, computed, input } from '@angular/core';

@Component({
  selector: 'sv-poi-sheet-preview',
  changeDetection: ChangeDetectionStrategy.OnPush,
  template: `
    @if (rows().length > 0) {
      <div class="wrap" data-testid="poi-sheet-preview">
        <table>
          <thead>
            <tr>
              <th></th>
              @for (c of cols(); track c) {
                <th>{{ c }}</th>
              }
            </tr>
          </thead>
          <tbody>
            @for (r of rows(); track $index; let i = $index) {
              <tr>
                <th>{{ i }}</th>
                @for (c of cols(); track c) {
                  <td [title]="r[c] ?? ''">{{ r[c] ?? '' }}</td>
                }
              </tr>
            }
          </tbody>
        </table>
      </div>
    }
  `,
  styles: `
    .wrap { max-height: 140px; margin-bottom: 10px; overflow: auto; border: 1px solid var(--border); border-radius: 4px; }
    table { border-collapse: collapse; font-size: 11px; }
    th, td { max-width: 120px; padding: 2px 6px; overflow: hidden; white-space: nowrap; text-overflow: ellipsis; border: 1px solid var(--border); }
    th { color: var(--muted); background: var(--surface); font-weight: 400; }
  `,
})
export class PoiSheetPreview {
  readonly rows = input.required<readonly (readonly string[])[]>();
  readonly columns = input.required<number>();
  protected readonly cols = computed(() => Array.from({ length: this.columns() }, (_, i) => i));
}
