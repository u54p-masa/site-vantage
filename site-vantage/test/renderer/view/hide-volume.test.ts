// スペースクリアの純関数・材質・CloudView・2D フロアマップ・ピックの条件(詳細設計 §62.4〜§62.6・§62.9。単体試験仕様 test-unit/hide-volume.yml の UT-6853〜UT-6857・UT-6862・UT-6863・UT-6868)。
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { FloatType, Matrix4, NearestFilter, PerspectiveCamera, Scene, type BufferGeometry, type Points, type ShaderMaterial } from 'three';
import { describe, expect, it, vi } from 'vitest';
import type { AffineMatrix12 } from '../../../src/shared/bridge-api.ts';
import type { HideVolume } from '../../../src/shared/hide-volume.ts';
import { nodeBox, type Vec3 } from '../../../src/shared/node-box.ts';
import { ok, type Result } from '../../../src/shared/result.ts';
import { CLOUD_VERTEX_SHADER, createCloudMaterial, createSharedUniforms, setHideMatrix } from '../../../src/renderer/view/cloud-material.ts';
import { CloudView, type NodeLoader } from '../../../src/renderer/view/cloud-view.ts';
import {
  HIDE_TABLE_HEIGHT,
  HIDE_TABLE_WIDTH,
  defaultRect,
  hiddenByShapes,
  hideDraftOverlay,
  hideNodeMatrix,
  hideOrigin,
  hideVolumeSphere,
  nextHideName,
  packHideTable,
  shapeContains,
  type HideShape,
} from '../../../src/renderer/view/hide-volume.ts';
import type { LodSelector } from '../../../src/renderer/view/lod-selector.ts';
import { MapHideInput, layoutMapHide, pickMapHide, translateVolume } from '../../../src/renderer/view/map-hide-volume.ts';
import type { DecodedNode } from '../../../src/renderer/view/node-decode.ts';
import { NodeTree } from '../../../src/renderer/view/node-tree.ts';

const sq = (x0: number, y0: number, x1: number, y1: number, bottom = 0, top = 2): HideShape => ({
  vertices: [
    [x0, y0],
    [x1, y0],
    [x1, y1],
    [x0, y1],
  ],
  bottom,
  top,
});

describe('UT-6853 hideOrigin と packHideTable', () => {
  it('a. 原点', () => {
    expect(hideOrigin([])).toEqual([0, 0, 0]);
    const a: HideShape = { vertices: [[1000.5, 2000.2], [1003, 2000.2], [1003, 2004]], bottom: 50.7, top: 52 };
    const b = sq(1001, 2001, 1002, 2002, 51, 53);
    expect(hideOrigin([a, b])).toEqual([1000, 2000, 50]);
  });
  it('b. 詰め方 c. 上限', () => {
    const a: HideShape = { vertices: [[1000.5, 2000.2], [1003, 2000.2], [1003, 2004]], bottom: 50.7, top: 52 };
    const b = sq(1001, 2001, 1002, 2002, 51, 53);
    const t = packHideTable([a, b], [1000, 2000, 50]);
    expect(t.length).toBe(66 * 64 * 4);
    expect(HIDE_TABLE_WIDTH).toBe(66);
    expect(HIDE_TABLE_HEIGHT).toBe(64);
    const px = (row: number, col: number) => Array.from(t.slice((row * 66 + col) * 4, (row * 66 + col) * 4 + 4));
    expect(px(0, 0)[0]).toBeCloseTo(0.5, 5);
    expect(px(0, 0)[1]).toBeCloseTo(0.2, 4);
    expect(px(0, 64).map((v) => Math.round(v * 1000) / 1000)).toEqual([0.5, 0.2, 3, 4]);
    expect(px(0, 65)[0]).toBeCloseTo(0.7, 4);
    expect(px(0, 65).slice(1)).toEqual([2, 3, 0]);
    expect(px(1, 65)).toEqual([1, 3, 4, 0]);
    expect(px(2, 0)).toEqual([0, 0, 0, 0]);
    // c
    const many = Array.from({ length: 70 }, () => sq(0, 0, 1, 1));
    const big: HideShape = { vertices: Array.from({ length: 70 }, (_, i) => [Math.cos(i / 10), Math.sin(i / 10)] as const), bottom: 0, top: 1 };
    const t2 = packHideTable([big, ...many], [0, 0, 0]);
    expect(t2.length).toBe(66 * 64 * 4);
    expect(t2[(0 * 66 + 65) * 4 + 2]).toBe(64);
  });
});

