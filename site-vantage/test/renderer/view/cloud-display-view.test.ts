// 点群の表示の設定の描き方(詳細設計 §47.4・§47.6)。LodSelector の段と最小ノードサイズ、点の材質、CloudView、SiteViewController.setCloudDisplay。
// WebGL を持たない three の Scene の上で試す。
import { PerspectiveCamera, Points, Scene, type ShaderMaterial } from 'three';
import { describe, expect, it, vi } from 'vitest';
import type { AffineMatrix12 } from '../../../src/shared/bridge-api.ts';
import { DEFAULT_CLOUD_QUALITY } from '../../../src/shared/cloud-display.ts';
import { ok, type Result } from '../../../src/shared/result.ts';
import { CLOUD_COLOR_MODE, CLOUD_FRAGMENT_SHADER, CLOUD_VERTEX_SHADER, createCloudMaterial, createSharedUniforms, setMaterialDatasetColor, setMaterialTranslucent, type CloudNodeUniforms } from '../../../src/renderer/view/cloud-material.ts';
import { CloudView, type NodeLoader } from '../../../src/renderer/view/cloud-view.ts';
import { LOD_LIMITS_DEFAULT, LodSelector, type LodCamera, type LodTree } from '../../../src/renderer/view/lod-selector.ts';
import type { DecodedNode } from '../../../src/renderer/view/node-decode.ts';
import { NodeTree } from '../../../src/renderer/view/node-tree.ts';
import { boxDistance, rangeFar } from '../../../src/renderer/view/site-fit.ts';
import { SiteViewController, type ViewEnginePort } from '../../../src/renderer/view/site-view-controller.ts';
import { FrameScheduler, ViewCameras } from '../../../src/renderer/view/view-engine.ts';

const IDENTITY: AffineMatrix12 = [1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0];
const flush = async (): Promise<void> => {
  for (let i = 0; i < 10; i++) await Promise.resolve();
};

function lodView(): LodCamera {
  const camera = new PerspectiveCamera(60, 1, 0.1, 1e7);
  camera.up.set(0, 0, 1);
  camera.position.set(0, 0, -100);
  camera.lookAt(0, 0, 0);
  return { camera, height: 1000 };
}

describe('LodSelector の段と最小ノードサイズ', () => {
  it('UT-5910 limits の詳細度を超える段を選ばず、子の画面上の半径が最小ノードサイズ未満なら候補にせず、既定は 8・50', () => {
    const nodes = new Map(['r', 'r0', 'r00', 'r000'].map((n) => [n, { points: 1, proxy: false }]));
    const tree: LodTree = { dataset: 0, matrix: new PerspectiveCamera().matrix.identity(), rootBox: { min: [-10, -10, -10], max: [10, 10, 10] }, nodes };
    const sel = new LodSelector();
    const names = (limits: { maxDepth: number; minNodePixels: number }): string[] => sel.select(lodView(), [tree], 1e9, null, null, limits).selected.map((s) => s.name);
    expect(names({ maxDepth: 1, minNodePixels: 0 })).toEqual(['r', 'r0']);
    expect(names({ maxDepth: 12, minNodePixels: 0 })).toEqual(['r', 'r0', 'r00', 'r000']);
    expect(names({ maxDepth: 12, minNodePixels: 100_000 })).toEqual(['r']);
    expect(LOD_LIMITS_DEFAULT).toEqual({ maxDepth: 8, minNodePixels: 50 });
    // 範囲: 外接球の最も近い所が maxDistance より遠いノードは選ばない。
    expect(sel.select(lodView(), [tree], 1e9, null, null, { maxDepth: 12, minNodePixels: 0, maxDistance: 10 }).selected).toEqual([]);
    expect(sel.select(lodView(), [tree], 1e9, null, null, { maxDepth: 0, minNodePixels: 0, maxDistance: 100 }).selected.map((s) => s.name)).toEqual(['r']);
  });
});

