// renderer/edit/handles.ts(詳細設計 §4.26・機能設計 §2.19。test-unit/app-edit.yml の UT-610・UT-611・UT-631、app-edit-branches.yml の UT-W172、app-vertical-volume.yml の UT-1186〜UT-1189)。
import { describe, expect, it } from 'vitest';
import { rectPolygon, type Mask2d, type Vec3, type Volume } from '@bundle-editor/core/geometry';
import {
  dragHeight,
  dragLonSpanTooWide,
  dragMask2d,
  dragVolume,
  faceW,
  heightAxis,
  needsPressPoint,
  pickHandle,
  volumeHandles,
  type Handle,
  type ScreenHandle,
} from '../../../src/renderer/edit/handles.ts';
import { A, M, near } from './fixtures.ts';
import { horizontal, near as vnear, V1, withoutOrientation } from './vertical-fixtures.ts';

const rect = (v: Volume) => v.shape as Extract<Volume['shape'], { type: 'rect' }>;
const at = (handle: Handle, x: number, y: number, maskId = 'A'): ScreenHandle => ({ maskId, handle, x, y });

describe('UT-610 ハンドルの当たりは選択中のマスクだけ、中心の投影から 12 px 以内(回転だけ 18 px 以内)で、頂点 → 中点 → 角 → 辺 → 回転 → 高さ → 本体の順に勝つ', () => {
  it('UT-610 1・2', () => {
    const vertex: Handle = { kind: 'vertex', index: 0 };
    const midpoint: Handle = { kind: 'midpoint', index: 0 };
    const corner: Handle = { kind: 'corner', index: 0 };
    const edge: Handle = { kind: 'edge', index: 0 };
    const rotate: Handle = { kind: 'rotate' };
    const height: Handle = { kind: 'height', which: 'top' };
    expect(pickHandle([at(vertex, 100, 100)], [100, 100], 'A', 'A')).toEqual(vertex);
    expect(pickHandle([at(corner, 200, 200), at(midpoint, 200, 200)], [200, 200], 'A', null)).toEqual(midpoint);
    const stack = [at(corner, 5, 5), at(edge, 5, 5), at(rotate, 5, 5), at(height, 5, 5)];
    expect(pickHandle(stack, [5, 5], 'A', null)).toEqual(corner);
    expect(pickHandle(stack.slice(1), [5, 5], 'A', null)).toEqual(edge);
    expect(pickHandle(stack.slice(2), [5, 5], 'A', null)).toEqual(rotate);
    expect(pickHandle(stack.slice(3), [5, 5], 'A', null)).toEqual(height);
    expect(pickHandle([at(vertex, 0, 0)], [12, 0], 'A', null)).toEqual(vertex);
    expect(pickHandle([at(vertex, 0, 0)], [12.01, 0], 'A', null)).toBeNull();
    expect(pickHandle([at(vertex, 0, 0, 'B')], [0, 0], 'A', null)).toBeNull();
  });

  it('UT-610 3・4. 回転だけ 18 px で当たり、角と重なる所は順で角が勝つ', () => {
    const rotate: Handle = { kind: 'rotate' };
    const corner: Handle = { kind: 'corner', index: 0 };
    expect(pickHandle([at(rotate, 0, 0)], [12.01, 0], 'A', null)).toEqual(rotate);
    expect(pickHandle([at(rotate, 0, 0)], [18, 0], 'A', null)).toEqual(rotate);
    expect(pickHandle([at(rotate, 0, 0)], [18.01, 0], 'A', null)).toBeNull();
    const g = [at(corner, 0, 0), at(rotate, 0, 15)];
    expect(pickHandle(g, [0, 11], 'A', null)).toEqual(corner);
    expect(pickHandle(g, [0, 13], 'A', null)).toEqual(rotate);
    const kinds: Handle[] = [
      { kind: 'vertex', index: 0 },
      { kind: 'midpoint', index: 0 },
      corner,
      { kind: 'edge', index: 0 },
      rotate,
      { kind: 'height', which: 'top' },
      { kind: 'height', which: 'bottom' },
    ];
    const wide = new Set(kinds.filter((h) => pickHandle([at(h, 0, 0)], [12.01, 0], 'A', null) !== null).map((h) => h.kind));
    expect(wide).toEqual(new Set(['rotate']));
  });
});