describe('UT-6854 shapeContains・hiddenByShapes・hideNodeMatrix', () => {
  // コの字(へこみは x 1〜2・y 1〜3)。
  const u: HideShape = { vertices: [[0, 0], [3, 0], [3, 3], [2, 3], [2, 1], [1, 1], [1, 3], [0, 3]], bottom: 0, top: 2 };
  it('a. 凹形', () => {
    expect(shapeContains(u, [0.5, 0.5, 1])).toBe(true);
    expect(shapeContains(u, [1.5, 2, 1])).toBe(false);
    expect(shapeContains(u, [0.5, 0.5, -0.1])).toBe(false);
    expect(shapeContains(u, [0.5, 0.5, 2.1])).toBe(false);
    expect(shapeContains(u, [5, 0.5, 1])).toBe(false);
  });
  it('b. 複数と空', () => {
    const shapes = [sq(10, 10, 11, 11), u];
    expect(hiddenByShapes(shapes, [0.5, 0.5, 1])).toBe(true);
    expect(hiddenByShapes(shapes, [10.5, 10.5, 1])).toBe(true);
    expect(hiddenByShapes([], [0.5, 0.5, 1])).toBe(false);
  });
  it('c. ノードの行列', () => {
    const m: AffineMatrix12 = [0.8, -0.6, 0, 1000, 0.6, 0.8, 0, 2000, 0, 0, 1, 50];
    const nodeMin: Vec3 = [4, 5, 6];
    const origin: Vec3 = [990, 1990, 40];
    const k = hideNodeMatrix(origin, m, nodeMin);
    const l: Vec3 = [1, 2, 3];
    const d = [l[0] + nodeMin[0], l[1] + nodeMin[1], l[2] + nodeMin[2]];
    for (let r = 0; r < 3; r++) {
      const site = m[r * 4]! * d[0]! + m[r * 4 + 1]! * d[1]! + m[r * 4 + 2]! * d[2]! + m[r * 4 + 3]!;
      const got = k[r * 4]! * l[0] + k[r * 4 + 1]! * l[1] + k[r * 4 + 2]! * l[2] + k[r * 4 + 3]!;
      expect(got).toBeCloseTo(site - origin[r]!, 9);
    }
  });
});

describe('UT-6855 defaultRect・nextHideName・hideDraftOverlay', () => {
  it('a〜c', () => {
    const r = defaultRect({ cx: 10, cy: 20, height: 41 });
    expect(r.map(([x, y]) => [Math.round(x * 100) / 100, Math.round(y * 100) / 100])).toEqual([
      [4.85, 14.85],
      [15.15, 14.85],
      [15.15, 25.15],
      [4.85, 25.15],
    ]);
    const small = defaultRect({ cx: 0, cy: 0, height: 2 });
    expect(small[1]![0] - small[0]![0]).toBe(1);
    expect(nextHideName(['スペースクリア 1', ' スペースクリア 3 '], (n) => `スペースクリア ${n}`)).toBe('スペースクリア 2');
    const closed = hideDraftOverlay({ vertices: [[1, 1], [3, 1], [3, 4], [1, 4]], closed: true, selected: 1 }, [1, 1, 0], 7);
    expect(Array.from(closed.arrays.positions)).toEqual([0, 0, 7, 2, 0, 7, 2, 3, 7, 0, 3, 7]);
    expect(closed.states).toEqual(['normal', 'selected', 'normal', 'normal']);
    expect(closed.mids!.length).toBe(12);
    expect(hideDraftOverlay({ vertices: [[1, 1], [2, 2]], closed: false, selected: null }, [0, 0, 0], 1).mids).toBeNull();
  });
});

