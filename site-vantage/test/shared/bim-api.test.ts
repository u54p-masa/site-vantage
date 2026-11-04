// shared/bim-api.ts(詳細設計 §18.2.1〜§18.2.3・§18.3.1・§18.3.2、機能設計 §17.6)。部材は §18.2.1 の形を試験の中で直接組む。
// 「遠い座標」は同じ入力の x・y に (1e6, −1e6) を足したもの。
import { describe, expect, it } from 'vitest';
import {
  BIM_EXPORT_REASONS,
  BIM_JUDGE_REASONS,
  BIM_LIMITS,
  BIM_POINTS_REASONS,
  BIM_PREPARE_REASONS,
  BIM_REASONS,
  BIM_SAVE_REASONS,
  BIM_STOP_REASONS,
  applyChange,
  checkParams,
  parseBimDelete,
  parseBimExport,
  parseBimPoints,
  parseBimPrepare,
  parseBimRecord,
  parseBimUpdate,
  type BimKind,
  type BimMember,
  type BimParamsOf,
  type BimRecord,
  type BimRunRecord,
  type BimState,
  type ColumnParams,
  type PipeParams,
  type SlabParams,
  type WallOpening,
  type WallParams,
} from '../../src/shared/bim-api.ts';
import { CROP_MAX_SIZE, CROP_MIN_SIZE } from '../../src/shared/crop.ts';
import { ERROR_KINDS } from '../../src/shared/result.ts';

const FAR: readonly [number, number] = [1e6, -1e6];
const NOW = '2026-11-04T05:06:07.000Z';
const BEFORE = '2026-11-01T00:00:00.000Z';
let counter = 0;
const uuid = (): string => `00000000-0000-4000-8000-${(counter++).toString(16).padStart(12, '0')}`;

const wallP = (o: Partial<WallParams> = {}): WallParams => ({ start: [0, 0], end: [8, 0], thickness: 0.15, bottom: 0, top: 2.8, openings: [], ...o });
const square = (x0: number, y0: number, s: number): [number, number][] => [[x0, y0], [x0 + s, y0], [x0 + s, y0 + s], [x0, y0 + s]];
const slabP = (o: Partial<SlabParams> = {}): SlabParams => ({ outline: square(0, 0, 4), height: 2.8, thickness: 0.2, ...o });
const columnP = (o: Partial<ColumnParams> = {}): ColumnParams => ({ position: [2, 3], section: { shape: 'rect', width: 0.4, depth: 0.4, angle: 0 }, bottom: 0, top: 2.8, ...o });
const pipeP = (o: Partial<PipeParams> = {}): PipeParams => ({ axis: [[0, 0, 2.5], [4, 0, 2.5]], diameters: [0.1], ...o });
const open = (u: number, v: number, width: number, height: number, kind: WallOpening['kind'] = 'opening'): WallOpening => ({ id: uuid(), kind, u, v, width, height });

/** x・y に FAR を足した params。 */
function far<K extends BimKind>(kind: K, p: BimParamsOf[K]): BimParamsOf[K] {
  const m2 = (q: readonly [number, number]): [number, number] => [q[0] + FAR[0], q[1] + FAR[1]];
  switch (kind) {
    case 'wall': {
      const w = p as WallParams;
      return { ...w, start: m2(w.start), end: m2(w.end) } as unknown as BimParamsOf[K];
    }
    case 'floor':
    case 'ceiling': {
      const s = p as SlabParams;
      return { ...s, outline: s.outline.map(m2) } as unknown as BimParamsOf[K];
    }
    case 'column': {
      const c = p as ColumnParams;
      return { ...c, position: m2(c.position) } as unknown as BimParamsOf[K];
    }
    default: {
      const q = p as PipeParams;
      return { ...q, axis: q.axis.map((a) => [a[0] + FAR[0], a[1] + FAR[1], a[2]] as const) } as unknown as BimParamsOf[K];
    }
  }
}

/** 近い座標と遠い座標で同じ判定になることを確かめて、近い座標の判定を返す。 */
function both<K extends BimKind>(kind: K, p: BimParamsOf[K]): string | null {
  const near = checkParams(kind, p);
  expect(checkParams(kind, far(kind, p))).toBe(near);
  return near;
}

function member<K extends BimKind>(kind: K, params: BimParamsOf[K], state: BimState = 'candidate', fitted: BimParamsOf[K] = params): BimMember {
  return {
    id: uuid(),
    kind,
    seq: 1,
    params,
    state,
    fitted,
    defaultThickness: false,
    evidence: { confidence: 0.8, points: 1200, rmsMm: 3, p95Mm: 6, coverage: 0.7, labelRatio: 0.5, hullOutline: false, panoramas: [{ imageId: 7, visibleRatio: 0.9, distance: 3.2 }] },
    external: { plateRecordId: null, equipmentKey: null, poiId: null },
    runId: uuid(),
    changedAt: BEFORE,
    changedBy: 'fit',
  } as BimMember;
}