describe('UT-611 ハンドルのドラッグ: 角は対角を、辺は向かいの辺を固定し、回転は中心まわり、本体は平行移動、高さは鉛直線の最も近い点で、下限で止まる', () => {
  const drag = (volume: Volume, handle: Handle, start: [number, number], current: [number, number], shift = false) => dragVolume({ volume, handle, start, current, shift });

  it('UT-611 1. 角・辺・回転・本体', () => {
    const a = rect(drag(A, { kind: 'corner', index: 2 }, [2, 1], [3, 2]));
    expect([a.center, a.width, a.depth]).toEqual([[0.5, 0.5], 5, 3]);
    const b = rect(drag(A, { kind: 'edge', index: 1 }, [2, 0], [3, 0.7]));
    expect([b.center, b.width, b.depth]).toEqual([[0.5, 0], 5, 2]);
    const r = (Math.PI * 37.4) / 180;
    const end: [number, number] = [2 * Math.cos(r), 2 * Math.sin(r)];
    expect(rect(drag(A, { kind: 'rotate' }, [2, 0], end)).rotationDeg).toBe(37);
    expect(rect(drag(A, { kind: 'rotate' }, [2, 0], end, true)).rotationDeg).toBe(30);
    expect(rect(drag(A, { kind: 'body' }, [0.5, 0], [1.5, -1])).center).toEqual([1, -1]);
  });

  it('UT-611 2. 角は幅 0.05 で止まり、対角は動かない', () => {
    const e = rect(drag(A, { kind: 'corner', index: 2 }, [2, 1], [-1.99, 0]));
    expect(e.width).toBe(0.05);
    const corners = rectPolygon(e.center, e.width, e.depth, e.rotationDeg);
    expect(near(corners[0]![0], -2) && near(corners[0]![1], -1)).toBe(true);
  });

  it('UT-611 3. 高さは鉛直線の最も近い点、30° 回した後の角でも対角は動かない', () => {
    const f = dragHeight(A, 'top', [0, 0], [10, 0, 2.5], [-1, 0, 0]);
    expect(f?.zTop).toBe(2.5);
    expect(f?.zBottom).toBe(0);
    const turned: Volume = { ...A, shape: { ...rect(A), rotationDeg: 30 } };
    const before = rectPolygon(rect(turned).center, 4, 2, 30);
    const g = rect(drag(turned, { kind: 'corner', index: 2 }, [before[2]![0], before[2]![1]], [before[2]![0] + 0.5, before[2]![1] + 0.3]));
    expect(g.rotationDeg).toBe(30);
    const after = rectPolygon(g.center, g.width, g.depth, g.rotationDeg);
    expect(Math.abs(after[0]![0] - before[0]![0])).toBeLessThanOrEqual(0.001);
    expect(Math.abs(after[0]![1] - before[0]![1])).toBeLessThanOrEqual(0.001);
  });
});

