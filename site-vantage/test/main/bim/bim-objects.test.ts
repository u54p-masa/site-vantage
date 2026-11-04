// bim-objects.ts の要求の組み立てと結果の確かめ・ID の振り・原点の足し戻し・ファイル名(詳細設計 §20.4.1・§20.4.2・§20.3.3)。
// 結果の枠は試験の中で buildFrames で組み、GLB と印は bim-object-bytes.ts で組む。足し戻しの期待値は試験の中の倍精度の足し算で作る。
import { createHash } from 'node:crypto';
import { describe, expect, it } from 'vitest';
import { buildFrames } from '../../../src/main/ai/frames.ts';
import { type BimObjectsMode, type BimObjectsResultContext, objectsHeader, parseObjectsResult, targetBlobName } from '../../../src/main/bim/bim-objects.ts';
import { BIM_OBJECTS_CONSTANTS, BIM_OBJECTS_DEFAULTS, objectFileName } from '../../../src/shared/bim-object-api.ts';
import type { BimPreparedLabel, Vec3Tuple } from '../../../src/shared/bim-api.ts';
import type { Result } from '../../../src/shared/result.ts';
import { makeGlb, makeMarks } from './bim-object-bytes.ts';
import { member, slabAt, wallAt } from './bim-record-fixtures.ts';

const O: Vec3Tuple = [1000.123456789, 2000.987654321, 50.5];
const A = 'aaaaaaaa-0000-4000-8000-000000000001';
const B = 'aaaaaaaa-0000-4000-8000-000000000002';
const WALL = member('wall', wallAt(1001, 2001));
const FLOOR = member('floor', slabAt(1000, 2000, 50.5));
const LABELS: BimPreparedLabel[] = [
  { no: 1, labelId: 'L1', name: 'shelf' },
  { no: 2, labelId: 'L', name: 'cabinet' },
];
const CONDITIONS = { ...BIM_OBJECTS_DEFAULTS, ...BIM_OBJECTS_CONSTANTS };
const reasonOf = (r: Result<unknown>): unknown => (r.ok ? 'ok' : (r.error.reason ?? r.error.kind));
const sha = (b: Uint8Array): string => createHash('sha256').update(b).digest('hex');

const uuids = (): (() => string) => {
  let i = 0;
  return () => `bbbbbbbb-0000-4000-8000-${String(++i).padStart(12, '0')}`;
};
const ctx = (mode: BimObjectsMode, over: Partial<BimObjectsResultContext> = {}): BimObjectsResultContext => ({
  mode,
  origin: O,
  members: new Set([WALL.id, FLOOR.id]),
  labels: LABELS,
  targets: mode === 'run' ? [] : mode === 'join' ? [A, B] : [A],
  uuid: uuids(),
  ...over,
});

const GLB = makeGlb({ positions: [0, 0, 0, 1, 0, 0, 0, 1, 0, 0, 0, 1], indices: [0, 1, 2, 0, 2, 3] });
const MARKS = makeMarks([0, 2], [0.01, 0]);

type Obj = Record<string, unknown>;
const obj = (over: Obj = {}): Obj => ({
  box: { center: [0.5, 0.25, 0.4], size: [1, 0.6, 0.8], yaw: 0.2 },
  touching: [FLOOR.id],
  points: 1500,
  meshing: { depth: 8, voxel: 0.02, simplified: false },
  evidence: { confidence: 0.7, repPoints: 900, labelRatio: 0.8, filledRatio: 0.1, filled: [{ memberId: FLOOR.id, face: 'floor', points: 40 }], membrane: { panoramas: 2, removed: 3 } },
  nameCandidate: { no: 2, ratio: 0.8 },
  role: null,
  glb: 0,
  marks: 1,
  ...over,
});
const frames = (objects: readonly Obj[], blobs: readonly Uint8Array[] = [GLB, MARKS], status = 'ok'): Uint8Array =>
  buildFrames({ status, objects, stats: { points: 10, removed: { wall: 3 } }, libs: [{ name: 'trimesh', version: '4.0' }] }, blobs);

