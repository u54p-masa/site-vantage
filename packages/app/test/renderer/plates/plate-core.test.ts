// renderer/plates/plate-core.ts のプレートの worker の 1 通の処理と、plate-protocol.ts の形の確かめ(詳細設計 §16.5.1・§16.5.2・§16.7、§15.7.4)。
// 点群は試験の中で作る壁(y = 23)・床(z = 0)・壁の前の柱で、プレートは壁の上の 40 × 30 cm。写りの範囲はプレートの矩形をパノラマから写した画素で作る。
import { describe, expect, it } from 'vitest';
import { DEFAULT_GROUPS } from '../../../src/main/plates/default-groups.ts';
import { EQUIRECT_WIDTH, equirectPosition } from '../../../src/shared/pano-geometry.ts';
import type { AngularBox, CropInfo, ExtentRle, PlaceResult, PlateShape, Reading, Vec3Tuple } from '../../../src/shared/plate-api.ts';
import type { PlaceRule } from '../../../src/shared/plate-group.ts';
import { DEPTH_GRID_BYTES } from '../../../src/renderer/ai/depth-grid.ts';
import { PlateCore, assignGroup, aroundPoints, extentCovers, extentOnEdge, extentRay, radiusRangeOf } from '../../../src/renderer/plates/plate-core.ts';
import {
  DEFAULT_PLATE_LIMITS,
  parsePlateRequest,
  type PlateBegin,
  type PlateGroupRules,
  type PlateLimits,
  type PlatePano,
  type PlateResponse,
  type PlateShapes,
} from '../../../src/renderer/plates/plate-protocol.ts';
import { angleDeg } from './plate-scene.ts';

const ORIGIN: Vec3Tuple = [10, 20, 2];
const IDENTITY_MATRIX = [1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0] as const;
const P1: Vec3Tuple = [10, 20, 1.5];
const P2: Vec3Tuple = [10.6, 20.3, 1.4];
const PLATE = { x: [9.8, 10.2], z: [1.35, 1.65], y: 23 } as const;

const rulesOf = (id: string): PlateGroupRules => {
  const g = DEFAULT_GROUPS.find((d) => d.id === id)!;
  return { groupId: g.id, rev: g.rev, direction: g.direction, place: g.place };
};
const ANY_RULE: PlaceRule = { facing: 'any', toleranceDeg: 0, floorHeight: null, ceilingMax: null, cylinder: 'any', radius: null, wall: 'any', size: null };

/** 壁(1 cm 間隔)と床(1 cm 間隔、壁の手前 0.7 m)。 */
function wallAndFloor(): Float32Array {
  const out: number[] = [];
  for (let i = 0; i <= 200; i++) for (let k = 0; k <= 200; k++) out.push(9 + i * 0.01, PLATE.y, 0.5 + k * 0.01);
  for (let i = 0; i <= 140; i++) for (let j = 0; j <= 70; j++) out.push(9.3 + i * 0.01, 22.3 + j * 0.01, 0);
  return Float32Array.from(out);
}

/** プレートの一部を隠す、壁の 1 m 手前の柱(7 mm 間隔)。 */
function pillar(): Float32Array {
  const out: number[] = [];
  for (let i = 0; i <= 8; i++) for (let k = 0; k <= 285; k++) out.push(9.98 + i * 0.007, PLATE.y - 1, 0.5 + k * 0.007);
  return Float32Array.from(out);
}

/** プレートの矩形の上の 2 mm 間隔の点。 */
function plateSamples(): Vec3Tuple[] {
  const out: Vec3Tuple[] = [];
  for (let x = PLATE.x[0]; x <= PLATE.x[1] + 1e-9; x += 0.002) for (let z = PLATE.z[0]; z <= PLATE.z[1] + 1e-9; z += 0.002) out.push([x, PLATE.y, z]);
  return out;
}

