// POIツールの xlsx・CSV の読み書き(詳細設計 §26.4)。SheetJS(mmview2 と同じ 0.20.3)を使い、バイト列だけを main と受け渡す。
import * as XLSX from 'xlsx';
import type { PoiFileExtension } from '../../shared/poi-api.ts';
import type { ExportTable } from './poi-table.ts';

export type Workbook = XLSX.WorkBook;

/** 拡張子が .csv なら UTF-8 の文字として(先頭の BOM を除く)、それ以外はバイト列として読む。読めなければ null。 */
export function readWorkbook(bytes: Uint8Array, name: string): Workbook | null {
  try {
    if (name.toLowerCase().endsWith('.csv')) {
      const text = new TextDecoder('utf-8').decode(bytes).replace(/^﻿/, '');
      return XLSX.read(text, { type: 'string', raw: true });
    }
    const wb = XLSX.read(bytes, { type: 'array' });
    return wb.SheetNames.length === 0 ? null : wb;
  } catch {
    return null;
  }
}

/** A1 から使用範囲の右下までの全セルを文字列の行にする(空のセルは空文字。mmview2 の readSheetRows と同じ)。 */
export function sheetCells(workbook: Workbook, sheet: string): string[][] {
  const ws = workbook.Sheets[sheet];
  if (ws?.['!ref'] === undefined) return [];
  const used = XLSX.utils.decode_range(ws['!ref']);
  const range = XLSX.utils.encode_range({ s: { r: 0, c: 0 }, e: used.e });
  return XLSX.utils.sheet_to_json<string[]>(ws, { header: 1, raw: false, defval: '', blankrows: true, range });
}

const BOM = '﻿';

function toBytesOf(workbook: Workbook, sheet: string, format: PoiFileExtension): Uint8Array {
  if (format === 'csv') return new TextEncoder().encode(BOM + XLSX.utils.sheet_to_csv(workbook.Sheets[sheet]!));
  return new Uint8Array(XLSX.write(workbook, { type: 'array', bookType: 'xlsx' }) as ArrayBuffer);
}

/** エクスポートの表をシート ExportedPOIs のブックにして、xlsx か CSV(BOM 付き)のバイト列にする。 */
export function exportWorkbook(table: ExportTable, format: PoiFileExtension): Uint8Array {
  const ws = XLSX.utils.aoa_to_sheet([table.header as string[], ...table.rows.map((r) => r.map((c) => c.v))]);
  table.rows.forEach((row, r) =>
    row.forEach((cell, c) => {
      if (cell.link !== undefined) {
        const ref = XLSX.utils.encode_cell({ r: r + 1, c });
        const target = ws[ref] as XLSX.CellObject | undefined;
        if (target !== undefined) target.l = { Target: cell.link };
      }
    }),
  );
  const wb = XLSX.utils.book_new();
  XLSX.utils.book_append_sheet(wb, ws, 'ExportedPOIs');
  return toBytesOf(wb, 'ExportedPOIs', format);
}

/** 複製のブックの指定の列へ URL をリンク付きで書き、使用範囲を広げる。元のブックは変えない。 */
export function writeLinks(workbook: Workbook, sheet: string, cells: readonly { readonly row: number; readonly url: string }[], column: number): Workbook {
  const wb = structuredClone(workbook);
  const ws = wb.Sheets[sheet]!;
  for (const { row, url } of cells) ws[XLSX.utils.encode_cell({ r: row, c: column })] = { t: 's', v: url, w: url, l: { Target: url } };
  const range = ws['!ref'] !== undefined ? XLSX.utils.decode_range(ws['!ref']) : { s: { r: 0, c: 0 }, e: { r: 0, c: 0 } };
  for (const { row } of cells) {
    range.e.r = Math.max(range.e.r, row);
    range.e.c = Math.max(range.e.c, column);
  }
  ws['!ref'] = XLSX.utils.encode_range(range);
  return wb;
}

/** xlsx はブック全体、CSV は選んだシートだけ。 */
export const toBytes = toBytesOf;
