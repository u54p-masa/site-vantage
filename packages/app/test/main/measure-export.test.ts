// 計測の書き出しの口(詳細設計 §13.14.4・§13.14.5)。
import type { IpcMainInvokeEvent, WebContents } from 'electron';
import { describe, expect, it, vi } from 'vitest';
import { type MeasureExportDeps, escapeHtml, measurePdfHtml, registerMeasureExportIpc, saveMeasureFile, saveMeasurePdf, withExtension } from '../../src/main/measure-export.ts';
import { MEASURE_EXPORT_CHANNELS, MEASURE_EXPORT_LIMITS, type MeasurePdfSave, parseMeasureFileSave, parseMeasurePdfSave } from '../../src/shared/measure-export-api.ts';
import { fakeIpcMain } from './fake-electron.ts';

const deps = (over: Partial<MeasureExportDeps> = {}): MeasureExportDeps => ({
  pickSave: vi.fn(async () => '/tmp/x/out'),
  write: vi.fn(async () => undefined),
  capture: vi.fn(async () => new Uint8Array([0xff, 0xd8, 0xff])),
  renderPdf: vi.fn(async () => new Uint8Array([0x25, 0x50, 0x44, 0x46])),
  ...over,
});

const pdfReq = (over: Partial<MeasurePdfSave> = {}): MeasurePdfSave => ({
  name: 'measurements_20261122-101500.pdf',
  lang: 'ja',
  title: '計測 — <棟>',
  subtitle: '2026-11-22 10:15・2 件',
  columns: ['名前', '種類', '値', '点', 'フォルダ', '説明'],
  rows: [['a&b', '距離', '10.000 m', '1: 0, 0, 0\n2: 10, 0, 0', '', '']],
  swatches: ['#f57c00'],
  capture: { x: 10, y: 20, width: 300, height: 200 },
  ...over,
});

describe('UT-8711 measure:export-file・measure:export-pdf の引数の検証', () => {
  it('file: 名前・拡張子・バイト列の形と上限', () => {
    const bytes = new Uint8Array([1]);
    expect(parseMeasureFileSave({ name: 'a.csv', extension: 'csv', bytes })).toEqual({ name: 'a.csv', extension: 'csv', bytes });
    expect(parseMeasureFileSave({ name: 'a.dxf', extension: 'dxf', bytes })?.extension).toBe('dxf');
    for (const bad of [
      null,
      [],
      { name: '', extension: 'csv', bytes },
      { name: 'x'.repeat(MEASURE_EXPORT_LIMITS.fileNameMax + 1), extension: 'csv', bytes },
      { name: 'a/b.csv', extension: 'csv', bytes },
      { name: 'a\\b.csv', extension: 'csv', bytes },
      { name: 'a.pdf', extension: 'pdf', bytes },
      { name: 'a.csv', extension: 'csv', bytes: [1] },
      { name: 'a.csv', extension: 'csv', bytes: { byteLength: 0 } },
    ]) {
      expect(parseMeasureFileSave(bad)).toBeNull();
    }
    const big = new Uint8Array(new ArrayBuffer(MEASURE_EXPORT_LIMITS.bytesMax + 1));
    expect(parseMeasureFileSave({ name: 'a.csv', extension: 'csv', bytes: big })).toBeNull();
  });
  it('pdf: 言語・題・6 列・行数・欄の長さ・写す範囲', () => {
    const ok = pdfReq();
    expect(parseMeasurePdfSave(ok)).toEqual(ok);
    expect(parseMeasurePdfSave({ ...ok, capture: null })?.capture).toBeNull();
    expect(parseMeasurePdfSave({ ...ok, lang: 'en-US' })?.lang).toBe('en-US');
    const long = 'x'.repeat(MEASURE_EXPORT_LIMITS.cellMax + 1);
    for (const bad of [
      null,
      { ...ok, name: 'a/b.pdf' },
      { ...ok, lang: 'ja"><script>' },
      { ...ok, lang: 1 },
      { ...ok, title: long },
      { ...ok, subtitle: 3 },
      { ...ok, columns: ['a', 'b', 'c', 'd', 'e'] },
      { ...ok, rows: [['a', 'b', 'c', 'd', 'e']] },
      { ...ok, rows: [['a', 'b', 'c', 'd', 'e', long]] },
      { ...ok, rows: [['a', 'b', 'c', 'd', 'e', 4]] },
      { ...ok, rows: 'x' },
      { ...ok, rows: Array.from({ length: MEASURE_EXPORT_LIMITS.rowsMax + 1 }, () => ['a', 'b', 'c', 'd', 'e', 'f']) },
      { ...ok, capture: { x: -1, y: 0, width: 1, height: 1 } },
      { ...ok, capture: { x: 0, y: 0, width: 0, height: 1 } },
      { ...ok, capture: { x: 0.5, y: 0, width: 1, height: 1 } },
      { ...ok, capture: { x: 0, y: 0, width: MEASURE_EXPORT_LIMITS.captureMax + 1, height: 1 } },
      { ...ok, capture: 'all' },
    ]) {
      expect(parseMeasurePdfSave(bad)).toBeNull();
    }
    const full = Array.from({ length: MEASURE_EXPORT_LIMITS.rowsMax }, () => ['a', 'b', 'c', 'd', 'e', 'f']);
    expect(parseMeasurePdfSave({ ...ok, rows: full, swatches: full.map(() => '#000000') })).not.toBeNull();
  });
});