describe('点の材質', () => {
  it('UT-5911 共有の uColorMode・uOpacity とノードの uDatasetColor を持ち、setMaterialTranslucent は同じ値で needsUpdate を進めない', () => {
    const shared = createSharedUniforms();
    expect(shared.uColorMode.value).toBe(CLOUD_COLOR_MODE.rgb);
    expect(shared.uOpacity.value).toBe(1);
    expect(CLOUD_VERTEX_SHADER).toContain('uColorMode == 1 ? uDatasetColor : uColorMode == 2 ? uMonoColor : color');
    // 単色(X-Ray)の色は共有の uMonoColor(既定は白)。
    expect(CLOUD_COLOR_MODE.mono).toBe(2);
    expect(shared.uMonoColor.value.getHexString()).toBe('ffffff');
    expect(CLOUD_VERTEX_SHADER).toContain('uRangeFar');
    expect(CLOUD_FRAGMENT_SHADER).toContain('vec4(vColor, uOpacity)');
    const m = createCloudMaterial(shared, false, [1, 0, 0]);
    const u = m.uniforms as CloudNodeUniforms;
    expect(u.uColorMode).toBe(shared.uColorMode);
    expect([u.uDatasetColor.value.r, u.uDatasetColor.value.g, u.uDatasetColor.value.b]).toEqual([1, 0, 0]);
    setMaterialDatasetColor(m, [0, 0.5, 1]);
    expect([u.uDatasetColor.value.r, u.uDatasetColor.value.g, u.uDatasetColor.value.b]).toEqual([0, 0.5, 1]);
    setMaterialTranslucent(m, true);
    expect(m.transparent).toBe(true);
    expect(m.depthWrite).toBe(false);
    const v = m.version;
    setMaterialTranslucent(m, true);
    expect(m.version).toBe(v);
    setMaterialTranslucent(m, false);
    expect(m.transparent).toBe(false);
    expect(m.depthWrite).toBe(true);
  });
});

function cloudHarness() {
  const resolves: ((r: Result<DecodedNode>) => void)[] = [];
  const loader: NodeLoader = { loadNode: vi.fn(() => new Promise<Result<DecodedNode>>((resolve) => resolves.push(resolve))), loadProxy: () => new Promise(() => undefined) };
  let selected = [{ dataset: 3, name: 'r', points: 3, priority: 1 }];
  const select = vi.fn(() => ({ selected, proxies: [] }));
  const scene = new Scene();
  const view = new CloudView(scene, loader, { stats: () => undefined, changed: () => undefined }, { selector: { select } });
  const tree = () => new NodeTree({ nodes: [{ name: 'r', points: 3, offset: 0, size: 10 }], proxies: [] }, null);
  view.setDatasets([3, 4], new Map([[3, '#ff0000']]));
  view.addPrepared(3, { rootBox: { min: [0, 0, 0], max: [8, 8, 8] }, matrix: IDENTITY, tree: tree(), pointBytes: 24 });
  view.addPrepared(4, { rootBox: { min: [0, 0, 0], max: [8, 8, 8] }, matrix: IDENTITY, tree: tree(), pointBytes: 24 });
  const camera = new PerspectiveCamera();
  const node = (name: string): Points | null => {
    let found: Points | null = null;
    scene.traverse((o) => {
      if (o instanceof Points && o.name === name) found = o;
    });
    return found;
  };
  const decoded = (): Result<DecodedNode> => ok({ points: 3, positions: new Float32Array(9), colors: new Uint8Array(9) });
  return { view, resolves, select, node, decoded, update: () => view.update(camera, 100), choose: (s: typeof selected) => (selected = s) };
}

