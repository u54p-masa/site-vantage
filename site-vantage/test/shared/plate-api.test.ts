// plate-api.ts(詳細設計 §16.9、機能設計 §15.10)。チャネル・理由のコードの集合と、口の引数の検証関数の境と分岐。
import { describe, expect, it } from 'vitest';
import { AI_REASONS } from '../../src/shared/ai-api.ts';
import {
  type ClusterResult, type CylinderShape, type PlaneShape, type Reading, PLATE_CHANNELS, PLATE_EVENTS, PLATE_REASONS, editItemsAllowed, isPlateChanged, isPlateReason, parseGroupId, parseGroupsExport,
  parseGroupsImport, parsePlateCancel, parsePlateCommit, parsePlateCrop, parsePlateDelete, parsePlateDetect, parsePlateDiscard, parsePlateExportCsv, parsePlateGet, parsePlateImage, parsePlatePrepare,
  parsePlateQuery, parsePlateRead, parsePlateUpdate,
} from '../../src/shared/plate-api.ts';

const RUN = '0b0e7e5c-1d2f-4a3b-8c4d-5e6f708192a3';
const REC = '11111111-2222-4333-8444-555555555555';
const cond = { radius: 8, fine: false, readCount: 2, mergeDistanceCm: 30 };
const prep = (over: Record<string, unknown> = {}) => ({ handle: 1, groupIds: ['room-sign'], count: 10, conditions: cond, ...over });
const ids = (n: number) => Array.from({ length: n }, (_, i) => `g${i}`);

const plane = (over: Partial<Record<keyof PlaneShape, unknown>> = {}) => ({ kind: 'plane', center: [1, 2, 3], n: [0, -1, 0], e1: [1, 0, 0], e2: [0, 0, 1], w: 0.3, h: 0.2, fitted: true, ...over });
const cylinder = (over: Partial<Record<keyof CylinderShape, unknown>> = {}) => ({
  kind: 'cylinder', center: [1, 2, 3], n: [0, -1, 0], axis: [1, 0, 0], axisPoint: [0, 2.05, 3], radius: 0.05, tRange: [0.9, 1.1], phiRange: [-1, 1], fitted: true, ...over,
});
const crop = (shapes: unknown[]) => ({ runId: RUN, imageId: 3, plates: shapes.map((shape, i) => ({ sightingId: i, shape })) });

const filter = (over: Record<string, unknown> = {}) => ({ groupId: null, includeExcluded: false, confidence: [], review: [], place: [], conflictOnly: false, word: '', ...over });
const query = (over: Record<string, unknown> = {}) => ({ handle: 1, filter: filter(), sort: 'updated', offset: 0, limit: 500, ...over });

const reading = (over: Partial<Record<keyof Reading, unknown>> = {}): Record<string, unknown> => ({
  cropId: 'c1',
  vlm: { status: 'ok', readable: true, lines: ['AB-123'], items: { model: 'AB-123' }, arrow: { kind: 'one', angleDeg: 90 } },
  ocr: { status: 'ok', lines: [{ text: 'AB-123', score: 0.9, poly: [[0, 0], [1, 0], [1, 1], [0, 1]], vertical: false }], meanScore: 0.9 },
  confidence: 'high',
  adopted: 'AB-123',
  normalized: 'ab-123',
  key: 'AB123',
  directionClass: 'one',
  direction3d: [1, 0, 0],
  ...over,
});
const cluster = (over: Partial<Record<keyof ClusterResult, unknown>> = {}): Record<string, unknown> => ({
  groupSnapshot: { groupId: 'room-sign', rev: 1 },
  sightingIds: [0, 1],
  readings: [reading()],
  representative: 'c1',
  confidence: 'high',
  shape: plane(),
  place: { facing: 90, floorHeight: 1.5, ceilingDistance: 1, onCylinder: false, cylinderRadius: null, onWall: true, size: 0.3, place: 'wall', unknown: [] },
  direction: { kind: 'arrow', class: 'one', vector: [1, 0, 0], confidence: 'high' },
  nearPanos: [{ imageId: 3, distance: 1.2 }],
  unknown: [],
  ...over,
});
const commit = (clusters: unknown[], over: Record<string, unknown> = {}) => ({ runId: RUN, ending: 'done', clusters, counts: { searched: 3, skipped: { panoNetwork: 1 }, placeMismatch: 0, readFailed: 0 }, ...over });

