// shared/mesh-api.ts(詳細設計 §17.2.2〜§17.2.4・§17.3.1・§17.3.2、機能設計 §16.6)。値を直接渡す。
import { describe, expect, it } from 'vitest';
import { CROP_MAX_SIZE, CROP_MIN_SIZE } from '../../src/shared/crop.ts';
import {
  MESH_JUDGE_REASONS,
  MESH_MARK,
  MESH_MARK_KINDS,
  MESH_PANO_SKIP_REASONS,
  MESH_PREPARE_REASONS,
  MESH_REASONS,
  MESH_SAVE_REASONS,
  MESH_STAGE_SKIP_REASONS,
  MESH_STOP_REASONS,
  checkMeshConditions,
  parseMeshCompare,
  parseMeshPanoDepth,
  parseMeshPoints,
  parseMeshPrepare,
  parseMeshRecord,
  parseMeshSave,
  parseDeletedFaces,
  isMeshUuid,
} from '../../src/shared/mesh-api.ts';

const DEFAULT = { voxelSize: 0.02, depth: 'auto', densityPercent: 1, distanceThreshold: 0.05, holeFill: true, opacity: 0.5 } as const;
const UUID = '0b0f4a3e-1c2d-4e5f-8a9b-0c1d2e3f4a5b';
const UUID2 = '1b0f4a3e-1c2d-4e5f-8a9b-0c1d2e3f4a5b';
const GRID = 2048 * 1024;
const FACE = 1008 * 1008 * 3;

describe('UT-2000 checkMeshConditions は既定と各項目の範囲の両端を受ける', () => {
  const cases: [string, Record<string, unknown>][] = [
    ['a 既定', {}],
    ['b voxelSize 0.01', { voxelSize: 0.01 }],
    ['b voxelSize 0.10', { voxelSize: 0.1 }],
    ['c depth 9', { depth: 9 }],
    ['c depth 12', { depth: 12 }],
    ['d densityPercent 0', { densityPercent: 0 }],
    ['d densityPercent 10', { densityPercent: 10 }],
    ['e distanceThreshold 0.01', { distanceThreshold: 0.01 }],
    ['e distanceThreshold 0.20', { distanceThreshold: 0.2 }],
    ['f opacity 0.2', { opacity: 0.2 }],
    ['f opacity 1.0', { opacity: 1 }],
    ['g holeFill false', { holeFill: false }],
  ];
  for (const [name, patch] of cases) {
    it(name, () => {
      const v = { ...DEFAULT, ...patch };
      expect(checkMeshConditions(v)).toEqual(v);
    });
  }
});

describe('UT-2001 checkMeshConditions は範囲の外と刻みの外を拒み、刻みは 1e-9 の幅で見る', () => {
  const rejected: [string, Record<string, unknown>][] = [
    ['a voxelSize 0.009', { voxelSize: 0.009 }],
    ['a voxelSize 0.11', { voxelSize: 0.11 }],
    ['a voxelSize 0.015', { voxelSize: 0.015 }],
    ['b depth 8', { depth: 8 }],
    ['b depth 13', { depth: 13 }],
    ['b depth 10.5', { depth: 10.5 }],
    ["b depth 'AUTO'", { depth: 'AUTO' }],
    ['c densityPercent −0.5', { densityPercent: -0.5 }],
    ['c densityPercent 10.5', { densityPercent: 10.5 }],
    ['c densityPercent 0.3', { densityPercent: 0.3 }],
    ['d distanceThreshold 0.005', { distanceThreshold: 0.005 }],
    ['d distanceThreshold 0.21', { distanceThreshold: 0.21 }],
    ['e opacity 0.1', { opacity: 0.1 }],
    ['e opacity 1.1', { opacity: 1.1 }],
    ['e opacity 0.55', { opacity: 0.55 }],
    ["f holeFill 'yes'", { holeFill: 'yes' }],
    ['g voxelSize 0.03 + 2e-9', { voxelSize: 0.03 + 2e-9 }],
  ];
  for (const [name, patch] of rejected) it(`${name} は拒む`, () => expect(checkMeshConditions({ ...DEFAULT, ...patch })).toBeNull());
  it('g voxelSize 0.03 + 5e-10 は受ける', () => expect(checkMeshConditions({ ...DEFAULT, voxelSize: 0.03 + 5e-10 })).not.toBeNull());
});