describe('UT-2630 run の見出しは固めた部材・ラベルの表・パノラマ・条件を原点からの相対で載せ、threads 1・points.format 2 で、targets と plane を持たない', () => {
  it('キーと相対の座標', () => {
    const h = objectsHeader({
      mode: 'run',
      origin: O,
      range: { center: [1005, 2005, 52], size: [10, 10, 4], yaw: 0.3 },
      members: [WALL, FLOOR],
      labels: LABELS,
      conditions: CONDITIONS,
      panoramas: [[1003, 2004, 52]],
      points: 10,
    });
    expect(Object.keys(h).sort()).toEqual(['blobs', 'conditions', 'labels', 'members', 'mode', 'origin', 'panoramas', 'points', 'range', 'threads', 'version'].sort());
    expect(h.mode).toBe('run');
    expect(h.threads).toBe(1);
    expect(h.points).toEqual({ count: 10, format: 2 });
    expect(h.origin).toEqual(O);
    expect(h.range!.center).toEqual([1005 - O[0], 2005 - O[1], 52 - O[2]]);
    expect(h.members.map((m) => Object.keys(m).sort())).toEqual([
      ['defaultThickness', 'id', 'kind', 'params'],
      ['defaultThickness', 'id', 'kind', 'params'],
    ]);
    const wall = h.members[0]!.params as { start: number[]; bottom: number };
    expect(wall.start).toEqual([1001 - O[0], 2001 - O[1]]);
    expect(wall.bottom).toBe(0 - O[2]);
    expect(h.labels).toEqual([
      { no: 1, name: 'shelf' },
      { no: 2, name: 'cabinet' },
    ]);
    expect(h.panoramas).toEqual([{ position: [1003 - O[0], 2004 - O[1], 52 - O[2]] }]);
    expect(h.conditions).toEqual(CONDITIONS);
    expect(h.blobs).toEqual([
      { name: 'positions', offset: 0, length: 120 },
      { name: 'colors', offset: 120, length: 32 },
      { name: 'labels', offset: 152, length: 12 },
    ]);
    expect('targets' in h).toBe(false);
    expect('plane' in h).toBe(false);
  });
});

describe('UT-2631 join と split の見出しは対象の {id, box, blob} を載せ、split だけが plane を持ち、range を持たない', () => {
  const box = (x: number) => ({ center: [x, 2001, 51] as Vec3Tuple, size: [1, 1, 1] as Vec3Tuple, yaw: 0 });
  const g2 = makeGlb({ index: 32 });
  it('a join は targets 2 件(相対の中心・互いに異なる glb-<n>・その塊が blobs にある)で plane・range なし', () => {
    const h = objectsHeader({ mode: 'join', origin: O, targets: [{ id: A, box: box(1001), glb: GLB }, { id: B, box: box(1003), glb: g2 }], members: [WALL], labels: [], conditions: CONDITIONS, panoramas: [], points: 3 });
    expect(h.mode).toBe('join');
    expect(h.targets).toHaveLength(2);
    expect(h.targets![0]!.box.center).toEqual([1001 - O[0], 2001 - O[1], 51 - O[2]]);
    expect(h.targets!.map((t) => t.blob)).toEqual([targetBlobName(0), targetBlobName(1)]);
    expect(new Set(h.targets!.map((t) => t.blob)).size).toBe(2);
    for (const t of h.targets!) expect(Object.keys(t).sort()).toEqual(['blob', 'box', 'id']);
    const names = h.blobs.map((b) => b.name);
    expect(names).toEqual(['positions', 'colors', 'labels', 'glb-0', 'glb-1']);
    expect(h.blobs[3]!.length).toBe(GLB.byteLength);
    expect(h.blobs[4]!.offset).toBe(h.blobs[3]!.offset + h.blobs[3]!.length);
    expect(h.blobs[4]!.length).toBe(g2.byteLength);
    expect('plane' in h).toBe(false);
    expect('range' in h).toBe(false);
  });
  it('b split は targets 1 件・plane の point が相対で normal が同じ値', () => {
    const plane = { point: [1001.5, 2001, 51] as Vec3Tuple, normal: [0, 1, 0] as Vec3Tuple };
    const h = objectsHeader({ mode: 'split', origin: O, targets: [{ id: A, box: box(1001), glb: GLB }], plane, members: [WALL], labels: [], conditions: CONDITIONS, panoramas: [], points: 3 });
    expect(h.mode).toBe('split');
    expect(h.targets!.map((t) => t.blob)).toEqual(['glb-0']);
    expect(h.plane).toEqual({ point: [1001.5 - O[0], 2001 - O[1], 51 - O[2]], normal: [0, 1, 0] });
    expect('range' in h).toBe(false);
  });
});

