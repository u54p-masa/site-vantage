// shared/test-probe.ts(詳細設計 §3.4)。レンダラの側の試験の口は view の口から値を読み、メインはその戻りを確かめて使う。
import { signal } from '@angular/core';
import { Scene } from 'three';
import { describe, expect, it } from 'vitest';
import type { FloorView } from '../../src/shared/bridge-api.ts';
import type { CropBox } from '../../src/shared/crop.ts';
import type { ViewMode } from '../../src/shared/dollhouse.ts';
import { type CloudOverlapProbe, parseOverlapProbe, RENDERER_OVERLAP_EXPRESSION, type HideVolumeProbe, type MeasureProbeSource, RENDERER_BUDGET_EXPRESSION, RENDERER_HIDE_VOLUME_EXPRESSION, parseHideVolumeProbe, type MaskProbe, parseMaskProbe, RENDERER_PROBE_GLOBAL, createRendererProbe, installRendererProbe, parsePoiMarkers, parseRendererBudget, type RendererBudgetSource, type RendererCropSource, type RendererDollhouseSource, parseVolumeProbe, type VolumeProbe, type VolumeProbeSource } from '../../src/shared/test-probe.ts';
import type { PlacedCropHandle } from '../../src/renderer/view/crop-box.ts';
import type { Measurement } from '../../src/shared/measure.ts';
import { measureValues } from '../../src/renderer/view/measure-math.ts';
import type { SectionResult } from '../../src/renderer/view/measure-section.ts';
import { type PickHit, pickNearest } from '../../src/renderer/view/pick.ts';
import { CloudView, type NodeLoader } from '../../src/renderer/view/cloud-view.ts';

describe('UT-373 レンダラの口は 3D 表示ができるまで null で、できたら読み込み途中の予約を返す', () => {
  it('view が無ければ null、あれば inFlightBytes を読む', () => {
    let view: { -readonly [K in keyof RendererBudgetSource]: RendererBudgetSource[K] } | null = null;
    const probe = createRendererProbe(() => view);
    expect(probe.memoryBudget()).toBeNull();
    view = { inFlightBytes: 42, retainedBytes: 0, evictedNodes: 0, deferredRequests: 0 };
    expect(probe.memoryBudget()?.inFlightBytes).toBe(42);
    view.inFlightBytes = 0;
    expect(probe.memoryBudget()?.inFlightBytes).toBe(0);
  });

  it('決まった名前で置き、メインの式はその名前を読む', () => {
    const target = {};
    const probe = createRendererProbe(() => null);
    installRendererProbe(target, probe);
    expect((target as Record<string, unknown>)[RENDERER_PROBE_GLOBAL]).toBe(probe);
    expect(RENDERER_BUDGET_EXPRESSION).toBe(`globalThis.${RENDERER_PROBE_GLOBAL}?.memoryBudget() ?? null`);
  });

  it('戻りの形を確かめる', () => {
    const good = { inFlightBytes: 1, retainedBytes: 2, evictedNodes: null, deferredRequests: 0, extra: 'x' };
    expect(parseRendererBudget(good)).toEqual({ inFlightBytes: 1, retainedBytes: 2, evictedNodes: null, deferredRequests: 0 });
    for (const bad of [null, undefined, 1, 'x', {}, { ...good, inFlightBytes: null }, { ...good, retainedBytes: -1 }, { ...good, evictedNodes: Infinity }, { ...good, deferredRequests: '0' }]) {
      expect(parseRendererBudget(bad), JSON.stringify(bad)).toBeNull();
    }
  });
});

describe('UT-377 レンダラの口は CloudView の保持・捨てたノード・待った回数を null にせず返す', () => {
  it('実物の CloudView を読み、4 項目とも数を返す', () => {
    const loader: NodeLoader = { loadNode: () => new Promise(() => undefined), loadProxy: () => new Promise(() => undefined) };
    const view = new CloudView(new Scene(), loader, { stats: () => undefined, changed: () => undefined });
    const budget = createRendererProbe(() => view).memoryBudget();
    expect(budget).toEqual({ inFlightBytes: 0, retainedBytes: 0, evictedNodes: 0, deferredRequests: 0 });
    expect(parseRendererBudget(budget)).toEqual(budget);
  });

  it('各項目を取り違えずに写す', () => {
    const view: RendererBudgetSource = { inFlightBytes: 1, retainedBytes: 2, evictedNodes: 3, deferredRequests: 4 };
    expect(createRendererProbe(() => view).memoryBudget()).toEqual({ inFlightBytes: 1, retainedBytes: 2, evictedNodes: 3, deferredRequests: 4 });
  });
});

describe('UT-853 レンダラの試験の口は今の箱と画面に写した取っ手の位置を返す', () => {
  const box: CropBox = { center: [1, 2, 3], size: [4, 4, 2], yaw: 0 };
  it('a. 3D 表示が無ければ null、箱が無ければ箱が null で取っ手が空', () => {
    expect(createRendererProbe(() => null).crop()).toBeNull();
    const source: RendererCropSource = { box: null, editable: true, handles: () => [], viewSize: () => ({ width: 200, height: 150 }) };
    expect(createRendererProbe(() => null, () => source).crop()).toEqual({ box: null, edit: true, handles: [] });
  });
  it('b. 種類・識別・px を取り違えずに返す', () => {
    const point = (handle: PlacedCropHandle['handle'], x: number, y: number): PlacedCropHandle => ({ handle, point: { site: [0, 0, 0], px: [x, y], depth: 1 } });
    const seg = (x0: number, y0: number, x1: number, y1: number) => ({ a: [0, 0, 0] as const, b: [0, 0, 0] as const, pa: [x0, y0] as const, pb: [x1, y1] as const });
    const source: RendererCropSource = {
      box,
      editable: true,
      handles: () => [
        point({ kind: 'corner', corner: 5 }, 10, 20),
        point({ kind: 'face', axis: 1, sign: -1 }, 30, 40),
        { handle: { kind: 'arc' }, segments: [seg(0, 0, 10, 0), seg(10, 0, 20, 10), seg(20, 10, 30, 30)] },
        { handle: { kind: 'axis', axis: 2 }, segments: [seg(100, 100, 100, 200)] },
        { handle: { kind: 'axis', axis: 0 }, segments: [] },
        point({ kind: 'face', axis: 0, sign: 1 }, -0.5, 40),
        point({ kind: 'face', axis: 0, sign: -1 }, 200, 150),
        point({ kind: 'face', axis: 2, sign: 1 }, 50, 150.5),
      ],
      viewSize: () => ({ width: 200, height: 150 }),
    };
    expect(createRendererProbe(() => null, () => source).crop()).toEqual({
      box,
      edit: true,
      handles: [
        { kind: 'corner', id: 'corner:+-+', x: 10, y: 20, onScreen: true },
        { kind: 'face', id: 'face:y-', x: 30, y: 40, onScreen: true },
        { kind: 'arc', id: 'arc', x: 15, y: 5, onScreen: true },
        { kind: 'axis', id: 'axis:z', x: 100, y: 175, onScreen: false },
        { kind: 'face', id: 'face:x+', x: -0.5, y: 40, onScreen: false },
        { kind: 'face', id: 'face:x-', x: 200, y: 150, onScreen: true },
        { kind: 'face', id: 'face:z+', x: 50, y: 150.5, onScreen: false },
      ],
    });
  });
});