const deepFreeze = <T>(v: T): T => {
  if (typeof v === 'object' && v !== null) {
    for (const x of Object.values(v)) deepFreeze(x);
    Object.freeze(v);
  }
  return v;
};

const runRecord = (): BimRunRecord => ({
  kind: 'fit',
  runId: uuid(),
  at: BEFORE,
  range: { kind: 'crop', box: { center: [1, 2, 1], size: [4, 4, 3], yaw: 0 } },
  labels: [{ id: 'label-1', name: 'wall', kind: 1 }],
  datasets: [{ id: 3, version: null }],
  conditions: { seed: 0, voxel: 0.01, wallThickness: 0.15, slabThickness: 0.2 },
  inference: { version: '0.5.0', libs: [{ name: 'open3d', version: '0.19.0' }] },
  stats: { points: 50_000, thinned: 30_000, members: 5, byKind: { wall: 1, floor: 1 } },
  counts: { added: 5, replaced: 0, skipped: 0 },
});

const fiveMembers = (): BimMember[] => [
  member('wall', wallP({ openings: [open(1, 0, 0.9, 2.1, 'door')] })),
  member('floor', slabP({ height: 0 })),
  member('ceiling', slabP()),
  member('column', columnP()),
  member('pipe', pipeP()),
];

const goodRecord = (members: BimMember[] = fiveMembers(), runs: BimRunRecord[] = [runRecord()]): BimRecord => ({
  format: 'sv-bim',
  version: 1,
  members,
  nextSeq: { wall: 2, floor: 2, ceiling: 2, column: 2, pipe: 2, object: 1 },
  runs,
});

describe('UT-2200 壁の受け付ける値は長さ 0.05 m 以上・厚み 0.01〜2.0 m・上端 > 下端', () => {
  it('a 長さ 0.05 は受け、0.0499 は wallLength', () => {
    expect(both('wall', wallP({ end: [0.05, 0] }))).toBeNull();
    expect(both('wall', wallP({ end: [0.0499, 0] }))).toBe('wallLength');
  });
  it('b 厚み 0.01・2.0 は受け、0.0099・2.001 は thickness', () => {
    expect(both('wall', wallP({ thickness: 0.01 }))).toBeNull();
    expect(both('wall', wallP({ thickness: 2.0 }))).toBeNull();
    expect(both('wall', wallP({ thickness: 0.0099 }))).toBe('thickness');
    expect(both('wall', wallP({ thickness: 2.001 }))).toBe('thickness');
  });
  it('c 下端 0・上端 2.8 は受け、上端 = 下端・上端 < 下端は wallHeight', () => {
    expect(both('wall', wallP({ bottom: 0, top: 2.8 }))).toBeNull();
    expect(both('wall', wallP({ bottom: 1, top: 1 }))).toBe('wallHeight');
    expect(both('wall', wallP({ bottom: 2, top: 1 }))).toBe('wallHeight');
  });
});

describe('UT-2201 開口は幅と高さ 0.05 m 以上で壁の面の中に収まり、開口どうしの内部が重ならない', () => {
  const w = (openings: WallOpening[]): string | null => both('wall', wallP({ openings }));
  it('a・b 最小の大きさと壁の面の境ちょうどは受ける', () => {
    expect(w([open(0, 0, 0.05, 0.05)])).toBeNull();
    expect(w([open(7, 1.8, 1, 1)])).toBeNull();
  });
  it('c〜f の外れは違反の種類を指すコードで拒む', () => {
    expect(w([open(-0.001, 0, 1, 1)])).toBe('openingU');
    expect(w([open(7.001, 0, 1, 1)])).toBe('openingWidth');
    expect(w([open(0, 1.801, 1, 1)])).toBe('openingHeight');
    expect(w([open(0, 0, 0.0499, 1)])).toBe('openingWidth');
  });
  it('g 辺で接する 2 つは受け、h 内部が 1 cm 重なる 2 つは openingOverlap', () => {
    expect(w([open(0, 0, 1, 1), open(1, 0, 1, 1)])).toBeNull();
    expect(w([open(0, 0, 1, 1), open(0.99, 0, 1, 1)])).toBe('openingOverlap');
  });
  it('i 開口 100 件は受け、101 件は openingCount', () => {
    const many = (n: number): WallOpening[] => Array.from({ length: n }, (_, i) => open((i % 50) * 0.16, i < 50 ? 0 : 1.4, 0.1, 0.1));
    expect(w(many(100))).toBeNull();
    expect(w(many(101))).toBe('openingCount');
  });
});

