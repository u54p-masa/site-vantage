// スペースクリアの純関数・材質・CloudView・ピックの条件(詳細設計 §62.4〜§62.6。単体試験仕様 test-unit/hide-volume.yml の UT-6853〜UT-6857・UT-6863)。立体を見る視点(§62.4。hide-volume-5.yml の UT-7287・UT-7288)。3D 表示の枠線の純関数(詳細設計 §62.14。UT-6869〜UT-6873)。立体の向きの形の表と判定(§62.25.4。hide-volume-7.yml の UT-8638〜UT-8640)。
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
  HIDE_PREVIEW_PX,
  HIDE_OUTLINE_DASH_M,
  HIDE_OUTLINE_PX,
  HIDE_VIEWPOINT,
  HIDE_TABLE_HEIGHT,
  HIDE_TABLE_WIDTH,
  hideClipPlanes,
  hideOutlineItems,
  hideOutlineSegments,
  hideOutlineStyle,
  hiddenByShapes,
  hideNodeMatrix,
  hideOrigin,
  effectiveFovDeg,
  hideViewpoint,
  hideVolumeBox,
  nextHideName,
  packHideTable,
  shapeContains,
  type HideShape,
} from '../../../src/renderer/view/hide-volume.ts';
import type { LodSelector } from '../../../src/renderer/view/lod-selector.ts';
import { isPointHiddenFixed } from '../../../src/renderer/view/pick-hidden.ts';
import type { DecodedNode } from '../../../src/renderer/view/node-decode.ts';
import { NodeTree } from '../../../src/renderer/view/node-tree.ts';

/** 姿勢を書かない形は基準の点 (0, 0, 0)・向き 0(単体試験仕様の各パーツの先頭の注記)。 */
const P0 = { origin: [0, 0, 0] as Vec3, orientationDeg: [0, 0, 0] as Vec3 };

const sq = (x0: number, y0: number, x1: number, y1: number, bottom = 0, top = 2): HideShape => ({
  ...P0,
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
  const a: HideShape = { origin: [1000.5, 2000.2, 50.7], orientationDeg: [0, 0, 0], vertices: [[0, 0], [2, 0], [2, 3], [0, 3]], bottom: 0, top: 3 };
  const b = sq(1001, 2001, 1002, 2002, 51, 53);
  it('a. 原点', () => {
    expect(hideOrigin([])).toEqual([0, 0, 0]);
    expect(hideOrigin([a, b])).toEqual([1000, 2000, 50]);
  });
  it('b. 詰め方 c. 上限', () => {
    const t = packHideTable([a, b], [1000, 2000, 50]);
    expect(t.length).toBe(69 * 65 * 4);
    expect(HIDE_TABLE_WIDTH).toBe(69);
    expect(HIDE_TABLE_HEIGHT).toBe(65);
    const px = (row: number, col: number) => Array.from(t.slice((row * 69 + col) * 4, (row * 69 + col) * 4 + 4));
    expect(px(0, 0)).toEqual([0, 0, 0, 0]);
    expect(px(0, 64)).toEqual([0, 0, 2, 3]);
    expect(px(0, 65)).toEqual([0, 3, 4, 0]);
    const close = (got: number[], want: number[]): void => got.forEach((v, i) => expect(Math.abs(v - want[i]!)).toBeLessThanOrEqual(1e-5));
    close(px(0, 66), [1, 0, 0, 0.5]);
    close(px(0, 67), [0, 1, 0, 0.2]);
    close(px(0, 68), [0, 0, 1, 0.7]);
    for (let col = 0; col < 69; col++) expect(px(2, col)).toEqual([0, 0, 0, 0]);
    // c
    const many = Array.from({ length: 70 }, () => sq(0, 0, 1, 1));
    const big: HideShape = { ...P0, vertices: Array.from({ length: 70 }, (_, i) => [Math.cos(i / 10), Math.sin(i / 10)] as const), bottom: 0, top: 1 };
    const t2 = packHideTable([big, ...many], [0, 0, 0]);
    expect(t2.length).toBe(69 * 65 * 4);
    expect(t2[(0 * 69 + 65) * 4 + 2]).toBe(64);
    // 65 個目以降は詰めず、作成・編集中の立体の行(64)は空のまま。
    expect(Array.from(t2.slice(64 * 69 * 4)).every((v) => v === 0)).toBe(true);
  });
});