describe('UT-2632 結果の確かめは件数・数値・外接箱・接している部材・名前の候補・GLB と印を見て、外れたら inferenceResponse', () => {
  it('a オブジェクト 200 件は受け、201 件は拒む', () => {
    expect(reasonOf(parseObjectsResult(frames(Array.from({ length: 200 }, () => obj())), ctx('run')))).toBe('ok');
    expect(reasonOf(parseObjectsResult(frames(Array.from({ length: 201 }, () => obj())), ctx('run')))).toBe('inferenceResponse');
  });
  it('b〜h 1 か所ずつ壊した結果は inferenceResponse', () => {
    const base = obj();
    const boxOf = base['box'] as Obj;
    const cases: [string, Uint8Array][] = [
      // JSON は NaN を書けない(推論の部品の NaN は null で届く)。
      ['b center に NaN(null)', frames([obj({ box: { ...boxOf, center: [null, 0, 0] } })])],
      ['c size の 1 辺 0', frames([obj({ box: { ...boxOf, size: [1, 0, 1] } })])],
      ['d yaw π/2', frames([obj({ box: { ...boxOf, yaw: Math.PI / 2 } })])],
      ['e touching に固めていない ID', frames([obj({ touching: [A] })])],
      ['f 名前の候補の no が表に無い', frames([obj({ nameCandidate: { no: 9, ratio: 0.8 } })])],
      ['g GLB が読めない', frames([obj()], [new Uint8Array([1, 2, 3, 4]), MARKS])],
      ['h 印の面の数が GLB と違う', frames([obj()], [GLB, makeMarks([0, 0, 0])])],
    ];
    for (const [name, bytes] of cases) expect([name, reasonOf(parseObjectsResult(bytes, ctx('run')))]).toEqual([name, 'inferenceResponse']);
  });
});

describe('UT-2633 ID は run の全部と split の new に新しく振り、join と split の keep は対象の ID。原点を倍精度で足し戻す', () => {
  const value = (r: ReturnType<typeof parseObjectsResult>) => {
    if (!r.ok || r.value.status !== 'ok') throw new Error('読めない');
    return r.value;
  };
  it('a run の 3 件は新しい UUID を順に', () => {
    const v = value(parseObjectsResult(frames([obj(), obj(), obj()]), ctx('run')));
    expect(v.objects.map((o) => o.id)).toEqual(['bbbbbbbb-0000-4000-8000-000000000001', 'bbbbbbbb-0000-4000-8000-000000000002', 'bbbbbbbb-0000-4000-8000-000000000003']);
    const c = v.objects[0]!.box.center;
    expect(Math.abs(c[0] - (0.5 + O[0]))).toBeLessThanOrEqual(1e-9);
    expect(Math.abs(c[1] - (0.25 + O[1]))).toBeLessThanOrEqual(1e-9);
    expect(Math.abs(c[2] - (0.4 + O[2]))).toBeLessThanOrEqual(1e-9);
    expect(v.objects[0]!.nameCandidate).toEqual({ labelId: 'L', name: 'cabinet', ratio: 0.8 });
  });
  it('b join の 1 件は A の ID', () => {
    const v = value(parseObjectsResult(frames([obj()]), ctx('join')));
    expect(v.objects.map((o) => o.id)).toEqual([A]);
    expect(v.objects[0]!.role).toBeNull();
  });
  it('c split の keep は A、new は新しい UUID', () => {
    const v = value(parseObjectsResult(frames([obj({ role: 'new' }), obj({ role: 'keep' })]), ctx('split')));
    expect(v.objects.map((o) => [o.role, o.id])).toEqual([
      ['new', 'bbbbbbbb-0000-4000-8000-000000000001'],
      ['keep', A],
    ]);
  });
});

