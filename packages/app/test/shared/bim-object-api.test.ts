// オブジェクトの型と検証・確認の状態・名前・条件・印のファイル・記録が参照するファイル・口の引数(詳細設計 §20.2・§20.3.1)。
// オブジェクトは §20.2.1 の形を試験の中で直接組む。印のファイルは DataView で組み、試験ベクトル bim-object-files.json は TS の側の照合(UT-2614)だけで読む。
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import {
  BIM_LIMITS,
  type BimMember,
  type BimRecord,
  type BimRunRecord,
  applyChange,
  bimRecordFiles,
  encodeBimRecord,
  parseBimExport,
  parseBimFit,
  parseBimLoad,
  parseBimPoints,
  parseBimPrepare,
  parseBimRecord,
  parseBimUpdate,
} from '../../src/shared/bim-api.ts';
import {
  BIM_FILE_HASH_DIGITS,
  BIM_MARKS_VERSION,
  BIM_OBJECTS_CONSTANTS,
  BIM_OBJECTS_DEFAULTS,
  type BimObject,
  applyObjectChange,
  applyObjectConditionsPatch,
  checkObjectConditions,
  objectDisplayName,
  parseMarks,
  readObjectConditions,
} from '../../src/shared/bim-object-api.ts';

const NOW = '2026-11-04T01:02:03.000Z';
const BEFORE = '2026-11-01T00:00:00.000Z';
const id = (n: number): string => `00000000-0000-4000-8000-${String(n).padStart(12, '0')}`;
const RUN = id(9000);
const HASH = 'ab'.repeat(32);
const NO_EXTERNAL = { plateRecordId: null, equipmentKey: null, poiId: null };

type Obj = Record<string, unknown>;
const clone = <T>(v: T): T => JSON.parse(JSON.stringify(v)) as T;

function object(n = 1, over: Obj = {}): Obj {
  const oid = id(n);
  return {
    id: oid,
    kind: 'object',
    seq: n,
    state: 'candidate',
    name: null,
    nameCandidate: { labelId: 'label-1', name: 'cabinet', ratio: 0.6 },
    box: { center: [1, 2, 0.5], size: [1, 0.6, 0.8], yaw: 0 },
    mesh: { file: `${oid}-${'0123456789abcdef'}.glb`, size: 1000, sha256: HASH },
    marks: { file: `${oid}-${'fedcba9876543210'}.svm`, size: 40, sha256: HASH },
    touching: [id(5000)],
    points: 1200,
    meshing: { depth: 8, voxel: 0.02, simplified: false },
    evidence: { confidence: 0.8, repPoints: 600, labelRatio: 0.6, filledRatio: 0.1, filled: [{ memberId: id(5000), face: 'floor', points: 30 }], membrane: { panoramas: 2, removed: 3 } },
    external: { ...NO_EXTERNAL },
    runId: RUN,
    changedAt: BEFORE,
    changedBy: 'objectify',
    ...over,
  };
}

function wall(n: number, over: Obj = {}): Obj {
  const params = { start: [0, 0], end: [4, 0], thickness: 0.15, bottom: 0, top: 2.8, openings: [] };
  return {
    id: id(n),
    kind: 'wall',
    seq: n,
    params,
    state: 'candidate',
    fitted: clone(params),
    defaultThickness: false,
    evidence: { confidence: 0.9, points: 100, rmsMm: 1, p95Mm: 2, coverage: 0.5, labelRatio: null, hullOutline: false, panoramas: [] },
    external: { ...NO_EXTERNAL },
    runId: RUN,
    changedAt: BEFORE,
    changedBy: 'fit',
    ...over,
  };
}

function record(members: Obj[], over: Obj = {}): Obj {
  return { format: 'sv-bim', version: 1, members, nextSeq: { wall: 2, floor: 1, ceiling: 1, column: 1, pipe: 1, object: 3 }, runs: [], ...over };
}

const parse = (members: Obj[], over: Obj = {}) => parseBimRecord(record(members, over));
const reads = (o: Obj): boolean => parse([o]).ok;
const asObject = (o: Obj): BimObject => o as unknown as BimObject;

function deepFreeze<T>(v: T): T {
  if (typeof v === 'object' && v !== null) {
    for (const x of Object.values(v)) deepFreeze(x);
    Object.freeze(v);
  }
  return v;
}

