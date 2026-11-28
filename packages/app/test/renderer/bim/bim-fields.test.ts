// renderer/bim/bim-fields.ts の fieldsOf・paramsFromFields(詳細設計 §18.5.7、機能設計 §17.9.4)。部材を直接渡す。
import { describe, expect, it } from 'vitest';
import { type BimMember, isBimUuid } from '../../../src/shared/bim-api.ts';
import { type BimField, fieldsOf, paramsFromFields } from '../../../src/renderer/bim/bim-fields.ts';
import { member, opening } from './bim-members.ts';

const field = (m: BimMember, key: string): BimField => fieldsOf(m).numbers.find((f) => f.key === key)!;
const rectColumn = (angle: number): BimMember => member('column', { position: [1, 2], section: { shape: 'rect', width: 0.4, depth: 0.3, angle }, bottom: 0, top: 2.8 });
const plainWall = (): BimMember => member('wall', { start: [0, 0], end: [8, 0], thickness: 0.15, bottom: 0, top: 2.8, openings: [opening('door', 1, 0, 0.9, 2.1)] });

describe('UT-2312 欄の表し方は m で小数 3 桁、mm で整数、度で小数 1 桁で、当てはめた時の値と既定値の印を添える', () => {
  it('始点の x が 1000.123、厚みが 150 mm で既定値の印、当てはめた時の値 150、角柱の向きが 45.0 度', () => {
    const fittedParams = { start: [1000.12345, 2.0005] as const, end: [1004, 2] as const, thickness: 0.15, bottom: 0, top: 2.8, openings: [] };
    const w = member('wall', { ...fittedParams, thickness: 0.1504 }, { defaultThickness: true, fitted: fittedParams });
    expect(field(w, 'start.0')).toMatchObject({ value: '1000.123', unit: 'm' });
    expect(field(w, 'thickness')).toEqual({ key: 'thickness', unit: 'mm', value: '150', fitted: '150', defaultMark: true });
    expect(field(w, 'start.0').defaultMark).toBe(false);
    expect(field(rectColumn(0.7854), 'section.angle')).toMatchObject({ value: '45.0', unit: 'deg' });
  });
});

describe('UT-2313 paramsFromFields は単位を戻して新しい params を組み、受け付けない値は checkParams の理由を返す', () => {
  it('a: 壁の厚み 200 mm は 0.2 m、角柱の向き 90.0 度は π/2', () => {
    const r = paramsFromFields(plainWall(), [{ op: 'set', key: 'thickness', value: '200' }]);
    expect(r.ok && (r.params as unknown as { thickness: number }).thickness).toBeCloseTo(0.2, 12);
    const c = paramsFromFields(rectColumn(0), [{ op: 'set', key: 'section.angle', value: '90.0' }]);
    expect(c.ok && (c.params as unknown as { section: { angle: number } }).section.angle).toBeCloseTo(Math.PI / 2, 12);
  });
  it('b: 厚み 5 mm は checkParams の理由のコード', () => {
    expect(paramsFromFields(plainWall(), [{ op: 'set', key: 'thickness', value: '5' }])).toEqual({ ok: false, reason: 'thickness' });
  });
  it('c: 数でない文字列は受け付けない', () => {
    for (const value of ['abc', '', '1,5', 'Infinity']) expect(paramsFromFields(plainWall(), [{ op: 'set', key: 'thickness', value }])).toEqual({ ok: false, reason: 'number' });
  });
  it('d: 床の頂点を足すと n + 1、消して 2 頂点にすると理由のコード', () => {
    const square = member('floor', { outline: [[0, 0], [4, 0], [4, 4], [0, 4]], height: 0, thickness: 0.2 });
    const added = paramsFromFields(square, [{ op: 'addVertex' }]);
    expect(added.ok && (added.params as unknown as { outline: unknown[] }).outline.length).toBe(5);
    const tri = member('floor', { outline: [[0, 0], [4, 0], [0, 4]], height: 0, thickness: 0.2 });
    expect(paramsFromFields(tri, [{ op: 'removeVertex', index: 1 }])).toEqual({ ok: false, reason: 'outlineVertices' });
  });
  it('e: 配管の頂点を足すと外径の欄が 1 つ増え、diameters は頂点の数 − 1', () => {
    const pipe = member('pipe', { axis: [[0, 0, 1], [4, 0, 1]], diameters: [0.1] });
    const r = paramsFromFields(pipe, [{ op: 'addVertex' }]);
    expect(r.ok).toBe(true);
    const p = (r as unknown as { params: { axis: unknown[]; diameters: unknown[] } }).params;
    expect([p.axis.length, p.diameters.length]).toEqual([3, 2]);
    const fields = fieldsOf({ ...pipe, params: p } as BimMember).numbers.filter((f) => f.key.startsWith('diameters.'));
    expect(fields.length).toBe(2);
    const removed = paramsFromFields({ ...pipe, params: p } as BimMember, [{ op: 'removeVertex', index: 2 }]);
    expect(removed.ok && (removed.params as unknown as { diameters: unknown[] }).diameters.length).toBe(1);
  });
  it('f: 開口を足すと新しい開口が UUID の id を持ち、既存の開口の id は変わらない', () => {
    const w = plainWall();
    const before = (w.params as unknown as { openings: { id: string }[] }).openings[0]!.id;
    const r = paramsFromFields(w, [{ op: 'addOpening', kind: 'window' }, { op: 'set', key: 'openings.1.u', value: '4' }]);
    expect(r.ok).toBe(true);
    const openings = (r as unknown as { params: { openings: { id: string; kind: string }[] } }).params.openings;
    expect(openings.length).toBe(2);
    expect(openings[0]!.id).toBe(before);
    expect(isBimUuid(openings[1]!.id)).toBe(true);
    expect(openings[1]!.id).not.toBe(before);
    expect(openings[1]!.kind).toBe('window');
  });
});