describe('ハンドルの並びと 2D マスク・高さの補いの分岐(詳細設計 §4.26。分岐の網羅)', () => {
  it('矩形・多角形・2D マスクのハンドルの並び', async () => {
    const { mask2dHandles, volumeHandles } = await import('../../../src/renderer/edit/handles.ts');
    const { B, M } = await import('./fixtures.ts');
    expect(volumeHandles(A).map((h) => h.handle.kind)).toEqual(['corner', 'corner', 'corner', 'corner', 'edge', 'edge', 'edge', 'edge', 'rotate', 'height', 'height']);
    expect(volumeHandles(B).filter((h) => h.handle.kind === 'midpoint')).toHaveLength(4);
    expect(mask2dHandles(M)).toHaveLength(8);
    expect(mask2dHandles({ ...M, shape: { type: 'polygon', points: [[0, 170], [10, -170], [-10, 175]] } })).toHaveLength(6);
  });

  it('2D マスクの角・辺・本体・頂点・中点のドラッグ', async () => {
    const { dragMask2d } = await import('../../../src/renderer/edit/handles.ts');
    const { M } = await import('./fixtures.ts');
    const r = (m: ReturnType<typeof dragMask2d>) => m.shape as { latMin: number; latMax: number; lonMin: number; lonMax: number };
    expect(r(dragMask2d(M, { kind: 'corner', index: 2 }, [20, 40], [25, 45]))).toMatchObject({ latMax: 25, lonMax: 45, latMin: 10, lonMin: 30 });
    expect(r(dragMask2d(M, { kind: 'edge', index: 3 }, [15, 30], [15, 25]))).toMatchObject({ lonMin: 25, lonMax: 40 });
    expect(r(dragMask2d(M, { kind: 'body' }, [15, 35], [90, 40]))).toMatchObject({ latMax: 90, latMin: 80, lonMin: 35 });
    const poly = { ...M, shape: { type: 'polygon' as const, points: [[0, 0], [10, 10], [0, 20]] as [number, number][] } };
    const v = dragMask2d(poly, { kind: 'vertex', index: 1 }, [10, 10], [12, 11]).shape as unknown as { points: number[][] };
    expect(v.points[1]).toEqual([12, 11]);
    expect((dragMask2d(poly, { kind: 'midpoint', index: 0 }, [5, 5], [6, 4]).shape as unknown as { points: unknown[] }).points).toHaveLength(4);
    expect((dragMask2d(poly, { kind: 'body' }, [0, 0], [-95, 1]).shape as unknown as { points: number[][] }).points.map((p) => p[0])).toEqual([-90, -80, -90]);
    expect(dragMask2d(poly, { kind: 'rotate' }, [0, 0], [1, 1])).toBe(poly);
  });

  it('多角形のボリュームの頂点・中点・本体、視線が鉛直に近い高さ、画面の移動量の高さ', async () => {
    const { heightFromScreen } = await import('../../../src/renderer/edit/handles.ts');
    const { B } = await import('./fixtures.ts');
    const points = (v: Volume) => (v.shape as unknown as { points: number[][] }).points;
    expect(points(dragVolume({ volume: B, handle: { kind: 'vertex', index: 2 }, start: [2, 2], current: [3, 3] }))[2]).toEqual([3, 3]);
    expect(points(dragVolume({ volume: B, handle: { kind: 'midpoint', index: 0 }, start: [1, 0], current: [1, -1] }))).toHaveLength(5);
    expect(points(dragVolume({ volume: B, handle: { kind: 'body' }, start: [0, 0], current: [1, 1] }))[0]).toEqual([1, 1]);
    expect(dragVolume({ volume: B, handle: { kind: 'corner', index: 0 }, start: [0, 0], current: [1, 1] })).toBe(B);
    expect(dragHeight(A, 'top', [0, 0], [0, 0, 10], [0, 0.1, -1])).toBeNull();
    expect(heightFromScreen(A, 'top', 2, -100, 0.01).zTop).toBe(3);
    expect(heightFromScreen(A, 'bottom', 0, 300, 0.01).zBottom).toBe(-3);
    expect(dragHeight(A, 'bottom', [0, 0], [10, 0, 5], [-1, 0, 0])?.zBottom).toBe(1.99);
    const edge0 = rect(dragVolume({ volume: A, handle: { kind: 'edge', index: 2 }, start: [0, 1], current: [0, 3] }));
    expect([edge0.center, edge0.depth]).toEqual([[0, 1], 4]);
  });
});