describe('UT-2600 parseBimRecord は members を kind で部材とオブジェクトに分けて読み、オブジェクトに params を求めない', () => {
  it('a 壁 1・オブジェクト 2 の正しい記録は読め、オブジェクトの項目が渡した値のまま', () => {
    const objs = [object(1), object(2, { name: '棚', nameCandidate: null })];
    const r = parse([wall(100), ...objs]);
    expect(r.ok).toBe(true);
    if (!r.ok) return;
    const got = r.record.members.filter((m) => m.kind === 'object') as BimObject[];
    expect(got).toHaveLength(2);
    for (const [i, o] of got.entries()) {
      for (const k of ['name', 'nameCandidate', 'box', 'mesh', 'marks', 'touching', 'points', 'meshing', 'evidence'] as const) expect(o[k]).toEqual(objs[i]![k]);
    }
  });
  it('b box の無いオブジェクトは corrupt', () => {
    const o = object(1);
    delete o['box'];
    expect(parse([wall(100), o, object(2)])).toEqual({ ok: false, reason: 'corrupt' });
  });
  it('c kind が objekt は corrupt', () => {
    expect(parse([wall(100), object(1, { kind: 'objekt' }), object(2)])).toEqual({ ok: false, reason: 'corrupt' });
  });
  it('d 壁の kind を object にした(params を持ち box が無い)ものは corrupt', () => {
    expect(parse([wall(100, { kind: 'object' }), object(1), object(2)])).toEqual({ ok: false, reason: 'corrupt' });
  });
});

describe('UT-2601 オブジェクトの項目の範囲(名前の候補・外接箱・接している部材・面張りの条件・根拠)', () => {
  const box = (b: Obj): Obj => object(1, { box: { center: [1, 2, 0.5], size: [1, 0.6, 0.8], yaw: 0, ...b } });
  const ev = (e: Obj): Obj => object(1, { evidence: { ...(object(1)['evidence'] as Obj), ...e } });
  it('a size の 1 辺 0 は corrupt、1e-9 は読める', () => {
    expect(reads(box({ size: [0, 0.6, 0.8] }))).toBe(false);
    expect(reads(box({ size: [1e-9, 0.6, 0.8] }))).toBe(true);
  });
  it('b yaw 0・π/2 − 1e-9 は読め、π/2・−1e-9 は corrupt', () => {
    expect(reads(box({ yaw: 0 }))).toBe(true);
    expect(reads(box({ yaw: Math.PI / 2 - 1e-9 }))).toBe(true);
    expect(reads(box({ yaw: Math.PI / 2 }))).toBe(false);
    expect(reads(box({ yaw: -1e-9 }))).toBe(false);
  });
  it('c touching 100 件は読め、101 件・同じ ID 2 つは corrupt', () => {
    const ids = (n: number): string[] => Array.from({ length: n }, (_, i) => id(6000 + i));
    expect(reads(object(1, { touching: ids(100) }))).toBe(true);
    expect(reads(object(1, { touching: ids(101) }))).toBe(false);
    expect(reads(object(1, { touching: [id(6000), id(6000)] }))).toBe(false);
  });
  it('d meshing.depth 8 は読め、8.5 は corrupt', () => {
    expect(reads(object(1, { meshing: { depth: 8, voxel: 0.02, simplified: true } }))).toBe(true);
    expect(reads(object(1, { meshing: { depth: 8.5, voxel: 0.02, simplified: true } }))).toBe(false);
  });
  it('e confidence 1.01・filledRatio −0.01 は corrupt、labelRatio null は読める', () => {
    expect(reads(ev({ confidence: 1.01 }))).toBe(false);
    expect(reads(ev({ labelRatio: null }))).toBe(true);
    expect(reads(ev({ filledRatio: -0.01 }))).toBe(false);
  });
  it('f evidence.membrane null は読める', () => {
    expect(reads(ev({ membrane: null }))).toBe(true);
  });
  it('g nameCandidate.ratio 1.01 は corrupt、nameCandidate null は読める', () => {
    expect(reads(object(1, { nameCandidate: { labelId: 'label-1', name: 'cabinet', ratio: 1.01 } }))).toBe(false);
    expect(reads(object(1, { nameCandidate: null }))).toBe(true);
  });
});

describe('UT-2602 mesh・marks のファイルの参照は <ID>-<16 桁>.glb / .svm の名前と大きさ・SHA-256 を持つ', () => {
  const oid = id(1);
  const withMesh = (file: string): Obj => object(1, { mesh: { file, size: 1000, sha256: HASH } });
  it('a <ID>-<16 桁の 16 進>.glb は読める', () => {
    expect(reads(withMesh(`${oid}-0123456789abcdef.glb`))).toBe(true);
  });
  it('b 15 桁・c 拡張子 .png・d ../ 付きは corrupt', () => {
    expect(reads(withMesh(`${oid}-0123456789abcde.glb`))).toBe(false);
    expect(reads(withMesh(`${oid}-0123456789abcdef.png`))).toBe(false);
    expect(reads(withMesh(`../${oid}-0123456789abcdef.glb`))).toBe(false);
  });
  it('e marks.file の .svm は読め、.glb は corrupt', () => {
    expect(reads(object(1, { marks: { file: `${oid}-0123456789abcdef.svm`, size: 40, sha256: HASH } }))).toBe(true);
    expect(reads(object(1, { marks: { file: `${oid}-0123456789abcdef.glb`, size: 40, sha256: HASH } }))).toBe(false);
  });
  it('f sha256 が 63 桁は corrupt', () => {
    expect(reads(object(1, { mesh: { file: `${oid}-0123456789abcdef.glb`, size: 1000, sha256: HASH.slice(1) } }))).toBe(false);
  });
});