describe('UT-883 レンダラの試験の口 crop() は編集の状態 edit を返し、切っている間の handles は空', () => {
  const box: CropBox = { center: [1, 2, 3], size: [4, 4, 2], yaw: 0 };
  const corner: PlacedCropHandle = { handle: { kind: 'corner', corner: 0 }, point: { site: [0, 0, 0], px: [10, 20], depth: 1 } };
  it('a. 編集が入っていれば edit 真で取っ手を返す', () => {
    const source: RendererCropSource = { box, editable: true, handles: () => [corner], viewSize: () => ({ width: 200, height: 150 }) };
    const got = createRendererProbe(() => null, () => source).crop()!;
    expect(got.edit).toBe(true);
    expect(got.handles).toHaveLength(1);
  });
  it('b. 編集を切っていれば edit 偽で箱はそのまま、取っ手は空', () => {
    const source: RendererCropSource = { box, editable: false, handles: () => [], viewSize: () => ({ width: 200, height: 150 }) };
    expect(createRendererProbe(() => null, () => source).crop()).toEqual({ box, edit: false, handles: [] });
  });
});

describe('UT-1059 レンダラの試験の口が表示の種類・切り取る高さ・オービットの状態・階の数を返す', () => {
  const floor: FloorView = { name: 'F', building: null, floor: 0, top: null, id: null, region: null };
  const source = (mode: ViewMode, ceiling: number | null, floors: readonly FloorView[] | null, state: RendererDollhouseSource['navigator']['state']): RendererDollhouseSource => ({
    service: { mode: signal(mode), camera: signal({ value: state?.kind === 'orbit' ? ('orbit' as const) : ('firstPerson' as const), byUser: false }), floors: signal(floors) },
    navigator: { state, camera: null },
    view: { cullNodes: () => [] },
  });
  it('3D 表示が無ければ null', () => {
    expect(createRendererProbe(() => null).dollhouse()).toBeNull();
  });
  it('a. 一人称・天井 null・階 0 件', () => {
    const s = source('normal', null, null, { kind: 'firstPerson', cam: { position: [0, 0, 0], yaw: 0, pitch: 0, fov: 60 } });
    expect(createRendererProbe(() => null, () => null, () => s).dollhouse()).toEqual({ mode: 'normal', camera: 'firstPerson', orbit: null, floors: 0, withNormals: 0, backfacing: 0, view: null, projection: 'perspective', orthoMpp: null, viewLock: 'none' });
  });
  it('b. ドールハウス・天井 5・オービット・階 3 件', () => {
    const s = source('dollhouse', 5, [floor, floor, floor], { kind: 'orbit', orbit: { target: [1, 2, 3], distance: 10, yaw: 30, pitch: -35, fov: 60 } });
    expect(createRendererProbe(() => null, () => null, () => s).dollhouse()).toEqual({ mode: 'dollhouse', camera: 'orbit', orbit: { target: [1, 2, 3], distance: 10, yaw: 30, pitch: -35 }, floors: 3, withNormals: 0, backfacing: 0, view: null, projection: 'perspective', orthoMpp: null, viewLock: 'none' });
  });
});

describe('UT-6712 dollhouse() の口がナビゲータのビューの固定の種類を返し、持たなければ none', () => {
  const source = (viewLock?: 'top' | 'side'): RendererDollhouseSource => ({
    service: { mode: signal('normal' as ViewMode), camera: signal({ value: 'firstPerson' as const, byUser: false }), floors: signal(null) },
    navigator: { state: null, camera: null, ...(viewLock === undefined ? {} : { viewLock }) },
    view: { cullNodes: () => [] },
  });
  it('a. top b. side c. 無し', () => {
    expect(createRendererProbe(() => null, () => null, () => source('top')).dollhouse()?.viewLock).toBe('top');
    expect(createRendererProbe(() => null, () => null, () => source('side')).dollhouse()?.viewLock).toBe('side');
    expect(createRendererProbe(() => null, () => null, () => source()).dollhouse()?.viewLock).toBe('none');
  });
});

describe('UT-1076 レンダラの試験の口がカメラの種類・階の切り取り・法線を持つ点と裏側の点の数を返す', () => {
  it('ドールハウス・オービット・切り取り 5 m・法線つき 3 点のうち裏側 2 点', () => {
    // 単位行列のノードに x = 0 の 3 点。法線 +x が 2 点、−x が 1 点。カメラは x = −10(法線 +x の点を裏側から見る)。
    const node = { transform: [1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1], min: [0, 0, 0] as const, box: { min: [0, 0, 0], max: [1, 1, 1] } as const, count: 3, positions: new Float32Array([0, 0, 0, 0, 1, 0, 0, 0, 1]), colors: new Uint8Array(9), normals: new Int8Array([127, 0, 0, 127, 0, 0, -127, 0, 0]) };
    const s: RendererDollhouseSource = {
      service: { mode: signal('dollhouse'), camera: signal({ value: 'orbit', byUser: true }), floors: signal(null) },
      navigator: { state: { kind: 'orbit', orbit: { target: [0, 0, 0], distance: 10, yaw: 0, pitch: 0, fov: 60 } }, camera: { position: [-10, 0.5, 0.5], yaw: 0, pitch: 0, fov: 60 } },
      view: { cullNodes: () => [node] },
    };
    expect(createRendererProbe(() => null, () => null, () => s).dollhouse()).toMatchObject({ mode: 'dollhouse', camera: 'orbit', withNormals: 3, backfacing: 2, view: { position: [-10, 0.5, 0.5], yaw: 0, pitch: 0 } });
  });
});