describe('UT-W172 ハンドルの残りの枝: 選択なし・本体の当たり、奥行き 0 の回転の位置、継ぎ目をまたぐ 2D 矩形の並び、向きが負の辺、2D 矩形の下側の角と辺、効かないハンドル', () => {
  it('UT-W172 1. 当たりは選択が無ければ null、本体は押した下が選択中のマスクのときだけ', () => {
    const handles = [at({ kind: 'corner', index: 0 }, 100, 100)];
    expect(pickHandle(handles, [0, 0], null, 'A')).toBeNull();
    expect(pickHandle(handles, [0, 0], 'A', 'A')).toEqual({ kind: 'body' });
    expect(pickHandle(handles, [0, 0], 'A', 'B')).toBeNull();
  });

  it('UT-W172 2. 奥行き 0 の矩形の回転のハンドルは中心に置き、継ぎ目をまたぐ 2D 矩形の角と辺は東向きの並び', async () => {
    const { mask2dHandles, volumeHandles } = await import('../../../src/renderer/edit/handles.ts');
    const flat: Volume = { ...A, shape: { type: 'rect', center: [1, 2], width: 4, depth: 0, rotationDeg: 0 } };
    expect(volumeHandles(flat).find((h) => h.handle.kind === 'rotate')?.position).toEqual([1, 2, 0]);
    const seam = mask2dHandles({ id: 'S', target: { dataset: 'ds-a', index: 0 }, shape: { type: 'rect', latMin: 10, latMax: 20, lonMin: 170, lonMax: -170 }, panorama: { method: 'gaussian', strengthDeg: 1, fillColor: '#808080' } });
    expect(seam.filter((h) => h.handle.kind === 'corner').map((h) => h.position)).toEqual([[10, 170, 0], [10, -170, 0], [20, -170, 0], [20, 170, 0]]);
    expect(seam.filter((h) => h.handle.kind === 'edge').map((h) => [h.position[0], Math.abs(h.position[1])])).toEqual([[10, 180], [15, 170], [20, 180], [15, 170]]);
  });

  it('UT-W172 3. 3D 矩形の辺 0・3 は向かいの辺を固定し、矩形に効かないハンドルは同じ値', () => {
    // A: 中心 (0,0)・幅 4・奥行き 2。辺 0 は −v(y = −1)側、辺 3 は −u(x = −2)側。
    const e0 = rect(dragVolume({ volume: A, handle: { kind: 'edge', index: 0 }, start: [0, -1], current: [0, -2] }));
    expect([e0.center, e0.width, e0.depth]).toEqual([[0, -0.5], 4, 3]);
    const e3 = rect(dragVolume({ volume: A, handle: { kind: 'edge', index: 3 }, start: [-2, 0], current: [-3, 0] }));
    expect([e3.center, e3.width, e3.depth]).toEqual([[-0.5, 0], 5, 2]);
    expect(dragVolume({ volume: A, handle: { kind: 'vertex', index: 0 }, start: [0, 0], current: [1, 1] })).toBe(A);
    expect(dragVolume({ volume: A, handle: { kind: 'height', which: 'top' }, start: [0, 0], current: [1, 1] })).toBe(A);
  });

  it('UT-W172 4. 2D 矩形の角 0・3 と辺 0 は緯度の下側・経度の西側を動かし、頂点のハンドルは同じ値', async () => {
    const { dragMask2d } = await import('../../../src/renderer/edit/handles.ts');
    const { M } = await import('./fixtures.ts');
    const r = (m: ReturnType<typeof dragMask2d>) => m.shape;
    expect(r(dragMask2d(M, { kind: 'corner', index: 0 }, [10, 30], [8, 27]))).toEqual({ type: 'rect', latMin: 8, latMax: 20, lonMin: 27, lonMax: 40 });
    expect(r(dragMask2d(M, { kind: 'corner', index: 3 }, [20, 30], [22, 28]))).toEqual({ type: 'rect', latMin: 10, latMax: 22, lonMin: 28, lonMax: 40 });
    expect(r(dragMask2d(M, { kind: 'edge', index: 0 }, [10, 35], [-95, 35]))).toEqual({ type: 'rect', latMin: -90, latMax: 20, lonMin: 30, lonMax: 40 });
    expect(dragMask2d(M, { kind: 'vertex', index: 0 }, [10, 30], [0, 0])).toBe(M);
  });
});

describe('UT-631 ハンドルを押した位置を使うのは高さ以外のハンドルだけ(上面の高さのハンドルは視線が底面の水平面と交わらなくても掴める)', () => {
  it('UT-631 8 種のハンドル', () => {
    const handles: Handle[] = [
      { kind: 'vertex', index: 0 },
      { kind: 'midpoint', index: 0 },
      { kind: 'corner', index: 0 },
      { kind: 'edge', index: 0 },
      { kind: 'rotate' },
      { kind: 'height', which: 'top' },
      { kind: 'height', which: 'bottom' },
      { kind: 'body' },
    ];
    expect(handles.map(needsPressPoint)).toEqual([true, true, true, true, true, false, false, true]);
  });
});

// ---- 続けて読む経度のドラッグ(正距円筒の表示。詳細設計 §4.40。test-unit/app-pano-equirect.yml の UT-871・UT-879) ----

const N: Mask2d = { id: 'N', target: { dataset: 'ds-a', index: 0 }, shape: { type: 'polygon', points: [[0, 0], [10, 0], [10, 10]] }, panorama: { method: 'gaussian', strengthDeg: 1, fillColor: '#808080' } };