describe('UT-6854 shapeContains・hiddenByShapes・hideNodeMatrix', () => {
  // コの字(へこみは x 1〜2・y 1〜3)。
  const u: HideShape = { ...P0, vertices: [[0, 0], [3, 0], [3, 3], [2, 3], [2, 1], [1, 1], [1, 3], [0, 3]], bottom: 0, top: 2 };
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
    expect(t.image.width).toBe(69);
    expect(t.image.height).toBe(65);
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
    expect(src).toContain('bool svHidden(vec3 p)');
    expect(src).toContain('for (int i = 0; i < 64; i++)');
    expect(src).toContain('for (int j = 0; j < 64; j++)');
    expect(src).toContain('vec2(69.0, 65.0)');
    expect(src).toContain('vec3 hideP = (uHideMatrix * vec4(position, 1.0)).xyz;');
    const call = src.indexOf('uHideCount > 0 && svHidden(hideP)');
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

// ---- 3D 表示の枠線(詳細設計 §62.14)----

const vol = (id: string, enabled: boolean, x0 = 0, bottom = 0, top = 3): HideVolume => ({ id, name: id, version: 2, ...P0, shape: 'polygon', enabled, vertices: [[x0, 0], [x0 + 2, 0], [x0 + 2, 2], [x0, 2]], bottom, top });
const tri: readonly (readonly [number, number])[] = [[0, 0], [1, 0], [0, 1]];

describe('UT-6869 hideOutlineItems は形状の表示とホバーの立体を一覧の順に並べてホバーを最後へ回し、直している立体をセッションの形の preview に置き換え、追加のセッションを末尾に足す', () => {
  const list = [vol('a', true), vol('b', false, 5), vol('c', true, 10)];
  it('UT-6869 a. outlined {b, c}・hoverId a・session null(切りの b も描き、ホバーの a を最後へ)', () => {
    const items = hideOutlineItems({ volumes: list, outlined: new Set(['b', 'c']), hoverId: 'a', session: null });
    expect(items.map((i) => i.id)).toEqual(['b', 'c', 'a']);
    expect(items.map((i) => i.hover)).toEqual([false, false, true]);
    expect(items.every((i) => !i.preview)).toBe(true);
    for (const i of items) {
      expect(i).not.toHaveProperty('selected');
      expect(i).not.toHaveProperty('enabled');
    }
  });
  it('UT-6869 b. outlined 空・hoverId null は空の列', () => {
    expect(hideOutlineItems({ volumes: list, outlined: new Set(), hoverId: null, session: null })).toEqual([]);
  });
  it('UT-6869 c. b を直しているセッションは outlined によらずその位置の preview', () => {
    const verts = [[5, 5], [6, 5], [6, 6], [5, 6]] as const;
    const items = hideOutlineItems({ volumes: list, outlined: new Set(['a', 'c']), hoverId: 'b', session: { id: 'b', ...P0, vertices: verts, bottom: 1, top: 4 } });
    expect(items.map((i) => i.id)).toEqual(['a', 'b', 'c']);
    expect(items[1]).toEqual({ id: 'b', ...P0, vertices: verts, bottom: 1, top: 4, hover: false, preview: true });
  });
  it('UT-6869 d. 追加のセッションは末尾に preview', () => {
    const items = hideOutlineItems({ volumes: list, outlined: new Set(['a']), hoverId: null, session: { id: null, ...P0, vertices: tri, bottom: 0, top: 1 } });
    expect(items.map((i) => i.id)).toEqual(['a', null]);
    expect(items[1]!.preview).toBe(true);
  });
});

describe('UT-6870 hideOutlineSegments は底面・上面の閉じた多角形と縦の辺を原点からの相対で返す', () => {
  const item = { ...P0, vertices: [[1000.5, 2000.2], [1002.5, 2000.2], [1002.5, 2003.2], [1000.5, 2003.2]] as const, bottom: 50.7, top: 53.7 };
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
    expect(hideOutlineSegments({ ...P0, vertices, bottom: 0, top: 1 }, [0, 0, 0])).toHaveLength(1152);
  });
});