describe('UT-2202 床と天井の輪郭は頂点 3〜500・自分と交差しない・面積 0.01 m² 以上で、向きを変えない', () => {
  const ring = (n: number): [number, number][] => Array.from({ length: n }, (_, i) => [5 * Math.cos((2 * Math.PI * i) / n), 5 * Math.sin((2 * Math.PI * i) / n)]);
  it('a 頂点 3・500 は受け、2・501 は outlineVertices', () => {
    for (const kind of ['floor', 'ceiling'] as const) {
      expect(both(kind, slabP({ outline: ring(3) }))).toBeNull();
      expect(both(kind, slabP({ outline: ring(500) }))).toBeNull();
      expect(both(kind, slabP({ outline: ring(2) }))).toBe('outlineVertices');
      expect(both(kind, slabP({ outline: ring(501) }))).toBe('outlineVertices');
    }
  });
  it('b 蝶ネクタイ形は outlineSelfIntersect、c 凹の L 字は受ける', () => {
    expect(both('floor', slabP({ outline: [[0, 0], [2, 2], [2, 0], [0, 2]] }))).toBe('outlineSelfIntersect');
    expect(both('floor', slabP({ outline: [[0, 0], [4, 0], [4, 1], [1, 1], [1, 4], [0, 4]] }))).toBeNull();
  });
  it('d 面積 0.01 は受け、0.0099 は outlineArea', () => {
    expect(both('floor', slabP({ outline: [[0, 0], [0.2, 0], [0, 0.1]] }))).toBeNull();
    expect(both('floor', slabP({ outline: [[0, 0], [0.2, 0], [0, 0.099]] }))).toBe('outlineArea');
  });
  it('e 厚み 0.01・2.0 は受け、0.0099 は thickness', () => {
    expect(both('ceiling', slabP({ thickness: 0.01 }))).toBeNull();
    expect(both('ceiling', slabP({ thickness: 2.0 }))).toBeNull();
    expect(both('ceiling', slabP({ thickness: 0.0099 }))).toBe('thickness');
  });
  it('f 時計回りと反時計回りの両方を受け、輪郭は渡した順のまま', () => {
    const ccw = square(0, 0, 4);
    const cw = [...ccw].reverse();
    const pc = slabP({ outline: ccw });
    const pw = slabP({ outline: cw });
    expect(both('floor', pc)).toBeNull();
    expect(both('floor', pw)).toBeNull();
    const m = member('floor', pw);
    const r = applyChange(m, { op: 'edit', params: pw }, NOW);
    expect(r.ok && r.member.kind === 'floor' && r.member.params.outline).toEqual(cw);
  });
});

describe('UT-2203 柱の寸法は 0.01 m 以上で上端 > 下端、断面は矩形か円の 2 つだけ', () => {
  it('a・b 寸法 0.01 は受け、0.0099 は columnSize', () => {
    expect(both('column', columnP({ section: { shape: 'rect', width: 0.01, depth: 0.01, angle: 0 } }))).toBeNull();
    expect(both('column', columnP({ section: { shape: 'rect', width: 0.0099, depth: 0.4, angle: 0 } }))).toBe('columnSize');
    expect(both('column', columnP({ section: { shape: 'rect', width: 0.4, depth: 0.0099, angle: 0 } }))).toBe('columnSize');
    expect(both('column', columnP({ section: { shape: 'circle', diameter: 0.01 } }))).toBeNull();
    expect(both('column', columnP({ section: { shape: 'circle', diameter: 0.0099 } }))).toBe('columnSize');
  });
  it('c angle 0・π・−10 は全部受ける', () => {
    for (const angle of [0, Math.PI, -10]) expect(both('column', columnP({ section: { shape: 'rect', width: 0.4, depth: 0.4, angle } }))).toBeNull();
  });
  it('d 上端 = 下端は columnHeight、e hex・f diameter だけの矩形は sectionShape', () => {
    expect(both('column', columnP({ bottom: 1, top: 1 }))).toBe('columnHeight');
    expect(checkParams('column', { ...columnP(), section: { shape: 'hex', width: 0.4 } })).toBe('sectionShape');
    expect(checkParams('column', { ...columnP(), section: { shape: 'rect', diameter: 0.4 } })).toBe('sectionShape');
  });
});

