// renderer/bim/bim-list.ts の visibleMembers・summaryOf(詳細設計 §18.5.7、機能設計 §17.9.3)。部材を直接渡す。
import { describe, expect, it } from 'vitest';
import { BIM_KINDS, BIM_STATES, type BimKind, type BimMember, type BimState } from '../../../src/shared/bim-api.ts';
import { DEFAULT_BIM_FILTER, confidenceLevel, isShown, summaryOf, visibleMembers } from '../../../src/renderer/bim/bim-list.ts';
import { L_SHAPE, member } from './bim-members.ts';
import { objectOf } from './bim-object-fixtures.ts';

function of(kind: BimKind, state: BimState, confidence: number, seq = 1): BimMember {
  const extra = { state, confidence, seq };
  switch (kind) {
    case 'wall':
      return member('wall', { start: [0, 0], end: [4, 0], thickness: 0.15, bottom: 0, top: 2.8, openings: [] }, extra);
    case 'floor':
    case 'ceiling':
      return member(kind, { outline: L_SHAPE, height: 0, thickness: 0.2 }, extra);
    case 'column':
      return member('column', { position: [0, 0], section: { shape: 'rect', width: 0.4, depth: 0.4, angle: 0 }, bottom: 0, top: 2.8 }, extra);
    case 'pipe':
      return member('pipe', { axis: [[0, 0, 1], [4, 0, 1], [4, 3, 1]], diameters: [0.1, 0.1] }, extra);
  }
}

describe('UT-2310 一覧の絞り込みは種類・確認の状態・確度の下限で、既定は却下を除くすべて', () => {
  const all = BIM_KINDS.flatMap((k) => BIM_STATES.flatMap((s) => [0.49, 0.5, 0.79, 0.8].map((c) => of(k, s, c))));
  it('a: 既定は rejected 以外で、N 件中 M 件の N・M を返す', () => {
    const r = visibleMembers(all, DEFAULT_BIM_FILTER, 'confidenceAsc');
    expect(r.members.every((m) => m.state !== 'rejected')).toBe(true);
    expect([r.total, r.shown]).toEqual([80, 60]);
  });
  it('b: 壁と承認だけ', () => {
    const r = visibleMembers(all, { kinds: new Set(['wall']), states: new Set(['approved']), confidence: 'all' }, 'kind');
    expect(r.members.every((m) => m.kind === 'wall' && m.state === 'approved')).toBe(true);
    expect([r.total, r.shown]).toEqual([80, 4]);
  });
  it('c: 確度 中以上は 0.5 以上、d: 高のみは 0.8 以上', () => {
    const c = visibleMembers(all, { ...DEFAULT_BIM_FILTER, confidence: 'medium' }, 'kind');
    expect(c.members.every((m) => m.evidence.confidence >= 0.5)).toBe(true);
    expect(c.shown).toBe(45);
    const d = visibleMembers(all, { ...DEFAULT_BIM_FILTER, confidence: 'high' }, 'kind');
    expect(d.members.every((m) => m.evidence.confidence >= 0.8)).toBe(true);
    expect(d.shown).toBe(15);
  });
  it('3D の重ねの入切は種類と確認の状態だけで決め、確度の段は 0.8・0.5 で分ける', () => {
    expect(isShown(of('wall', 'rejected', 0.1), DEFAULT_BIM_FILTER)).toBe(false);
    expect(isShown(of('wall', 'candidate', 0.1), DEFAULT_BIM_FILTER)).toBe(true);
    expect([0.49, 0.5, 0.79, 0.8].map(confidenceLevel)).toEqual(['low', 'medium', 'medium', 'high']);
  });
});

describe('UT-2311 並びは確度の低い順(既定)・高い順・種類の順で、主な寸法は種類ごとの値', () => {
  it('a: 3 つの並び', () => {
    const list = [of('pipe', 'candidate', 0.3), of('wall', 'candidate', 0.9), of('floor', 'candidate', 0.6)];
    const conf = (s: 'confidenceAsc' | 'confidenceDesc' | 'kind'): number[] => visibleMembers(list, DEFAULT_BIM_FILTER, s).members.map((m) => m.evidence.confidence);
    expect(conf('confidenceAsc')).toEqual([0.3, 0.6, 0.9]);
    expect(conf('confidenceDesc')).toEqual([0.9, 0.6, 0.3]);
    expect(visibleMembers([...list, of('ceiling', 'candidate', 0.5), of('column', 'candidate', 0.5)], DEFAULT_BIM_FILTER, 'kind').members.map((m) => m.kind)).toEqual(['wall', 'floor', 'ceiling', 'column', 'pipe']);
  });
  it('b: 壁 長さ × 厚み、床 面積、柱 断面(幅 × 奥行き・径)、配管 外径 × 長さ', () => {
    const values = (m: BimMember): [number, string][] => summaryOf(m).values.map((v) => [Number(v.value.toFixed(6)), v.unit]);
    expect(values(of('wall', 'candidate', 1))).toEqual([[4, 'm'], [150, 'mm']]);
    expect(values(of('floor', 'candidate', 1))).toEqual([[7, 'm2']]);
    expect(values(of('column', 'candidate', 1))).toEqual([[400, 'mm'], [400, 'mm']]);
    expect(values(member('column', { position: [0, 0], section: { shape: 'circle', diameter: 0.35 }, bottom: 0, top: 2.8 }))).toEqual([[350, 'mm']]);
    expect(values(of('pipe', 'candidate', 1))).toEqual([[100, 'mm'], [7, 'm']]);
  });
});

describe('UT-2703 一覧は種類 object で絞れ、summaryOf はオブジェクトに外接箱の長い辺・短い辺・高さを返す', () => {
  it('UT-2703 a 壁 2・オブジェクト 3 を種類 object で絞ると 3 つで、N が 5・M が 3', () => {
    const list = [of('wall', 'candidate', 0.9, 1), of('wall', 'approved', 0.9, 2), objectOf(1), objectOf(2), objectOf(3, { state: 'approved' })];
    const r = visibleMembers(list, { kinds: new Set(['object']), states: new Set(BIM_STATES), confidence: 'all' }, 'kind');
    expect(r.members.map((m) => m.kind)).toEqual(['object', 'object', 'object']);
    expect([r.total, r.shown]).toEqual([5, 3]);
    expect(DEFAULT_BIM_FILTER.kinds.has('object')).toBe(true);
  });
  it('UT-2703 b size (0.6, 1.0, 0.8) は長い辺 1.0・短い辺 0.6・高さ 0.8 の順', () => {
    expect(summaryOf(objectOf(1, { size: [0.6, 1.0, 0.8] }))).toEqual({ values: [{ value: 1.0, unit: 'm' }, { value: 0.6, unit: 'm' }, { value: 0.8, unit: 'm' }] });
  });
});