describe('UT-W1100 checkMeshConditions の型と欠けの分岐', () => {
  for (const key of Object.keys(DEFAULT)) {
    it(`${key} が欠ける・文字列・NaN・Infinity・null は拒み、例外を投げない`, () => {
      const missing: Record<string, unknown> = { ...DEFAULT };
      delete missing[key];
      expect(checkMeshConditions(missing)).toBeNull();
      for (const bad of ['x', Number.NaN, Number.POSITIVE_INFINITY, null]) expect(() => checkMeshConditions({ ...DEFAULT, [key]: bad })).not.toThrow();
      for (const bad of ['x', Number.NaN, Number.POSITIVE_INFINITY, null]) expect(checkMeshConditions({ ...DEFAULT, [key]: bad })).toBeNull();
    });
  }
  it('f 配列 g null', () => {
    expect(checkMeshConditions([DEFAULT])).toBeNull();
    expect(checkMeshConditions(null)).toBeNull();
  });
});

const box = (size: readonly [number, number, number] = [4, 3, 3]) => ({ center: [10, 20, 1.5], size, yaw: 0.3 });
const prepare = (over: Record<string, unknown> = {}) => ({ handle: 1, box: box(), datasets: [3], conditions: { ...DEFAULT }, estimate: 1000, ...over });

describe('UT-2003 mesh:prepare の引数の検証(箱の辺・データセット・見積もり)', () => {
  it('a 正しい引数', () => expect(parseMeshPrepare(prepare())).not.toBeNull());
  it('b 辺が CROP_MIN_SIZE・CROP_MAX_SIZE', () => {
    expect(parseMeshPrepare(prepare({ box: box([CROP_MIN_SIZE, CROP_MAX_SIZE, 3]) }))).not.toBeNull();
  });
  it('c 辺が CROP_MIN_SIZE の直下・CROP_MAX_SIZE の直上', () => {
    expect(parseMeshPrepare(prepare({ box: box([CROP_MIN_SIZE - 1e-6, 3, 3]) }))).toBeNull();
    expect(parseMeshPrepare(prepare({ box: box([4, CROP_MAX_SIZE + 1, 3]) }))).toBeNull();
  });
  it('d datasets が []', () => expect(parseMeshPrepare(prepare({ datasets: [] }))).toBeNull());
  it('e estimate が 0 は通り、−1・1.5・2^53 は拒む', () => {
    expect(parseMeshPrepare(prepare({ estimate: 0 }))).not.toBeNull();
    for (const e of [-1, 1.5, 2 ** 53]) expect(parseMeshPrepare(prepare({ estimate: e }))).toBeNull();
  });
  it('f conditions の depth 13', () => expect(parseMeshPrepare(prepare({ conditions: { ...DEFAULT, depth: 13 } }))).toBeNull());
  it('g range が階 {kind: floor, floorId} と結果 {kind: result, workId} なら通り、そのまま返す', () => {
    expect(parseMeshPrepare(prepare({ range: { kind: 'floor', floorId: 'f-1' } }))?.range).toEqual({ kind: 'floor', floorId: 'f-1' });
    expect(parseMeshPrepare(prepare({ range: { kind: 'result', workId: UUID } }))?.range).toEqual({ kind: 'result', workId: UUID });
    expect(parseMeshPrepare(prepare())).not.toHaveProperty('range');
  });
  it('h range の種類が違う・floorId が空・workId が UUID の形でない・余分なキーは拒む', () => {
    for (const range of [{ kind: 'crop' }, { kind: 'floor', floorId: '' }, { kind: 'result', workId: 'x' }, { kind: 'floor', floorId: 'f', extra: 1 }, null]) {
      expect(parseMeshPrepare(prepare({ range }))).toBeNull();
    }
  });
});