describe('UT-6856 材質の uHideCount・uHideTable・uHideMatrix と頂点シェーダの判定', () => {
  it('a〜c', () => {
    const shared = createSharedUniforms();
    expect(shared.uHideCount.value).toBe(0);
    const t = shared.uHideTable.value;
    expect(t.image.width).toBe(66);
    expect(t.image.height).toBe(64);
    expect(t.image.data).toBeInstanceOf(Float32Array);
    expect(t.type).toBe(FloatType);
    expect(t.minFilter).toBe(NearestFilter);
    expect(t.magFilter).toBe(NearestFilter);
    expect(t.generateMipmaps).toBe(false);
    const mat = createCloudMaterial(shared);
    expect(mat.uniforms.uHideTable).toBe(shared.uHideTable);
    setHideMatrix(mat, [1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12]);
    expect(mat.uniforms.uHideMatrix.value.equals(new Matrix4().set(1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12, 0, 0, 0, 1))).toBe(true);
    const src = CLOUD_VERTEX_SHADER;
    expect(src).toContain('uniform sampler2D uHideTable;');
    expect(src).toContain('bool svHidden(vec3 q)');
    expect(src).toContain('for (int i = 0; i < 64; i++)');
    expect(src).toContain('for (int j = 0; j < 64; j++)');
    expect(src).toContain('vec2(66.0, 64.0)');
    const call = src.indexOf('uHideCount > 0 && svHidden((uHideMatrix * vec4(position, 1.0)).xyz)');
    expect(call).toBeGreaterThan(src.indexOf('if (uCrop)'));
    expect(call).toBeLessThan(src.indexOf('if (uRangeFar'));
  });
});

const ROOT_BOX = { min: [0, 0, 0], max: [8, 8, 8] } as const;
const MATRIX: AffineMatrix12 = [0.8, -0.6, 0, 1000, 0.6, 0.8, 0, 2000, 0, 0, 1, 50];
const flush = async (): Promise<void> => {
  for (let i = 0; i < 10; i++) await Promise.resolve();
};
const decoded = (points: number): DecodedNode => ({ points, positions: new Float32Array(points * 3), colors: new Uint8Array(points * 3) });
const rows = (n: number) => Array.from({ length: n }, (_, i) => ({ name: i === 0 ? 'r' : `r${i - 1}`, points: 10, offset: i * 10, size: 10 }));

