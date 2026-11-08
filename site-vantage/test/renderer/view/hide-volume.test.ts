// スペースクリアの純関数・材質・CloudView・2D フロアマップ・ピックの条件(詳細設計 §62.4〜§62.6・§62.9。単体試験仕様 test-unit/hide-volume.yml の UT-6853〜UT-6857・UT-6862・UT-6863・UT-6868)。3D 表示の枠線の純関数(詳細設計 §62.14。UT-6869〜UT-6873)。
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
  HIDE_OUTLINE_COLOR,
  HIDE_OUTLINE_HOVER_COLOR,
  HIDE_PREVIEW_COLOR,
  HIDE_PREVIEW_PX,
  HIDE_OUTLINE_DASH_M,
  HIDE_OUTLINE_HALO_COLOR,
  HIDE_OUTLINE_OCCLUDED_OPACITY,
  HIDE_OUTLINE_PX,
  HIDE_TABLE_HEIGHT,
  HIDE_TABLE_WIDTH,
  hideClipPlanes,
  hideOutlineItems,
  hideOutlineSegments,
  hideOutlineStyle,
  hiddenByShapes,
  hideNodeMatrix,
  hideOrigin,
  hideVolumeSphere,
  nextHideName,
  packHideTable,
  shapeContains,
  type HideShape,
} from '../../../src/renderer/view/hide-volume.ts';
import type { LodSelector } from '../../../src/renderer/view/lod-selector.ts';
import { MAP_HIDE_COLOR, MapHideInput, layoutMapHide, pickMapHide, translateVolume } from '../../../src/renderer/view/map-hide-volume.ts';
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