describe('UT-962 レンダラの口 volumeResult は丸める前の結果と計測の状態を返す', () => {
  it('a〜d', () => {
    let source: VolumeProbeSource | null = null;
    const probe = createRendererProbe(() => null, undefined, undefined, () => source);
    expect(probe.volumeResult()).toBeNull();
    expect(probe.planToScreen(1, 2)).toBeNull();
    let state: VolumeProbe = { state: 'idle', vertices: 0, result: null, failure: null, vertex: null };
    source = { probe: () => state, planToScreen: (x, y) => [x * 2, y * 2] };
    expect(probe.volumeResult()).toEqual({ state: 'idle', vertices: 0, result: null, failure: null, vertex: null });
    state = { state: 'done', vertices: 4, result: { fill: 800.123456, cut: 0, area: 576, maxHeight: 2, points: 10, excluded: 0, filledRatio: 0 }, failure: null, vertex: null };
    expect(probe.volumeResult()?.result?.fill).toBe(800.123456);
    expect(parseVolumeProbe(probe.volumeResult())).toEqual(state);
    state = { state: 'fail', vertices: 4, result: null, failure: 'vertexNoPoints', vertex: 2 };
    expect(parseVolumeProbe(probe.volumeResult())).toEqual(state);
    expect(probe.planToScreen(1, 2)).toEqual([2, 4]);
    for (const bad of [null, 'x', { ...state, state: 'other' }, { ...state, vertex: -1 }, { ...state, result: { fill: 'x' } }]) expect(parseVolumeProbe(bad), JSON.stringify(bad)).toBeNull();
  });
});

describe('計測の口(詳細設計 §13.10)', () => {
  it('UT-1186 試験の口は計測の列と値・点の画面の px・道具の状態・指定した px のピック・断面の数を返す', () => {
    let source: MeasureProbeSource | null = null;
    const probe = createRendererProbe(() => null, undefined, undefined, undefined, () => source);
    expect(probe.measure()).toBeNull();
    expect(probe.measurePick(1, 1)).toBeNull();
    const d: Measurement = { id: 'd', kind: 'polyline', name: '距離 1', visible: true, points: [[0, 0, 0], [3, 4, 0]], createdAt: 1 };
    const result: SectionResult = { t: new Float64Array(500_000), z: new Float64Array(500_000), colors: new Uint8Array(0), total: 600_000, truncated: true, length: 5, zA: 0, zB: 0 };
    const hit: PickHit = { point: [1, 2, 3], depth: 4, source: 'cloud' };
    const pickable = { pick: (q: { x: number }) => (q.x === 10 ? hit : null) };
    source = {
      measurements: () => [d],
      selectedId: () => 'd',
      values: measureValues,
      controller: {
        snapshot: () => ({ mode: 'armed', kind: 'polyline', placing: null }),
        screenOf: (points) => points.map((p) => ({ x: p[0] * 10, y: p[1] * 10 })),
        pickAt: (x, y) => pickNearest([pickable as never], { x, y } as never),
        section: { id: 's', status: 'done', result, stale: true },
      },
    };
    const state = probe.measure()!;
    expect(state.items).toEqual([{ id: 'd', kind: 'polyline', name: '距離 1', visible: true, points: d.points, value: measureValues(d), screen: [{ x: 0, y: 0 }, { x: 30, y: 40 }], color: null, note: null, folder: null }]);
    expect(state.selectedId).toBe('d');
    expect(state.tool).toEqual({ mode: 'armed', kind: 'polyline', placing: null });
    expect(state.section).toEqual({ id: 's', status: 'done', total: 600_000, drawn: 500_000, stale: true, truncated: true });
    expect(probe.measurePick(10, 0)).toEqual({ point: [1, 2, 3], depth: 4 });
    expect(probe.measurePick(11, 0)).toBeNull();
    // 走査中の断面と置いている途中の点。
    source = { ...source, controller: { ...source.controller, snapshot: () => ({ mode: 'placing', kind: 'areaFree', placing: d }), section: { id: 's', status: 'scanning', scanned: 1, total: 2 } } };
    expect(probe.measure()!.tool.placing).toEqual(d.points);
    expect(probe.measure()!.section).toEqual({ id: 's', status: 'scanning', total: null, drawn: null, stale: false, truncated: false });
    source = { ...source, controller: { ...source.controller, section: null } };
    expect(probe.measure()!.section).toBeNull();
  });
});

describe('UT-620 試験の口は描いている印の ID と画面の位置を返す', () => {
  it('a. view が無ければ null', () => {
    expect(createRendererProbe(() => null, () => null).poiMarkers()).toBeNull();
    expect(createRendererProbe(() => null).poiMarkers()).toBeNull();
  });

  it('b. 印を 2 つ描いている view は 2 件の ID と画面の位置', () => {
    const drawn = [
      { id: 3, x: 10.5, y: 20 },
      { id: 7, x: 400, y: 300, extra: 'x' },
    ];
    expect(createRendererProbe(() => null, undefined, undefined, undefined, undefined, () => drawn).poiMarkers()).toEqual([
      { id: 3, x: 10.5, y: 20 },
      { id: 7, x: 400, y: 300 },
    ]);
  });

  it('c. 戻りの形を確かめ、正しい形だけを通して余分な項目を落とす', () => {
    expect(parsePoiMarkers([{ id: 1, x: 2, y: 3, extra: true }, { id: 2, x: 2 }, { id: 3, x: '2', y: 3 }, null, 'x'])).toEqual([{ id: 1, x: 2, y: 3 }]);
    for (const bad of [null, undefined, {}, 'x', 1]) expect(parsePoiMarkers(bad)).toBeNull();
  });
});

/** スペースクリアの口の outlines・preview 以外のキー(UT-6881 の値に添える)。 */
const HIDE_PROBE_REST = {
  preview: null,
  session: null,
  handles: [],
  grip: null,
  gizmoHandles: [],
  proxy: null,
  plate: false,
  axes: false,
  hoverId: null,
  panel: { dock: 'embed', x: 12, y: 12, width: 280, embedHeight: null, shown: null },
  fill: { mode: 'bottom', faces: [] },
  points: { insideOnly: false, highlight: false, blocked: null, applied: { insideOnly: false, highlight: false } },
} as const;