describe('UT-8716 CSV・DXF の保存は選んだパスへ書き、拡張子を足し、名前を返す', () => {
  const bytes = new Uint8Array([7]);
  it('キャンセル(null・空)は書かずに null', async () => {
    for (const picked of [null, '']) {
      const d = deps({ pickSave: vi.fn(async () => picked) });
      expect(await saveMeasureFile(d, { name: 'a.csv', extension: 'csv', bytes })).toBeNull();
      expect(d.write).not.toHaveBeenCalled();
    }
  });
  it('拡張子を足す・大文字の拡張子はそのまま・書けなければ storage', async () => {
    const d = deps();
    expect(await saveMeasureFile(d, { name: 'a.csv', extension: 'csv', bytes })).toBe('out.csv');
    expect(d.pickSave).toHaveBeenCalledWith('a.csv', 'csv');
    expect(d.write).toHaveBeenCalledWith('/tmp/x/out.csv', bytes);
    expect(withExtension('/tmp/x/m.DXF', 'dxf')).toBe('/tmp/x/m.DXF');
    expect(withExtension('/tmp/x/m.csv', 'dxf')).toBe('/tmp/x/m.csv.dxf');
    const fail = deps({ write: vi.fn(async () => Promise.reject(new Error('EACCES /tmp/x'))) });
    await expect(saveMeasureFile(fail, { name: 'a.dxf', extension: 'dxf', bytes })).rejects.toMatchObject({ message: 'storage' });
  });
});

describe('UT-8717 PDF の保存は保存の画面の前に写し、画面の後に PDF を作って書く', () => {
  it('順序・図あり', async () => {
    const order: string[] = [];
    const d = deps({
      capture: vi.fn(async () => (order.push('capture'), new Uint8Array([1, 2]))),
      pickSave: vi.fn(async () => (order.push('pick'), '/tmp/x/r')),
      renderPdf: vi.fn(async () => (order.push('render'), new Uint8Array([3]))),
      write: vi.fn(async () => void order.push('write')),
    });
    expect(await saveMeasurePdf(d, pdfReq())).toBe('r.pdf');
    expect(order).toEqual(['capture', 'pick', 'render', 'write']);
    expect(d.capture).toHaveBeenCalledWith({ x: 10, y: 20, width: 300, height: 200 });
    expect(vi.mocked(d.renderPdf).mock.calls[0]![0]).toContain('data:image/jpeg;base64,AQI=');
    expect(d.write).toHaveBeenCalledWith('/tmp/x/r.pdf', new Uint8Array([3]));
  });
  it('写せない・写す範囲が無いときは図なしで作る', async () => {
    for (const d of [deps({ capture: vi.fn(async () => Promise.reject(new Error('x'))) }), deps({ capture: vi.fn(async () => null) })]) {
      await saveMeasurePdf(d, pdfReq());
      expect(vi.mocked(d.renderPdf).mock.calls[0]![0]).not.toContain('<img');
    }
    const none = deps();
    await saveMeasurePdf(none, pdfReq({ capture: null }));
    expect(none.capture).not.toHaveBeenCalled();
    expect(vi.mocked(none.renderPdf).mock.calls[0]![0]).not.toContain('<img');
  });
  it('キャンセルは作らずに null、作れない・書けないは storage', async () => {
    const cancel = deps({ pickSave: vi.fn(async () => null) });
    expect(await saveMeasurePdf(cancel, pdfReq())).toBeNull();
    expect(cancel.renderPdf).not.toHaveBeenCalled();
    expect(cancel.write).not.toHaveBeenCalled();
    await expect(saveMeasurePdf(deps({ renderPdf: vi.fn(async () => Promise.reject(new Error('print'))) }), pdfReq())).rejects.toMatchObject({ message: 'storage' });
    await expect(saveMeasurePdf(deps({ write: vi.fn(async () => Promise.reject(new Error('w'))) }), pdfReq())).rejects.toMatchObject({ message: 'storage' });
  });
});