describe('UT-2004 mesh:pano-depth と mesh:points の配列の長さと値を検証する', () => {
  const depth = () => ({ runId: UUID, index: 0, depth: new Float32Array(GRID), count: new Uint8Array(GRID) });
  it('a 正しい pano-depth', () => expect(parseMeshPanoDepth(depth())).not.toBeNull());
  it('b depth に NaN・−1・Infinity が 1 画素', () => {
    for (const bad of [Number.NaN, -1, Number.POSITIVE_INFINITY]) {
      const v = depth();
      v.depth[12345] = bad;
      expect(parseMeshPanoDepth(v)).toBeNull();
    }
  });
  it('c depth の長さが 1 少ない', () => expect(parseMeshPanoDepth({ ...depth(), depth: new Float32Array(GRID - 1) })).toBeNull());
  const points = (count: number, over: Record<string, unknown> = {}) => ({ runId: UUID, seq: 0, count, positions: new Uint8Array(count * 12), colors: new Uint8Array(count * 3), ...over });
  it('d count 1 と 1,000,000', () => {
    expect(parseMeshPoints(points(1))).not.toBeNull();
    expect(parseMeshPoints(points(1_000_000))).not.toBeNull();
  });
  it('e count 0・1,000,001', () => {
    expect(parseMeshPoints(points(0))).toBeNull();
    expect(parseMeshPoints(points(1_000_001))).toBeNull();
  });
  it('f positions が count × 12 − 1', () => expect(parseMeshPoints(points(5, { positions: new Uint8Array(59) }))).toBeNull());
  it('g seq が −1・1.5', () => {
    expect(parseMeshPoints(points(5, { seq: -1 }))).toBeNull();
    expect(parseMeshPoints(points(5, { seq: 1.5 }))).toBeNull();
  });
  it('h runId が UUID の形でない', () => {
    expect(parseMeshPoints(points(5, { runId: 'abc' }))).toBeNull();
    expect(isMeshUuid(UUID.toUpperCase())).toBe(false);
  });
});

describe('UT-2005 mesh:compare-pano・mesh:save・mesh:glb の引数の検証', () => {
  const faces = (n: number) => Array.from({ length: n }, () => new Uint8Array(FACE));
  const save = (over: Record<string, unknown> = {}) => ({ handle: 1, workId: UUID, name: '部屋A', deleted: [1, 3, 7], pointed: [{ id: UUID2, faces: [0, 2] }], overwrite: false, ...over });
  it('a faces が 6 枚で各 1,008 × 1,008 × 3', () => expect(parseMeshCompare({ runId: UUID, imageId: 1, faces: faces(6), requestId: UUID2 })).not.toBeNull());
  it('b faces が 7 枚・1 枚が 1,007 × 1,007 × 3', () => {
    expect(parseMeshCompare({ runId: UUID, imageId: 1, faces: faces(7), requestId: UUID2 })).toBeNull();
    const f = faces(6);
    f[2] = new Uint8Array(1007 * 1007 * 3);
    expect(parseMeshCompare({ runId: UUID, imageId: 1, faces: f, requestId: UUID2 })).toBeNull();
  });
  it('c deleted が [1, 3, 7]', () => {
    expect(parseMeshSave(save())).not.toBeNull();
    expect(parseDeletedFaces([1, 3, 7])).toEqual([1, 3, 7]);
  });
  it('d deleted が [3, 1]・[1, 1]・[−1]・[1.5]', () => {
    for (const d of [[3, 1], [1, 1], [-1], [1.5]]) {
      expect(parseMeshSave(save({ deleted: d }))).toBeNull();
      expect(parseDeletedFaces(d)).toBeNull();
    }
  });
  it('e name が空白だけ・101 字', () => {
    expect(parseMeshSave(save({ name: '   ' }))).toBeNull();
    expect(parseMeshSave(save({ name: 'あ'.repeat(101) }))).toBeNull();
    expect(parseMeshSave(save({ name: 'あ'.repeat(100) }))).not.toBeNull();
  });
  it('f pointed の値に面の番号でないもの', () => {
    for (const bad of [[-1], [1.5], ['1']]) expect(parseMeshSave(save({ pointed: [{ id: UUID2, faces: bad }] }))).toBeNull();
  });
  it('g workId が UUID の形でない', () => expect(parseMeshSave(save({ workId: 'work-1' }))).toBeNull());
});