describe('UT-2204 配管は頂点 2〜100・区間の長さ 0.01 m 以上・外径 0.005〜2 m・外径の数 = 頂点の数 − 1', () => {
  const line = (n: number): PipeParams => ({ axis: Array.from({ length: n }, (_, i) => [i * 0.5, 0, 2.5] as const), diameters: Array.from({ length: Math.max(0, n - 1) }, () => 0.1) });
  it('a 頂点 2・100 は受け、1・101 は pipeVertices', () => {
    expect(both('pipe', line(2))).toBeNull();
    expect(both('pipe', line(100))).toBeNull();
    expect(both('pipe', line(1))).toBe('pipeVertices');
    expect(both('pipe', line(101))).toBe('pipeVertices');
  });
  it('b 区間の長さ 0.01 は受け、0.0099(z だけが違う区間を含む)は pipeSegment', () => {
    expect(both('pipe', pipeP({ axis: [[0, 0, 0], [0.01, 0, 0]] }))).toBeNull();
    expect(both('pipe', pipeP({ axis: [[0, 0, 0], [0.0099, 0, 0]] }))).toBe('pipeSegment');
    expect(both('pipe', pipeP({ axis: [[0, 0, 0], [0, 0, 0.01]] }))).toBeNull();
    expect(both('pipe', pipeP({ axis: [[0, 0, 0], [0, 0, 0.0099]] }))).toBe('pipeSegment');
  });
  it('c 外径 0.005・2 は受け、0.0049・2.001 は pipeDiameter', () => {
    expect(both('pipe', pipeP({ diameters: [0.005] }))).toBeNull();
    expect(both('pipe', pipeP({ diameters: [2] }))).toBeNull();
    expect(both('pipe', pipeP({ diameters: [0.0049] }))).toBe('pipeDiameter');
    expect(both('pipe', pipeP({ diameters: [2.001] }))).toBe('pipeDiameter');
  });
  it('d 頂点 3 に外径 1 つと 3 つは pipeDiameterCount', () => {
    const axis = line(3).axis;
    expect(both('pipe', { axis, diameters: [0.1] })).toBe('pipeDiameterCount');
    expect(both('pipe', { axis, diameters: [0.1, 0.1, 0.1] })).toBe('pipeDiameterCount');
  });
});

describe('UT-2205 どの種類も数値は有限で、座標の絶対値は 1e7 m まで', () => {
  /** params の数値の欄の場所(パスの列)。 */
  const numberPaths = (v: unknown, path: (string | number)[] = []): (string | number)[][] => {
    if (typeof v === 'number') return [path];
    if (Array.isArray(v)) return v.flatMap((x, i) => numberPaths(x, [...path, i]));
    if (typeof v === 'object' && v !== null) return Object.entries(v).flatMap(([k, x]) => numberPaths(x, [...path, k]));
    return [];
  };
  const setAt = (v: unknown, path: (string | number)[], value: number): unknown => {
    const copy = JSON.parse(JSON.stringify(v)) as Record<string | number, unknown>;
    let o = copy as Record<string | number, unknown>;
    for (const k of path.slice(0, -1)) o = o[k] as Record<string | number, unknown>;
    o[path[path.length - 1]!] = value;
    return copy;
  };
  const samples: [BimKind, unknown][] = [
    ['wall', wallP({ openings: [open(1, 0, 0.9, 2.1, 'door')] })],
    ['floor', slabP()],
    ['ceiling', slabP()],
    ['column', columnP()],
    ['pipe', pipeP()],
  ];
  it('NaN・±Infinity は全部の欄で拒み、入力を書き換えない', () => {
    for (const [kind, p] of samples) {
      const before = JSON.stringify(p);
      expect(checkParams(kind, p)).toBeNull();
      for (const path of numberPaths(p)) {
        for (const bad of [Number.NaN, Infinity, -Infinity]) expect(checkParams(kind, setAt(p, path, bad))).not.toBeNull();
      }
      expect(JSON.stringify(p)).toBe(before);
    }
  });
  it('壁の始点の x は ±1e7 を受け 1e7 + 1 を拒み、配管の頂点の z の 1e7 + 1 を拒む', () => {
    expect(checkParams('wall', wallP({ start: [1e7, 0], end: [1e7 - 8, 0] }))).toBeNull();
    expect(checkParams('wall', wallP({ start: [-1e7, 0], end: [-1e7 + 8, 0] }))).toBeNull();
    expect(checkParams('wall', wallP({ start: [1e7 + 1, 0], end: [1e7 - 8, 0] }))).toBe('coordRange');
    expect(checkParams('pipe', pipeP({ axis: [[0, 0, 1e7 + 1], [4, 0, 1e7 + 1]] }))).toBe('coordRange');
  });
});