describe('UT-871 続のハンドルのドラッグは押した点からの経度の差をそのまま当て、何周でも動かせて、値へ書くときに畳む', () => {
  const rectOf = (m: Mask2d) => m.shape as Extract<Mask2d['shape'], { type: 'rect' }>;
  it('UT-871 1・2', () => {
    const a = rectOf(dragMask2d(M, { kind: 'body' }, [15, 35], [15, -365], 'continuous'));
    expect([a.lonMin, a.lonMax, a.latMin, a.latMax]).toEqual([-10, 0, 10, 20]);
    const b = rectOf(dragMask2d(M, { kind: 'body' }, [15, 35], [15, 755], 'continuous'));
    expect([b.lonMin, b.lonMax, b.latMin, b.latMax]).toEqual([30, 40, 10, 20]);
    const c = rectOf(dragMask2d(M, { kind: 'corner', index: 1 }, [10, 40], [10, 250], 'continuous'));
    expect([c.lonMin, c.lonMax]).toEqual([30, -110]);
    // d: 頂点 1 を押した位置は +360 の写しの上(10, 360)。
    const d = dragMask2d(N, { kind: 'vertex', index: 1 }, [10, 360], [5, 400], 'continuous');
    expect((d.shape as Extract<Mask2d['shape'], { type: 'polygon' }>).points[1]).toEqual([5, 40]);
    expect(dragLonSpanTooWide(N, { kind: 'vertex', index: 1 }, [10, 360], [5, 400], 'continuous')).toBe(false);
  });
});

describe('UT-879 続で多角形の頂点・中点のハンドルを動かすとき、隣の頂点との経度の差の絶対値 180° 以上を拒む', () => {
  it('UT-879 1. 頂点と中点', () => {
    // 頂点 1 (10, 0) を押して経度 180 へ: 隣の頂点 0 (0, 0) との差 180 で拒む。179.9 は受ける。
    expect(dragLonSpanTooWide(N, { kind: 'vertex', index: 1 }, [10, 0], [10, 180], 'continuous')).toBe(true);
    expect(dragLonSpanTooWide(N, { kind: 'vertex', index: 1 }, [10, 0], [10, 179.9], 'continuous')).toBe(false);
    expect(dragLonSpanTooWide(N, { kind: 'vertex', index: 1 }, [10, 0], [10, -165], 'continuous')).toBe(false);
    expect(dragLonSpanTooWide(N, { kind: 'vertex', index: 1 }, [10, 0], [10, -180], 'continuous')).toBe(true);
    // 中点 0(頂点 0 と 1 の間)は両端の頂点との差を見る。
    expect(dragLonSpanTooWide(N, { kind: 'midpoint', index: 0 }, [5, 0], [5, 185], 'continuous')).toBe(true);
    expect(dragLonSpanTooWide(N, { kind: 'midpoint', index: 0 }, [5, 0], [5, 90], 'continuous')).toBe(false);
  });
  it('UT-879 2. 短・矩形・ほかのハンドルは拒まない', () => {
    expect(dragLonSpanTooWide(N, { kind: 'vertex', index: 1 }, [10, 0], [10, 180], 'short')).toBe(false);
    expect(dragLonSpanTooWide(N, { kind: 'body' }, [5, 0], [5, 300], 'continuous')).toBe(false);
    expect(dragLonSpanTooWide(M, { kind: 'corner', index: 1 }, [10, 40], [10, 300], 'continuous')).toBe(false);
  });
});

// ---- 垂直のボリューム(詳細設計 §4.57。単体試験仕様 test-unit/app-vertical-volume.yml の UT-1186〜UT-1189) ----

/** (ハンドル, 位置) の組を比べる形の文字列。 */
const keyOf = (h: Handle): string => (h.kind === 'height' ? `height:${h.which}` : 'index' in h ? `${h.kind}:${h.index}` : h.kind);

describe('UT-1186 垂直の矩形のハンドルは手前の面に角・辺・回転を、手前と奥の面の中央に厚みを置き、厚みは法線の向きを持つ', () => {
  it('UT-1186 1〜3', () => {
    const want: Record<string, Vec3> = {
      'corner:0': [2.125, 0, 1],
      'corner:1': [2.125, 2, 1],
      'corner:2': [2.125, 2, 2],
      'corner:3': [2.125, 0, 2],
      'edge:0': [2.125, 1, 1],
      'edge:1': [2.125, 2, 1.5],
      'edge:2': [2.125, 1, 2],
      'edge:3': [2.125, 0, 1.5],
      rotate: [2.125, 2.3, 1.5],
      'height:top': [2.125, 1, 1.5],
      'height:bottom': [1.75, 1, 1.5],
    };
    const got = volumeHandles(V1);
    expect(got.map((h) => keyOf(h.handle)).sort()).toEqual(Object.keys(want).sort());
    for (const h of got) expect(vnear(h.position, want[keyOf(h.handle)]!), `${keyOf(h.handle)}: ${h.position.join(',')}`).toBe(true);
    for (const h of got) expect(h.axis, keyOf(h.handle)).toEqual(h.handle.kind === 'height' ? [1, 0, 0] : undefined);
    const flat = volumeHandles(horizontal('H', { type: 'rect', center: [1, 1], width: 2, depth: 2, rotationDeg: 0 }, 0, 1));
    expect(flat.every((h) => h.axis === undefined)).toBe(true);
    expect(flat.filter((h) => h.handle.kind === 'corner').map((h) => h.position)).toEqual([
      [0, 0, 0],
      [2, 0, 0],
      [2, 2, 0],
      [0, 2, 0],
    ]);
  });
});