describe('UT-2634 件数の確かめは join 1 件、split は keep と new の 1 つずつ', () => {
  it('どれも inferenceResponse', () => {
    expect(reasonOf(parseObjectsResult(frames([]), ctx('join')))).toBe('inferenceResponse');
    expect(reasonOf(parseObjectsResult(frames([obj(), obj()]), ctx('join')))).toBe('inferenceResponse');
    expect(reasonOf(parseObjectsResult(frames([obj({ role: 'keep' }), obj({ role: 'keep' })]), ctx('split')))).toBe('inferenceResponse');
    expect(reasonOf(parseObjectsResult(frames([obj({ role: 'new' })]), ctx('split')))).toBe('inferenceResponse');
    expect(reasonOf(parseObjectsResult(frames([obj({ role: 'keep' })]), ctx('join')))).toBe('inferenceResponse');
  });
});

describe('UT-2635 ファイル名は ID と中身の SHA-256 の先頭 16 桁で、結果を持つ間は変えない', () => {
  it('同じ中身でも ID で名前が違い、2 回求めても同じ', () => {
    const read = () => {
      const r = parseObjectsResult(frames([obj(), obj()]), ctx('run'));
      if (!r.ok || r.value.status !== 'ok') throw new Error('読めない');
      return r.value;
    };
    const v1 = read();
    const v2 = read();
    const [o1, o2] = v1.objects;
    expect(o1!.mesh.file).toBe(`${o1!.id}-${sha(GLB).slice(0, 16)}.glb`);
    expect(o1!.marks.file).toBe(`${o1!.id}-${sha(MARKS).slice(0, 16)}.svm`);
    expect(o1!.mesh).toEqual({ file: o1!.mesh.file, size: GLB.byteLength, sha256: sha(GLB) });
    expect(o1!.mesh.file).not.toBe(o2!.mesh.file);
    expect(objectFileName(o1!.id, sha(GLB), 'glb')).toBe(o1!.mesh.file);
    expect(v2.objects.map((o) => [o.mesh.file, o.marks.file])).toEqual(v1.objects.map((o) => [o.mesh.file, o.marks.file]));
    expect([...v1.files.keys()].sort()).toEqual([o1!.mesh.file, o1!.marks.file, o2!.mesh.file, o2!.marks.file].sort());
    expect(v1.files.get(o1!.mesh.file)).toEqual(GLB);
  });
});

describe('UT-W1410 bim-objects の結果の確かめで、1 つの条件だけが外れる分岐', () => {
  it('a tooFewPoints・b splitTooSmall はそのまま返す', () => {
    const a = parseObjectsResult(frames([], [], 'tooFewPoints'), ctx('run'));
    const b = parseObjectsResult(frames([], [], 'splitTooSmall'), ctx('split'));
    expect(a.ok && a.value.status).toBe('tooFewPoints');
    expect(b.ok && b.value.status).toBe('splitTooSmall');
  });
  it('c 名前の候補 null・d touching 空は受ける', () => {
    expect(reasonOf(parseObjectsResult(frames([obj({ nameCandidate: null })]), ctx('run')))).toBe('ok');
    expect(reasonOf(parseObjectsResult(frames([obj({ touching: [], evidence: { ...(obj()['evidence'] as Obj), filled: [] } })]), ctx('run')))).toBe('ok');
  });
  it('e split の role が keep と keep・f meshing.depth が小数は拒む', () => {
    expect(reasonOf(parseObjectsResult(frames([obj({ role: 'keep' }), obj({ role: 'keep' })]), ctx('split')))).toBe('inferenceResponse');
    expect(reasonOf(parseObjectsResult(frames([obj({ meshing: { depth: 8.5, voxel: 0.02, simplified: false } })]), ctx('run')))).toBe('inferenceResponse');
  });
  it('status が知らない値・枠が読めないものは inferenceResponse', () => {
    expect(reasonOf(parseObjectsResult(frames([], [], 'busy'), ctx('run')))).toBe('inferenceResponse');
    expect(reasonOf(parseObjectsResult(new Uint8Array([1, 2, 3]), ctx('run')))).toBe('inferenceResponse');
  });
});