describe('UT-6857 CloudView.setHideShapes・hideShapes・hiddenAt', () => {
  it('a〜e', async () => {
    const nodes: { resolve: (r: Result<DecodedNode>) => void }[] = [];
    const loader: NodeLoader = { loadNode: () => new Promise((resolve) => nodes.push({ resolve })), loadProxy: () => new Promise(() => undefined) };
    const cloud = rows(3);
    let selected = cloud.slice(0, 2).map((c) => ({ dataset: 0, name: c.name, points: 10 }));
    const select = vi.fn<LodSelector['select']>(() => ({ selected: selected.map((s) => ({ ...s, priority: 1 })), proxies: [] }));
    const view = new CloudView(new Scene(), loader, { stats: () => undefined, changed: () => undefined }, { selector: { select } });
    view.setDatasets([0]);
    view.addPrepared(0, { rootBox: ROOT_BOX, matrix: MATRIX, tree: new NodeTree({ nodes: cloud, proxies: [] }, null), pointBytes: 24 });
    const camera = new PerspectiveCamera();
    const resolveAll = async () => {
      for (const n of nodes.splice(0)) n.resolve(ok(decoded(10)));
      await flush();
      view.flushUploads();
    };
    view.update(camera, 100);
    await resolveAll();
    const pointsOf = (name: string) => view.root.getObjectByName(`0/${name}`) as Points<BufferGeometry, ShaderMaterial>;
    const expectMatrix = (name: string, origin: Vec3) => {
      const k = hideNodeMatrix(origin, MATRIX, nodeBox(ROOT_BOX, name).min);
      const e = pointsOf(name).material.uniforms['uHideMatrix']!.value as Matrix4;
      const want = new Matrix4().set(k[0]!, k[1]!, k[2]!, k[3]!, k[4]!, k[5]!, k[6]!, k[7]!, k[8]!, k[9]!, k[10]!, k[11]!, 0, 0, 0, 1);
      e.elements.forEach((v, i) => expect(v).toBeCloseTo(want.elements[i]!, 6));
    };
    const position = pointsOf('r').geometry.getAttribute('position');
    // a
    const a = sq(1000.5, 2000.5, 1003, 2003, 50, 52);
    const tex = view.sharedUniforms.uHideTable.value;
    const version = tex.version;
    view.setHideShapes([a]);
    expect(view.sharedUniforms.uHideCount.value).toBe(1);
    expect(tex.version).toBeGreaterThan(version);
    expect(Array.from(tex.image.data as Float32Array)).toEqual(Array.from(packHideTable([a], [1000, 2000, 50])));
    expectMatrix('r', [1000, 2000, 50]);
    expectMatrix('r0', [1000, 2000, 50]);
    expect(pointsOf('r').geometry.getAttribute('position')).toBe(position);
    // b
    selected = cloud.map((c) => ({ dataset: 0, name: c.name, points: 10 }));
    view.update(camera, 100);
    await resolveAll();
    expectMatrix('r1', [1000, 2000, 50]);
    // c
    const b = sq(1100.2, 2100.2, 1101, 2101, 60, 61);
    view.setHideShapes([b]);
    for (const name of ['r', 'r0', 'r1']) expectMatrix(name, [1100, 2100, 60]);
    // e
    expect(view.hiddenAt([1100.5, 2100.5, 60.5])).toBe(true);
    expect(view.hiddenAt([1100.5, 2100.5, 62])).toBe(false);
    // d
    view.setHideShapes([]);
    expect(view.sharedUniforms.uHideCount.value).toBe(0);
    expect(view.hideShapes).toEqual([]);
  });
});

describe('UT-6862 layoutMapHide・pickMapHide・translateVolume', () => {
  const vol = (id: string, x0: number, y0: number, x1: number, y1: number, enabled = true): HideVolume => ({ id, name: id, ...sq(x0, y0, x1, y1), enabled });
  it('a〜c', () => {
    const vols = [vol('a', 0, 0, 10, 10), vol('b', 20, 20, 30, 30), vol('c', 5, 5, 15, 15, false)];
    const layout = layoutMapHide(vols, (x, y) => [x * 2, -y], 'b');
    expect(layout.map((s) => s.id)).toEqual(['a', 'c']);
    expect(layout[0]!.points[2]).toEqual([20, -10]);
    expect(layout[1]!.enabled).toBe(false);
    expect(pickMapHide(layout, 16, -8)).toBe('c');
    expect(pickMapHide(layout, 4, -2)).toBe('a');
    expect(pickMapHide(layout, 100, -100)).toBeNull();
    const moved = translateVolume(vols[0]!, 1, -1);
    expect(moved.vertices[2]).toEqual([11, 9]);
    expect({ ...moved, vertices: [] }).toEqual({ ...vols[0]!, vertices: [] });
  });
});