describe('UT-2206 approve・reject・revert は表の状態だけを受け、他は拒む', () => {
  const accepted: Record<string, BimState> = { 'candidate/approve': 'approved', 'candidate/reject': 'rejected', 'edited/reject': 'rejected', 'approved/revert': 'candidate', 'rejected/revert': 'candidate', 'edited/revert': 'candidate' };
  for (const state of ['candidate', 'approved', 'edited', 'rejected'] as const) {
    for (const op of ['approve', 'reject', 'revert'] as const) {
      const key = `${state}/${op}`;
      it(key, () => {
        const r = applyChange(member('wall', wallP(), state), { op }, NOW);
        if (key in accepted) {
          expect(r.ok).toBe(true);
          if (r.ok) {
            expect(r.member.state).toBe(accepted[key]);
            expect(r.member.changedAt).toBe(NOW);
            expect(r.member.changedBy).toBe(op);
          }
        } else {
          expect(r).toEqual({ ok: false, reason: 'transition' });
        }
      });
    }
  }
});

describe('UT-2207 edited の revert は params を fitted へ戻し、他の状態の revert は params を変えない', () => {
  const fitted = wallP();
  const params = wallP({ thickness: 0.3 });
  it('a edited は params が fitted と等しい別のオブジェクトになる', () => {
    const m = member('wall', params, 'edited', fitted);
    const r = applyChange(m, { op: 'revert' }, NOW);
    expect(r.ok).toBe(true);
    if (!r.ok) return;
    expect(r.member.params).toEqual(fitted);
    expect(r.member.params).not.toBe(m.fitted);
    for (const k of ['id', 'seq', 'fitted', 'evidence', 'runId'] as const) expect(r.member[k]).toEqual(m[k]);
  });
  it('b approved・c rejected は params が元のまま', () => {
    for (const state of ['approved', 'rejected'] as const) {
      const m = member('wall', params, state, fitted);
      const r = applyChange(m, { op: 'revert' }, NOW);
      expect(r.ok && r.member.params).toEqual(params);
      if (r.ok) for (const k of ['id', 'seq', 'fitted', 'evidence', 'runId'] as const) expect(r.member[k]).toEqual(m[k]);
    }
  });
});

describe('UT-2208 edit・move はどの状態からも edited にし、checkParams を通らない値は拒む', () => {
  const o = open(1, 0, 0.9, 2.1, 'door');
  for (const state of ['candidate', 'approved', 'edited', 'rejected'] as const) {
    it(state, () => {
      const m = deepFreeze(member('wall', wallP({ openings: [o] }), state));
      const a = applyChange(m, { op: 'edit', params: wallP({ openings: [{ ...o, width: 1.0 }] }) }, NOW);
      expect(a.ok && [a.member.state, a.member.changedBy, (a.member.params as WallParams).openings[0]!.id]).toEqual(['edited', 'edit', o.id]);
      const b = applyChange(m, { op: 'move', params: wallP({ start: [1, 1], end: [9, 1], openings: [o] }) }, NOW);
      expect(b.ok && [b.member.state, b.member.changedBy]).toEqual(['edited', 'move']);
      const c = applyChange(m, { op: 'edit', params: wallP({ thickness: 0.005 }) }, NOW);
      expect(c).toEqual({ ok: false, reason: 'thickness' });
    });
  }
});

describe('UT-2209 parseBimRecord は読めない記録を corrupt、新しい版を newerFormat に分ける', () => {
  const enc = (v: unknown): Uint8Array => new TextEncoder().encode(JSON.stringify(v));
  it('a 5 種類の部材と kind fit の実行の記録 1 件を持つ正しい記録は読める', () => {
    const r = parseBimRecord(enc(goodRecord()));
    expect(r.ok).toBe(true);
    expect(r.ok && r.record.members.map((m) => m.kind)).toEqual(['wall', 'floor', 'ceiling', 'column', 'pipe']);
  });
  it('b〜e は corrupt', () => {
    expect(parseBimRecord(new Uint8Array([0xff, 0xfe, 0x00]))).toEqual({ ok: false, reason: 'corrupt' });
    expect(parseBimRecord(enc({ ...goodRecord(), format: 'sv-other' }))).toEqual({ ok: false, reason: 'corrupt' });
    expect(parseBimRecord(enc({ ...goodRecord(), members: {} }))).toEqual({ ok: false, reason: 'corrupt' });
    const ms = fiveMembers();
    expect(parseBimRecord(enc(goodRecord([...ms, { ...ms[0]!, seq: 9 } as BimMember])))).toEqual({ ok: false, reason: 'corrupt' });
  });
  it('f 部材 10,000 件は読め、10,001 件は corrupt', () => {
    const many = (n: number): BimMember[] => Array.from({ length: n }, () => member('column', columnP()));
    expect(parseBimRecord(goodRecord(many(BIM_LIMITS.members))).ok).toBe(true);
    expect(parseBimRecord(goodRecord(many(BIM_LIMITS.members + 1)))).toEqual({ ok: false, reason: 'corrupt' });
  });
  it('g runs 100 件は読め、101 件は corrupt', () => {
    const runs = (n: number): BimRunRecord[] => Array.from({ length: n }, () => runRecord());
    expect(parseBimRecord(goodRecord(fiveMembers(), runs(100))).ok).toBe(true);
    expect(parseBimRecord(goodRecord(fiveMembers(), runs(101)))).toEqual({ ok: false, reason: 'corrupt' });
  });
  it('h version 2 は newerFormat で version を返し、i version 0 は corrupt', () => {
    expect(parseBimRecord(enc({ ...goodRecord(), version: 2 }))).toEqual({ ok: false, reason: 'newerFormat', version: 2 });
    expect(parseBimRecord(enc({ ...goodRecord(), version: 0 }))).toEqual({ ok: false, reason: 'corrupt' });
  });
  it('j 実行の記録から kind を除くと corrupt', () => {
    const { kind: _kind, ...rest } = runRecord();
    expect(parseBimRecord(enc(goodRecord(fiveMembers(), [rest as BimRunRecord])))).toEqual({ ok: false, reason: 'corrupt' });
  });
});