describe('UT-2603 件数の 10,000 は部材とオブジェクトを合わせて数え、ID は種類をまたいで重ならない', () => {
  const walls = (n: number): Obj[] => Array.from({ length: n }, (_, i) => wall(100_000 + i));
  it('a 部材 9,999・オブジェクト 1 は読め、b 部材 9,999・オブジェクト 2 は corrupt', () => {
    const many = walls(9_999);
    expect(parse([...many, object(1)]).ok).toBe(true);
    expect(parse([...many, object(1), object(2)])).toEqual({ ok: false, reason: 'corrupt' });
    expect(BIM_LIMITS.members).toBe(10_000);
  });
  it('c 壁とオブジェクトが同じ ID は corrupt', () => {
    expect(parse([wall(1), object(1)])).toEqual({ ok: false, reason: 'corrupt' });
  });
  it('d nextSeq に object を持つ記録と持たない記録の両方を読み、持たないものは object 1', () => {
    const r1 = parse([object(1)]);
    expect(r1.ok && r1.record.nextSeq.object).toBe(3);
    const r2 = parse([object(1)], { nextSeq: { wall: 2, floor: 1, ceiling: 1, column: 1, pipe: 1 } });
    expect(r2.ok && r2.record.nextSeq.object).toBe(1);
  });
  it('e changedBy が objectify・rename・join・split は読め、copy は corrupt', () => {
    for (const by of ['objectify', 'rename', 'join', 'split']) expect(reads(object(1, { changedBy: by }))).toBe(true);
    expect(reads(object(1, { changedBy: 'copy' }))).toBe(false);
  });
});

describe('UT-2604 実行の記録の kind ごとに objects・join・split の項目を読む', () => {
  const crop = { kind: 'crop', box: { center: [1, 2, 1], size: [4, 4, 3], yaw: 0 } };
  const objectsRun = (over: Obj = {}): Obj => ({
    kind: 'objects',
    runId: id(9001),
    at: NOW,
    range: crop,
    labels: [{ id: 'label-1', name: 'cabinet' }],
    datasets: [{ id: 3, version: null }],
    members: 12,
    conditions: { ...BIM_OBJECTS_DEFAULTS, ...BIM_OBJECTS_CONSTANTS },
    inference: { version: '1.0.0', libs: [{ name: 'trimesh', version: '4' }] },
    stats: { points: 100, removed: { wall: 10 }, objects: 2 },
    counts: { added: 2, replaced: 1, skipped: 0 },
    ...over,
  });
  const joinRun: Obj = { kind: 'join', runId: id(9002), at: NOW, targets: [id(1), id(2)], stats: { objects: 1 } };
  const splitRun: Obj = { kind: 'split', runId: id(9003), at: NOW, targets: [id(1)], plane: { point: [1, 2, 0.5], normal: [1, 0, 0] }, stats: { objects: 2 } };
  const readRuns = (runs: Obj[]) => parse([], { runs });
  it('a・d objects(labels は {id, name} で kind を持たない)・b join・c split は読め、項目が渡した値のまま', () => {
    const runs = [objectsRun(), joinRun, splitRun];
    const r = readRuns(runs);
    expect(r.ok).toBe(true);
    if (r.ok) expect(r.record.runs as unknown).toEqual(runs);
  });
  it('e kind が merge は corrupt', () => {
    expect(readRuns([objectsRun({ kind: 'merge' })])).toEqual({ ok: false, reason: 'corrupt' });
  });
});

const STATES = ['candidate', 'approved', 'edited', 'rejected'] as const;

describe('UT-2605 applyObjectChange の approve・reject・revert は表の状態だけを受ける', () => {
  const accepts: Record<string, readonly string[]> = { approve: ['candidate'], reject: ['candidate', 'edited'], revert: ['approved', 'rejected', 'edited'] };
  it('12 通りのうち 6 通りだけを受け、changedAt が now・changedBy が操作の名前', () => {
    let accepted = 0;
    for (const op of ['approve', 'reject', 'revert'] as const) {
      for (const state of STATES) {
        const r = applyObjectChange(asObject(object(1, { state })), { op }, NOW);
        expect(r.ok).toBe(accepts[op]!.includes(state));
        if (r.ok) {
          accepted++;
          expect(r.member.changedAt).toBe(NOW);
          expect(r.member.changedBy).toBe(op);
          expect(r.member.state).toBe({ approve: 'approved', reject: 'rejected', revert: 'candidate' }[op]);
        }
      }
    }
    expect(accepted).toBe(6);
  });
});