describe('UT-6863 ピックの accept はクロップと天井だけで、計測の accept だけが断面の走査のために立体の中を落とし、#shownAt と hiddenAt は描かない点の条件の 1 か所を使う', () => {
  it('原文', () => {
    const src = readFileSync(join(process.cwd(), 'src', 'renderer', 'view', 'site-view-controller.ts'), 'utf8');
    expect(src.match(/accept: \(p\) => this\.#shownAt\(p\) && !this\.view\.hiddenAt\(p\),/g)).toHaveLength(1);
    expect(src.match(/accept: \(p\) => this\.#shownAt\(p\),/g)).toHaveLength(1);
    const pickQuery = /pickQuery\(x: number, y: number\)[\s\S]*?\n {2}\}/.exec(src)![0];
    expect(pickQuery).toContain('accept: (p) => this.#shownAt(p),');
    const view = readFileSync(join(process.cwd(), 'src', 'renderer', 'view', 'cloud-view.ts'), 'utf8');
    expect(/hiddenAt\(p: Vec3\): boolean \{\s*return isPointHiddenFixed\(p, this\.#hideShapes\);/.test(view)).toBe(true);
    expect(view).not.toContain('hiddenByShapes');
    const body = /#shownAt\(p: Vec3\): boolean \{[\s\S]*?\n {2}\}/.exec(src)![0];
    expect(body).not.toContain('hiddenAt');
  });
});

describe('UT-6865 MapHideInput', () => {
  const vol = (id: string, x0: number, y0: number, x1: number, y1: number): HideVolume => ({ id, name: id, ...sq(x0, y0, x1, y1), enabled: true });
  const make = () => {
    const vols = [vol('a', 0, 0, 10, 10), vol('b', 20, 0, 30, 10)];
    let selected: string | null = 'a';
    let editing = false;
    const port = {
      volumes: () => vols,
      selectedId: () => selected,
      editing: () => editing,
      selectVolume: vi.fn((id: string | null) => void (selected = id)),
      mapMove: vi.fn(),
      mapCancel: vi.fn(),
    };
    const input = new MapHideInput(port, 4);
    input.setLayout(layoutMapHide(vols, (x, y) => [x, y], null));
    return { input, port, setEditing: (v: boolean) => (editing = v), selected: () => selected };
  };
  it('a. ドラッグにしない押下', () => {
    const h = make();
    expect(h.input.down(25, 5, [25, 5])).toBe(false);
    expect(h.input.down(50, 5, [50, 5])).toBe(false);
    h.setEditing(true);
    expect(h.input.down(5, 5, [5, 5])).toBe(false);
  });
  it('b. 動かして離す c. 動かさずに離す d. 取り消す', () => {
    const h = make();
    expect(h.input.down(5, 5, [5, 5])).toBe(true);
    h.input.move(8, 5, [8, 5]);
    expect(h.port.mapMove).not.toHaveBeenCalled();
    h.input.move(15, 5, [15, 6]);
    expect(h.port.mapMove).toHaveBeenLastCalledWith(h.port.volumes()[0], 10, 1, false);
    expect(h.input.up()).toBe('moved');
    expect(h.port.mapMove).toHaveBeenLastCalledWith(h.port.volumes()[0], 10, 1, true);
    // c
    h.port.mapMove.mockClear();
    h.input.down(5, 5, [5, 5]);
    expect(h.input.up()).toBe('click');
    expect(h.port.mapMove).not.toHaveBeenCalled();
    // d
    h.input.down(5, 5, [5, 5]);
    h.input.move(15, 5, [15, 5]);
    expect(h.input.cancel()).toBe(true);
    expect(h.port.mapCancel).toHaveBeenCalledWith(h.port.volumes()[0]);
    expect(h.input.dragging).toBe(false);
  });
  it('e. クリック', () => {
    const h = make();
    expect(h.input.click(25, 5)).toBe(true);
    expect(h.selected()).toBe('b');
    expect(h.input.click(25, 5)).toBe(false);
    expect(h.selected()).toBe('b');
    expect(h.input.click(50, 50)).toBe(false);
    expect(h.selected()).toBeNull();
  });
});

describe('UT-6868 hideVolumeSphere は外接箱の中心と対角の半分の球を返し、半径は 0.1 m 以上', () => {
  it('a・b', () => {
    const s = hideVolumeSphere({ vertices: [[0, 0], [4, 0], [4, 2], [1, 3]], bottom: -1, top: 5 });
    expect(s.center).toEqual([2, 1.5, 2]);
    expect(s.radius).toBeCloseTo(Math.hypot(4, 3, 6) / 2, 9);
    expect(hideVolumeSphere({ vertices: [[1, 1], [1, 1], [1, 1]], bottom: 2, top: 2.01 }).radius).toBe(0.1);
  });
});
