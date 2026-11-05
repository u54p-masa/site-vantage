// POIツールの xlsx・CSV の読み書き(詳細設計 §26.4)。
import { describe, expect, it } from 'vitest';
import * as XLSX from 'xlsx';
import { exportWorkbook, readWorkbook, sheetCells, toBytes, writeLinks } from '../../../src/renderer/services/poi-sheet.ts';
import type { ExportTable } from '../../../src/renderer/services/poi-table.ts';

const xlsxBytes = (wb: XLSX.WorkBook): Uint8Array => new Uint8Array(XLSX.write(wb, { type: 'array', bookType: 'xlsx' }) as ArrayBuffer);

describe('UT-3440 readWorkbook と sheetCells は xlsx と BOM 付きの CSV を A1 起点で読む', () => {
  it('B2 から始まる xlsx', () => {
    const wb = XLSX.utils.book_new();
    XLSX.utils.book_append_sheet(wb, XLSX.utils.sheet_add_aoa(XLSX.utils.aoa_to_sheet([]), [['ID', 'name'], ['A', 1]], { origin: 'B2' }), 'S1');
    const read = readWorkbook(xlsxBytes(wb), 'list.xlsx')!;
    expect(read.SheetNames).toEqual(['S1']);
    expect(sheetCells(read, 'S1')).toEqual([['', '', ''], ['', 'ID', 'name'], ['', 'A', '1']]);
  });
  it('BOM 付きの CSV と壊れたもの', () => {
    const csv = new TextEncoder().encode('﻿ID,名前\nA,東\n');
    const read = readWorkbook(csv, 'list.CSV')!;
    expect(sheetCells(read, read.SheetNames[0]!)[0]).toEqual(['ID', '名前']);
    expect(readWorkbook(new Uint8Array([0x50, 0x4b, 3, 4, 1, 2, 3]), 'x.xlsx')).toBeNull();
  });
});

const TABLE: ExportTable = {
  header: ['id', 'title', 'url'],
  rows: [[{ v: 1 }, { v: '非常口' }, { v: 'https://x.example/?site=7&poi=1', link: 'https://x.example/?site=7&poi=1' }]],
};

describe('UT-3441 exportWorkbook は ExportedPOIs のシートにリンクを付けて xlsx と CSV を作る', () => {
  it('xlsx', () => {
    const wb = XLSX.read(exportWorkbook(TABLE, 'xlsx'), { type: 'array' });
    expect(wb.SheetNames).toEqual(['ExportedPOIs']);
    const ws = wb.Sheets['ExportedPOIs']!;
    expect(ws['A1']!.v).toBe('id');
    expect((ws['C2'] as XLSX.CellObject).l?.Target).toBe('https://x.example/?site=7&poi=1');
  });
  it('CSV は BOM 付き', () => {
    const text = new TextDecoder('utf-8', { ignoreBOM: true }).decode(exportWorkbook(TABLE, 'csv'));
    expect(text.startsWith('﻿id,title,url\n')).toBe(true);
    expect(text).toContain('非常口');
  });
});

describe('UT-3442 writeLinks は複製の指定のセルだけに URL を書き、toBytes は CSV で選んだシートを出す', () => {
  it('2 枚目に書く', () => {
    const wb = XLSX.utils.book_new();
    XLSX.utils.book_append_sheet(wb, XLSX.utils.aoa_to_sheet([['first']]), 'A');
    XLSX.utils.book_append_sheet(wb, XLSX.utils.aoa_to_sheet([['ID', 'v'], ['k', 'keep']]), 'B');
    const out = writeLinks(wb, 'B', [{ row: 1, url: 'https://u.example/1' }], 3);
    expect(wb.Sheets['B']!['D2']).toBeUndefined();
    expect(out.Sheets['B']!['B2']!.v).toBe('keep');
    expect((out.Sheets['B']!['D2'] as XLSX.CellObject).l?.Target).toBe('https://u.example/1');
    expect(out.Sheets['B']!['!ref']).toBe('A1:D2');
    const csv = new TextDecoder().decode(toBytes(out, 'B', 'csv'));
    expect(csv).toContain('k,keep,,https://u.example/1');
    expect(csv).not.toContain('first');
    const xlsx = XLSX.read(toBytes(out, 'B', 'xlsx'), { type: 'array' });
    expect(xlsx.SheetNames).toEqual(['A', 'B']);
  });
});