describe('UT-2606 edited の revert は name を null に戻し、形とファイルを変えない', () => {
  const KEEP = ['id', 'seq', 'box', 'mesh', 'marks', 'touching', 'evidence', 'nameCandidate'] as const;
  it('a edited は name null で candidate、b approved は name 棚 のまま。凍らせた入力で例外が出ない', () => {
    for (const state of ['edited', 'approved'] as const) {
      const src = deepFreeze(object(1, { state, name: '棚' }));
      const r = applyObjectChange(asObject(src), { op: 'revert' }, NOW);
      expect(r.ok).toBe(true);
      if (!r.ok) continue;
      expect(r.member.state).toBe('candidate');
      expect(r.member.name).toBe(state === 'edited' ? null : '棚');
      for (const k of KEEP) expect(r.member[k]).toEqual(src[k]);
    }
  });
});

describe('UT-2607 rename はどの状態からも edited にし、名前は前後の空白を除いたコードポイントで 1〜100 字、空白だけは null', () => {
  const rename = (state: string, name: unknown) => applyObjectChange(asObject(object(1, { state })), { op: 'rename', name }, NOW);
  const cases: [string, unknown, string | null | 'reject'][] = [
    ['a', ' 棚 ', '棚'],
    ['b', 'あ'.repeat(100), 'あ'.repeat(100)],
    ['c', 'あ'.repeat(101), 'reject'],
    ['d', '😀'.repeat(100), '😀'.repeat(100)],
    ['e', `  ${'x'.repeat(100)}  `, 'x'.repeat(100)],
    ['f', '   ', null],
    ['g', null, null],
    ['h', 3, 'reject'],
  ];
  for (const [label, input, want] of cases) {
    it(`${label} ${JSON.stringify(input).slice(0, 20)} を 4 状態で`, () => {
      for (const state of STATES) {
        const r = rename(state, input);
        if (want === 'reject') {
          expect(r.ok).toBe(false);
          continue;
        }
        expect(r.ok).toBe(true);
        if (!r.ok) continue;
        expect(r.member.name).toBe(want);
        expect(r.member.state).toBe('edited');
        expect(r.member.changedBy).toBe('rename');
      }
    });
  }
});

describe('UT-2608 オブジェクトの edit・move は拒み、applyChange は kind object を applyObjectChange へ回す', () => {
  const o = asObject(object(1));
  it('a candidate のオブジェクトに edit(壁の params)と move はどちらも拒否', () => {
    const params = (wall(1)['params'] as Obj);
    expect(applyObjectChange(o, { op: 'edit', params } as never, NOW).ok).toBe(false);
    expect(applyObjectChange(o, { op: 'move', params } as never, NOW).ok).toBe(false);
    expect(applyChange(o, { op: 'edit', params }, NOW).ok).toBe(false);
  });
  it('b applyChange と applyObjectChange の approve・rename の結果が等しい', () => {
    expect(applyChange(o, { op: 'approve' }, NOW)).toEqual(applyObjectChange(o, { op: 'approve' }, NOW));
    expect(applyChange(o, { op: 'rename', name: '棚' }, NOW)).toEqual(applyObjectChange(o, { op: 'rename', name: '棚' }, NOW));
  });
  it('c 壁に rename は拒否(部材は名前を持たない)', () => {
    expect(applyChange(wall(1) as unknown as BimMember, { op: 'rename', name: '棚' }, NOW).ok).toBe(false);
  });
});

describe('UT-2609 objectDisplayName は name → nameCandidate.name → objectWord + 空白 + seq の順', () => {
  const cand = { labelId: 'label-1', name: 'cabinet', ratio: 0.6 };
  it('a 棚、b cabinet、c オブジェクト 7 と Object 7。記録の値を変えない', () => {
    const a = deepFreeze(object(7, { name: '棚', nameCandidate: cand }));
    const b = deepFreeze(object(7, { nameCandidate: cand }));
    const c = deepFreeze(object(7, { nameCandidate: null }));
    for (const word of ['オブジェクト', 'Object']) {
      expect(objectDisplayName(asObject(a), word)).toBe('棚');
      expect(objectDisplayName(asObject(b), word)).toBe('cabinet');
    }
    expect(objectDisplayName(asObject(c), 'オブジェクト')).toBe('オブジェクト 7');
    expect(objectDisplayName(asObject(c), 'Object')).toBe('Object 7');
    expect(c['name']).toBeNull();
  });
});

const RANGES: Record<string, [number, number, number]> = {
  explainWall: [0.01, 0.1, 0.005],
  explainColumn: [0.01, 0.1, 0.005],
  explainPipeRatio: [0.05, 0.5, 0.05],
  explainPipeMin: [0.005, 0.05, 0.005],
  voxel: [0.02, 0.2, 0.01],
  minClusterPoints: [100, 100_000, 100],
  contactDistance: [0.01, 0.2, 0.005],
  contactPoints: [10, 1000, 10],
  fillGrid: [0.01, 0.05, 0.005],
  nameRatio: [0.3, 0.9, 0.05],
};
const cond = (over: Obj = {}): Obj => ({ ...BIM_OBJECTS_DEFAULTS, ...over });
/** 組の規則に掛かる項目を替えるときに、他方を規則が通る値にそろえる。 */
const pairSafe = (key: string, value: number): Obj => (key === 'explainWall' || key === 'explainColumn' ? { [key]: value, contactDistance: 0.2 } : { [key]: value });