/** params の葉の値を場所 → 値で並べる。 */
function leaves(v: unknown, prefix = ''): Map<string, unknown> {
  const out = new Map<string, unknown>();
  if (v !== null && typeof v === 'object') for (const [k, x] of Object.entries(v)) for (const [kk, xx] of leaves(x, prefix === '' ? k : `${prefix}.${k}`)) out.set(kk, xx);
  else out.set(prefix, v);
  return out;
}

describe('UT-W1232 fieldsOf・paramsFromFields の種類と断面の分岐', () => {
  const six: [string, BimMember, string[]][] = [
    ['壁', plainWall(), ['start.0', 'start.1', 'end.0', 'end.1', 'thickness', 'bottom', 'top', 'openings.0.u', 'openings.0.v', 'openings.0.width', 'openings.0.height']],
    ['床', member('floor', { outline: [[0, 0], [4, 0], [4, 4]], height: 0, thickness: 0.2 }), ['outline.0.0', 'outline.0.1', 'outline.1.0', 'outline.1.1', 'outline.2.0', 'outline.2.1', 'height', 'thickness']],
    ['天井', member('ceiling', { outline: [[0, 0], [4, 0], [4, 4]], height: 2.8, thickness: 0.2 }), ['outline.0.0', 'outline.0.1', 'outline.1.0', 'outline.1.1', 'outline.2.0', 'outline.2.1', 'height', 'thickness']],
    ['角柱', rectColumn(0), ['position.0', 'position.1', 'section.width', 'section.depth', 'section.angle', 'bottom', 'top']],
    ['丸柱', member('column', { position: [1, 2], section: { shape: 'circle', diameter: 0.35 }, bottom: 0, top: 2.8 }), ['position.0', 'position.1', 'section.diameter', 'bottom', 'top']],
    ['配管', member('pipe', { axis: [[0, 0, 1], [4, 0, 1]], diameters: [0.1] }), ['axis.0.0', 'axis.0.1', 'axis.0.2', 'axis.1.0', 'axis.1.1', 'axis.1.2', 'diameters.0']],
  ];
  for (const [name, m, keys] of six) {
    it(`${name}: 欄の列が種類の項目を全部持ち、変えた欄の項目だけが params で変わる`, () => {
      const fields = fieldsOf(m);
      expect(fields.numbers.map((f) => f.key)).toEqual(keys);
      expect(fields.openingKinds.length).toBe(m.kind === 'wall' ? 1 : 0);
      const before = leaves(m.params);
      for (const f of fields.numbers) {
        const step = f.unit === 'm' ? 0.01 : 1;
        const r = paramsFromFields(m, [{ op: 'set', key: f.key, value: String(Number(f.value) + step) }]);
        expect(r.ok, f.key).toBe(true);
        const after = leaves((r as unknown as { params: unknown }).params);
        for (const [k, v] of before) {
          if (k === f.key) expect(after.get(k), k).not.toBe(v);
          else expect(after.get(k), `${f.key} → ${k}`).toBe(v);
        }
      }
    });
  }
  it('開口の種類の欄と開口を消す・知らない欄は field', () => {
    const w = plainWall();
    const kind = paramsFromFields(w, [{ op: 'kind', index: 0, value: 'window' }]);
    expect(kind.ok && (kind.params as unknown as { openings: { kind: string }[] }).openings[0]!.kind).toBe('window');
    const removed = paramsFromFields(w, [{ op: 'removeOpening', index: 0 }]);
    expect(removed.ok && (removed.params as unknown as { openings: unknown[] }).openings.length).toBe(0);
    expect(paramsFromFields(w, [{ op: 'set', key: 'height', value: '1' }])).toEqual({ ok: false, reason: 'field' });
    expect(paramsFromFields(w, [{ op: 'addVertex' }])).toEqual({ ok: false, reason: 'field' });
    expect(paramsFromFields(rectColumn(0), [{ op: 'addOpening', kind: 'door' }])).toEqual({ ok: false, reason: 'field' });
    expect(paramsFromFields(rectColumn(0), [{ op: 'kind', index: 0, value: 'door' }])).toEqual({ ok: false, reason: 'field' });
    expect(paramsFromFields(rectColumn(0), [{ op: 'removeOpening', index: 0 }])).toEqual({ ok: false, reason: 'field' });
    expect(paramsFromFields(rectColumn(0), [{ op: 'removeVertex', index: 0 }])).toEqual({ ok: false, reason: 'field' });
  });
});