describe('UT-6871 枠線の見た目の定数は mmview2 の値で、hideOutlineStyle はプレビューを水色の 4 px、ほかをホバーならマゼンタ・でなければ水色の 1.5 px で返す', () => {
  it('UT-6871 a. 定数', () => {
    expect(HIDE_OUTLINE_COLOR).toBe(0x00e5ff);
    expect(HIDE_OUTLINE_HOVER_COLOR).toBe(0xff00ff);
    expect(HIDE_OUTLINE_PX).toBe(1.5);
    expect(HIDE_PREVIEW_PX).toEqual({ bottom: 4, rest: 1.5 });
    expect(HIDE_OUTLINE_DASH_M).toEqual({ dash: 0.07, gap: 0.05 });
  });
  it('UT-6871 b〜d. 通常・ホバー・プレビュー', () => {
    expect(hideOutlineStyle({ hover: false, preview: false })).toEqual({ color: 0x00e5ff, widthPx: 1.5 });
    expect(hideOutlineStyle({ hover: true, preview: false })).toEqual({ color: 0xff00ff, widthPx: 1.5 });
    const p = hideOutlineStyle({ hover: false, preview: true });
    expect(p.color).toBe(0x00e5ff);
    expect(p.widthPx).toBe(HIDE_PREVIEW_PX.bottom);
    expect(HIDE_PREVIEW_PX.rest).toBe(1.5);
    expect(p).not.toHaveProperty('dashed');
    expect(p).not.toHaveProperty('halo');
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
  it('UT-6873 a. 直している立体のホバーを無視する', () => {
    const items = hideOutlineItems({ volumes: list, outlined: new Set(['b']), hoverId: 'a', session: { id: 'a', ...P0, vertices: tri, bottom: 0, top: 1 } });
    expect(items.map((i) => i.id)).toEqual(['a', 'b']);
    expect(items[0]).toMatchObject({ id: 'a', preview: true, hover: false });
    expect(items[1]!.preview).toBe(false);
  });
  it('UT-6873 b. ホバーと形状の表示が重なっても 1 つだけで最後', () => {
    const items = hideOutlineItems({ volumes: list, outlined: new Set(['a', 'b']), hoverId: 'a', session: null });
    expect(items.map((i) => i.id)).toEqual(['b', 'a']);
    expect(items[1]!.hover).toBe(true);
  });
  it('UT-6873 c. 一覧に無い ID は描かない', () => {
    expect(hideOutlineItems({ volumes: list, outlined: new Set(['none']), hoverId: 'none', session: null })).toEqual([]);
  });
  it('UT-6873 d. 空の一覧は空の列', () => {
    expect(hideOutlineItems({ volumes: [], outlined: new Set(), hoverId: null, session: null })).toEqual([]);
  });
  it('UT-6873 e. 空の一覧への追加のセッションは preview の 1 項目だけ', () => {
    const items = hideOutlineItems({ volumes: [], outlined: new Set(), hoverId: null, session: { id: null, ...P0, vertices: tri, bottom: 0, top: 1 } });
    expect(items).toHaveLength(1);
    expect(items[0]!.preview).toBe(true);
  });
  it('UT-6873 f. 上面 = 底面 + 1e-9 は 9 本、上面 = 底面は 3 本。part で底面だけ・残りだけ', () => {
    expect(hideOutlineSegments({ ...P0, vertices: tri, bottom: 1, top: 1 + 1e-9 }, [0, 0, 0]).length / 6).toBe(9);
    expect(hideOutlineSegments({ ...P0, vertices: tri, bottom: 1, top: 1 }, [0, 0, 0]).length / 6).toBe(3);
    expect(hideOutlineSegments({ ...P0, vertices: tri, bottom: 1, top: 2 }, [0, 0, 0], 'bottom').length / 6).toBe(3);
    expect(hideOutlineSegments({ ...P0, vertices: tri, bottom: 1, top: 2 }, [0, 0, 0], 'rest').length / 6).toBe(6);
    expect(hideOutlineSegments({ ...P0, vertices: tri, bottom: 1, top: 1 }, [0, 0, 0], 'rest')).toHaveLength(0);
  });
});

// ---- 立体を見る視点(詳細設計 §62.4)----

describe('UT-7287 hideVolumeBox は外接矩形 × 底面〜上面の箱、effectiveFovDeg は縦と横の小さいほうを返し不正な値を 90°・縦横比 1 として扱う', () => {
  it('UT-7287 a. hideVolumeBox', () => {
    expect(hideVolumeBox({ ...P0, vertices: [[0, 0], [4, 0], [4, 2], [1, 3]], bottom: -1, top: 5 })).toEqual({ min: [0, 0, -1], max: [4, 3, 5] });
  });
  it('UT-7287 b. 縦と横の小さいほう', () => {
    expect(effectiveFovDeg(60, 2)).toBeCloseTo(60, 9);
    const h = (2 * Math.atan(Math.tan(Math.PI / 6) * 0.5) * 180) / Math.PI;
    expect(effectiveFovDeg(60, 0.5)).toBeCloseTo(h, 9);
    expect(effectiveFovDeg(60, 0.5)).toBeCloseTo(32.204, 3);
    expect(effectiveFovDeg(60, 1)).toBeCloseTo(60, 9);
  });
  it('UT-7287 c. 不正な値', () => {
    expect(effectiveFovDeg(Number.NaN, 1)).toBeCloseTo(90, 9);
    expect(effectiveFovDeg(0, 1)).toBeCloseTo(90, 9);
    expect(effectiveFovDeg(60, Number.NaN)).toBeCloseTo(60, 9);
    expect(effectiveFovDeg(60, 0)).toBeCloseTo(60, 9);
  });
  it('UT-7287 d. HIDE_VIEWPOINT', () => {
    expect(HIDE_VIEWPOINT).toEqual({ elevationDeg: 45, minRadius: 0.25, minDistance: 1, overheadEps: 0.01 });
  });
});

describe('UT-7288 hideViewpoint は箱の中心を注視点に、今の視点の水平の向きから仰角 45° で距離 r ÷ sin(実効の視野角 ÷ 2)(下限 1 m)に置く', () => {
  const B = { min: [0, 0, 0] as Vec3, max: [2, 2, 2] as Vec3 };
  const cam = { position: [11, 1, 1] as Vec3, yaw: 180, pitch: 0, fov: 60 };
  const close = (got: readonly number[], want: readonly number[]): void => got.forEach((v, i) => expect(v).toBeCloseTo(want[i]!, 9));
  const c45 = Math.SQRT1_2;
  it('UT-7288 a. 透視・aspect 2', () => {
    const v = hideViewpoint(B, cam, 2);
    close(v.target, [1, 1, 1]);
    const d = Math.sqrt(3) / Math.sin(Math.PI / 6);
    close(v.camera.position, [1 + d * c45, 1, 1 + d * c45]);
    expect(v.camera.pitch).toBe(-45);
    expect(v.camera.yaw).toBeCloseTo(180, 9);
    expect(v.camera.fov).toBe(60);
  });
  it('UT-7288 b. aspect 0.5 は横の視野角で距離を決める', () => {
    const v = hideViewpoint(B, cam, 0.5);
    const theta = (2 * Math.atan(Math.tan(Math.PI / 6) * 0.5) * 180) / Math.PI;
    const d = Math.sqrt(3) / Math.sin(((theta / 2) * Math.PI) / 180);
    expect(Math.hypot(v.camera.position[0] - 1, v.camera.position[1] - 1, v.camera.position[2] - 1)).toBeCloseTo(d, 9);
    expect(theta / 2).toBeCloseTo(16.102, 3);
  });
  it('UT-7288 c. 1 点の箱は距離の下限 1 m', () => {
    const v = hideViewpoint({ min: [5, 5, 5], max: [5, 5, 5] }, cam, 2);
    expect(Math.hypot(v.camera.position[0] - 5, v.camera.position[1] - 5, v.camera.position[2] - 5)).toBeCloseTo(1, 9);
  });
  it('UT-7288 d. 真上近くは今の yaw の逆の向き', () => {
    const v = hideViewpoint(B, { position: [1.005, 1, 9], yaw: 90, pitch: -89, fov: 60 }, 2);
    const d = Math.sqrt(3) / Math.sin(Math.PI / 6);
    close(v.camera.position, [1, 1 - d * c45, 1 + d * c45]);
    expect(v.camera.yaw).toBeCloseTo(90, 9);
  });
  it('UT-7288 e. 平行投影のカメラでも orthoMpp を持たせない', () => {
    const v = hideViewpoint(B, { ...cam, orthoMpp: 0.2 }, 2);
    expect(v.camera).not.toHaveProperty('orthoMpp');
    close(v.camera.position, hideViewpoint(B, cam, 2).camera.position);
  });
});

// ---- 形の表と判定・視点の箱(詳細設計 §62.25.4。hide-volume-7.yml の UT-8638〜UT-8640) ----

const LOCAL_A: readonly (readonly [number, number])[] = [
  [0, 0],
  [2, 0],
  [2, 1],
  [0, 1],
];
const A: HideShape = { origin: [1000.5, 2000.25, 50.75], orientationDeg: [0, 0, 90], vertices: LOCAL_A, bottom: 0, top: 3 };
const B: HideShape = { origin: [10, 20, 5], orientationDeg: [90, 0, 0], vertices: LOCAL_A, bottom: 0, top: 3 };
const A0: HideShape = { ...A, orientationDeg: [0, 0, 0] };

describe('UT-8638 HIDE_TABLE_WIDTH・packHideTable の写像の列・hideOrigin は写した頂点の最小を切り下げる', () => {
  it('a〜d', () => {
    expect(HIDE_TABLE_WIDTH).toBe(69);
    expect(hideOrigin([A])).toEqual([999, 2000, 50]);
    expect(hideOrigin([B])).toEqual([10, 17, 5]);
    const t = packHideTable([A], [999, 2000, 50]);
    const px = (col: number) => Array.from(t.slice(col * 4, col * 4 + 4));
    expect([px(0), px(1), px(2), px(3)]).toEqual([
      [0, 0, 0, 0],
      [2, 0, 0, 0],
      [2, 1, 0, 0],
      [0, 1, 0, 0],
    ]);
    expect(px(64)).toEqual([0, 0, 2, 1]);
    expect(px(65)).toEqual([0, 3, 4, 0]);
    const close = (got: number[], want: number[]): void => got.forEach((v, i) => expect(Math.abs(v - want[i]!)).toBeLessThanOrEqual(1e-6));
    close(px(66), [0, 1, 0, 1.5]);
    close(px(67), [-1, 0, 0, 0.25]);
    close(px(68), [0, 0, 1, 0.75]);
    expect(hideOrigin([A0])).toEqual([1000, 2000, 50]);
  });
});

describe('UT-8639 shapeContains は局所へ戻して傾けた形の内外を決め、遠い基準の点でも 1e-4 m を分け、svHidden は写像の 3 列で差を戻してから判定する', () => {
  it('a. 傾けた形', () => {
    const pts: Vec3[] = [
      [11, 18.5, 5.5],
      [11, 18.5, 6.5],
      [11, 16.5, 5.5],
      [11, 20.5, 5.5],
      [10.5, 18.5, 5.5],
    ];
    expect(pts.map((p) => shapeContains(B, p))).toEqual([true, false, false, false, true]);
  });
  it('b. 遠い基準の点', () => {
    const far: HideShape = { origin: [123456.7, 765432.1, 80], orientationDeg: [0, 0, 30], vertices: [[0, 0], [2, 0], [2, 2], [0, 2]], bottom: 0, top: 1 };
    const site = (q: Vec3): Vec3 => {
      const c = Math.cos(Math.PI / 6);
      const sn = Math.sin(Math.PI / 6);
      return [123456.7 + c * q[0] - sn * q[1], 765432.1 + sn * q[0] + c * q[1], 80 + q[2]];
    };
    expect(shapeContains(far, site([1, 1.9999, 0.5]))).toBe(true);
    expect(shapeContains(far, site([1, 2.0001, 0.5]))).toBe(false);
  });
  it('c. 頂点シェーダの原文', () => {
    const src = CLOUD_VERTEX_SHADER;
    const body = /bool svInside\(vec3 p, int i\) \{[\s\S]*?\n\}/.exec(src)![0];
    const order = ['svHideTexel(66, i)', 'svHideTexel(67, i)', 'svHideTexel(68, i)', 'vec3 d = p - vec3(m0.w, m1.w, m2.w);', 'dot(m0.xyz, d), dot(m1.xyz, d), dot(m2.xyz, d)', 'q.z < h.x || q.z > h.y', 'q.x < b.x || q.y < b.y', 'inside = !inside'];
    const at = order.map((t) => body.indexOf(t));
    expect(at.every((i) => i >= 0)).toBe(true);
    expect([...at].sort((x, y) => x - y)).toEqual(at);
    expect(body).not.toMatch(/dot\(m\d\.xyz, p\)/);
  });
});

describe('UT-8640 hiddenByShapes は列ごとに前処理を控え、isPointHiddenFixed は傾けた立体に効き、hideVolumeBox は写した頂点を包む', () => {
  it('a. 2 点目以降で三角関数を求めない', () => {
    const list = [B];
    const sin = vi.spyOn(Math, 'sin');
    const cos = vi.spyOn(Math, 'cos');
    hiddenByShapes(list, [11, 18.5, 5.5]);
    const n = sin.mock.calls.length + cos.mock.calls.length;
    for (let i = 0; i < 999; i++) hiddenByShapes(list, [11, 18 + i / 1000, 5.5]);
    expect(sin.mock.calls.length + cos.mock.calls.length).toBe(n);
    sin.mockRestore();
    cos.mockRestore();
  });
  it('b. 別の列では求め直す', () => {
    const B0: HideShape = { ...B, orientationDeg: [0, 0, 0] };
    expect(hiddenByShapes([B], [11, 20.5, 5.5])).toBe(false);
    expect(hiddenByShapes([B0], [11, 20.5, 5.5])).toBe(true);
  });
  it('c. isPointHiddenFixed', () => {
    expect(isPointHiddenFixed([11, 18.5, 5.5], [B])).toBe(true);
  });
  it('d. hideVolumeBox', () => {
    const close = (got: readonly number[], want: readonly number[]): void => got.forEach((v, i) => expect(Math.abs(v - want[i]!)).toBeLessThanOrEqual(1e-9));
    const b = hideVolumeBox(B);
    close(b.min, [10, 17, 5]);
    close(b.max, [12, 20, 6]);
    const a = hideVolumeBox(A0);
    close(a.min, [1000.5, 2000.25, 50.75]);
    close(a.max, [1002.5, 2001.25, 53.75]);
  });
});