describe('UT-2610 checkObjectConditions は 10 項目の範囲と刻み(差 1e-9 以内)を確かめる', () => {
  it('既定は §19.12 の値で通る', () => {
    expect(Object.values(BIM_OBJECTS_DEFAULTS)).toEqual([0.03, 0.03, 0.1, 0.01, 0.05, 500, 0.05, 50, 0.02, 0.5]);
    expect(checkObjectConditions(cond())).toEqual({ ok: true, value: BIM_OBJECTS_DEFAULTS });
  });
  it('a 範囲の下端と上端は項目の検査を通る(接触の距離の下端は組の規則で拒む。UT-2611)', () => {
    for (const [key, [min, max]] of Object.entries(RANGES)) {
      for (const v of [min, max]) {
        const r = checkObjectConditions(cond(pairSafe(key, v)));
        if (key === 'contactDistance' && v === min) expect(r).toEqual({ ok: false, reason: 'pair' });
        else expect(r.ok, `${key} ${v}`).toBe(true);
      }
    }
  });
  it('b 下端 − 刻み・上端 + 刻みは項目の理由で拒む', () => {
    for (const [key, [min, max, step]] of Object.entries(RANGES)) {
      for (const v of [min - step, max + step]) expect(checkObjectConditions(cond(pairSafe(key, v)))).toEqual({ ok: false, reason: 'item', key });
    }
  });
  it('c 刻みの外(壁の閾値 0.0175・ボクセル 0.055・捨てる点 150・割合 0.52)は項目の理由で拒む', () => {
    const off: [string, number][] = [['explainWall', 0.0175], ['voxel', 0.055], ['minClusterPoints', 150], ['nameRatio', 0.52]];
    for (const [key, v] of off) expect(checkObjectConditions(cond({ [key]: v }))).toEqual({ ok: false, reason: 'item', key });
  });
  it('d 浮動小数の誤差を含む刻み(0.035・0.07)は通る', () => {
    expect(checkObjectConditions(cond({ explainWall: 0.035, contactDistance: 0.05 })).ok).toBe(true);
    expect(checkObjectConditions(cond({ voxel: 0.07 })).ok).toBe(true);
    expect(checkObjectConditions(cond({ voxel: 0.1 * 0.7 })).ok).toBe(true);
  });
});

describe('UT-2611 接触の距離は壁・床・天井と柱の閾値の大きいほうより大きくなければ拒む', () => {
  it('壁 0.03・柱 0.05 で接触 0.05 と、柱 0.03・壁 0.05 で接触 0.05 は組の規則で拒み、0.055 は通る', () => {
    expect(checkObjectConditions(cond({ explainWall: 0.03, explainColumn: 0.05, contactDistance: 0.05 }))).toEqual({ ok: false, reason: 'pair' });
    expect(checkObjectConditions(cond({ explainWall: 0.03, explainColumn: 0.05, contactDistance: 0.055 })).ok).toBe(true);
    expect(checkObjectConditions(cond({ explainWall: 0.05, explainColumn: 0.03, contactDistance: 0.05 }))).toEqual({ ok: false, reason: 'pair' });
  });
});

describe('UT-2612 BIM_OBJECTS_CONSTANTS と印の形式の版・ハッシュの桁は §20.9 の値', () => {
  it('§20.9 の値と一致する', () => {
    expect(BIM_OBJECTS_CONSTANTS.indexGrid).toBe(0.5);
    expect(BIM_OBJECTS_CONSTANTS.visibilitySamples).toBe(200);
    expect(BIM_OBJECTS_CONSTANTS.clusterTimeout).toBe(5 * 60);
    expect(BIM_MARKS_VERSION).toBe(1);
    expect(BIM_FILE_HASH_DIGITS).toBe(16);
    expect(BIM_LIMITS.known).toBe(20_000);
    expect([BIM_LIMITS.joinMin, BIM_LIMITS.joinMax]).toEqual([2, 20]);
    // 条件と定数のキーは重ならない(要求の conditions に両方を写す)。
    expect(Object.keys(BIM_OBJECTS_DEFAULTS).filter((k) => Object.hasOwn(BIM_OBJECTS_CONSTANTS, k))).toEqual([]);
  });
});

/** 印のファイルを DataView で組む。 */
function marks(flags: readonly number[], distances: readonly number[], o: { magic?: string; version?: number; extra?: number; n?: number } = {}): Uint8Array {
  const n = flags.length;
  const pad = (4 - ((12 + n) % 4)) % 4;
  const len = 12 + n + pad + 4 * n;
  const out = new Uint8Array(len + Math.max(0, o.extra ?? 0));
  const dv = new DataView(out.buffer);
  const magic = o.magic ?? 'SVMK';
  for (let i = 0; i < 4; i++) out[i] = magic.charCodeAt(i);
  dv.setUint32(4, o.version ?? 1, true);
  dv.setUint32(8, o.n ?? n, true);
  flags.forEach((f, i) => (out[12 + i] = f));
  distances.forEach((d, i) => dv.setFloat32(12 + n + pad + 4 * i, d, true));
  return (o.extra ?? 0) < 0 ? out.slice(0, len + (o.extra ?? 0)) : out;
}