/** パノラマ p(向きは恒等)から見た、点の列 samples を写した写りの範囲(行ごとの最小〜最大の 1 区間)。 */
function extentFrom(p: Vec3Tuple, samples: readonly Vec3Tuple[] = plateSamples()): { extentRle: ExtentRle; angularBox: AngularBox } {
  const rows = new Map<number, [number, number]>();
  for (const s of samples) {
    const [px, py] = equirectPosition(EQUIRECT_WIDTH, EQUIRECT_WIDTH / 2, [s[0] - p[0], s[1] - p[1], s[2] - p[2]]);
    const gx = Math.floor(px);
    const gy = Math.floor(py);
    const r = rows.get(gy);
    if (r === undefined) rows.set(gy, [gx, gx]);
    else rows.set(gy, [Math.min(r[0], gx), Math.max(r[1], gx)]);
  }
  const ys = [...rows.keys()].sort((a, b) => a - b);
  const y0 = ys[0]!;
  const list = ys.map((y) => [rows.get(y)![0], rows.get(y)![1] + 1]);
  const x0 = Math.min(...list.map((r) => r[0]!));
  const x1 = Math.max(...list.map((r) => r[1]!));
  return { extentRle: { y0, rows: list }, angularBox: { x0, x1, y0, y1: ys[ys.length - 1]! + 1 } };
}

function recorder() {
  const messages: PlateResponse[] = [];
  return {
    messages,
    post: (m: PlateResponse) => {
      messages.push(m);
    },
    of: <T extends PlateResponse['type']>(type: T) => messages.filter((m): m is Extract<PlateResponse, { type: T }> => m.type === type),
  };
}

const beginMsg = (generation: number, limits: PlateLimits = DEFAULT_PLATE_LIMITS): PlateBegin => ({
  type: 'begin',
  generation,
  runId: 'run-1',
  origin: ORIGIN,
  matrices: { '1': IDENTITY_MATRIX },
  limits,
  panos: [
    { imageId: 1, position: P1 },
    { imageId: 2, position: P2 },
    { imageId: 3, position: [10, 22, 1.5] },
    { imageId: 4, position: [30, 30, 1.5] },
  ],
});
const needMsg = (generation: number, order: number) => ({ type: 'need' as const, generation, order, nodes: [{ dataset: 1, name: 'r0' }, { dataset: 1, name: 'r1' }] });
const nodeMsg = (generation: number, name: string, positions: Float32Array) => ({ type: 'node' as const, generation, dataset: 1, name, nodeMin: [0, 0, 0] as Vec3Tuple, positions, indices: null });

function panoMsg(generation: number, order: number, imageId: number, p: Vec3Tuple, candidates: { groupId: string; score: number }[], groups: PlateGroupRules[], sightingId = imageId * 10): PlatePano {
  return {
    type: 'platePano',
    generation,
    order,
    imageId,
    position: p,
    quaternion: [1, 0, 0, 0],
    radius: 8,
    sightings: [{ sightingId, ...extentFrom(p), candidates }],
    groups,
  };
}

/** 世代 1 で点を持たせ、パノラマ order 0(P1)と 1(P2)を写す。 */
async function runScene(groups: PlateGroupRules[], candidates: { groupId: string; score: number }[], panos: readonly (readonly [number, Vec3Tuple])[] = [[1, P1]]) {
  const rec = recorder();
  const core = new PlateCore(rec.post);
  await core.handlePlateMessage(beginMsg(1));
  const wall = wallAndFloor();
  const post = pillar();
  for (const [i, [imageId, p]] of panos.entries()) {
    await core.handlePlateMessage(needMsg(1, i));
    if (i === 0) {
      await core.handlePlateMessage(nodeMsg(1, 'r0', wall));
      await core.handlePlateMessage(nodeMsg(1, 'r1', post));
    }
    await core.handlePlateMessage(panoMsg(1, i, imageId, p, candidates, groups));
  }
  return { core, rec };
}

const reading = (cropId: string, text: string, confidence: Reading['confidence'], status: 'ok' | 'timeout' = 'ok'): Reading => ({
  cropId,
  vlm: { status, readable: true, lines: [text], items: {}, arrow: { kind: 'none' } },
  ocr: { status, lines: [], meanScore: 0.9 },
  confidence,
  adopted: text,
  normalized: text,
  key: text.replace(/[^A-Z0-9]/g, ''),
  directionClass: 'absent',
  direction3d: null,
});

const cropFor = (s: { sightingId: number; shape: PlateShape }, quality: number, unreadable: CropInfo['unreadable'] = null): CropInfo => ({
  cropId: `c${s.sightingId}`,
  sightingId: s.sightingId,
  shape: s.shape,
  apparentPx: 64,
  viewAngleDeg: 10,
  distance: 3,
  quality,
  unreadable,
});