describe('UT-6881 試験の口: parseHideVolumeProbe は outlines と preview の形が合う値だけを受け、撤去した項目(dashed・halo)を持つ値で null', () => {
  const O = { origin: [0, 0, 0] as const, orientationDeg: [0, 0, 0] as const };
  const outline = { id: 'a', segments: 12, points: Array.from({ length: 8 }, () => [0, 0, 0] as const), ...O, color: 0x00e5ff, widthPx: 1.5 };
  const rest = HIDE_PROBE_REST;
  const preview = { id: null, segments: 12, points: Array.from({ length: 8 }, () => [0, 0, 0] as const), ...O, color: 0x00e5ff, widthPx: { bottom: 4, rest: 1.5 } };
  it('UT-6881 a. 形の合う値と P はそのまま受ける', () => {
    const v: HideVolumeProbe = { ...rest, outlines: [outline], preview };
    expect(parseHideVolumeProbe(JSON.parse(JSON.stringify(v)))).toEqual(v);
    expect(parseHideVolumeProbe({ ...rest, outlines: [] })).toEqual({ ...rest, outlines: [] });
  });
  it('UT-6881 b. 未知のキー・dashed・halo・segments が文字列・points の要素が 2 要素・id が数・preview の widthPx が数は null', () => {
    expect(parseHideVolumeProbe({ ...rest, outlines: [{ ...outline, extra: 1 }] })).toBeNull();
    expect(parseHideVolumeProbe({ ...rest, outlines: [{ ...outline, dashed: false }] })).toBeNull();
    expect(parseHideVolumeProbe({ ...rest, outlines: [{ ...outline, halo: false }] })).toBeNull();
    expect(parseHideVolumeProbe({ ...rest, outlines: [], extra: 1 })).toBeNull();
    expect(parseHideVolumeProbe({ ...rest, outlines: [{ ...outline, segments: '12' }] })).toBeNull();
    expect(parseHideVolumeProbe({ ...rest, outlines: [{ ...outline, points: [[0, 0]] }] })).toBeNull();
    expect(parseHideVolumeProbe({ ...rest, outlines: [{ ...outline, id: 1 }] })).toBeNull();
    const { origin: _o, ...noOrigin } = outline;
    expect(parseHideVolumeProbe({ ...rest, outlines: [noOrigin] })).toBeNull();
    expect(parseHideVolumeProbe({ ...rest, outlines: [{ ...outline, color: -1 }] })).toBeNull();
    expect(parseHideVolumeProbe({ ...rest, outlines: [{ ...outline, widthPx: 0 }] })).toBeNull();
    expect(parseHideVolumeProbe({ ...rest, outlines: 1 })).toBeNull();
    expect(parseHideVolumeProbe({ ...rest, outlines: [], preview: { ...preview, widthPx: 4 } })).toBeNull();
    expect(parseHideVolumeProbe({ ...rest, outlines: [], preview: { id: 'a', segments: 1, points: [], color: 1 } })).toBeNull();
    expect(parseHideVolumeProbe(null)).toBeNull();
    expect(parseHideVolumeProbe([])).toBeNull();
  });
  it('UT-6881 c. RENDERER_HIDE_VOLUME_EXPRESSION は hideVolume を呼ぶ式', () => {
    expect(RENDERER_HIDE_VOLUME_EXPRESSION).toBe('globalThis.__siteVantageTestRenderer?.hideVolume?.() ?? null');
  });
});

describe('UT-7249 試験の口: parseHideVolumeProbe はセッション・ハンドル・ギズモ・代理・板・軸・ホバー・パネルを含む全部のキーを確かめる', () => {
  const session = {
    kind: 'create',
    targetId: null,
    placed: true,
    mode: 'shape',
    space: 'object',
    shape: 'rect',
    origin: [10, 20, 3],
    orientationDeg: [0, 0, 0],
    vertices: [
      [-1, -1],
      [1, -1],
      [1, 1],
      [-1, 1],
    ],
    bottom: 0,
    top: 1,
    points: [
      [9, 19, 3],
      [11, 19, 3],
      [11, 21, 3],
      [9, 21, 3],
      [9, 19, 4],
      [11, 19, 4],
      [11, 21, 4],
      [9, 21, 4],
    ],
    modelOrigin: [10, 20, 3],
    boxCenter: [10, 20, 3.5],
    level: false,
    name: 'スペースクリア 1',
    selected: null,
    saveBlock: null,
    notice: null,
    shortcutsEnabled: true,
    topFill: false,
    dragging: null,
  } as const;
  const full = {
    ...HIDE_PROBE_REST,
    outlines: [],
    session,
    handles: [{ kind: 'corner', face: 'bottom', index: 0, x: 10, y: 20, selected: false }],
    gizmoHandles: [{ name: 'z', x: 1, y: 2 }],
    plate: true,
    hoverId: 'a',
    panel: { dock: 'embed', x: 12, y: 12, width: 280, embedHeight: null, shown: 'float' },
  } as const;
  it('a. 形の合う値はそのまま受け、置く前のセッション(形 null・底面と上面 null)も受ける', () => {
    expect(parseHideVolumeProbe(JSON.parse(JSON.stringify(full)))).toEqual(full);
    const grip = { ...full, handles: [{ ...full.handles[0], face: 'top' }], grip: { face: 'top', index: 2, hovered: 'rotate', vertical: { x: 1, y: 2 }, rotate: { x: 3, y: 4 } } };
    expect(parseHideVolumeProbe(JSON.parse(JSON.stringify(grip)))).toEqual(grip);
    const before = { ...session, kind: 'create', targetId: null, placed: false, shape: null, origin: null, orientationDeg: null, vertices: [], bottom: null, top: null, points: [], modelOrigin: null, boxCenter: null, selected: null, saveBlock: 'notPlaced', notice: null, shortcutsEnabled: false };
    expect(parseHideVolumeProbe({ ...full, session: before })!.session).toEqual(before);
  });
  it('b. キーが欠ける・余る値は null', () => {
    for (const k of ['outlines', 'preview', 'session', 'handles', 'grip', 'gizmoHandles', 'proxy', 'plate', 'axes', 'hoverId', 'panel', 'fill'] as const) {
      const { [k]: _drop, ...rest } = full;
      expect(parseHideVolumeProbe(rest)).toBeNull();
    }
    const { topFill: _t, ...noTop } = session;
    expect(parseHideVolumeProbe({ ...full, session: noTop })).toBeNull();
    expect(parseHideVolumeProbe({ ...full, panel: { ...full.panel, extra: 1 } })).toBeNull();
    expect(parseHideVolumeProbe({ ...full, handles: [{ ...full.handles[0], extra: 1 }] })).toBeNull();
  });
  it('c. 名前の列にない値・型の違う値は null', () => {
    const bad: Record<string, unknown>[] = [
      { session: { ...session, kind: 'add' } },
      { session: { ...session, targetId: 1 } },
      { session: { ...session, placed: 'yes' } },
      { session: { ...session, mode: 'scale' } },
      { session: { ...session, saveBlock: 'other' } },
      { session: { ...session, notice: 'x' } },
      { panel: { ...full.panel, embedHeight: '300' } },
      { session: { ...session, space: 'world' } },
      { session: { ...session, shape: 'circle' } },
      { session: { ...session, vertices: [[0]] } },
      { session: { ...session, vertices: 'x' } },
      { session: { ...session, bottom: 'x' } },
      { session: { ...session, top: Number.NaN } },
      { session: { ...session, name: 1 } },
      { session: { ...session, selected: -1 } },
      { session: { ...session, saveBlock: 'tooBig' } },
      { session: { ...session, notice: 'tooMany' } },
      { session: { ...session, notice: 'tooClose' } },
      { session: { ...session, shortcutsEnabled: 1 } },
      { session: { ...session, topFill: null } },
      { session: 1 },
      { handles: [{ ...full.handles[0], kind: 'edge' }] },
      { handles: [{ ...full.handles[0], kind: 'height' }] },
      { handles: [{ ...full.handles[0], face: 'side' }] },
      { grip: { face: 'top', index: 0, hovered: 'scale', vertical: { x: 1, y: 2 }, rotate: { x: 3, y: 4 } } },
      { grip: { face: 'top', index: 0, hovered: null, vertical: { x: 1 }, rotate: { x: 3, y: 4 } } },
      { grip: { face: 'top', index: 0, hovered: null, vertical: { x: 1, y: 2 } } },
      { handles: [{ ...full.handles[0], index: -1 }] },
      { handles: [{ ...full.handles[0], x: 'a' }] },
      { handles: [{ ...full.handles[0], selected: 1 }] },
      { handles: 1 },
      { gizmoHandles: [{ name: 1, x: 1, y: 2 }] },
      { gizmoHandles: [{ name: 'z', x: 1 }] },
      { gizmoHandles: {} },
      { plate: 1 },
      { hoverId: 1 },
      { panel: { ...full.panel, dock: 'side' } },
      { panel: { ...full.panel, x: 'a' } },
      { panel: { ...full.panel, embedHeight: 'a' } },
      { panel: { ...full.panel, shown: 'side' } },
      { panel: null },
      { preview: { id: 1, segments: 1, points: [], color: 1, widthPx: { bottom: 3, rest: 1 } } },
    ];
    for (const b of bad) expect(parseHideVolumeProbe({ ...full, ...b }), JSON.stringify(b)).toBeNull();
  });
});

