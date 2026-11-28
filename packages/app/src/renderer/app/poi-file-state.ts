// POIリンク書出しとインポートのダイアログが持つ、読み込んだブックの状態(機能設計 §26.5.2)。
// 読めなければ前のブックを捨て、ファイルの画面をキャンセルしたら何も変えない(mmview2 poi-tools REQ-30)。
import { computed, signal } from '@angular/core';
import type { PoiToolsService } from '../services/poi-tools.service.ts';
import { type Workbook, readWorkbook, sheetCells } from '../services/poi-sheet.ts';

/** 見本に出す行数。 */
export const PREVIEW_ROWS = 5;

export class PoiFileState {
  readonly fileName = signal<string | null>(null);
  readonly workbook = signal<Workbook | null>(null);
  readonly sheet = signal('');
  /** 読めなかった(読めなければ真)。 */
  readonly failed = signal(false);
  readonly sheets = computed(() => this.workbook()?.SheetNames ?? []);
  readonly cells = computed(() => {
    const wb = this.workbook();
    return wb === null || this.sheet() === '' ? [] : sheetCells(wb, this.sheet());
  });
  readonly preview = computed(() => this.cells().slice(0, PREVIEW_ROWS));
  readonly previewColumns = computed(() => Math.max(0, ...this.preview().map((r) => r.length)));

  async pick(tools: Pick<PoiToolsService, 'openFile'>): Promise<void> {
    const r = await tools.openFile();
    const file = r.ok ? r.value : null;
    if (r.ok && file === null) return;
    const wb = file === null ? null : readWorkbook(file.bytes, file.name);
    if (wb === null) {
      this.workbook.set(null);
      this.sheet.set('');
      this.fileName.set(file?.name ?? null);
      this.failed.set(true);
      return;
    }
    this.failed.set(false);
    this.fileName.set(file!.name);
    this.workbook.set(wb);
    this.sheet.set(wb.SheetNames[0] ?? '');
  }
}