describe('CloudView の点の色と不透明度', () => {
  it('UT-5912 setColorMode で共有の値を書き、setDatasets の色の表をノードの材質へ渡し、setPointOpacity を載っているノードと後で作るノードに当てる', async () => {
    const h = cloudHarness();
    h.view.setColorMode('dataset');
    expect(h.view.sharedUniforms.uColorMode.value).toBe(1);
    h.view.setColorMode('mono');
    expect(h.view.sharedUniforms.uColorMode.value).toBe(2);
    h.view.setMonoColor('#000000');
    expect(h.view.sharedUniforms.uMonoColor.value.getHexString()).toBe('000000');
    h.view.setColorMode('dataset');
    expect([...h.view.datasetColors.get(3)!]).toEqual([1, 0, 0]);
    // 表に無いデータセットは位置(1)の色 #d55e00。
    expect(h.view.datasetColors.get(4)![0]).toBeCloseTo(0xd5 / 255);
    h.update();
    h.resolves[0]!(h.decoded());
    await flush();
    const a = h.node('3/r')!;
    const ua = (a.material as ShaderMaterial).uniforms as CloudNodeUniforms;
    expect([ua.uDatasetColor.value.r, ua.uDatasetColor.value.g, ua.uDatasetColor.value.b]).toEqual([1, 0, 0]);
    h.view.setPointOpacity(0.5);
    expect(h.view.sharedUniforms.uOpacity.value).toBe(0.5);
    expect((a.material as ShaderMaterial).transparent).toBe(true);
    h.choose([
      { dataset: 3, name: 'r', points: 3, priority: 1 },
      { dataset: 4, name: 'r', points: 3, priority: 1 },
    ]);
    h.update();
    h.resolves[1]!(h.decoded());
    await flush();
    const b = h.node('4/r')!;
    expect((b.material as ShaderMaterial).transparent).toBe(true);
    expect(h.view.translucentNodes).toBe(2);
    h.view.setPointOpacity(1);
    expect(h.view.translucentNodes).toBe(0);
    h.view.setDatasetColors(new Map([[4, '#0000ff']]));
    const ub = (b.material as ShaderMaterial).uniforms as CloudNodeUniforms;
    expect([ub.uDatasetColor.value.r, ub.uDatasetColor.value.g, ub.uDatasetColor.value.b]).toEqual([0, 0, 1]);
    // 段の上限と範囲は select の limits に渡る。
    h.view.setLodLimits({ maxDepth: 3, minNodePixels: 10 });
    h.view.setRangeFar(40);
    h.update();
    expect(h.select.mock.calls.at(-1)!.at(5)).toEqual({ maxDepth: 3, minNodePixels: 10, maxDistance: 40 });
    expect(h.view.sharedUniforms.uRangeFar.value).toBe(40);
    h.view.setRangeFar(null);
    h.update();
    expect(h.select.mock.calls.at(-1)!.at(5)).toEqual({ maxDepth: 3, minNodePixels: 10 });
    expect(h.view.maxSelectedDepth).toBe(0);
  });
});

function controllerHarness() {
  const frames = new FrameScheduler({ request: () => 0, cancel: () => undefined }, () => undefined);
  const cameras = new ViewCameras();
  const setEdl = vi.fn();
  const engine: ViewEnginePort = {
    scene: new Scene(),
    camera: cameras.camera,
    get activeCamera() {
      return cameras.activeCamera;
    },
    setPlan: vi.fn((view, box) => cameras.setPlan(view, box)),
    width: 200,
    height: 100,
    pixelRatio: 1,
    requestRender: vi.fn(() => frames.requestRender()),
    onBeforeRender: (fn) => frames.onBeforeRender(fn),
    beforeEachRender: (fn) => frames.beforeEachRender(fn),
    onResize: () => () => true,
    onContextLost: () => () => true,
    onContextRestored: () => () => true,
    setBackground: vi.fn(),
    dispose: vi.fn(),
    setEdl,
  };
  const loader: NodeLoader = { loadNode: () => new Promise(() => undefined), loadProxy: () => new Promise(() => undefined) };
  const c = new SiteViewController({ engine, loader, stats: () => undefined, contextLost: () => true, fatal: () => undefined, now: () => 0, schedule: () => undefined });
  c.setDatasets([1]);
  c.addPrepared(1, { rootBox: { min: [0, 0, 0], max: [400, 400, 10] }, matrix: IDENTITY, tree: new NodeTree({ nodes: [{ name: 'r', points: 1, offset: 0, size: 10 }], proxies: [] }, null), pointBytes: 26 });
  return { c, engine, setEdl };
}