describe('UT-6855 nextHideName は前後の空白を除いた名前のどれとも一致しない最小の番号の名前を返す', () => {
  it('a〜d', () => {
    const f = (n: number): string => `スペースクリア ${n}`;
    expect(nextHideName(['スペースクリア 1', ' スペースクリア 3 '], f)).toBe('スペースクリア 2');
    expect(nextHideName([], f)).toBe('スペースクリア 1');
    expect(nextHideName(['スペースクリア 1', 'スペースクリア 2', 'スペースクリア 3'], f)).toBe('スペースクリア 4');
    expect(nextHideName(['スペースクリア 01', 'スペースクリア'], f)).toBe('スペースクリア 1');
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
  const vol = (id: string, x0: number, y0: number, x1: number, y1: number, enabled = true): HideVolume => ({ id, name: id, shape: 'polygon', ...sq(x0, y0, x1, y1), enabled });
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
  const vol = (id: string, x0: number, y0: number, x1: number, y1: number): HideVolume => ({ id, name: id, shape: 'polygon', ...sq(x0, y0, x1, y1), enabled: true });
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

// ---- 3D 表示の枠線(詳細設計 §62.14)----

const vol = (id: string, enabled: boolean, x0 = 0, bottom = 0, top = 3): HideVolume => ({ id, name: id, shape: 'polygon', enabled, vertices: [[x0, 0], [x0 + 2, 0], [x0 + 2, 2], [x0, 2]], bottom, top });
const tri: readonly (readonly [number, number])[] = [[0, 0], [1, 0], [0, 1]];

describe('UT-6869 hideOutlineItems は一覧の順に全立体を並べ、直している立体をセッションの形の preview に置き換え、追加のセッションを末尾に足す', () => {
  const list = [vol('a', true), vol('b', false, 5), vol('c', true, 10)];
  it('UT-6869 a. selectedId b・hoverId c・session null', () => {
    const items = hideOutlineItems({ volumes: list, selectedId: 'b', hoverId: 'c', session: null });
    expect(items.map((i) => i.id)).toEqual(['a', 'b', 'c']);
    expect(items.map((i) => i.enabled)).toEqual([true, false, true]);
    expect(items.map((i) => i.selected)).toEqual([false, true, false]);
    expect(items.map((i) => i.hover)).toEqual([false, false, true]);
    expect(items.every((i) => !i.preview)).toBe(true);
  });
  it('UT-6869 b. b を直しているセッション', () => {
    const verts = [[5, 5], [6, 5], [6, 6], [5, 6]] as const;
    const items = hideOutlineItems({ volumes: list, selectedId: null, hoverId: null, session: { id: 'b', vertices: verts, bottom: 1, top: 4 } });
    expect(items.map((i) => i.id)).toEqual(['a', 'b', 'c']);
    expect(items[1]).toEqual({ id: 'b', vertices: verts, bottom: 1, top: 4, enabled: true, selected: false, hover: false, preview: true });
  });
  it('UT-6869 c. 追加のセッションは末尾', () => {
    const items = hideOutlineItems({ volumes: list, selectedId: 'a', hoverId: null, session: { id: null, vertices: tri, bottom: 0, top: 1 } });
    expect(items.map((i) => i.id)).toEqual(['a', 'b', 'c', null]);
    expect(items[3]!.preview).toBe(true);
    expect(items[0]!.selected).toBe(true);
  });
});

describe('UT-6870 hideOutlineSegments は底面・上面の閉じた多角形と縦の辺を原点からの相対で返す', () => {
  const item = { vertices: [[1000.5, 2000.2], [1002.5, 2000.2], [1002.5, 2003.2], [1000.5, 2003.2]] as const, bottom: 50.7, top: 53.7 };
  it('UT-6870 a. 12 本で、底面 4・上面 4・縦 4 の順、値はサイト座標の桁を持たない', () => {
    const origin = hideOrigin([item]);
    expect(origin).toEqual([1000, 2000, 50]);
    const a = hideOutlineSegments(item, origin);
    expect(a).toHaveLength(72);
    const seg = (k: number): number[] => [...a.slice(k * 6, k * 6 + 6)];
    const close = (got: number[], want: number[]): void => got.forEach((v, i) => expect(v).toBeCloseTo(want[i]!, 4));
    close(seg(0).slice(0, 3), [0.5, 0.2, 0.7]);
    close(seg(3), [0.5, 3.2, 0.7, 0.5, 0.2, 0.7]);
    for (let k = 4; k < 8; k++) {
      expect(seg(k)[2]).toBeCloseTo(3.7, 4);
      expect(seg(k)[5]).toBeCloseTo(3.7, 4);
    }
    for (let k = 8; k < 12; k++) {
      expect(seg(k)[0]).toBeCloseTo(seg(k)[3]!, 6);
      expect(seg(k)[2]).toBeCloseTo(0.7, 4);
      expect(seg(k)[5]).toBeCloseTo(3.7, 4);
    }
    expect([...a].every((v) => Math.abs(v) < 10)).toBe(true);
  });
  it('UT-6870 b. 上面が底面より高くなければ底面の 4 本だけ', () => {
    const origin = hideOrigin([item]);
    expect(hideOutlineSegments({ ...item, top: 50.7 }, origin)).toHaveLength(24);
    expect(hideOutlineSegments({ ...item, top: 49 }, origin)).toHaveLength(24);
  });
  it('UT-6870 c. 65 頂点は上限の 64 頂点で切る', () => {
    const vertices = Array.from({ length: 65 }, (_, i) => [Math.cos((i / 65) * 2 * Math.PI), Math.sin((i / 65) * 2 * Math.PI)] as const);
    expect(hideOutlineSegments({ vertices, bottom: 0, top: 1 }, [0, 0, 0])).toHaveLength(1152);
  });
});

describe('UT-6871 枠線の見た目の定数と hideOutlineStyle', () => {
  it('UT-6871 a. 定数は 2D フロアマップと同じ赤', () => {
    expect(HIDE_OUTLINE_COLOR).toBe(0xe5534b);
    const [r, g, b] = MAP_HIDE_COLOR.match(/\d+/g)!.map(Number);
    expect(((r! << 16) | (g! << 8) | b!) >>> 0).toBe(HIDE_OUTLINE_COLOR);
    expect(HIDE_OUTLINE_HALO_COLOR).toBe(0xffffff);
    expect(HIDE_OUTLINE_PX).toEqual({ on: 2, off: 1.5, selected: 3, halo: 5 });
    expect(HIDE_OUTLINE_DASH_M).toEqual({ dash: 0.15, gap: 0.1 });
    expect(HIDE_OUTLINE_OCCLUDED_OPACITY).toBe(0.35);
    expect(HIDE_OUTLINE_HOVER_COLOR).toBe(0xff00ff);
    expect(HIDE_PREVIEW_COLOR).toBe(0x00e5ff);
    expect(HIDE_PREVIEW_PX).toEqual({ bottom: 3, rest: 1.5 });
  });
  it('UT-6871 b. 入切と選択の 4 通り', () => {
    const c = HIDE_OUTLINE_COLOR;
    expect(hideOutlineStyle({ enabled: true, selected: false })).toEqual({ color: c, widthPx: 2, dashed: false, halo: false });
    expect(hideOutlineStyle({ enabled: false, selected: false })).toEqual({ color: c, widthPx: 1.5, dashed: true, halo: false });
    expect(hideOutlineStyle({ enabled: true, selected: true })).toEqual({ color: c, widthPx: 3, dashed: false, halo: true });
    expect(hideOutlineStyle({ enabled: false, selected: true })).toEqual({ color: c, widthPx: 3, dashed: true, halo: true });
  });
  it('UT-6871 c. ホバーはマゼンタで太さ・点線・縁は同じ規則', () => {
    expect(hideOutlineStyle({ enabled: true, selected: false, hover: true })).toEqual({ color: 0xff00ff, widthPx: 2, dashed: false, halo: false });
    expect(hideOutlineStyle({ enabled: false, selected: true, hover: true })).toEqual({ color: 0xff00ff, widthPx: 3, dashed: true, halo: true });
  });
  it('UT-6871 d. プレビューは水色の実線・縁なし', () => {
    const p = hideOutlineStyle({ enabled: false, selected: true, hover: true, preview: true });
    expect(p.color).toBe(0x00e5ff);
    expect(p.dashed).toBe(false);
    expect(p.halo).toBe(false);
  });
});

describe('UT-6872 hideClipPlanes はクロップの箱の 6 枚と天井の 1 枚を返す', () => {
  const box = { center: [0, 0, 1] as Vec3, size: [2, 4, 2] as Vec3, yaw: 0 };
  const evalAt = (planes: readonly (readonly number[])[], p: Vec3): number[] => planes.map(([x, y, z, c]) => x! * p[0] + y! * p[1] + z! * p[2] + c!);
  const negatives = (planes: readonly (readonly number[])[], p: Vec3): number => evalAt(planes, p).filter((v) => v < -1e-9).length;
  it('UT-6872 a. どちらも無ければ空', () => {
    expect(hideClipPlanes(null, null)).toEqual([]);
  });
  it('UT-6872 b. 箱だけで 6 枚', () => {
    const planes = hideClipPlanes(box, null);
    expect(planes).toHaveLength(6);
    for (const want of [[1, 0, 0, 1], [-1, 0, 0, 1], [0, 1, 0, 2], [0, -1, 0, 2], [0, 0, 1, 0], [0, 0, -1, 2]]) {
      expect(planes.some((p) => p.every((v, i) => Math.abs(v - want[i]!) < 1e-9))).toBe(true);
    }
    expect(negatives(planes, [0, 0, 1])).toBe(0);
    expect(negatives(planes, [0, 1.5, 1])).toBe(0);
    expect(negatives(planes, [1.5, 0, 1])).toBe(1);
  });
  it('UT-6872 c. 奥行きのスラブだけで 2 枚(天井は 2026-11-07 に奥行きのスラブへ置き換えた)', () => {
    const slab = { origin: [0, 0, 0] as const, dir: [1, 0, 0] as const, near: 1, far: 3 };
    const planes = hideClipPlanes(null, slab);
    expect(planes.map((q) => q.map((v) => v + 0))).toEqual([[1, 0, 0, -1], [-1, 0, 0, 3]]);
    expect(negatives(planes, [2, 0, 0])).toBe(0);
    expect(negatives(planes, [0.5, 0, 0])).toBe(1);
    expect(negatives(planes, [3.5, 0, 0])).toBe(1);
  });
  it('UT-6872 d. 箱と奥行きのスラブで 8 枚', () => {
    expect(hideClipPlanes(box, { origin: [0, 0, 0], dir: [0, 0, 1], near: 0, far: 1 })).toHaveLength(8);
  });
  it('UT-6872 e. yaw π/2 で軸が入れ替わる', () => {
    const planes = hideClipPlanes({ ...box, yaw: Math.PI / 2 }, null);
    expect(negatives(planes, [1.5, 0, 1])).toBe(0);
    expect(negatives(planes, [0, 1.5, 1])).toBe(1);
  });
});

describe('UT-6873 hideOutlineItems と hideOutlineSegments の分岐', () => {
  const list = [vol('a', true), vol('b', true, 5)];
  it('UT-6873 a. 直している立体の選択・ホバーを無視する', () => {
    const items = hideOutlineItems({ volumes: list, selectedId: 'a', hoverId: 'a', session: { id: 'a', vertices: tri, bottom: 0, top: 1 } });
    expect(items[0]).toMatchObject({ id: 'a', preview: true, selected: false, hover: false });
    expect(items[1]!.preview).toBe(false);
  });
  it('UT-6873 b. selectedId・hoverId が null なら selected・hover・preview は全部偽', () => {
    expect(hideOutlineItems({ volumes: list, selectedId: null, hoverId: null, session: null }).every((i) => !i.selected && !i.hover && !i.preview)).toBe(true);
  });
  it('UT-6873 c. 空の一覧は空の列', () => {
    expect(hideOutlineItems({ volumes: [], selectedId: null, hoverId: null, session: null })).toEqual([]);
  });
  it('UT-6873 d. 空の一覧への追加のセッションは preview の 1 項目だけ', () => {
    const items = hideOutlineItems({ volumes: [], selectedId: null, hoverId: null, session: { id: null, vertices: tri, bottom: 0, top: 1 } });
    expect(items).toHaveLength(1);
    expect(items[0]!.preview).toBe(true);
  });
  it('UT-6873 e. 上面 = 底面 + 1e-9 は 9 本、上面 = 底面は 3 本。part で底面だけ・残りだけ', () => {
    expect(hideOutlineSegments({ vertices: tri, bottom: 1, top: 1 + 1e-9 }, [0, 0, 0]).length / 6).toBe(9);
    expect(hideOutlineSegments({ vertices: tri, bottom: 1, top: 1 }, [0, 0, 0]).length / 6).toBe(3);
    expect(hideOutlineSegments({ vertices: tri, bottom: 1, top: 2 }, [0, 0, 0], 'bottom').length / 6).toBe(3);
    expect(hideOutlineSegments({ vertices: tri, bottom: 1, top: 2 }, [0, 0, 0], 'rest').length / 6).toBe(6);
    expect(hideOutlineSegments({ vertices: tri, bottom: 1, top: 1 }, [0, 0, 0], 'rest')).toHaveLength(0);
  });
});