describe('UT-7488 試験の口: parseHideVolumeProbe は session.dragging・proxy・axes を確かめる', () => {
  const session = {
    kind: 'create',
    targetId: null,
    placed: true,
    mode: 'shape',
    space: 'object',
    shape: 'rect',
    origin: [10, 20, 3],
    orientationDeg: [0, 0, 0],
    vertices: [[-1, -1], [1, -1], [1, 1], [-1, 1]],
    bottom: 0,
    top: 1,
    points: [[9, 19, 3], [11, 19, 3], [11, 21, 3], [9, 21, 3], [9, 19, 4], [11, 19, 4], [11, 21, 4], [9, 21, 4]],
    modelOrigin: [10, 20, 3],
    boxCenter: [10, 20, 3.5],
    level: false,
    name: 'スペースクリア 1',
    selected: null,
    saveBlock: null,
    notice: null,
    shortcutsEnabled: true,
    topFill: false,
    dragging: null,
  };
  const B = { ...HIDE_PROBE_REST, outlines: [], session, handles: [{ kind: 'corner', face: 'bottom', index: 0, x: 10, y: 20, selected: false }], plate: true, hoverId: 'a', panel: { ...HIDE_PROBE_REST.panel, shown: 'float' } };
  it('UT-7488 a. dragging の 6 つの名前と null', () => {
    for (const d of ['corner', 'vertex', 'mid', 'vertical', 'rotate', 'gizmo', null]) {
      const v = { ...B, session: { ...session, dragging: d } };
      expect(parseHideVolumeProbe(JSON.parse(JSON.stringify(v)))).toEqual(v);
    }
  });
  it('UT-7488 b. proxy と axes', () => {
    const v = { ...B, proxy: { position: [1, 2, 3], orientationDeg: [0, 0, 30] }, axes: true };
    expect(parseHideVolumeProbe(JSON.parse(JSON.stringify(v)))).toEqual(v);
  });
  it('UT-7488 c. 合わない値は null', () => {
    const bad: Record<string, unknown>[] = [
      { session: { ...session, dragging: 'edge' } },
      { session: { ...session, dragging: 'height' } },
      { session: { ...session, dragging: 'scale' } },
      { proxy: { position: [1, 2, 3] } },
      { proxy: { position: [1, 2], orientationDeg: [0, 0, 0] } },
      { proxy: { position: [1, 2, 3], orientationDeg: [0, 0, 0], extra: 1 } },
      { axes: 'true' },
    ];
    for (const b of bad) expect(parseHideVolumeProbe({ ...B, ...b }), JSON.stringify(b)).toBeNull();
  });
});

describe('UT-8697 試験の口: parseHideVolumeProbe は points(2 つのチェック・押せない理由・当てている見せ方)の形を確かめ、合わなければ全体を null にする(詳細設計 §62.26.7)', () => {
  const P = { ...HIDE_PROBE_REST, outlines: [] } as const;
  it('UT-8697 a. 形の合う値(押せない理由 panorama・当てている見せ方の真)はそのまま受ける', () => {
    const v = { ...P, points: { insideOnly: true, highlight: false, blocked: 'panorama', applied: { insideOnly: true, highlight: false } } };
    expect(parseHideVolumeProbe(JSON.parse(JSON.stringify(v)))).toEqual(v);
  });
  it('UT-8697 b. points の欠け・真偽でない値・知らない理由・applied のキーの過不足は null', () => {
    const { points: _p, ...noPoints } = P;
    expect(parseHideVolumeProbe(noPoints)).toBeNull();
    const pt = P.points;
    const bad: unknown[] = [
      null,
      { ...pt, insideOnly: 'true' },
      { ...pt, highlight: 1 },
      { ...pt, blocked: 'saving' },
      { ...pt, applied: { insideOnly: false } },
      { ...pt, applied: { insideOnly: false, highlight: false, extra: 1 } },
      { ...pt, applied: { insideOnly: false, highlight: 'no' } },
      { ...pt, extra: 1 },
    ];
    for (const b of bad) expect(parseHideVolumeProbe({ ...P, points: b }), JSON.stringify(b)).toBeNull();
  });
});