describe('UT-1187 垂直の多角形のハンドルは手前の面に頂点・中点を置き、回転は外接矩形の右の辺の外。押す面は垂直が zTop・水平が zBottom、厚みの軸は形の中心', () => {
  const poly: Volume = {
    ...V1,
    shape: {
      type: 'polygon',
      points: [
        [-1, 1],
        [1, 1],
        [1, 2],
        [-1, 2],
      ],
    },
  };
  it('UT-1187 1〜3', () => {
    const byKey = (v: Volume) => new Map(volumeHandles(v).map((h) => [keyOf(h.handle), h.position] as const));
    const a = byKey(poly);
    const b = byKey(V1);
    for (let i = 0; i < 4; i++) {
      expect(vnear(a.get(`vertex:${i}`)!, b.get(`corner:${i}`)!)).toBe(true);
      expect(vnear(a.get(`midpoint:${i}`)!, b.get(`edge:${i}`)!)).toBe(true);
    }
    expect(vnear(a.get('rotate')!, [2.125, 2.3, 1.5])).toBe(true);
    expect([faceW(poly), faceW(V1), faceW(horizontal('H', { type: 'rect', center: [0, 0], width: 1, depth: 1, rotationDeg: 0 }, 0.5, 1))]).toEqual([0.125, 0.125, 0.5]);
    expect([heightAxis(poly), heightAxis(V1)]).toEqual([
      [0, 1.5],
      [0, 1.5],
    ]);
  });
});

describe('UT-1188 垂直のボリュームの角・本体のドラッグは局所座標の値で動かし、同じ形の水平のボリュームと同じ形になり、面と厚みは変えない', () => {
  it('UT-1188 1〜3', () => {
    const V1h = withoutOrientation(V1);
    const a = dragVolume({ volume: V1, handle: { kind: 'corner', index: 2 }, start: [1, 2], current: [1.5, 2.5] });
    const b = dragVolume({ volume: V1, handle: { kind: 'body' }, start: [0, 1.5], current: [0.2, 1.4] });
    expect(a.shape).toEqual({ type: 'rect', center: [0.25, 1.75], width: 2.5, depth: 1.5, rotationDeg: 0 });
    expect(rect(b).center).toEqual([0.2, 1.4]);
    expect(a.shape).toEqual(dragVolume({ volume: V1h, handle: { kind: 'corner', index: 2 }, start: [1, 2], current: [1.5, 2.5] }).shape);
    expect(b.shape).toEqual(dragVolume({ volume: V1h, handle: { kind: 'body' }, start: [0, 1.5], current: [0.2, 1.4] }).shape);
    for (const v of [a, b]) expect([v.orientation, v.plane, v.zBottom, v.zTop]).toEqual([V1.orientation, V1.plane, V1.zBottom, V1.zTop]);
  });
});

describe('UT-1189 厚みのドラッグは局所座標の視線で w の直線の最近点にし、法線との角 15° 未満は null、下限で止まり、面を越えて負になれる', () => {
  const r = (d: number): number => (d * Math.PI) / 180;
  it('UT-1189 1〜4', () => {
    const a = dragHeight(V1, 'top', [0, 1.5], [2, 1.5, 0.5], [-1, 0, 0])!;
    expect([a.zTop, a.zBottom]).toEqual([0.5, -0.25]);
    expect(dragHeight(V1, 'top', [0, 1.5], [2, 1.5, 0.5], [Math.sin(r(14.9)), 0, -Math.cos(r(14.9))])).toBeNull();
    expect(dragHeight(V1, 'top', [0, 1.5], [2, 1.5, 0.5], [Math.sin(r(15.1)), 0, -Math.cos(r(15.1))])).not.toBeNull();
    expect(dragHeight(V1, 'bottom', [0, 1.5], [2, 1.5, 0.2], [-1, 0, 0])!.zBottom).toBe(0.115);
    expect(dragHeight(V1, 'top', [0, 1.5], [2, 1.5, -0.1], [-1, 0, 0])!.zTop).toBe(-0.1);
  });
});
