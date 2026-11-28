// 計測の書き出しの流れ(詳細設計 §13.14.6)。
import { describe, expect, it, vi } from 'vitest';
import type { Measurement } from '../../../src/shared/measure.ts';
import type { MeasureExportBridge } from '../../../src/shared/measure-export-api.ts';
import type { Result } from '../../../src/shared/result.ts';
import { type MeasureExportDeps, MeasureExportService, localStamp } from '../../../src/renderer/services/measure-export.service.ts';

const dist: Measurement = { id: 'a', kind: 'polyline', name: '距離 1', visible: true, points: [[0, 0, 0], [3, 4, 0]], createdAt: 0 };
const hidden: Measurement = { ...dist, id: 'b', name: '距離 2', visible: false };

function setup(over: Partial<MeasureExportDeps> = {}, bridge: Partial<MeasureExportBridge> = {}) {
  const api: MeasureExportBridge = {
    measureExportFile: vi.fn(async () => ({ ok: true as const, value: 'out.csv' })),
    measureExportPdf: vi.fn(async () => ({ ok: true as const, value: 'out.pdf' })),
    ...bridge,
  };
  const s = new MeasureExportService({
    bridge: api,
    measurements: () => [dist, hidden],
    digits: () => ({ length: 3, area: 2, angle: 1 }),
    t: (key, params) => (params === undefined ? key : `${key}${JSON.stringify(params)}`),
    lang: () => 'ja',
    siteName: () => 'Measure 棟',
    captureRect: () => ({ x: 1, y: 2, width: 30, height: 40 }),
    now: () => new Date(2026, 10, 22, 10, 15, 30),
    ...over,
  });
  return { s, api };
}

describe('UT-8720 書き出しは表示中の計測を形式ごとに作ってメインへ渡し、結果を 1 行に出す', () => {
  it('CSV・DXF はバイト列、PDF は表と写す範囲', async () => {
    const { s, api } = setup();
    expect(s.canExport()).toBe(true);
    await s.run('csv');
    const csv = vi.mocked(api.measureExportFile).mock.calls[0]![0];
    expect(csv.name).toBe('measurements_20261122-101530.csv');
    expect(csv.extension).toBe('csv');
    expect(new TextDecoder().decode(csv.bytes)).not.toContain('距離 2');
    expect(s.status()).toEqual({ kind: 'done', file: 'out.csv' });
    await s.run('dxf');
    const dxf = vi.mocked(api.measureExportFile).mock.calls[1]![0];
    expect(dxf.extension).toBe('dxf');
    expect(new TextDecoder().decode(dxf.bytes)).toContain('\\U+8DDD\\U+96E2 1 5.000 m');
    await s.run('pdf');
    expect(api.measureExportPdf).toHaveBeenCalledWith({
      name: 'measurements_20261122-101530.pdf',
      lang: 'ja',
      title: 'measure.export.pdfTitle{"site":"Measure 棟"}',
      subtitle: 'measure.export.pdfSubtitle{"date":"2026-11-22 10:15","count":1,"unit":"m"}',
      columns: ['measure.export.column.name', 'measure.export.column.kind', 'measure.export.column.value', 'measure.export.column.points', 'measure.export.column.folder', 'measure.export.column.note'],
      rows: [['距離 1', 'measure.kind.polyline', '5.000 m', '1: 0.000, 0.000, 0.000\n2: 3.000, 4.000, 0.000', '', '']],
      swatches: ['#f57c00'],
      capture: { x: 1, y: 2, width: 30, height: 40 },
    });
    expect(s.status()).toEqual({ kind: 'done', file: 'out.pdf' });
    s.reset();
    expect(s.status()).toBeNull();
  });
  it('キャンセルは何も出さず、失敗・例外は failed、表示中が無ければ渡さない', async () => {
    const cancel = setup({}, { measureExportFile: vi.fn(async () => ({ ok: true as const, value: null })) });
    await cancel.s.run('csv');
    expect(cancel.s.status()).toBeNull();
    const fail = setup({}, { measureExportPdf: vi.fn(async () => ({ ok: false as const, error: { kind: 'storage' as const } })) });
    await fail.s.run('pdf');
    expect(fail.s.status()).toEqual({ kind: 'failed' });
    const thrown = setup({}, { measureExportFile: vi.fn(async () => Promise.reject(new Error('ipc'))) });
    await thrown.s.run('dxf');
    expect(thrown.s.status()).toEqual({ kind: 'failed' });
    expect(thrown.s.busy()).toBe(false);
    const none = setup({ measurements: () => [hidden] });
    expect(none.s.canExport()).toBe(false);
    await none.s.run('csv');
    expect(none.api.measureExportFile).not.toHaveBeenCalled();
  });
  it('書き出している間は次を受けない', async () => {
    let release: () => void = () => undefined;
    const { s, api } = setup({}, { measureExportFile: vi.fn(() => new Promise<Result<string | null>>((r) => (release = () => r({ ok: true, value: "x.csv" })))) });
    const first = s.run('csv');
    expect(s.busy()).toBe(true);
    await s.run('dxf');
    expect(api.measureExportFile).toHaveBeenCalledTimes(1);
    release();
    await first;
    expect(s.busy()).toBe(false);
    expect(localStamp(new Date(2026, 0, 2, 3, 4, 5))).toBe('2026-01-02 03:04');
  });
});

describe('UT-9127 書き出しの流れは色・フォルダ・説明を CSV の欄と PDF の行・見本に載せてメインへ渡す', () => {
  it('CSV と PDF', async () => {
    const tagged: Measurement = { ...dist, color: '#43a047', folder: '棟 A', note: '要確認' };
    const { s, api } = setup({ measurements: () => [tagged, hidden] });
    await s.run('csv');
    const csv = new TextDecoder().decode(vi.mocked(api.measureExportFile).mock.calls[0]![0].bytes);
    expect(csv).toContain('距離 1,polyline,5.0000,m,1,0.0000,0.0000,0.0000,#43a047,棟 A,要確認\r\n');
    await s.run('pdf');
    const pdf = vi.mocked(api.measureExportPdf).mock.calls[0]![0];
    expect(pdf.columns.slice(-2)).toEqual(['measure.export.column.folder', 'measure.export.column.note']);
    expect(pdf.rows).toEqual([['距離 1', 'measure.kind.polyline', '5.000 m', '1: 0.000, 0.000, 0.000\n2: 3.000, 4.000, 0.000', '棟 A', '要確認']]);
    expect(pdf.swatches).toEqual(['#43a047']);
  });
});