describe('UT-7278 試験の口: parseHideVolumeProbe は fill の形・mode と top の名前・数の型を確かめ、合わなければ全体を null にする', () => {
  const P = { ...HIDE_PROBE_REST, outlines: [] } as const;
  const face = { id: 'a', preview: false, bottom: 1, top: 'stripe', sides: 4 } as const;
  it('UT-7278 a・b. 形の合う値はそのまま受ける', () => {
    expect(parseHideVolumeProbe(JSON.parse(JSON.stringify(P)))).toEqual(P);
    const b = { ...P, fill: { mode: 'all', faces: [face, { id: null, preview: true, bottom: 0, top: 'plain', sides: 0 }] } };
    expect(parseHideVolumeProbe(JSON.parse(JSON.stringify(b)))).toEqual(b);
  });
  it('UT-7278 c. fill の欠け・null・faces が物は null', () => {
    const { fill: _f, ...noFill } = P;
    expect(parseHideVolumeProbe(noFill)).toBeNull();
    expect(parseHideVolumeProbe({ ...P, fill: null })).toBeNull();
    expect(parseHideVolumeProbe({ ...P, fill: { mode: 'bottom', faces: {} } })).toBeNull();
  });
  it('UT-7278 d. 名前の列にない値・型の違い・未知のキー・キーの欠けは null', () => {
    const { sides: _s, ...noSides } = face;
    const bad: unknown[] = [
      { mode: 'side', faces: [] },
      { mode: 'all', faces: [{ ...face, top: 'dashed' }] },
      { mode: 'all', faces: [{ ...face, bottom: '1' }] },
      { mode: 'all', faces: [{ ...face, sides: null }] },
      { mode: 'all', faces: [{ ...face, id: 1 }] },
      { mode: 'all', faces: [{ ...face, preview: 'true' }] },
      { mode: 'all', faces: [{ ...face, extra: 1 }] },
      { mode: 'all', faces: [noSides] },
      { mode: 'all', faces: [], extra: 1 },
    ];
    for (const fill of bad) expect(parseHideVolumeProbe({ ...P, fill }), JSON.stringify(fill)).toBeNull();
  });
});

describe('UT-8649 parseHideVolumeProbe は姿勢・サイト座標の点・モデル原点・箱の中心・水平にする・代理の姿勢を受け、形の違う値で全体を null にする(詳細設計 §62.23・§62.14.8)', () => {
  const Pb = {
    ...HIDE_PROBE_REST,
    outlines: [],
    session: {
      kind: 'create',
      targetId: null,
      placed: true,
      mode: 'shape',
      space: 'object',
      shape: 'rect',
      origin: [10, 20, 3],
      orientationDeg: [0, 0, 0],
      vertices: [[-1, -1], [1, -1], [1, 1], [-1, 1]],
      bottom: 0,
      top: 1,
      points: [[9, 19, 3], [11, 19, 3], [11, 21, 3], [9, 21, 3], [9, 19, 4], [11, 19, 4], [11, 21, 4], [9, 21, 4]],
      modelOrigin: [10, 20, 3],
      boxCenter: [10, 20, 3.5],
      level: false,
      name: 'スペースクリア 1',
      selected: null,
      saveBlock: null,
      notice: null,
      shortcutsEnabled: true,
      topFill: false,
      dragging: null,
    },
    handles: [{ kind: 'corner', face: 'bottom', index: 0, x: 10, y: 20, selected: false }],
    plate: true,
    hoverId: 'a',
    panel: { ...HIDE_PROBE_REST.panel, shown: 'float' },
  };
  const roundTrip = (v: unknown): unknown => parseHideVolumeProbe(JSON.parse(JSON.stringify(v)));
  it('a〜c. 同じ値', () => {
    expect(roundTrip(Pb)).toEqual(Pb);
    const b = { ...Pb, proxy: { position: [1, 2, 3], orientationDeg: [0, 0, 30] } };
    expect(roundTrip(b)).toEqual(b);
    const c = { ...Pb, session: { ...Pb.session, placed: false, shape: null, origin: null, orientationDeg: null, bottom: null, top: null, modelOrigin: null, boxCenter: null, vertices: [], points: [] } };
    expect(roundTrip(c)).toEqual(c);
  });
  it('d〜f. 形の違う値は null', () => {
    const { modelOrigin: _m, ...noModelOrigin } = Pb.session;
    const bad: unknown[] = [
      { ...Pb, session: { ...Pb.session, origin: [10, 20] } },
      { ...Pb, session: { ...Pb.session, orientationDeg: null } },
      { ...Pb, session: { ...Pb.session, points: [[9, 19]] } },
      { ...Pb, session: { ...Pb.session, level: 'true' } },
      { ...Pb, session: noModelOrigin },
      { ...Pb, proxy: { position: [1, 2, 3], orientationDeg: 30 } },
      { ...Pb, proxy: { position: [1, 2, 3], orientationDeg: [0, 30] } },
      { ...Pb, proxy: { position: [1, 2, 3], orientationDeg: [0, 0, 30], deg: 30 } },
      { ...Pb, outlines: [{ id: 'a', segments: 3, points: [], origin: [0, 0, 0], color: 1, widthPx: 1 }] },
    ];
    for (const v of bad) expect(roundTrip(v), JSON.stringify(v)).toBeNull();
  });
});