describe('UT-1920 plates のチャネルと理由のコードの集合が決めたものと完全一致する', () => {
  it('R→M の 19 本と M→R の plates:changed、理由のコードは §16.9.2 の新しいコードの和', () => {
    expect(Object.values(PLATE_CHANNELS).sort()).toEqual(
      [
        'plates:groups', 'plates:groups-save', 'plates:groups-delete', 'plates:groups-reset', 'plates:groups-export', 'plates:groups-import', 'plates:prepare', 'plates:detect-pano', 'plates:crop',
        'plates:read', 'plates:cancel', 'plates:discard', 'plates:commit', 'plates:query', 'plates:get', 'plates:image', 'plates:update', 'plates:delete', 'plates:export-csv',
      ].sort(),
    );
    expect(Object.values(PLATE_EVENTS)).toEqual(['plates:changed']);
    expect([...PLATE_REASONS].sort()).toEqual(
      [
        'noSentence', 'ocrNotInstalled', 'ocrBroken', 'readFormat', 'readTimeout', 'readModel', 'readFailed', 'placeMismatch', 'ocrStartFailed', 'dbNewer', 'dbCorrupt', 'dbWrite', 'dbFull', 'workFile',
        'groupsBroken', 'importTooLarge', 'importFormat', 'importVersion', 'importTooMany', 'importInvalid', 'importDuplicateId', 'importExpired', 'tooMany',
      ].sort(),
    );
    expect(new Set(PLATE_REASONS).size).toBe(PLATE_REASONS.length);
    // §15.9.2 のコードと重なるのは、両方の表に載る作業の置き場の失敗 workFile だけ(同じ意味のコードをそのまま使う)。
    expect(PLATE_REASONS.filter((r) => (AI_REASONS as readonly string[]).includes(r))).toEqual(['workFile']);
    expect(isPlateReason('dbWrite')).toBe(true);
    expect(isPlateReason('inferenceDown')).toBe(false);
  });
});

describe('UT-1921 plates:prepare の検証の境', () => {
  it('グループの列・枚数・条件の境', () => {
    expect(parsePlatePrepare(prep())).toEqual(prep());
    const pass = [prep({ groupIds: ids(1) }), prep({ groupIds: ids(8) }), prep({ count: 1 }), prep({ count: 100_000 })];
    for (const radius of [3, 15]) pass.push(prep({ conditions: { ...cond, radius } }));
    for (const readCount of [1, 4]) pass.push(prep({ conditions: { ...cond, readCount } }));
    for (const mergeDistanceCm of [10, 100]) pass.push(prep({ conditions: { ...cond, mergeDistanceCm } }));
    pass.push(prep({ conditions: { ...cond, fine: true } }));
    for (const v of pass) expect(parsePlatePrepare(v), JSON.stringify(v)).not.toBeNull();
    const fail = [prep({ groupIds: [] }), prep({ groupIds: ids(9) }), prep({ groupIds: ['a', 'a'] }), prep({ count: 0 }), prep({ count: 100_001 })];
    for (const radius of [2, 16, 4.5]) fail.push(prep({ conditions: { ...cond, radius } }));
    for (const readCount of [0, 5]) fail.push(prep({ conditions: { ...cond, readCount } }));
    for (const mergeDistanceCm of [5, 105, 12]) fail.push(prep({ conditions: { ...cond, mergeDistanceCm } }));
    fail.push(prep({ conditions: { ...cond, fine: 'yes' } }), prep({ conditions: { ...cond, extra: 1 } }));
    for (const v of fail) expect(parsePlatePrepare(v), JSON.stringify(v)).toBeNull();
  });
});