const HEX = 'a'.repeat(64);
function meshRecord(over: Record<string, unknown> = {}): Record<string, unknown> {
  return {
    format: 'sv-mesh',
    version: 1,
    name: '部屋A',
    box: { center: [10, 20, 1.5], size: [4, 3, 3], yaw: 0.3 },
    conditions: { ...DEFAULT, depthUsed: 10, depthAuto: true },
    datasets: [{ id: 3, name: 'ds', version: { metadataSha256: HEX, hierarchySha256: HEX, octreeLength: 100 } }],
    panoramas: [
      {
        imageId: 11,
        datasetId: 3,
        position: [10, 20, 1.5],
        uses: { membrane: { state: 'used' }, holes: { state: 'skipped', reason: 'scaleMismatch' }, pointing: { state: 'notPlanned' }, depthSource: 'cloud' },
      },
    ],
    stats: {
      points: { range: 1500, box: 1200, representatives: 1000, filled: 0 },
      faces: { initial: 20, density: 1, membrane: 2, manual: 0, filled: 0, current: 17 },
      marks: { far: 1, filled: 0, suspect: 2, pointed: 1 },
      membrane: { rounds: 2, visibleRatio: 0.8, undecidedRatio: 0.1 },
      skippedStages: [{ stage: 'holes', reason: 'noGpu' }],
      mask: { applied: false, reason: 'noSam' },
      skippedPanoramas: { membrane: {}, holes: { scaleMismatch: 1 }, pointing: {} },
      depth: { value: 10, auto: true },
      durationMs: 12345,
    },
    pointed: [{ id: UUID, imageId: 11, face: 2, box: [10, 20, 300, 400], text: '扉が無い' }],
    ranAt: '2026-11-03T10:00:00.000Z',
    savedAt: '2026-11-03T10:05:00Z',
    inference: { variant: 'gpu', form: 'native', version: '0.3.0', models: [{ name: 'qwen', version: 'r1' }], libs: [{ name: 'open3d', version: '0.19.0' }] },
    files: { mesh: 'mesh.glb', marks: 'marks.bin', faces: 17, vertices: 12 },
    ...over,
  };
}

describe('UT-2006 parseMeshRecord は正しい記録を受け、名前を前後の空白を除いた NFC にする', () => {
  it('a そのまま', () => {
    const r = parseMeshRecord(meshRecord());
    expect(r).toEqual({ ok: true, record: meshRecord() });
    // JSON の文字列でも同じ
    expect(parseMeshRecord(JSON.stringify(meshRecord()))).toEqual({ ok: true, record: meshRecord() });
  });
  it('b name が「 ﾃｽﾄ 」(合成済みでない形)', () => {
    const raw = ' デスト ';
    const r = parseMeshRecord(meshRecord({ name: raw }));
    expect(r.ok && r.record.name).toBe('デスト');
  });
  it('c name が 100 字', () => {
    const r = parseMeshRecord(meshRecord({ name: 'あ'.repeat(100) }));
    expect(r.ok && r.record.name).toBe('あ'.repeat(100));
  });
  it('d pointed の text が 200 字', () => {
    const rec = meshRecord();
    const pointed = [{ ...(rec['pointed'] as object[])[0], text: '字'.repeat(200) }];
    const r = parseMeshRecord(meshRecord({ pointed }));
    expect(r.ok && r.record.pointed[0]!.text).toBe('字'.repeat(200));
  });
});

describe('UT-2007 parseMeshRecord は形の合わない記録を corrupt、版の新しい記録を newerFormat にする', () => {
  const corrupt = { ok: false, reason: 'corrupt' };
  const base = meshRecord();
  const p0 = (base['pointed'] as Record<string, unknown>[])[0]!;
  it('a JSON として読めない文字列', () => expect(parseMeshRecord('{"format": "sv-mesh",')).toEqual(corrupt));
  it('b stats を除く', () => {
    const { stats: _s, ...rest } = base;
    expect(parseMeshRecord(rest)).toEqual(corrupt);
  });
  it("c format が 'sv-mesh2'", () => expect(parseMeshRecord(meshRecord({ format: 'sv-mesh2' }))).toEqual(corrupt));
  it('d version 2 は newerFormat', () => expect(parseMeshRecord(meshRecord({ version: 2 }))).toEqual({ ok: false, reason: 'newerFormat' }));
  it('e pointed の box が 3 つの整数・1001 を含む', () => {
    expect(parseMeshRecord(meshRecord({ pointed: [{ ...p0, box: [1, 2, 3] }] }))).toEqual(corrupt);
    expect(parseMeshRecord(meshRecord({ pointed: [{ ...p0, box: [1, 2, 1001, 400] }] }))).toEqual(corrupt);
  });
  it('f pointed の text が 201 字', () => expect(parseMeshRecord(meshRecord({ pointed: [{ ...p0, text: '字'.repeat(201) }] }))).toEqual(corrupt));
  it('g name が 101 字', () => expect(parseMeshRecord(meshRecord({ name: 'あ'.repeat(101) }))).toEqual(corrupt));
  it('h files の marks が無い', () => expect(parseMeshRecord(meshRecord({ files: { mesh: 'mesh.glb', faces: 17, vertices: 12 } }))).toEqual(corrupt));
});