describe('SiteViewController.setCloudDisplay', () => {
  it('UT-5915 範囲は一人称の間だけ、視点からサイトの箱までの距離 + 範囲 より奥の点群を切り、オービットには当てず、遠い面は変えず、表示クオリティが変わると選び直す', () => {
    expect(boxDistance([5, 5, 5], { min: [0, 0, 0], max: [10, 10, 10] })).toBe(0);
    expect(boxDistance([13, 14, 5], { min: [0, 0, 0], max: [10, 10, 10] })).toBe(5);
    expect(rangeFar([13, 14, 5], { min: [0, 0, 0], max: [10, 10, 10] }, 150)).toBe(155);
    const h = controllerHarness();
    const farBefore = h.engine.camera.far;
    const reselect = vi.spyOn(h.c, 'reselectNow');
    h.c.setCloudDisplay({ colorMode: 'rgb', monoColor: '#ffffff', opacity: 1, edl: false, quality: DEFAULT_CLOUD_QUALITY });
    const p = h.c.cloudDisplayProbe();
    expect(h.engine.camera.far).toBe(farBefore);
    const eye = h.c.navigator.camera!.position;
    const expected = rangeFar(eye, h.c.view.bounds()!, 150);
    expect(p.rangeApplied).toBe(expected < farBefore);
    if (p.rangeApplied) expect(p.far).toBeCloseTo(expected);
    // 範囲を 1000 m にすると遠い面より遠く、当てない。
    h.c.setCloudDisplay({ colorMode: 'rgb', monoColor: '#ffffff', opacity: 1, edl: false, quality: { ...DEFAULT_CLOUD_QUALITY, range: 1000 } });
    expect(reselect).toHaveBeenCalled();
    expect(h.c.cloudDisplayProbe().rangeApplied).toBe(rangeFar(eye, h.c.view.bounds()!, 1000) < h.engine.camera.far);
    // 箱の中に入った一人称: 視点から 150 m。
    h.c.navigator.set({ position: [200, 200, 5], yaw: 0, pitch: 0, fov: 60 });
    h.c.setCloudDisplay({ colorMode: 'rgb', monoColor: '#ffffff', opacity: 1, edl: false, quality: { ...DEFAULT_CLOUD_QUALITY, range: 150 } });
    expect(h.c.cloudDisplayProbe()).toMatchObject({ rangeApplied: true, far: 150 });
    expect(h.c.view.rangeFar).toBe(150);
    // オービットには当てない。
    h.c.setCamera('orbit', false);
    expect(h.c.cloudDisplayProbe().rangeApplied).toBe(false);
    expect(h.c.view.rangeFar).toBeNull();
    reselect.mockClear();
    h.c.setCloudDisplay({ colorMode: 'rgb', monoColor: '#ffffff', opacity: 1, edl: false, quality: { ...DEFAULT_CLOUD_QUALITY, maxDepth: 3 } });
    expect(reselect).toHaveBeenCalled();
    expect(h.c.cloudDisplayProbe().maxDepth).toBe(3);
  });

  it('UT-5916 不透明のときだけエッジの強調を ViewEngine へ渡し、点の色・不透明度を CloudView へ渡して試験の口に出す', () => {
    const h = controllerHarness();
    h.c.setCloudDisplay({ colorMode: 'dataset', monoColor: '#ffffff', opacity: 1, edl: true, quality: DEFAULT_CLOUD_QUALITY });
    expect(h.setEdl).toHaveBeenLastCalledWith(h.c.view.root);
    expect(h.c.cloudDisplayProbe()).toMatchObject({ colorMode: 'dataset', edl: true, opacity: 1 });
    expect(h.c.view.sharedUniforms.uColorMode.value).toBe(1);
    h.c.setCloudDisplay({ colorMode: 'dataset', monoColor: '#ffffff', opacity: 0.5, edl: true, quality: DEFAULT_CLOUD_QUALITY });
    expect(h.setEdl).toHaveBeenLastCalledWith(null);
    expect(h.c.cloudDisplayProbe()).toMatchObject({ edl: false, opacity: 0.5 });
    expect(h.c.view.sharedUniforms.uOpacity.value).toBe(0.5);
    h.c.setCloudDisplay({ colorMode: 'rgb', monoColor: '#ffffff', opacity: 1, edl: true, quality: DEFAULT_CLOUD_QUALITY });
    expect(h.setEdl).toHaveBeenLastCalledWith(h.c.view.root);
    h.c.setCloudDisplay({ colorMode: 'rgb', monoColor: '#ffffff', opacity: 1, edl: false, quality: DEFAULT_CLOUD_QUALITY });
    expect(h.setEdl).toHaveBeenLastCalledWith(null);
    expect(h.c.cloudDisplayProbe().datasetColors.map((d) => d.id)).toEqual([1]);
  });
});