describe('UT-2210 記録の部材の項目の範囲を確かめる(UUID・seq・確度・外部のキー・パノラマ)', () => {
  const withMember = (patch: (m: Record<string, unknown>) => void): ReturnType<typeof parseBimRecord> => {
    const ms = fiveMembers();
    const m = JSON.parse(JSON.stringify(ms[0])) as Record<string, unknown>;
    patch(m);
    return parseBimRecord(goodRecord([m as unknown as BimMember, ...ms.slice(1)]));
  };
  const ev = (m: Record<string, unknown>): Record<string, unknown> => m['evidence'] as Record<string, unknown>;
  const pano = { imageId: 1, visibleRatio: 0.6, distance: 2 };
  it('labelRatio null・256 字・パノラマ 5 件は読める', () => {
    expect(withMember((m) => (ev(m)['labelRatio'] = null)).ok).toBe(true);
    expect(withMember((m) => (m['external'] = { plateRecordId: 'x'.repeat(256), equipmentKey: null, poiId: null })).ok).toBe(true);
    expect(withMember((m) => (ev(m)['panoramas'] = Array(5).fill(pano))).ok).toBe(true);
  });
  it('a〜c の範囲の外・257 字・6 件・f・g は corrupt', () => {
    const bad: ((m: Record<string, unknown>) => void)[] = [
      (m) => (m['id'] = (m['id'] as string).toUpperCase().replace('0000-4000', 'ABCD-4000')),
      (m) => (m['seq'] = 0),
      (m) => (ev(m)['confidence'] = 1.01),
      (m) => (ev(m)['coverage'] = -0.01),
      (m) => (m['external'] = { plateRecordId: null, equipmentKey: 'x'.repeat(257), poiId: null }),
      (m) => (ev(m)['panoramas'] = Array(6).fill(pano)),
      (m) => (m['state'] = 'draft'),
      (m) => (m['changedBy'] = 'copy'),
    ];
    for (const f of bad) expect(withMember(f)).toEqual({ ok: false, reason: 'corrupt' });
  });
});

const BOX = { center: [1, 2, 1], size: [4, 4, 3], yaw: 0 };
const okPrepare = (o: Record<string, unknown> = {}): Record<string, unknown> => ({ handle: 1, kind: 'fit', range: { kind: 'crop', box: BOX }, labels: [], estimate: 100_000, ...o });