describe('UT-2613 parseMarks は SVMK・版 1・面の数・印・4 バイトの詰め・距離を確かめる', () => {
  it('a n 1(詰め 3)・n 4(詰め 0)・n 5 と g 距離 0 は読め、面の数と印と距離が組んだ値', () => {
    const cases: [number[], number[]][] = [
      [[1], [0.25]],
      [[0, 1, 2, 4], [0, 0.5, 1.5, 2]],
      [[7, 0, 3, 5, 6], [0.125, 0.25, 0.5, 1, 0]],
      [[0], [0]],
    ];
    for (const [f, d] of cases) {
      const r = parseMarks(marks(f, d));
      expect(r).not.toBeNull();
      expect(r!.faces).toBe(f.length);
      expect([...r!.flags]).toEqual(f);
      expect([...r!.distances]).toEqual(d);
    }
  });
  it('b SVMX・c 版 2・d 長さが 1 短い・1 長い・e ビット 3・f 距離 −0.001・NaN・Infinity は読めない', () => {
    expect(parseMarks(marks([1], [0], { magic: 'SVMX' }))).toBeNull();
    expect(parseMarks(marks([1], [0], { version: 2 }))).toBeNull();
    expect(parseMarks(marks([1], [0], { extra: -1 }))).toBeNull();
    expect(parseMarks(marks([1], [0], { extra: 1 }))).toBeNull();
    expect(parseMarks(marks([8], [0]))).toBeNull();
    for (const d of [-0.001, Number.NaN, Number.POSITIVE_INFINITY]) expect(parseMarks(marks([1], [d]))).toBeNull();
  });
  it('詰めのバイトが 0 でなければ読めない', () => {
    const b = marks([1], [0]);
    b[13] = 1;
    expect(parseMarks(b)).toBeNull();
  });
  it('バイト列が 4 の境にない(byteOffset が奇数)ものも読める', () => {
    const src = marks([1, 2], [0.5, 1]);
    const buf = new Uint8Array(src.byteLength + 1);
    buf.set(src, 1);
    expect(parseMarks(buf.subarray(1))?.faces).toBe(2);
  });
});

interface Vectors {
  readonly marks: readonly { readonly name: string; readonly base64: string; readonly ok: boolean; readonly faces: number | null }[];
}

describe('UT-2614 bim-object-files.json の全部の印のファイルで parseMarks の読めるかと面の数が期待と一致する(TS の側)', () => {
  it('全件で一致し、読めるものと読めないものの両方を含む', () => {
    const v = JSON.parse(readFileSync(join(process.cwd(), 'inference/tests/vectors/bim-object-files.json'), 'utf8')) as Vectors;
    expect(v.marks.some((m) => m.ok)).toBe(true);
    expect(v.marks.some((m) => !m.ok)).toBe(true);
    for (const m of v.marks) {
      const r = parseMarks(new Uint8Array(Buffer.from(m.base64, 'base64')));
      expect(r === null ? null : r.faces, m.name).toBe(m.ok ? m.faces : null);
    }
  });
});

describe('UT-2615 bimRecordFiles は全オブジェクトの mesh と marks のファイル名を返し、読めない記録には null', () => {
  it('a オブジェクト 3(却下を含む)と部材 2 の記録は 6 つのファイル名', () => {
    const objs = [object(1), object(2, { state: 'rejected' }), object(3, { state: 'approved' })];
    const bytes = new TextEncoder().encode(JSON.stringify(record([wall(100), wall(101), ...objs])));
    const want = objs.flatMap((o) => [(o['mesh'] as Obj)['file'], (o['marks'] as Obj)['file']]);
    expect(bimRecordFiles(bytes)).toEqual(want);
  });
  it('b 部材だけの記録は空の列', () => {
    expect(bimRecordFiles(new TextEncoder().encode(JSON.stringify(record([wall(100)]))))).toEqual([]);
  });
  it('c JSON でないバイト列・d version 2 の記録は null', () => {
    expect(bimRecordFiles(new Uint8Array([0xff, 0x00]))).toBeNull();
    expect(bimRecordFiles(new TextEncoder().encode(JSON.stringify(record([], { version: 2 }))))).toBeNull();
  });
  it('encodeBimRecord で書いた記録も読める', () => {
    const r = parseBimRecord(record([object(1)]));
    expect(r.ok && bimRecordFiles(encodeBimRecord(r.record as BimRecord))).toHaveLength(2);
  });
});

const BOX = { center: [1, 2, 1], size: [4, 4, 3], yaw: 0 };
const RANGE = { kind: 'crop', box: BOX };