describe('UT-W1101 parseMeshRecord のキーごとの分岐(datasets・panoramas・uses・inference・files)', () => {
  const corrupt = { ok: false, reason: 'corrupt' };
  const pano = (meshRecord()['panoramas'] as Record<string, unknown>[])[0]!;
  const withUses = (membrane: unknown) => meshRecord({ panoramas: [{ ...pano, uses: { ...(pano['uses'] as object), membrane } }] });
  it('a datasets が [] は受ける', () => expect(parseMeshRecord(meshRecord({ datasets: [] })).ok).toBe(true));
  it('b uses の used・skipped(理由あり)・notPlanned は受け、未知の値は corrupt', () => {
    expect(parseMeshRecord(withUses({ state: 'used' })).ok).toBe(true);
    expect(parseMeshRecord(withUses({ state: 'skipped', reason: 'panoCorrupt' })).ok).toBe(true);
    expect(parseMeshRecord(withUses({ state: 'notPlanned' })).ok).toBe(true);
    expect(parseMeshRecord(withUses({ state: 'maybe' }))).toEqual(corrupt);
    expect(parseMeshRecord(withUses({ state: 'skipped' }))).toEqual(corrupt);
  });
  it('c inference が無い', () => {
    const { inference: _i, ...rest } = meshRecord();
    expect(parseMeshRecord(rest)).toEqual(corrupt);
  });
  it('d files の面の数が負', () => expect(parseMeshRecord(meshRecord({ files: { mesh: 'mesh.glb', marks: 'marks.bin', faces: -1, vertices: 12 } }))).toEqual(corrupt));
  it('e ranAt が ISO 8601 でない', () => expect(parseMeshRecord(meshRecord({ ranAt: '2026/11/03 10:00' }))).toEqual(corrupt));
});

describe('UT-2008 印のビットと理由のコードは設計の表のとおりに限る', () => {
  it('印は離れた 1・補完 2・塞いだ疑い 4・指摘 8 で、描く順がこの値の小さい順', () => {
    expect(MESH_MARK).toEqual({ far: 1, filled: 2, suspect: 4, pointed: 8 });
    expect(MESH_MARK_KINDS.map((k) => MESH_MARK[k])).toEqual([1, 2, 4, 8]);
  });
  it('理由のコードの集合が §17.3.2 の表の区分ごとの列と一致する', () => {
    expect([...MESH_JUDGE_REASONS]).toEqual(['notInstalled', 'probing', 'meshUnsupported']);
    expect([...MESH_STAGE_SKIP_REASONS]).toEqual(['noGpu', 'noDepthModel', 'gpuMemory', 'conditionOff', 'noSam', 'noSentenceTier', 'noDepthEstimate']);
    expect([...MESH_PREPARE_REASONS]).toEqual(['busy', 'rangeMismatch', 'datasetNotReady', 'noPanoramas', 'tooManyPoints', 'disk', 'memory']);
    expect([...MESH_PANO_SKIP_REASONS]).toEqual(['panoNetwork', 'panoNotFound', 'panoCorrupt', 'faceFormat', 'faceTimeout', 'faceModel', 'responseShape', 'gpuMemory', 'scaleMismatch', 'noDepthPixels']);
    expect([...MESH_STOP_REASONS]).toEqual([
      'badRange', 'inputIncomplete', 'tooFewPoints', 'tooManyPoints', 'voxelMemory', 'noDepth', 'cloudUnreadable', 'inferenceDown', 'inferenceResponse', 'memory', 'disk', 'timeout', 'buildFailed', 'emptyMesh',
    ]);
    expect([...MESH_SAVE_REASONS]).toEqual(['tooLarge', 'writeFailed', 'noSpace']);
    const union = new Set([...MESH_JUDGE_REASONS, ...MESH_STAGE_SKIP_REASONS, ...MESH_PREPARE_REASONS, ...MESH_PANO_SKIP_REASONS, ...MESH_STOP_REASONS, ...MESH_SAVE_REASONS]);
    expect(new Set(MESH_REASONS)).toEqual(union);
    expect(MESH_REASONS).toHaveLength(union.size);
  });
});