describe('UT-2211 bim:prepare の引数は範囲の形・辺の大きさ・ラベル 16 件・種類 1〜7・見積もりを確かめる', () => {
  it('a crop と floor(floorIndex 付き)の正しい範囲は通る', () => {
    expect(parseBimPrepare(okPrepare())).not.toBeNull();
    expect((parseBimPrepare(okPrepare({ range: { kind: 'floor', floorIndex: 2, box: BOX } })) as { range?: unknown } | null)?.range).toEqual({ kind: 'floor', floorIndex: 2, box: BOX });
  });
  it('b 辺が CROP_MIN_SIZE・CROP_MAX_SIZE は通り、その外側は拒む', () => {
    for (const s of [CROP_MIN_SIZE, CROP_MAX_SIZE]) expect(parseBimPrepare(okPrepare({ range: { kind: 'crop', box: { ...BOX, size: [s, s, s] } } }))).not.toBeNull();
    for (const s of [CROP_MIN_SIZE * 0.99, CROP_MAX_SIZE * 1.01]) expect(parseBimPrepare(okPrepare({ range: { kind: 'crop', box: { ...BOX, size: [s, 4, 4] } } }))).toBeNull();
  });
  it('c labels 16 件は通り、17 件は拒む', () => {
    const labels = (n: number): unknown[] => Array.from({ length: n }, (_, i) => ({ labelId: `l${i}`, kind: 1 }));
    expect(parseBimPrepare(okPrepare({ labels: labels(16) }))).not.toBeNull();
    expect(parseBimPrepare(okPrepare({ labels: labels(17) }))).toBeNull();
  });
  it('d kind 1・7 は通り、0・8 は拒む', () => {
    for (const kind of [1, 7]) expect(parseBimPrepare(okPrepare({ labels: [{ labelId: 'a', kind }] }))).not.toBeNull();
    for (const kind of [0, 8]) expect(parseBimPrepare(okPrepare({ labels: [{ labelId: 'a', kind }] }))).toBeNull();
  });
  it('e estimate 0・2^53 − 1 は通り、−1・1.5・2^53 は拒む', () => {
    for (const estimate of [0, 2 ** 53 - 1]) expect(parseBimPrepare(okPrepare({ estimate }))).not.toBeNull();
    for (const estimate of [-1, 1.5, 2 ** 53]) expect(parseBimPrepare(okPrepare({ estimate }))).toBeNull();
  });
  it('f kind が room の範囲は拒む', () => {
    expect(parseBimPrepare(okPrepare({ range: { kind: 'room', box: BOX } }))).toBeNull();
  });
});

describe('UT-2212 bim:points・bim:update・bim:delete・bim:export の引数の境', () => {
  const RUN = '0b0f4a3e-1c2d-4e5f-8a9b-0c1d2e3f4a5b';
  it('a bim:points の count と長さ', () => {
    const p = (count: number, len: number): unknown => parseBimPoints({ runId: RUN, seq: 0, count, bytes: new Uint8Array(len) });
    expect(p(0, 0)).toBeNull();
    for (const count of [1, 2_000_000]) {
      expect(p(count, count * 13)).not.toBeNull();
      expect(p(count, count * 16)).not.toBeNull();
      expect(p(count, count * 13 + 1)).toBeNull();
      expect(p(count, count * 13 - 1)).toBeNull();
    }
    expect(p(2_000_001, 2_000_001 * 13)).toBeNull();
  });
  it('b bim:update の changes 10,000 件は通り、10,001 件・op swap・UUID でない opId は拒む', () => {
    const change = (op = 'approve'): Record<string, unknown> => ({ id: uuid(), op, basis: BEFORE });
    const u = (changes: unknown[], opId = RUN): unknown => parseBimUpdate({ handle: 1, changes, version: 'v1', opId });
    expect(u(Array.from({ length: 10_000 }, () => change()))).not.toBeNull();
    expect(u(Array.from({ length: 10_001 }, () => change()))).toBeNull();
    expect(u([change('swap')])).toBeNull();
    expect(u([change()], 'not-a-uuid')).toBeNull();
  });
  it('c bim:delete は ids か all の片方だけ', () => {
    expect(parseBimDelete({ handle: 1, ids: [RUN], version: 'v1' })).not.toBeNull();
    expect(parseBimDelete({ handle: 1, all: true, version: 'v1' })).not.toBeNull();
    expect(parseBimDelete({ handle: 1, ids: [RUN], all: true, version: 'v1' })).toBeNull();
    expect(parseBimDelete({ handle: 1, version: 'v1' })).toBeNull();
  });
  it('d bim:export の format と kindNames(6 種類、各 1〜32 字)', () => {
    const names = (o: Record<string, string> = {}): Record<string, string> => ({ wall: '壁', floor: '床', ceiling: '天井', column: '柱', pipe: '配管', object: 'オブジェクト', ...o });
    const e = (format: string, kindNames: Record<string, string>): unknown => parseBimExport({ handle: 1, format, requestId: RUN, kindNames });
    expect(e('ifc', names())).not.toBeNull();
    expect(e('glb', names())).not.toBeNull();
    expect(e('obj', names())).toBeNull();
    expect(e('ifc', names({ wall: 'x' }))).not.toBeNull();
    expect(e('ifc', names({ wall: 'x'.repeat(32) }))).not.toBeNull();
    expect(e('ifc', names({ wall: '' }))).toBeNull();
    expect(e('ifc', names({ wall: 'x'.repeat(33) }))).toBeNull();
    const { object: _o, ...five } = names();
    expect(e('ifc', five)).toBeNull();
  });
});