describe('UT-2616 bim:prepare の kind ごとの引数(objects・join・split)と、ラベルを受けない形', () => {
  it('a objects は range・estimate で通り、labels を足すと拒む', () => {
    expect(parseBimPrepare({ handle: 1, kind: 'objects', range: RANGE, estimate: 100_000 })).toEqual({ handle: 1, kind: 'objects', range: RANGE, estimate: 100_000 });
    expect(parseBimPrepare({ handle: 1, kind: 'objects', range: RANGE, labels: [], estimate: 100_000 })).toBeNull();
  });
  it('b join の ids 2・20 件は通り、1・21 件・大文字の UUID・同じ ID 2 つは拒む', () => {
    const join = (ids: string[]) => parseBimPrepare({ handle: 1, kind: 'join', ids, box: BOX, estimate: 1000 });
    const ids = (n: number): string[] => Array.from({ length: n }, (_, i) => id(i + 1));
    expect(join(ids(2))).not.toBeNull();
    expect(join(ids(20))).not.toBeNull();
    expect(join(ids(1))).toBeNull();
    expect(join(ids(21))).toBeNull();
    expect(join([id(1), '0000000A-0000-4000-8000-000000000002'])).toBeNull();
    expect(join([id(1), id(1)])).toBeNull();
  });
  it('c split の法線の長さ 1e-6 は通り、9.9e-7・point に NaN は拒む', () => {
    const split = (point: number[], normal: number[]) => parseBimPrepare({ handle: 1, kind: 'split', id: id(1), plane: { point, normal }, box: BOX, estimate: 1000 });
    expect(split([1, 2, 1], [1e-6, 0, 0])).not.toBeNull();
    expect(split([1, 2, 1], [9.9e-7, 0, 0])).toBeNull();
    expect(split([Number.NaN, 2, 1], [1, 0, 0])).toBeNull();
  });
  it('d join と split で box が無いものは拒む', () => {
    expect(parseBimPrepare({ handle: 1, kind: 'join', ids: [id(1), id(2)], estimate: 1000 })).toBeNull();
    expect(parseBimPrepare({ handle: 1, kind: 'split', id: id(1), plane: { point: [0, 0, 0], normal: [1, 0, 0] }, estimate: 1000 })).toBeNull();
  });
  it('e kind が fit は §18.3.1 の形で通り、kind が無いものは拒む', () => {
    expect(parseBimPrepare({ handle: 1, kind: 'fit', range: RANGE, labels: [], estimate: 100_000 })).not.toBeNull();
    expect(parseBimPrepare({ handle: 1, range: RANGE, labels: [], estimate: 100_000 })).toBeNull();
  });
});

describe('UT-2617 bim:points・bim:objectify・bim:load・bim:update・bim:export の広げた引数の境', () => {
  it('a bim:points の bytes は count × 13・× 16 を通し、× 14・× 16 + 1 を拒む', () => {
    const pts = (len: number) => parseBimPoints({ runId: id(1), seq: 0, count: 10, bytes: new Uint8Array(len) });
    expect(pts(130)).not.toBeNull();
    expect(pts(160)).not.toBeNull();
    expect(pts(140)).toBeNull();
    expect(pts(161)).toBeNull();
  });
  it('b bim:objectify の requestId が UUID でなければ拒む(引数の形は bim:fit と同じ)', () => {
    expect(parseBimFit({ runId: id(1), requestId: id(2) })).not.toBeNull();
    expect(parseBimFit({ runId: id(1), requestId: 'req-1' })).toBeNull();
  });
  it('c bim:load の known は 20,000 件を通し、20,001 件を拒む', () => {
    const known = (n: number): string[] => Array.from({ length: n }, (_, i) => `${id(i)}-0123456789abcdef.glb`);
    expect(parseBimLoad({ handle: 1, known: known(20_000) })).not.toBeNull();
    expect(parseBimLoad({ handle: 1, known: known(20_001) })).toBeNull();
  });
  it('d bim:update の rename の name は文字列・null を通し、数値を拒む', () => {
    const upd = (name: unknown) => parseBimUpdate({ handle: 1, version: 'v1', opId: id(3), changes: [{ id: id(1), op: 'rename', name, basis: BEFORE }] });
    expect(upd('棚')?.changes[0]).toEqual({ id: id(1), op: 'rename', name: '棚', basis: BEFORE });
    expect(upd(null)).not.toBeNull();
    expect(upd(3)).toBeNull();
  });
  it('e bim:export の kindNames の object は 1・32 字を通し、無い・0・33 字を拒む', () => {
    const names = { wall: '壁', floor: '床', ceiling: '天井', column: '柱', pipe: '配管' };
    const exp = (kindNames: Obj) => parseBimExport({ handle: 1, format: 'ifc', requestId: id(4), kindNames });
    expect(exp({ ...names, object: 'あ' })).not.toBeNull();
    expect(exp({ ...names, object: 'あ'.repeat(32) })).not.toBeNull();
    expect(exp(names)).toBeNull();
    expect(exp({ ...names, object: '' })).toBeNull();
    expect(exp({ ...names, object: 'あ'.repeat(33) })).toBeNull();
  });
});