describe('plate-core', { timeout: 60_000 }, () => {
  describe('UT-1847 プレートの worker は写りの範囲の見えて当たった点だけで形と場所を求める', () => {
    it('壁の前の柱がプレートの一部を隠しても、壁のプレートの点だけから面を求める', async () => {
      const { core, rec } = await runScene([rulesOf('equipment-nameplate'), rulesOf('room-sign')], [{ groupId: 'room-sign', score: 0.9 }]);
      const missing = rec.of('missing');
      expect(missing[0]).toEqual({ type: 'missing', generation: 1, order: 0, nodes: [{ dataset: 1, name: 'r0' }, { dataset: 1, name: 'r1' }] });
      const [shapes] = rec.of('plateShapes');
      expect(shapes).toMatchObject({ generation: 1, order: 0, imageId: 1 });
      expect(shapes!.heldBytes).toBe(core.heldBytes);
      const r = shapes!.shapes[0]!;
      expect(r.sightingId).toBe(10);
      expect(r.shape.kind).toBe('plane');
      if (r.shape.kind !== 'plane') return;
      expect(r.shape.fitted).toBe(true);
      expect(angleDeg(r.shape.n, [0, -1, 0])).toBeLessThan(1);
      // 中心は壁の上(柱の 1 m 手前の点に引かれない)、範囲はプレートの大きさ(縁の 2 px を除く)。
      expect(Math.abs(r.shape.center[1] - PLATE.y)).toBeLessThan(0.01);
      expect(Math.abs(r.shape.center[0] - 10)).toBeLessThan(0.02);
      expect(Math.abs(r.shape.center[2] - 1.5)).toBeLessThan(0.02);
      expect(r.shape.w).toBeGreaterThan(0.35);
      expect(r.shape.w).toBeLessThan(0.41);
      expect(r.shape.h).toBeGreaterThan(0.25);
      expect(r.shape.h).toBeLessThan(0.31);
      // 場所の判定とグループ。
      expect(r.place).toMatchObject({ onWall: true, onCylinder: false, place: 'wall' });
      expect(r.place.facing!).toBeCloseTo(90, 0);
      expect(Math.abs(r.place.floorHeight! - 1.5)).toBeLessThan(0.02);
      expect(r).toMatchObject({ groupId: 'room-sign', reason: null });
      expect(core.sightingCount).toBe(1);
    });
  });

  describe('UT-1847 の配管', () => {
    it('配管の上のプレートは円筒の形になり、配管の目印に属す', async () => {
      // 軸 +x・半径 5 cm の横の配管(軸は y = 23・z = 1.5)の全周に 3 mm 間隔の点。プレートは手前の x 9.9〜10.1・周 ±30°。
      const rho = 0.05;
      const pts: number[] = [];
      for (let i = 0; i <= 333; i++) {
        for (let k = 0; k < 105; k++) {
          const phi = (k / 105) * 2 * Math.PI;
          pts.push(9.5 + i * 0.003, PLATE.y - rho * Math.cos(phi), 1.5 + rho * Math.sin(phi));
        }
      }
      const samples: Vec3Tuple[] = [];
      for (let x = 9.9; x <= 10.1 + 1e-9; x += 0.002) {
        for (let a = -30; a <= 30; a += 1) samples.push([x, PLATE.y - rho * Math.cos((a * Math.PI) / 180), 1.5 + rho * Math.sin((a * Math.PI) / 180)]);
      }
      const rec = recorder();
      const core = new PlateCore(rec.post);
      await core.handlePlateMessage(beginMsg(1));
      await core.handlePlateMessage(needMsg(1, 0));
      await core.handlePlateMessage(nodeMsg(1, 'r0', Float32Array.from(pts)));
      const groups = [rulesOf('pipe-marker')];
      await core.handlePlateMessage({ ...panoMsg(1, 0, 1, P1, [], groups), sightings: [{ sightingId: 5, ...extentFrom(P1, samples), candidates: [{ groupId: 'pipe-marker', score: 0.8 }] }] });
      const r = rec.of('plateShapes')[0]!.shapes[0]!;
      expect(r).toMatchObject({ groupId: 'pipe-marker', reason: null });
      expect(r.place).toMatchObject({ onCylinder: true, place: 'pipe' });
      expect(Math.abs(r.place.cylinderRadius! - rho)).toBeLessThan(0.005);
      expect(r.shape.kind).toBe('cylinder');
      if (r.shape.kind !== 'cylinder') return;
      expect(angleDeg(r.shape.axis, [1, 0, 0])).toBeLessThan(2);
      expect(angleDeg(r.shape.n, [0, -1, 0])).toBeLessThan(5);
      // サイト座標(O を足し戻す)。
      expect(Math.abs(r.shape.axisPoint[1] - PLATE.y)).toBeLessThan(0.005);
      expect(Math.abs(r.shape.axisPoint[2] - 1.5)).toBeLessThan(0.005);
      expect(r.shape.tRange[1] - r.shape.tRange[0]).toBeGreaterThan(0.15);
    });
  });

  describe('UT-1831 写りは条件に合う候補のうち確からしさの最も高いグループに属し、どれも合わなければ捨てて数える', () => {
    const groups = [rulesOf('equipment-nameplate'), rulesOf('room-sign'), rulesOf('floor-sign')];
    const result = (onWall: boolean | null): PlaceResult => ({
      facing: 90, floorHeight: 1.5, ceilingDistance: 1.3, onCylinder: false, cylinderRadius: null, onWall, size: 0.2, place: 'wall', unknown: onWall === null ? ['wall'] : [],
    });
    const two = [{ groupId: 'room-sign', score: 0.9 }, { groupId: 'equipment-nameplate', score: 0.7 }];
    it('a. 壁の上なら room-sign', () => {
      expect(assignGroup(two, groups, result(true))).toEqual({ groupId: 'room-sign', unknown: [] });
    });
    it('b. 壁でなければ equipment-nameplate', () => {
      expect(assignGroup(two, groups, result(false))?.groupId).toBe('equipment-nameplate');
    });
    it('c. 2 つが同じ 0.8 なら選んだ順の equipment-nameplate', () => {
      const same = [{ groupId: 'room-sign', score: 0.8 }, { groupId: 'equipment-nameplate', score: 0.8 }];
      expect(assignGroup(same, groups, result(null))).toEqual({ groupId: 'equipment-nameplate', unknown: ['wall'] });
    });
    it('d. floor-sign だけで縦の面は捨て、placeMismatch に数える', async () => {
      expect(assignGroup([{ groupId: 'floor-sign', score: 0.9 }], groups, result(true))).toBeNull();
      const { core, rec } = await runScene([rulesOf('floor-sign')], [{ groupId: 'floor-sign', score: 0.9 }]);
      const r = rec.of('plateShapes')[0]!.shapes[0]!;
      expect(r).toMatchObject({ groupId: null, reason: 'placeMismatch' });
      expect(rec.of('plateShapes')[0]!.shapes.filter((s) => s.reason === 'placeMismatch')).toHaveLength(1);
      expect(core.sightingCount).toBe(0);
    });
    it('選んでいないグループの候補は見ない', () => {
      expect(assignGroup([{ groupId: 'pipe-marker', score: 0.99 }], groups, result(true))).toBeNull();
    });
  });

  describe('UT-1848 プレートの worker の受け渡しは形の違う通知と古い世代を捨て、上限を超えたら memory を返す', () => {
    it('a. 種類の無い・キーの欠けた通知は捨てて応答しない', async () => {
      const rec = recorder();
      const core = new PlateCore(rec.post);
      await core.handlePlateMessage(beginMsg(1));
      for (const bad of [
        { generation: 1 },
        { type: 'platePano', generation: 1, order: 0, imageId: 1, position: P1, quaternion: [1, 0, 0, 0], radius: 8, groups: [] },
        { type: 'need', generation: 1, nodes: [] },
        { type: 'node', generation: 1, dataset: 1, name: 'r0', nodeMin: [0, 0, 0], positions: [0, 0, 0], indices: null },
        { type: 'cluster', generation: 1 },
        { type: 'decide', generation: 1, clusters: [{ sightingIds: [1] }] },
        { type: 'plateCrops', generation: 1, crops: [{ cropId: 'x' }] },
        { type: 'begin', generation: 2, runId: 'r', origin: ORIGIN, matrices: {}, limits: DEFAULT_PLATE_LIMITS },
        { type: 'unknownKind', generation: 1 },
        null,
        'text',
      ]) {
        await core.handlePlateMessage(bad);
      }
      expect(rec.messages).toEqual([]);
      expect(parsePlateRequest({ type: 'cluster', generation: 1, maxDistance: 0.3 })).not.toBeNull();
    });
    it('b. 世代の古い platePano・decide・cluster は捨てて応答しない', async () => {
      const rec = recorder();
      const core = new PlateCore(rec.post);
      await core.handlePlateMessage(beginMsg(1));
      await core.handlePlateMessage(beginMsg(2));
      await core.handlePlateMessage(panoMsg(1, 0, 1, P1, [], []));
      await core.handlePlateMessage({ type: 'decide', generation: 1, clusters: [] });
      await core.handlePlateMessage({ type: 'cluster', generation: 1, maxDistance: 0.3 });
      await core.handlePlateMessage(needMsg(1, 0));
      expect(rec.messages).toEqual([]);
      await core.handlePlateMessage({ type: 'cluster', generation: 2, maxDistance: 0.3 });
      expect(rec.messages).toEqual([{ type: 'clusters', generation: 2, clusters: [] }]);
    });
    it('c. 保持の上限を超える node は failure の memory で、持つものを捨てる', async () => {
      const rec = recorder();
      const core = new PlateCore(rec.post);
      await core.handlePlateMessage(beginMsg(1, { ...DEFAULT_PLATE_LIMITS, heldBytes: 16 * 10 }));
      await core.handlePlateMessage(needMsg(1, 0));
      await core.handlePlateMessage(nodeMsg(1, 'r0', new Float32Array(3 * 11)));
      expect(rec.of('failure')).toEqual([{ type: 'failure', generation: 1, reason: 'memory' }]);
      expect(core.heldBytes).toBe(0);
      // この世代の残りの通知は受けない。
      await core.handlePlateMessage(panoMsg(1, 0, 1, P1, [], []));
      expect(rec.of('plateShapes')).toEqual([]);
    });
    it('奥行きの格子が作業の上限を超えると memory で、点の保持も捨てる', async () => {
      const rec = recorder();
      const core = new PlateCore(rec.post);
      await core.handlePlateMessage(beginMsg(1, { ...DEFAULT_PLATE_LIMITS, workBytes: DEPTH_GRID_BYTES - 1 }));
      await core.handlePlateMessage(needMsg(1, 0));
      await core.handlePlateMessage(nodeMsg(1, 'r0', new Float32Array(30)));
      expect(core.heldBytes).toBe(160);
      await core.handlePlateMessage(panoMsg(1, 0, 1, P1, [], []));
      expect(rec.of('failure')).toEqual([{ type: 'failure', generation: 1, reason: 'memory' }]);
      expect(core.heldBytes).toBe(0);
      await core.handlePlateMessage({ type: 'cluster', generation: 1, maxDistance: 0.3 });
      expect(rec.of('clusters')).toEqual([]);
    });
  });

  describe('UT-W1014 plate-core.ts の分岐(まとめ・決め・範囲の口)', () => {
    /** P1 と P2 の 2 枚で同じプレートを写した core(重いので 1 回だけ作り、決めは状態を変えないので使い回す)。 */
    let base: Promise<Awaited<ReturnType<typeof runScene>>> | null = null;
    /** 切り出しの値を渡してまとめた core。応答は rec の最後を見る。 */
    async function twoViews(qualities: readonly [number, number] = [0.9, 0.6], unreadable: CropInfo['unreadable'] = null) {
      base ??= runScene([rulesOf('room-sign')], [{ groupId: 'room-sign', score: 0.9 }], [[1, P1], [2, P2]]);
      const { core, rec } = await base;
      const shapes = rec.of('plateShapes') as PlateShapes[];
      const crops = shapes.map((m, i) => cropFor(m.shapes[0]!, qualities[i]!, unreadable));
      // まとめていない写りの切り出しは数えない。
      await core.handlePlateMessage({ type: 'plateCrops', generation: 1, crops: [...crops, { ...crops[0]!, sightingId: 999, cropId: 'c999' }] });
      await core.handlePlateMessage({ type: 'cluster', generation: 1, maxDistance: 0.3 });
      const last = <T extends PlateResponse['type']>(type: T) => rec.of(type).at(-1)!;
      return { core, rec, crops, last };
    }
    it('2 枚の写りを 1 つにまとめ、同じ鍵の読みで確度を上げる', async () => {
      const { core, last } = await twoViews();
      expect(last('clusters').clusters).toEqual([[10, 20]]);
      await core.handlePlateMessage({ type: 'decide', generation: 1, clusters: [{ sightingIds: [10, 20], readings: [reading('c20', 'A-101', 'mid'), reading('c10', 'A-101', 'mid')] }] });
      const decided = last('decided');
      expect(decided.readFailed).toBe(0);
      const r = decided.results[0]!;
      expect(r).toMatchObject({ groupSnapshot: { groupId: 'room-sign', rev: rulesOf('room-sign').rev }, sightingIds: [10, 20], representative: 'c10', confidence: 'high', nearPanos: null });
      expect(r.readings.map((x) => x.cropId)).toEqual(['c10', 'c20']);
      expect(r.place.place).toBe('wall');
      expect(r.direction).toEqual({ kind: 'none', class: 'absent', vector: null, confidence: null });
      expect(Math.abs(r.shape.center[1] - PLATE.y)).toBeLessThan(0.01);
    });
    it('文字の違う読みは分け、両方の読み手が失敗した読みは使わない', async () => {
      const { core, last } = await twoViews();
      await core.handlePlateMessage({
        type: 'decide',
        generation: 1,
        clusters: [{ sightingIds: [10, 20], readings: [reading('c10', 'PUMP-7', 'mid'), reading('c20', 'ZQXW', 'high'), reading('c10', 'X', 'high', 'timeout')] }],
      });
      const results = last('decided').results;
      expect(results.map((r) => r.sightingIds)).toEqual([[10], [20]]);
      expect(results.map((r) => r.representative)).toEqual(['c10', 'c20']);
    });
    it('読める写りの読みが全部失敗なら記録にせず readFailed に数える', async () => {
      const { core, last } = await twoViews();
      await core.handlePlateMessage({ type: 'decide', generation: 1, clusters: [{ sightingIds: [10, 20], readings: [reading('c10', 'A', 'high', 'timeout')] }] });
      expect(last('decided')).toMatchObject({ results: [], readFailed: 1 });
    });
    it('全部が far なら読めない記録で、近い 3 枚のパノラマを残す', async () => {
      const { core, last } = await twoViews([0, 0], 'far');
      await core.handlePlateMessage({ type: 'decide', generation: 1, clusters: [{ sightingIds: [10, 20, 77], readings: [] }, { sightingIds: [77], readings: [] }] });
      const decided = last('decided');
      expect(decided.results).toHaveLength(1);
      const r = decided.results[0]!;
      expect(r).toMatchObject({ representative: null, confidence: 'unreadable', readings: [] });
      // 中心 (10, 23, 1.5) から 3 は 1.0 m、P2 は 2.77 m、P1 は 3.0 m。
      expect(r.nearPanos!.map((n) => n.imageId)).toEqual([3, 2, 1]);
      expect(r.nearPanos![0]!.distance).toBeCloseTo(1, 1);
    });
    it('読みが全部 unreadable なら読めない記録', async () => {
      const { core, last } = await twoViews();
      await core.handlePlateMessage({ type: 'decide', generation: 1, clusters: [{ sightingIds: [10, 20], readings: [reading('c10', '', 'unreadable')] }] });
      const r = last('decided').results[0]!;
      expect(r.confidence).toBe('unreadable');
      expect(r.nearPanos).toHaveLength(3);
      expect(r.representative).toBe('c10');
    });
    it('写りが 0 のパノラマは空の plateShapes を返し、規則が any だけのグループは候補 1 つで属す', async () => {
      const rec = recorder();
      const core = new PlateCore(rec.post);
      await core.handlePlateMessage(beginMsg(1));
      await core.handlePlateMessage({ ...panoMsg(1, 0, 1, P1, [], []), sightings: [] });
      expect(rec.of('plateShapes')[0]).toMatchObject({ shapes: [], order: 0, imageId: 1 });
      // 点が無い写りは面を求められず、規則が any だけなら属す。
      const anyGroup: PlateGroupRules = { groupId: 'g-any', rev: 3, direction: 'arrow', place: [ANY_RULE] };
      await core.handlePlateMessage(panoMsg(1, 1, 1, P1, [{ groupId: 'g-any', score: 0.5 }], [anyGroup]));
      const r = rec.of('plateShapes')[1]!.shapes[0]!;
      expect(r).toMatchObject({ groupId: 'g-any', reason: null });
      expect(r.shape.fitted).toBe(false);
      expect(r.place.place).toBe('unknown');
      expect(r.place.unknown).toEqual(expect.arrayContaining(['plane', 'facing', 'cylinder']));
      // 読みの無い向きのグループは向きが unknown。
      await core.handlePlateMessage({ type: 'plateCrops', generation: 1, crops: [cropFor(r, 0, 'oblique')] });
      await core.handlePlateMessage({ type: 'decide', generation: 1, clusters: [{ sightingIds: [10], readings: [] }] });
      const d = rec.of('decided')[0]!.results[0]!;
      expect(d.direction).toMatchObject({ kind: 'arrow', class: 'unknown' });
      expect(d.unknown).toContain('plane');
    });
    it('need の重なったノードは 1 回だけ使い、持っていないノードは飛ばす', async () => {
      const rec = recorder();
      const core = new PlateCore(rec.post);
      await core.handlePlateMessage(beginMsg(1));
      await core.handlePlateMessage({ type: 'need', generation: 1, order: 0, nodes: [{ dataset: 1, name: 'r0' }, { dataset: 1, name: 'r0' }, { dataset: 1, name: 'r9' }] });
      await core.handlePlateMessage(nodeMsg(1, 'r0', Float32Array.from([10, 23, 1.5, 10.01, 23, 1.5])));
      const anyGroup: PlateGroupRules = { groupId: 'g-any', rev: 1, direction: 'none', place: [ANY_RULE] };
      await core.handlePlateMessage(panoMsg(1, 0, 1, P1, [{ groupId: 'g-any', score: 0.5 }], [anyGroup]));
      const r = rec.of('plateShapes')[0]!.shapes[0]!;
      expect(r.groupId).toBe('g-any');
      // 点が 2 つ(20 未満)なので面は求められず、中心は範囲の点の奥行きの位置。
      expect(r.shape.fitted).toBe(false);
      expect(Math.abs(r.shape.center[1] - PLATE.y)).toBeLessThan(0.01);
    });
    it('切り出しの無い写りは cluster に入れない', async () => {
      const { core, rec } = await runScene([rulesOf('room-sign')], [{ groupId: 'room-sign', score: 0.9 }]);
      await core.handlePlateMessage({ type: 'cluster', generation: 1, maxDistance: 0.3 });
      expect(rec.of('clusters')[0]!.clusters).toEqual([]);
    });
    it('範囲の覆いは継ぎ目をまたぐ区間と縁を扱い、空の範囲の視線は null', () => {
      const W = EQUIRECT_WIDTH;
      const seam: ExtentRle = { y0: 100, rows: [[0, 5, W - 5, W], [0, 5, W - 5, W], [0, 5, W - 5, W], [0, 5, W - 5, W], [0, 5, W - 5, W]] };
      expect(extentCovers(seam, 102, -2, 2)).toBe(true);
      expect(extentCovers(seam, 102, W - 2, W + 2)).toBe(true);
      expect(extentCovers(seam, 102, -6, 2)).toBe(false);
      expect(extentCovers(seam, 102, 3, 6)).toBe(false);
      expect(extentCovers(seam, 99, 0, 0)).toBe(false);
      expect(extentCovers({ y0: 0, rows: [[]] }, 0, 0, 0)).toBe(false);
      expect(extentOnEdge(seam, 0, 102)).toBe(false);
      expect(extentOnEdge(seam, 0, 101)).toBe(true);
      expect(extentOnEdge(seam, 3, 102)).toBe(true);
      expect(extentRay({ y0: 0, rows: [] })).toBeNull();
      const ray = extentRay({ y0: 1023, rows: [[2047, 2049], [2047, 2049]] })!;
      ray.forEach((v, i) => expect(v).toBeCloseTo([1, 0, 0][i]!, 6));
    });
    it('半径の範囲は規則の範囲の和で、範囲の無い規則は既定、規則が無ければ既定', () => {
      expect(radiusRangeOf([rulesOf('pipe-marker')])).toEqual([0.01, 0.4]);
      expect(radiusRangeOf([{ groupId: 'x', rev: 1, direction: 'none', place: [{ ...ANY_RULE, radius: [50, 60] }, { ...ANY_RULE, radius: [2, 5] }] }])).toEqual([0.02, 0.6]);
      expect(radiusRangeOf([])).toEqual([0.01, 0.4]);
    });
    it('周りの点は中心から水平に 0.75 m 以内', () => {
      const pts = aroundPoints([Float32Array.from([0, 0, 5, 0.75, 0, 0, 0.76, 0, 0])], [0, 0, 0]);
      expect(Array.from(pts)).toEqual([0, 0, 5, 0.75, 0, 0]);
    });
  });
});