describe('UT-8718 PDF の HTML は値をすべてエスケープし、外の読み込みを CSP で止める', () => {
  it('エスケープ・改行・言語・CSP・A4', () => {
    expect(escapeHtml(`<a href="x">'&'</a>`)).toBe('&lt;a href=&quot;x&quot;&gt;&#39;&amp;&#39;&lt;/a&gt;');
    const html = measurePdfHtml(pdfReq({ rows: [['<script>alert(1)</script>', '距離', '10.000 m', '1: 0, 0, 0\n2: 10, 0, 0', '', '']] }), null);
    expect(html).not.toContain('<script>');
    expect(html).toContain('&lt;script&gt;alert(1)&lt;/script&gt;');
    expect(html).toContain('<td>1: 0, 0, 0<br>2: 10, 0, 0</td>');
    expect(html).toContain('<h1>計測 — &lt;棟&gt;</h1>');
    expect(html).toContain('<html lang="ja">');
    expect(html).toContain(`default-src 'none'; img-src data:; style-src 'unsafe-inline'`);
    expect(html).toContain('size: A4 portrait');
    expect(html).toContain('<th>名前</th><th>種類</th><th>値</th><th>点</th><th>フォルダ</th><th>説明</th>');
    expect(html).not.toContain('<img');
    expect(measurePdfHtml(pdfReq(), new Uint8Array([0xff]))).toContain('<img class="view" alt="" src="data:image/jpeg;base64,/w==">');
  });
});

describe('UT-8719 書き出しの 2 つの口を登録し、形の違う引数は invalidArgument', () => {
  it('登録・成功・違反', async () => {
    const { ipcMain, routes } = fakeIpcMain();
    const mainFrame = { url: 'app://site-vantage/index.html' };
    const app = { mainFrame } as unknown as WebContents;
    const event = { sender: app, senderFrame: mainFrame } as unknown as IpcMainInvokeEvent;
    const d = deps();
    registerMeasureExportIpc(ipcMain, () => app, d);
    expect([...routes.keys()].sort()).toEqual(Object.values(MEASURE_EXPORT_CHANNELS).sort());
    const call = (ch: string, ...a: unknown[]) => routes.get(ch)!(event, ...a);
    expect(await call(MEASURE_EXPORT_CHANNELS.saveFile, { name: 'a.csv', extension: 'csv', bytes: new Uint8Array([1]) })).toEqual({ ok: true, value: 'out.csv' });
    expect(await call(MEASURE_EXPORT_CHANNELS.savePdf, pdfReq())).toEqual({ ok: true, value: 'out.pdf' });
    vi.mocked(d.pickSave).mockClear();
    const bad = { ok: false, error: { kind: 'invalidArgument' } };
    expect(await call(MEASURE_EXPORT_CHANNELS.saveFile, { name: 'a.exe', extension: 'exe', bytes: new Uint8Array() })).toEqual(bad);
    expect(await call(MEASURE_EXPORT_CHANNELS.savePdf, { ...pdfReq(), columns: [] })).toEqual(bad);
    expect(d.pickSave).not.toHaveBeenCalled();
  });
});

describe('UT-9125 measure:export-pdf の色の見本は行と同じ数の #rrggbb(小文字)でなければ null', () => {
  it('見本の形', () => {
    const ok = pdfReq();
    expect(parseMeasurePdfSave(ok)?.swatches).toEqual(['#f57c00']);
    expect(parseMeasurePdfSave({ ...ok, rows: [], swatches: [] })?.swatches).toEqual([]);
    const { swatches: _drop, ...noSwatch } = ok;
    for (const bad of [
      noSwatch,
      { ...ok, swatches: [] },
      { ...ok, swatches: ['#f57c00', '#000000'] },
      { ...ok, swatches: ['#F57C00'] },
      { ...ok, swatches: ['red'] },
      { ...ok, swatches: ['#f57c0'] },
      { ...ok, swatches: ['#f57c00;x'] },
      { ...ok, swatches: [1] },
      { ...ok, swatches: '#f57c00' },
    ]) {
      expect(parseMeasurePdfSave(bad)).toBeNull();
    }
  });
});

describe('UT-9126 PDF の HTML は行ごとの色の見本を名前の欄の前に置き、形の合わない色は置かない', () => {
  it('見本の位置と形', () => {
    const html = measurePdfHtml(pdfReq({ rows: [['L', '距離', '5.000 m', '1: 0, 0, 0', '棟 A', '説明'], ['M', '高さ', '1.000 m', '1: 0, 0, 0', '', '']], swatches: ['#e53935', '#f57c00'] }), null);
    expect(html).toContain('<tr><td><span class="sw" style="background:#e53935"></span>L</td><td>距離</td><td>5.000 m</td><td>1: 0, 0, 0</td><td>棟 A</td><td>説明</td></tr>');
    expect(html).toContain('<tr><td><span class="sw" style="background:#f57c00"></span>M</td>');
    expect(html.match(/class="sw"/g)).toHaveLength(2);
    expect(html).toContain('.sw {');
    const bad = measurePdfHtml(pdfReq({ swatches: ['red;}</style><script>'] }), null);
    expect(bad).not.toContain('<span class="sw"');
    expect(bad).not.toContain('<script>');
  });
});