describe('UT-2213 理由のコードは §18.3.2 の表の集合で、Result の種別に bim がある', () => {
  it('集合が一致し、ERROR_KINDS に bim がある', () => {
    const table = [
      'notInstalled', 'cpuFormUnusable', 'bimUnsupported', 'probing', 'busy', 'rangeMismatch', 'tooManyPoints', 'tooFewPoints', 'disk', 'labelVersion', 'recordReadOnly', 'badRange',
      'cloudUnreadable', 'inputIncomplete', 'inferenceDown', 'inferenceResponse', 'memory', 'timeout', 'tooLarge', 'nothingToExport', 'schemaInvalid', 'writeFailed',
      'objectsUnsupported', 'noMembers', 'objectMissing', 'objectUnreadable', 'joinTooLarge', 'noClusters', 'splitTooSmall',
    ];
    expect(new Set(BIM_REASONS)).toEqual(new Set(table));
    expect(BIM_REASONS.length).toBe(table.length);
    const union = new Set([...BIM_JUDGE_REASONS, ...BIM_PREPARE_REASONS, ...BIM_POINTS_REASONS, ...BIM_STOP_REASONS, ...BIM_SAVE_REASONS, ...BIM_EXPORT_REASONS]);
    expect(union).toEqual(new Set(table));
    expect(ERROR_KINDS).toContain('bim');
  });
});

describe('UT-W1200 checkParams の種類の判別と各規則の分岐', () => {
  it('a kind と params の形が合わない・b 知らない kind は拒む', () => {
    expect(checkParams('wall', slabP())).toBe('shape');
    expect(checkParams('beam', wallP())).toBe('shape');
    expect(checkParams('wall', null)).toBe('shape');
  });
  it('c 開口の中で最初に見つかった違反のコードを返す', () => {
    const w = (o: WallOpening): string | null => checkParams('wall', wallP({ openings: [o] }));
    expect(w(open(-1, -1, 0.01, 0.01))).toBe('openingU');
    expect(w(open(0, -1, 0.01, 0.01))).toBe('openingWidth');
    expect(w(open(0, -1, 1, 0.01))).toBe('openingV');
    expect(w(open(0, 0, 1, 0.01))).toBe('openingHeight');
    expect(checkParams('wall', wallP({ openings: [open(0, 0, 1, 1), open(0.5, 0.5, 1, 1)] }))).toBe('openingOverlap');
  });
  it('d 隣でない辺が端点で触れる輪郭と共線で重なる輪郭は交差として拒む', () => {
    // 頂点 (2,0) で隣でない 2 辺が触れる。
    expect(checkParams('floor', slabP({ outline: [[0, 0], [2, 0], [4, 0], [4, 2], [2, 0], [0, 2]] }))).toBe('outlineSelfIntersect');
    // 辺 (0,0)-(4,0) と (3,0)-(1,0) が共線で重なる。
    expect(checkParams('floor', slabP({ outline: [[0, 0], [4, 0], [4, 2], [3, 0], [1, 0], [0, 2]] }))).toBe('outlineSelfIntersect');
  });
});

describe('UT-W1201 applyChange の拒否の分岐(知らない操作・params の無い edit)', () => {
  const m = member('wall', wallP());
  it('a op が promote', () => expect(applyChange(m, { op: 'promote' }, NOW)).toEqual({ ok: false, reason: 'op' }));
  it('b params の無い edit と move', () => {
    expect(applyChange(m, { op: 'edit' }, NOW)).toEqual({ ok: false, reason: 'params' });
    expect(applyChange(m, { op: 'move' }, NOW)).toEqual({ ok: false, reason: 'params' });
  });
  it('c 壁に柱の params の edit', () => {
    const r = applyChange(m, { op: 'edit', params: columnP() }, NOW);
    expect(r.ok).toBe(false);
    expect('member' in r).toBe(false);
  });
});

describe('UT-W1203 parseBimRecord の版と形の分岐', () => {
  it('a version が 1.5・文字列の 1・無いは corrupt', () => {
    for (const version of [1.5, '1', undefined]) expect(parseBimRecord({ ...goodRecord(), version })).toEqual({ ok: false, reason: 'corrupt' });
  });
  it('b format が無いは corrupt', () => {
    const { format: _f, ...rest } = goodRecord();
    expect(parseBimRecord(rest)).toEqual({ ok: false, reason: 'corrupt' });
  });
  it('c runs の range の kind が box は corrupt', () => {
    const run = { ...runRecord(), range: { kind: 'box', box: BOX } };
    expect(parseBimRecord(goodRecord(fiveMembers(), [run as unknown as BimRunRecord]))).toEqual({ ok: false, reason: 'corrupt' });
  });
});