describe('UT-9488 試験の口: parseMaskProbe は形の合う値だけを受け、キーの過不足・知らない状態・行・輪郭・プレビューの形が合わない値で null(詳細設計 §73.6.3)', () => {
  const row = { id: 'm1', name: 'マスク 1', summary: ['mask.method.gaussian', 'mask.cloud.cut'] as const, readable: true, outlined: true };
  const outline = { id: 'm1', segments: 12, points: Array.from({ length: 8 }, () => [0, 0, 0] as const), origin: [0, 0, 0] as const, orientationDeg: [0, 0, 0] as const, color: 0xff8c00, widthPx: 1.5 };
  const preview = { id: null, segments: 12, points: Array.from({ length: 8 }, () => [0, 0, 0] as const), origin: [0, 0, 0] as const, orientationDeg: [0, 0, 0] as const, color: 0xff8c00, widthPx: { bottom: 4, rest: 1.5 } };
  const base: MaskProbe = { status: 'ready', rows: [row], masks2dCount: 2, editing: true, hoverId: 'm1', outlines: [outline], preview, service: 'ready', counts: [], panoPreview: { on: true, busy: false, imageId: null, changed: null }, overlay: { on: false, imageId: null, coarse: null, volumes: 0, failed: false }, cloudPreview: { on: false, busy: false, failed: false, applied: false } };
  const roundTrip = (v: unknown): MaskProbe | null => parseMaskProbe(JSON.parse(JSON.stringify(v)));
  it('UT-9488 a. 形の合う値はそのまま受ける(行・輪郭が空、プレビューと hoverId が null、7 つの状態のどれでも)', () => {
    expect(roundTrip(base)).toEqual(base);
    const empty: MaskProbe = { ...base, rows: [], outlines: [], preview: null, hoverId: null, editing: false, masks2dCount: 0 };
    expect(roundTrip(empty)).toEqual(empty);
    for (const status of ['off', 'loading', 'none', 'ready', 'mismatch', 'invalid', 'error'] as const) expect(roundTrip({ ...empty, status }), status).toEqual({ ...empty, status });
  });
  it('UT-9488 b. 未知のキー・欠けたキー・知らない状態・行の形・件数・輪郭・プレビューが合わない値は null', () => {
    const { hoverId: _h, ...noHover } = base;
    const bad: unknown[] = [
      null,
      [],
      { ...base, extra: 1 },
      noHover,
      { ...base, status: 'busy' },
      { ...base, rows: 1 },
      { ...base, rows: [{ ...row, extra: 1 }] },
      { ...base, rows: [{ ...row, id: 1 }] },
      { ...base, rows: [{ ...row, summary: ['a'] }] },
      { ...base, rows: [{ ...row, summary: ['a', 1] }] },
      { ...base, rows: [{ ...row, readable: 'yes' }] },
      { ...base, masks2dCount: -1 },
      { ...base, masks2dCount: 1.5 },
      { ...base, editing: 1 },
      { ...base, hoverId: 3 },
      { ...base, outlines: [{ ...outline, widthPx: 0 }] },
      { ...base, outlines: null },
      { ...base, preview: { ...preview, widthPx: 4 } },
    ];
    for (const v of bad) expect(roundTrip(v), JSON.stringify(v)).toBeNull();
  });
});

describe('UT-9549 試験の口: parseMaskProbe はヘルパーの状態(service)と数(counts)を受け、形の合わない値で null(詳細設計 §73.13.5)', () => {
  const base: MaskProbe = { status: 'ready', rows: [], masks2dCount: 0, editing: false, hoverId: null, outlines: [], preview: null, service: 'idle', counts: [], panoPreview: { on: true, busy: false, imageId: null, changed: null }, overlay: { on: false, imageId: null, coarse: null, volumes: 0, failed: false }, cloudPreview: { on: false, busy: false, failed: false, applied: false } };
  const count = { id: 'm1', kind: 'counting' as const, done: 2, total: 5, found: [1000003, 2000001], unreadable: 1 };
  const roundTrip = (v: unknown): MaskProbe | null => parseMaskProbe(JSON.parse(JSON.stringify(v)));
  it('a. 5 つの状態と、数えている・終わった行を受ける', () => {
    for (const service of ['idle', 'starting', 'ready', 'stopped', 'unavailable'] as const) expect(roundTrip({ ...base, service }), service).toEqual({ ...base, service });
    const v: MaskProbe = { ...base, counts: [count, { id: 'm2', kind: 'done', done: 5, total: 5, found: [], unreadable: 0 }] };
    expect(roundTrip(v)).toEqual(v);
  });
  it('b. 知らない状態・欠けた鍵・行の形が合わない値は null', () => {
    const { service: _s, ...noService } = base;
    const { counts: _c, ...noCounts } = base;
    const { unreadable: _u, ...noUnreadable } = count;
    const bad: unknown[] = [
      noService,
      noCounts,
      { ...base, service: 'busy' },
      { ...base, counts: null },
      { ...base, counts: [noUnreadable] },
      { ...base, counts: [{ ...count, extra: 1 }] },
      { ...base, counts: [{ ...count, id: 1 }] },
      { ...base, counts: [{ ...count, kind: 'waiting' }] },
      { ...base, counts: [{ ...count, done: -1 }] },
      { ...base, counts: [{ ...count, total: 1.5 }] },
      { ...base, counts: [{ ...count, found: [1.5] }] },
      { ...base, counts: [{ ...count, found: 3 }] },
      { ...base, counts: [{ ...count, unreadable: '1' }] },
    ];
    for (const v of bad) expect(roundTrip(v), JSON.stringify(v)).toBeNull();
  });
});

describe('UT-9567 試験の口: parseMaskProbe はパノラマのプレビュー(panoPreview)を受け、鍵の過不足・型の違う値で null(詳細設計 §73.14.4)', () => {
  const pano = { on: true, busy: true, imageId: 1000003, changed: 4 };
  const base: MaskProbe = { status: 'ready', rows: [], masks2dCount: 0, editing: false, hoverId: null, outlines: [], preview: null, service: 'ready', counts: [], panoPreview: pano, overlay: { on: false, imageId: null, coarse: null, volumes: 0, failed: false }, cloudPreview: { on: false, busy: false, failed: false, applied: false } };
  const roundTrip = (v: unknown): MaskProbe | null => parseMaskProbe(JSON.parse(JSON.stringify(v)));
  it('UT-9567 a. 合う値(imageId・changed が null を含む)はそのまま受ける', () => {
    expect(roundTrip(base)).toEqual(base);
    const empty: MaskProbe = { ...base, panoPreview: { on: false, busy: false, imageId: null, changed: null } };
    expect(roundTrip(empty)).toEqual(empty);
  });
  it('UT-9567 b. 欠けた鍵・余分な鍵・型の違う値は null', () => {
    const { panoPreview: _p, ...noPano } = base;
    const { changed: _c, ...noChanged } = pano;
    const bad: unknown[] = [
      noPano,
      { ...base, panoPreview: null },
      { ...base, panoPreview: noChanged },
      { ...base, panoPreview: { ...pano, extra: 1 } },
      { ...base, panoPreview: { ...pano, on: 1 } },
      { ...base, panoPreview: { ...pano, busy: 'no' } },
      { ...base, panoPreview: { ...pano, imageId: -1 } },
      { ...base, panoPreview: { ...pano, imageId: 1.5 } },
      { ...base, panoPreview: { ...pano, changed: '4' } },
    ];
    for (const v of bad) expect(roundTrip(v), JSON.stringify(v)).toBeNull();
  });
});