describe('UT-W1400 オブジェクトの検証の項目ごとの欠けと型の分岐', () => {
  it('§20.2.1 の項目を 1 つずつ欠かしたものはどれも corrupt', () => {
    for (const key of Object.keys(object(1))) {
      const o = object(1);
      delete o[key];
      expect(reads(o), key).toBe(false);
    }
  });
  it('filled の face は wall+・floor・column3 を読み、column4 は corrupt。membrane が {panoramas, removed} は読め、数値は corrupt', () => {
    const withFace = (face: string): Obj => object(1, { evidence: { ...(object(1)['evidence'] as Obj), filled: [{ memberId: id(5000), face, points: 1 }] } });
    for (const face of ['wall+', 'floor', 'column3']) expect(reads(withFace(face)), face).toBe(true);
    expect(reads(withFace('column4'))).toBe(false);
    const withMembrane = (membrane: unknown): Obj => object(1, { evidence: { ...(object(1)['evidence'] as Obj), membrane } });
    expect(reads(withMembrane({ panoramas: 1, removed: 0 }))).toBe(true);
    expect(reads(withMembrane(3))).toBe(false);
  });
  it('名前が空・前後に空白を持つ・101 字のものは corrupt(受け付けの規則を通した後の形だけ)', () => {
    expect(reads(object(1, { name: '棚' }))).toBe(true);
    for (const name of ['', ' 棚', 'あ'.repeat(101), 3]) expect(reads(object(1, { name }))).toBe(false);
  });
});

describe('UT-W1401 applyObjectChange の拒否の分岐(知らない操作・名前の無い rename)', () => {
  it('a op join・b name のキーが無い rename・c kind が wall の要素はどれも拒否で、オブジェクトを返さない', () => {
    const o = asObject(object(1));
    for (const r of [
      applyObjectChange(o, { op: 'join' }, NOW),
      applyObjectChange(o, { op: 'rename' }, NOW),
      applyObjectChange(wall(1) as unknown as BimObject, { op: 'approve' }, NOW),
    ]) {
      expect(r.ok).toBe(false);
      expect('member' in r).toBe(false);
    }
  });
});

describe('UT-W1402 checkObjectConditions のキーの欠け・型の違い・組の規則の分岐', () => {
  it('a 1 項目が無い・b 1 項目が文字列・d 捨てる点の数が 500.5 は項目の理由', () => {
    const missing = cond();
    delete missing['voxel'];
    expect(checkObjectConditions(missing)).toEqual({ ok: false, reason: 'item', key: 'voxel' });
    expect(checkObjectConditions(cond({ fillGrid: '0.02' }))).toEqual({ ok: false, reason: 'item', key: 'fillGrid' });
    expect(checkObjectConditions(cond({ minClusterPoints: 500.5 }))).toEqual({ ok: false, reason: 'item', key: 'minClusterPoints' });
  });
  it('c 範囲は全部通るが組の規則だけが外れるものは組の理由', () => {
    expect(checkObjectConditions(cond({ contactDistance: 0.03 }))).toEqual({ ok: false, reason: 'pair' });
  });
  it('設定の読み(readObjectConditions)は外れた項目だけ既定、組の外れは全部既定。当て(applyObjectConditionsPatch)は今の値に当てた組で確かめる', () => {
    expect(readObjectConditions(undefined)).toEqual(BIM_OBJECTS_DEFAULTS);
    expect(readObjectConditions(cond({ voxel: 0.5, fillGrid: 0.03 }))).toEqual({ ...BIM_OBJECTS_DEFAULTS, fillGrid: 0.03 });
    expect(readObjectConditions(cond({ contactDistance: 0.02, fillGrid: 0.03 }))).toEqual(BIM_OBJECTS_DEFAULTS);
    expect(applyObjectConditionsPatch(BIM_OBJECTS_DEFAULTS, { voxel: 0.08 })).toEqual({ ...BIM_OBJECTS_DEFAULTS, voxel: 0.08 });
    expect(applyObjectConditionsPatch(BIM_OBJECTS_DEFAULTS, { contactDistance: 0.03 })).toBeNull();
    expect(applyObjectConditionsPatch(BIM_OBJECTS_DEFAULTS, { voxel: 0.5 })).toBeNull();
    expect(applyObjectConditionsPatch(BIM_OBJECTS_DEFAULTS, { extra: 1 })).toBeNull();
    expect(applyObjectConditionsPatch(BIM_OBJECTS_DEFAULTS, 3)).toBeNull();
  });
  it('知らないキー・記録でない値は項目の理由', () => {
    expect(checkObjectConditions(cond({ extra: 1 }))).toEqual({ ok: false, reason: 'item', key: 'extra' });
    expect(checkObjectConditions(null)).toEqual({ ok: false, reason: 'item', key: '' });
  });
});

// 実行の記録の型が判別の共用体であることの確かめ(コンパイルの時点)。
const _runKinds: BimRunRecord['kind'][] = ['fit', 'objects', 'join', 'split'];
void _runKinds;