describe('UT-1922 plates:crop の形の検証は単位・直交・大きさ・個数を見る', () => {
  it('単位と直交の誤差 1e-3、大きさ 0.005〜5 m、半径 0.005〜2 m、64 個まで', () => {
    const passes = [
      plane({ n: [0, -1.0009, 0] }),
      plane({ e1: [1, 0.0009, 0] }),
      plane({ w: 0.005 }),
      plane({ h: 5 }),
      cylinder({ radius: 0.005, phiRange: [-1, 1] }),
      cylinder({ radius: 2, phiRange: [0, 2] }),
    ];
    for (const s of passes) expect(parsePlateCrop(crop([s])), JSON.stringify(s)).not.toBeNull();
    const fails = [
      plane({ n: [0, -1.0011, 0] }),
      plane({ e1: [1, 0.0011, 0] }),
      plane({ w: 0.0049 }),
      plane({ w: 5.01 }),
      cylinder({ radius: 2.01 }),
      cylinder({ radius: 0.0049 }),
      plane({ center: [Number.NaN, 0, 0] }),
      plane({ w: Number.POSITIVE_INFINITY }),
      cylinder({ axisPoint: [0, Number.NEGATIVE_INFINITY, 0] }),
    ];
    for (const s of fails) expect(parsePlateCrop(crop([s])), JSON.stringify(s)).toBeNull();
    expect(parsePlateCrop(crop(Array.from({ length: 64 }, () => plane())))?.plates).toHaveLength(64);
    expect(parsePlateCrop(crop(Array.from({ length: 65 }, () => plane())))).toBeNull();
  });
});

describe('UT-1924 一覧・詳細・画像・直し・消すの検証の境', () => {
  it('query', () => {
    expect(parsePlateQuery(query({ filter: filter({ word: 'あ'.repeat(100) }) }))).not.toBeNull();
    expect(parsePlateQuery(query({ filter: filter({ word: 'あ'.repeat(101) }) }))).toBeNull();
    // 前後の空白は除いて数え、除いた語を返す。
    expect(parsePlateQuery(query({ filter: filter({ word: `  ${'a'.repeat(100)}  ` }) }))?.filter.word).toBe('a'.repeat(100));
    for (const limit of [1, 500]) expect(parsePlateQuery(query({ limit }))).not.toBeNull();
    for (const limit of [0, 501]) expect(parsePlateQuery(query({ limit }))).toBeNull();
    expect(parsePlateQuery(query({ offset: 0 }))).not.toBeNull();
    expect(parsePlateQuery(query({ offset: 1000 }))).not.toBeNull();
    expect(parsePlateQuery(query({ offset: -1 }))).toBeNull();
  });

  it('get・image', () => {
    expect(parsePlateGet({ handle: 1, id: REC })).toEqual({ handle: 1, id: REC });
    expect(parsePlateGet({ handle: 1, id: 'not-a-uuid' })).toBeNull();
    expect(parsePlateImage({ handle: 1, readingId: REC, kind: 'crop' })).toEqual({ handle: 1, readingId: REC, kind: 'crop' });
    expect(parsePlateImage({ runId: RUN, cropId: 'c1', kind: 'context' })).toEqual({ runId: RUN, cropId: 'c1', kind: 'context' });
    expect(parsePlateImage({ handle: 1, readingId: REC, kind: 'other' })).toBeNull();
    expect(parsePlateImage({ handle: 1, readingId: REC, runId: RUN, cropId: 'c1', kind: 'crop' })).toBeNull();
  });

  it('update は操作 1 つ・1〜2,000 字・グループに在るキーだけ', () => {
    const upd = (change: unknown) => ({ handle: 1, id: REC, expectedUpdatedAt: '2026-11-03T00:00:00.000Z', change });
    expect(parsePlateUpdate(upd({ op: 'confirm' }))?.change).toEqual({ op: 'confirm' });
    expect(parsePlateUpdate(upd({ op: 'confirm', readingId: REC }))).toBeNull();
    expect(parsePlateUpdate(upd([{ op: 'confirm' }, { op: 'exclude' }]))).toBeNull();
    expect(parsePlateUpdate(upd({ op: 'edit', text: '' }))).toBeNull();
    expect(parsePlateUpdate(upd({ op: 'edit', text: 'a'.repeat(2000) }))).not.toBeNull();
    expect(parsePlateUpdate(upd({ op: 'edit', text: 'a'.repeat(2001) }))).toBeNull();
    const edit = parsePlateUpdate(upd({ op: 'edit', items: { model: 'X', nothere: 'Y' } }))!;
    expect(edit).not.toBeNull();
    expect(editItemsAllowed(edit.change, ['model', 'maker'])).toBe(false);
    expect(editItemsAllowed(parsePlateUpdate(upd({ op: 'edit', items: { model: 'X' } }))!.change, ['model', 'maker'])).toBe(true);
  });

  it('delete の groupId の形', () => {
    expect(parsePlateDelete({ handle: 1, target: 'all' })).toEqual({ handle: 1, target: 'all' });
    expect(parsePlateDelete({ handle: 1, target: { groupId: 'room-sign' } })).toEqual({ handle: 1, target: { groupId: 'room-sign' } });
    for (const groupId of ['Room', '-x', 'a'.repeat(33), '', 1]) expect(parsePlateDelete({ handle: 1, target: { groupId } }), String(groupId)).toBeNull();
  });
});