describe('UT-9594 試験の口: parseMaskProbe は重ね表示(overlay)を受け、鍵の過不足・型の違う値で null(詳細設計 §73.15.2)', () => {
  const overlay = { on: true, imageId: 1000003, coarse: true, volumes: 2, failed: true };
  const base: MaskProbe = { status: 'ready', rows: [], masks2dCount: 0, editing: false, hoverId: null, outlines: [], preview: null, service: 'ready', counts: [], panoPreview: { on: false, busy: false, imageId: null, changed: null }, overlay, cloudPreview: { on: false, busy: false, failed: false, applied: false } };
  const roundTrip = (v: unknown): MaskProbe | null => parseMaskProbe(JSON.parse(JSON.stringify(v)));
  it('UT-9594 a. 合う値(imageId・coarse が null を含む)はそのまま受ける', () => {
    expect(roundTrip(base)).toEqual(base);
    for (const o of [{ on: false, imageId: null, coarse: null, volumes: 0, failed: false }, { ...overlay, coarse: false }]) expect(roundTrip({ ...base, overlay: o })).toEqual({ ...base, overlay: o });
  });
  it('UT-9594 b. 欠けた鍵・余分な鍵・型の違う値は null', () => {
    const { overlay: _o, ...noOverlay } = base;
    const { volumes: _v, ...noVolumes } = overlay;
    const bad: unknown[] = [
      noOverlay,
      { ...base, overlay: null },
      { ...base, overlay: noVolumes },
      { ...base, overlay: { ...overlay, extra: 1 } },
      { ...base, overlay: { ...overlay, on: 1 } },
      { ...base, overlay: { ...overlay, imageId: -1 } },
      { ...base, overlay: { ...overlay, coarse: 'yes' } },
      { ...base, overlay: { ...overlay, volumes: 1.5 } },
      { ...base, overlay: { ...overlay, volumes: null } },
      { ...base, overlay: { ...overlay, failed: 1 } },
      { ...base, overlay: { on: true, imageId: 1000003, coarse: true, volumes: 2 } },
    ];
    for (const v of bad) expect(roundTrip(v), JSON.stringify(v)).toBeNull();
  });
});

describe('UT-9617 試験の口: parseMaskProbe は点群のプレビュー(cloudPreview)を受け、鍵の過不足・型の違う値で null(詳細設計 §73.16.2)', () => {
  const cloud = { on: true, busy: true, failed: true, applied: true };
  const base: MaskProbe = { status: 'ready', rows: [], masks2dCount: 0, editing: false, hoverId: null, outlines: [], preview: null, service: 'ready', counts: [], panoPreview: { on: false, busy: false, imageId: null, changed: null }, overlay: { on: false, imageId: null, coarse: null, volumes: 0, failed: false }, cloudPreview: cloud };
  const roundTrip = (v: unknown): MaskProbe | null => parseMaskProbe(JSON.parse(JSON.stringify(v)));
  it('UT-9617 a. 合う値はそのまま受ける', () => {
    expect(roundTrip(base)).toEqual(base);
    const off: MaskProbe = { ...base, cloudPreview: { on: false, busy: false, failed: false, applied: false } };
    expect(roundTrip(off)).toEqual(off);
  });
  it('UT-9617 b. 欠けた鍵・余分な鍵・型の違う値は null', () => {
    const { cloudPreview: _c, ...noCloud } = base;
    const { applied: _a, ...noApplied } = cloud;
    const bad: unknown[] = [noCloud, { ...base, cloudPreview: null }, { ...base, cloudPreview: noApplied }, { ...base, cloudPreview: { ...cloud, extra: 1 } }, { ...base, cloudPreview: { ...cloud, on: 1 } }, { ...base, cloudPreview: { ...cloud, busy: 'no' } }, { ...base, cloudPreview: { ...cloud, applied: null } }, { ...base, cloudPreview: { ...cloud, failed: 'no' } }, { ...base, cloudPreview: { on: true, busy: true, applied: true } }];
    for (const v of bad) expect(roundTrip(v), JSON.stringify(v)).toBeNull();
  });
});

describe('UT-9792 試験の口: parseOverlapProbe は形の合う値だけを受け、足りない・余分な鍵・知らない状態・型の違う値で null(詳細設計 §74.5.4)', () => {
  const base: CloudOverlapProbe = { on: true, state: 'done', percent: 100, generation: 2, resumedLevels: 5, levelsTotal: 5, applied: true, marked: 120, dropped: 40 };
  const roundTrip = (v: unknown): CloudOverlapProbe | null => parseOverlapProbe(JSON.parse(JSON.stringify(v)));
  it('a. 合う値(state が off・resumedLevels が null を含む)はそのまま受け、式は overlap を読む', () => {
    expect(roundTrip(base)).toEqual(base);
    const off: CloudOverlapProbe = { on: false, state: 'off', percent: 0, generation: 0, resumedLevels: null, levelsTotal: 0, applied: false, marked: 0, dropped: 0 };
    expect(roundTrip(off)).toEqual(off);
    for (const state of ['preparing', 'counting', 'stopped', 'tooMany'] as const) expect(roundTrip({ ...base, state })?.state).toBe(state);
    expect(RENDERER_OVERLAP_EXPRESSION).toBe('globalThis.__siteVantageTestRenderer?.overlap?.() ?? null');
  });
  it('b. 欠けた鍵・余分な鍵・知らない状態・型の違う値・範囲の外は null', () => {
    const bad: unknown[] = [null, [], 'x'];
    for (const k of Object.keys(base)) {
      const { [k]: _gone, ...rest } = base as unknown as Record<string, unknown>;
      bad.push(rest);
    }
    bad.push({ ...base, extra: 1 }, { ...base, state: 'running' }, { ...base, on: 1 }, { ...base, applied: 'yes' }, { ...base, percent: 101 }, { ...base, percent: -1 }, { ...base, percent: 1.5 }, { ...base, generation: null }, { ...base, resumedLevels: -1 }, { ...base, levelsTotal: '5' }, { ...base, marked: null }, { ...base, dropped: 0.5 });
    for (const v of bad) expect(roundTrip(v), JSON.stringify(v)).toBeNull();
  });
});