describe('UT-W1060 plate-api.ts の検証関数の分岐', () => {
  const BAD: unknown[] = [undefined, null, 1, 'x', [], {}];
  const parsers: readonly ((v: unknown) => unknown)[] = [
    parsePlatePrepare, parsePlateDetect, parsePlateCrop, parsePlateRead, parsePlateCommit, parsePlateQuery, parsePlateGet, parsePlateImage, parsePlateUpdate, parsePlateDelete, parsePlateExportCsv,
  ];

  it('欠落・型違い・null・余分なキーは例外を投げずに null', () => {
    for (const parse of parsers) for (const v of BAD) expect(parse(v), `${parse.name} ${JSON.stringify(v)}`).toBeNull();
    const good: [(v: unknown) => unknown, Record<string, unknown>][] = [
      [parsePlatePrepare, prep()],
      [parsePlateDetect, { runId: RUN, imageId: 1, requestId: 1 }],
      [parsePlateCrop, crop([plane()])],
      [parsePlateRead, { runId: RUN, cropId: 'c1', requestId: 1 }],
      [parsePlateCommit, commit([cluster()])],
      [parsePlateQuery, query()],
      [parsePlateGet, { handle: 1, id: REC }],
      [parsePlateUpdate, { handle: 1, id: REC, expectedUpdatedAt: '2026-11-03T00:00:00Z', change: { op: 'exclude' } }],
      [parsePlateDelete, { handle: 1, target: 'all' }],
      [parsePlateExportCsv, { handle: 1, target: 'all' }],
    ];
    for (const [parse, v] of good) {
      expect(parse(v), parse.name).not.toBeNull();
      expect(parse({ ...v, extra: 1 }), `${parse.name} 余分`).toBeNull();
      for (const k of Object.keys(v)) {
        const { [k]: _drop, ...rest } = v;
        expect(parse(rest), `${parse.name} -${k}`).toBeNull();
        expect(parse({ ...v, [k]: null }), `${parse.name} ${k}=null`).toBeNull();
      }
    }
  });

  it('detect・read・cancel・discard の要求 ID と実行の ID', () => {
    expect(parsePlateDetect({ runId: RUN.toUpperCase(), imageId: 1, requestId: 1 })).toBeNull();
    expect(parsePlateDetect({ runId: RUN, imageId: -1, requestId: 1 })).toBeNull();
    expect(parsePlateDetect({ runId: RUN, imageId: 1, requestId: 0 })).toBeNull();
    expect(parsePlateRead({ runId: RUN, cropId: 'c/1', requestId: 1 })).toBeNull();
    expect(parsePlateRead({ runId: RUN, cropId: 'c'.repeat(65), requestId: 1 })).toBeNull();
    expect(parsePlateCancel(Array.from({ length: 64 }, (_, i) => i + 1))).toHaveLength(64);
    expect(parsePlateCancel(Array.from({ length: 65 }, (_, i) => i + 1))).toBeNull();
    expect(parsePlateCancel([1, 0])).toBeNull();
    expect(parsePlateCancel('1')).toBeNull();
    expect(parsePlateDiscard(RUN)).toBe(RUN);
    expect(parsePlateDiscard('x')).toBeNull();
  });

  it('crop の形の種類・キー・範囲・重なり', () => {
    for (const s of [{ ...plane(), kind: 'sphere' }, { ...plane(), extra: 1 }, { ...cylinder(), w: 1 }, 'plane', plane({ fitted: 1 }), plane({ e2: [0, 1, 0] }), cylinder({ axis: [0, 1, 0] })]) {
      expect(parsePlateCrop(crop([s])), JSON.stringify(s)).toBeNull();
    }
    expect(parsePlateCrop(crop([cylinder({ tRange: [1, 0.9] })]))).toBeNull();
    expect(parsePlateCrop(crop([cylinder({ phiRange: [0, 7] })]))).toBeNull();
    expect(parsePlateCrop(crop([cylinder({ tRange: [0, 5.1] })]))).toBeNull();
    expect(parsePlateCrop(crop([cylinder({ radius: 2, phiRange: [0, 3] })]))).toBeNull();
    expect(parsePlateCrop({ runId: RUN, imageId: 3, plates: [{ sightingId: 1, shape: plane() }, { sightingId: 1, shape: plane() }] })).toBeNull();
    expect(parsePlateCrop({ runId: RUN, imageId: 3, plates: [{ sightingId: -1, shape: plane() }] })).toBeNull();
    expect(parsePlateCrop({ runId: RUN, imageId: 3, plates: [] })).toEqual({ runId: RUN, imageId: 3, plates: [] });
  });

  it('commit のまとめ・読み・文字数・数', () => {
    expect(parsePlateCommit(commit([]))).toEqual(commit([]));
    expect(parsePlateCommit(commit([], { ending: 'early' }))?.ending).toBe('early');
    expect(parsePlateCommit(commit([], { ending: 'stop' }))).toBeNull();
    const four = ['c1', 'c2', 'c3', 'c4'].map((cropId) => reading({ cropId }));
    expect(parsePlateCommit(commit([cluster({ readings: four })]))).not.toBeNull();
    expect(parsePlateCommit(commit([cluster({ readings: [...four, reading({ cropId: 'c5' })] })]))).toBeNull();
    expect(parsePlateCommit(commit([cluster({ readings: [reading(), reading()] })]))).toBeNull();
    expect(parsePlateCommit(commit([cluster({ representative: 'c9' })]))).toBeNull();
    expect(parsePlateCommit(commit([cluster({ readings: [], representative: null, confidence: 'unreadable' })]))).not.toBeNull();
    // 1 行 500 字・全体 2,000 字。
    const line = (n: number) => 'あ'.repeat(n);
    expect(parsePlateCommit(commit([cluster({ readings: [reading({ adopted: line(500) })] })]))).not.toBeNull();
    expect(parsePlateCommit(commit([cluster({ readings: [reading({ adopted: line(501) })] })]))).toBeNull();
    // 全体は行のつなぎの改行を含めて数える。
    expect(parsePlateCommit(commit([cluster({ readings: [reading({ adopted: [line(500), line(500), line(500), line(497)].join('\n') })] })]))).not.toBeNull();
    expect(parsePlateCommit(commit([cluster({ readings: [reading({ adopted: [line(500), line(500), line(500), line(498)].join('\n') })] })]))).toBeNull();
    expect(parsePlateCommit(commit([cluster({ readings: [reading({ vlm: { ...(reading()['vlm'] as object), lines: [line(501)] } })] })]))).toBeNull();
    expect(parsePlateCommit(commit([cluster({ readings: [reading({ vlm: { ...(reading()['vlm'] as object), items: { model: line(501) } } })] })]))).toBeNull();
    expect(parsePlateCommit(commit([cluster({ readings: [reading({ vlm: { ...(reading()['vlm'] as object), arrow: { kind: 'one', angleDeg: 360 } } })] })]))).toBeNull();
    expect(parsePlateCommit(commit([cluster({ readings: [reading({ ocr: { status: 'timeout', lines: [{ text: 'x', score: 1, poly: [[0, 0]], vertical: false }], meanScore: 0 } })] })]))).toBeNull();
    expect(parsePlateCommit(commit([cluster({ readings: [reading({ key: 'k'.repeat(1001) })] })]))).toBeNull();
    expect(parsePlateCommit(commit([cluster({ readings: [reading({ direction3d: [1, 0] })] })]))).toBeNull();
    // 場所・向き・近いパノラマ・形・写し。
    expect(parsePlateCommit(commit([cluster({ place: { ...(cluster()['place'] as object), place: 'roof' } })]))).toBeNull();
    expect(parsePlateCommit(commit([cluster({ direction: { kind: 'arrow', class: 'one', vector: null, confidence: 'mid' } })]))).toBeNull();
    expect(parsePlateCommit(commit([cluster({ nearPanos: null, unknown: ['plane'] })]))).not.toBeNull();
    expect(parsePlateCommit(commit([cluster({ nearPanos: [1, 2, 3, 4].map((imageId) => ({ imageId, distance: 1 })) })]))).toBeNull();
    expect(parsePlateCommit(commit([cluster({ unknown: ['plane', 'plane'] })]))).toBeNull();
    expect(parsePlateCommit(commit([cluster({ shape: cylinder({ fitted: false }) })]))).not.toBeNull();
    expect(parsePlateCommit(commit([cluster({ shape: plane({ w: 0 }) })]))).not.toBeNull();
    expect(parsePlateCommit(commit([cluster({ shape: plane({ n: [0, 0, 0] }) })]))).toBeNull();
    expect(parsePlateCommit(commit([cluster({ groupSnapshot: { groupId: 'room-sign', rev: 0 } })]))).toBeNull();
    expect(parsePlateCommit(commit([cluster({ sightingIds: [-1] })]))).toBeNull();
    expect(parsePlateCommit(commit([], { counts: { searched: 1, skipped: { x: -1 }, placeMismatch: 0, readFailed: 0 } }))).toBeNull();
    expect(parsePlateCommit(commit([], { counts: { searched: 1, skipped: {}, placeMismatch: 0 } }))).toBeNull();
  });

  it('commit のまとめは 20,000 個まで', () => {
    const c = cluster();
    expect(parsePlateCommit(commit(Array.from({ length: 20_000 }, () => c)))?.clusters).toHaveLength(20_000);
    expect(parsePlateCommit(commit(Array.from({ length: 20_001 }, () => c)))).toBeNull();
  });

  it('query の条件の集合と並び', () => {
    expect(parsePlateQuery(query({ filter: filter({ confidence: ['high', 'high'] }) }))).toBeNull();
    expect(parsePlateQuery(query({ filter: filter({ review: ['other'] }) }))).toBeNull();
    expect(parsePlateQuery(query({ filter: filter({ place: ['wall', 'pipe'], groupId: 'room-sign', conflictOnly: true, includeExcluded: true }) }))).not.toBeNull();
    expect(parsePlateQuery(query({ filter: filter({ word: 'a\tb' }) }))).toBeNull();
    expect(parsePlateQuery(query({ filter: filter({ word: 1 }) }))).toBeNull();
    expect(parsePlateQuery(query({ filter: filter({ groupId: 'Bad' }) }))).toBeNull();
    expect(parsePlateQuery(query({ sort: 'name' }))).toBeNull();
  });

  it('update の操作ごとの形', () => {
    const upd = (change: unknown, over: Record<string, unknown> = {}) => ({ handle: 1, id: REC, expectedUpdatedAt: '2026-11-03T00:00:00Z', change, ...over });
    expect(parsePlateUpdate(upd({ op: 'representative', readingId: REC }))?.change).toEqual({ op: 'representative', readingId: REC });
    expect(parsePlateUpdate(upd({ op: 'representative', readingId: 'x' }))).toBeNull();
    expect(parsePlateUpdate(upd({ op: 'unexclude' }))).not.toBeNull();
    expect(parsePlateUpdate(upd({ op: 'merge' }))).toBeNull();
    expect(parsePlateUpdate(upd({ op: 'edit' }))).toBeNull();
    expect(parsePlateUpdate(upd({ op: 'edit', text: ' AB\nCD ', groupId: 'room-sign', direction: 'both' }))?.change).toEqual({ op: 'edit', text: 'AB\nCD', groupId: 'room-sign', direction: 'both' });
    expect(parsePlateUpdate(upd({ op: 'edit', text: 'a\tb' }))).toBeNull();
    expect(parsePlateUpdate(upd({ op: 'edit', groupId: 'X' }))).toBeNull();
    expect(parsePlateUpdate(upd({ op: 'edit', direction: 'left' }))).toBeNull();
    expect(parsePlateUpdate(upd({ op: 'edit', items: { Model: 'x' } }))).toBeNull();
    expect(parsePlateUpdate(upd({ op: 'edit', items: { model: 'a'.repeat(501) } }))).toBeNull();
    expect(parsePlateUpdate(upd({ op: 'confirm' }, { expectedUpdatedAt: 'yesterday' }))).toBeNull();
    expect(editItemsAllowed({ op: 'confirm' }, [])).toBe(true);
    expect(editItemsAllowed({ op: 'edit', text: 'x' }, [])).toBe(true);
  });

  it('export-csv・グループの口・知らせ', () => {
    expect(parsePlateExportCsv({ handle: 1, target: { filter: filter(), sort: 'text' } })?.target).toEqual({ filter: filter(), sort: 'text' });
    expect(parsePlateExportCsv({ handle: 1, target: { filter: filter(), sort: 'x' } })).toBeNull();
    expect(parsePlateExportCsv({ handle: 1, target: { filter: filter({ word: 1 }), sort: 'text' } })).toBeNull();
    expect(parsePlateExportCsv({ handle: 1, target: 'some' })).toBeNull();
    expect(parsePlateDelete({ handle: 1, target: { groupId: 'a', x: 1 } })).toBeNull();
    expect(parseGroupId('room-sign')).toBe('room-sign');
    expect(parseGroupId('Room')).toBeNull();
    expect(parseGroupsExport(null)).toEqual({ ids: null });
    expect(parseGroupsExport(ids(64))?.ids).toHaveLength(64);
    for (const v of [[], ids(65), ['a', 'a'], 'a', undefined]) expect(parseGroupsExport(v), JSON.stringify(v)).toBeNull();
    expect(parseGroupsImport(undefined)).toEqual({ kind: 'pick' });
    expect(parseGroupsImport(null)).toEqual({ kind: 'pick' });
    expect(parseGroupsImport({ token: RUN, choices: { 'room-sign': 'replace', x: 'add' } })).toEqual({ kind: 'answer', answer: { token: RUN, choices: { 'room-sign': 'replace', x: 'add' } } });
    for (const v of [{ token: 'x', choices: {} }, { token: RUN, choices: { a: 'keep' } }, { token: RUN, choices: { A: 'add' } }, { token: RUN }, { token: RUN, choices: [] }, 1]) {
      expect(parseGroupsImport(v), JSON.stringify(v)).toBeNull();
    }
    expect(parseGroupsImport({ token: RUN, choices: Object.fromEntries(ids(65).map((id) => [id, 'add'])) })).toBeNull();
    expect(isPlateChanged({ handle: 1, ids: [REC], all: false })).toBe(true);
    expect(isPlateChanged({ handle: 0, ids: [], all: true })).toBe(false);
    expect(isPlateChanged({ handle: 1, ids: [1], all: true })).toBe(false);
    expect(isPlateChanged(null)).toBe(false);
  });
});
