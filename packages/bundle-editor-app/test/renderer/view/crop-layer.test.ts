// renderer/view/crop-layer.ts(詳細設計 §4.34。test-unit/app-cloud-crop.yml の UT-829・UT-1050〜UT-1053)。three の群と材質は WebGL なしで作れる。
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { Color, Line, LineBasicMaterial, LineSegments, Mesh, MeshBasicMaterial, Quaternion, Scene, type Object3D } from 'three';
import { describe, expect, it } from 'vitest';
import { CROP_AXIS_COLORS, CROP_COLOR, CROP_HOVER_COLOR, cropHandleColor, cropHandles, type CropBox, type CropHandle, type PlacedCropHandle } from '../../../src/renderer/view/crop-box.ts';
import { CropLayer } from '../../../src/renderer/view/crop-layer.ts';

const BOX: CropBox = { center: [0, 0, 0], size: [4, 2, 6], rotation: [1, 0, 0, 0] };
/** Rz(90°): 箱の x 軸がサイトの +y、y 軸がサイトの −x を向く。 */
const ROTATED: CropBox = { center: [0, 0, 0], size: [4, 2, 6], rotation: [Math.SQRT1_2, 0, 0, Math.SQRT1_2] };
const colorOf = (m: MeshBasicMaterial | LineBasicMaterial): string => `#${m.color.getHexString()}`;
const hex = (c: string): string => `#${new Color(c).getHexString()}`;
// 試験が手で持つ値(crop-box.ts の定数を通さない)。
const RED = '#ff4d4d';
const GREEN = '#4dd64d';
const BLUE = '#4d8bff';
const YELLOW = '#f2c94c';

function layer(hover: CropHandle | null, box: CropBox = BOX) {
  const scene = new Scene();
  const l = new CropLayer(scene);
  const handles = cropHandles(box, [10, 10, 10], 0.7);
  l.update({ box, handles, hover, metersPerPx: () => 0.01, facing: new Quaternion() });
  return { l, scene, handles };
}

const keyOf = (h: CropHandle): string => (h.kind === 'face' ? `face:${h.axis}:${h.sign}` : `${h.kind}:${h.axis}`);
// 線の頂点は Float32 に丸まるので 1e-5 m まで同じとみなす。
const near = (a: readonly number[], b: readonly number[]): boolean => a.length === b.length && a.every((v, i) => Math.abs(v - b[i]!) < 1e-5);

/** 群の子をハンドルへ対応づける(面の丸は位置、線は頂点の並びで照合する。描く順には頼らない)。 */
function handleOf(o: Object3D, placed: readonly PlacedCropHandle[]): CropHandle {
  const found = placed.filter((p) => {
    if (o instanceof Mesh) return p.handle.kind === 'face' && near(o.position.toArray(), p.points[0]!);
    const pos = (o as Line).geometry.getAttribute('position');
    const pts: number[] = [];
    for (let i = 0; i < pos.count; i++) pts.push(pos.getX(i), pos.getY(i), pos.getZ(i));
    return p.handle.kind !== 'face' && near(pts, p.points.flat());
  });
  expect(found).toHaveLength(1);
  return found[0]!.handle;
}

/** 群の中身を「何 = 色」の集合にする(辺は edges)。 */
function colorTable(l: CropLayer, placed: readonly PlacedCropHandle[]): string[] {
  return l.group.children
    .map((o) => {
      const m = (o as Mesh | Line).material as MeshBasicMaterial | LineBasicMaterial;
      return `${o instanceof LineSegments ? 'edges' : keyOf(handleOf(o, placed))}=${colorOf(m)}`;
    })
    .sort();
}

const EXPECTED = [
  'edges=' + YELLOW,
  'face:0:1=' + RED, 'face:0:-1=' + RED, 'axis:0=' + RED, 'arc:0=' + RED,
  'face:1:1=' + GREEN, 'face:1:-1=' + GREEN, 'axis:1=' + GREEN, 'arc:1=' + GREEN,
  'face:2:1=' + BLUE, 'face:2:-1=' + BLUE, 'axis:2=' + BLUE, 'arc:2=' + BLUE,
].sort();

describe('UT-829 CropLayer の辺とハンドルの材質は transparent 真・depthTest 偽で、辺は CROP_COLOR、パノラマ表示の間は群ごと隠す', () => {
  it('UT-829 1. a', () => {
    const { l } = layer(null);
    const mats = l.materials() as (MeshBasicMaterial | LineBasicMaterial)[];
    // 辺 1・面の丸 6・軸の線 3・円弧 3。
    expect(mats).toHaveLength(13);
    for (const m of mats) expect([m.transparent, m.depthTest]).toEqual([true, false]);
    const edges = l.group.children.filter((o): o is LineSegments => o instanceof LineSegments);
    expect(edges).toHaveLength(1);
    expect(colorOf(edges[0]!.material as LineBasicMaterial)).toBe(hex(CROP_COLOR));
  });

  it('UT-829 2. c パノラマ表示で隠す', () => {
    const { l } = layer(null);
    const dots = l.group.children.filter((o): o is Mesh => o instanceof Mesh);
    l.setVisible(false);
    expect(l.group.visible).toBe(false);
    // 面の丸は画面で直径 14 px(1 px = 0.01 m)。
    expect(dots[0]!.scale.x).toBeCloseTo(0.14, 9);
  });

  it('UT-829 3. d crop-layer.ts と map-renderer.ts は色を crop-box.ts から import し、値を直書きしない', () => {
    for (const path of ['packages/bundle-editor-app/src/renderer/view/crop-layer.ts', 'packages/bundle-editor-app/src/renderer/map/map-renderer.ts']) {
      const src = readFileSync(join(process.cwd(), path), 'utf8');
      expect(src).toMatch(/import \{[^}]*\bCROP_COLOR\b[^}]*\} from '\.\.\/view\/crop-box\.ts'|import \{[^}]*\bCROP_COLOR\b[^}]*\} from '\.\/crop-box\.ts'/);
      expect(src.toLowerCase()).not.toContain(CROP_COLOR.toLowerCase());
    }
  });
});

describe('UT-1050 回していない箱の 6 つの面の丸・3 本の軸の線・3 本の円弧は箱の軸ごとに X 赤・Y 緑・Z 青、辺は黄で、集合が完全一致する', () => {
  it('UT-1050 1. 色の集合', () => {
    const { l, handles } = layer(null);
    expect(colorTable(l, handles)).toEqual(EXPECTED);
  });

  it('UT-1050 2. 面の丸の位置と色(サイトの x = 赤・y = 緑・z = 青)', () => {
    const { l } = layer(null);
    const dots = l.group.children.filter((o): o is Mesh => o instanceof Mesh).map((d) => `${d.position.toArray().map((v) => Math.round(v * 1e6) / 1e6 + 0).join(',')}=${colorOf(d.material as MeshBasicMaterial)}`);
    expect(dots.sort()).toEqual([`2,0,0=${RED}`, `-2,0,0=${RED}`, `0,1,0=${GREEN}`, `0,-1,0=${GREEN}`, `0,0,3=${BLUE}`, `0,0,-3=${BLUE}`].sort());
  });
});

describe('UT-1051 回した箱(Rz(90°))でも色は箱の軸に付き、赤の面の丸と軸の線は回ったサイトの ±y に、緑は ±x に出る', () => {
  it('UT-1051 1. 色の集合', () => {
    const { l, handles } = layer(null, ROTATED);
    expect(colorTable(l, handles)).toEqual(EXPECTED);
  });

  it('UT-1051 2. 面の丸と軸の線の位置と色', () => {
    const { l } = layer(null, ROTATED);
    const round = (v: number): number => Math.round(v * 1e6) / 1e6 + 0;
    const dots = l.group.children.filter((o): o is Mesh => o instanceof Mesh).map((d) => `${d.position.toArray().map(round).join(',')}=${colorOf(d.material as MeshBasicMaterial)}`);
    expect(dots.sort()).toEqual([`0,2,0=${RED}`, `0,-2,0=${RED}`, `-1,0,0=${GREEN}`, `1,0,0=${GREEN}`, `0,0,3=${BLUE}`, `0,0,-3=${BLUE}`].sort());
    // 軸の線(頂点 2 つの Line)の両端。
    const axisLines = l.group.children
      .filter((o): o is Line => o instanceof Line && !(o instanceof LineSegments) && o.geometry.getAttribute('position').count === 2)
      .map((o) => {
        const p = o.geometry.getAttribute('position');
        return `${[p.getX(0), p.getY(0), p.getZ(0)].map(round).join(',')}~${[p.getX(1), p.getY(1), p.getZ(1)].map(round).join(',')}=${colorOf(o.material as LineBasicMaterial)}`;
      });
    expect(axisLines.sort()).toEqual([`0,-2,0~0,2,0=${RED}`, `1,0,0~-1,0,0=${GREEN}`, `0,0,-3~0,0,3=${BLUE}`].sort());
  });
});

describe('UT-1052 カーソルを載せたハンドルだけが黄になり、ほかのハンドルは軸の色・辺は黄のまま', () => {
  const all: CropHandle[] = cropHandles(BOX, [10, 10, 10], 0.7).map((p) => p.handle);

  it('UT-1052 1. 12 個のハンドルを順に載せる', () => {
    expect(all).toHaveLength(12);
    for (const hover of all) {
      const { l, handles } = layer(hover);
      const expected = EXPECTED.map((e) => (e.startsWith(`${keyOf(hover)}=`) ? `${keyOf(hover)}=${YELLOW}` : e)).sort();
      expect(colorTable(l, handles)).toEqual(expected);
    }
  });

  it('UT-1052 2. 回した箱で載せた円弧だけが黄', () => {
    const hover: CropHandle = { kind: 'arc', axis: 2 };
    const { l, handles } = layer(hover, ROTATED);
    expect(colorTable(l, handles)).toEqual(EXPECTED.map((e) => (e.startsWith('arc:2=') ? `arc:2=${YELLOW}` : e)).sort());
  });
});

describe('UT-1053 色の値は crop-box.ts の 1 か所に置き、cropHandleColor は種類によらず axis の色・載せたら黄を返し、crop-layer.ts は色の値を直書きしない', () => {
  it('UT-1053 1. 定数の値', () => {
    expect(CROP_AXIS_COLORS.map(hex)).toEqual([RED, GREEN, BLUE]);
    expect(hex(CROP_COLOR)).toBe(YELLOW);
    expect(hex(CROP_HOVER_COLOR)).toBe(YELLOW);
  });

  it('UT-1053 2. cropHandleColor の表(3 種類 × 3 軸 × 載せる・載せない)', () => {
    const table: string[] = [];
    for (const axis of [0, 1, 2] as const) {
      for (const h of [{ kind: 'face', axis, sign: 1 }, { kind: 'face', axis, sign: -1 }, { kind: 'axis', axis }, { kind: 'arc', axis }] as CropHandle[]) {
        table.push(`${keyOf(h)}=${hex(cropHandleColor(h, false))}/${hex(cropHandleColor(h, true))}`);
      }
    }
    expect(table).toEqual([
      `face:0:1=${RED}/${YELLOW}`, `face:0:-1=${RED}/${YELLOW}`, `axis:0=${RED}/${YELLOW}`, `arc:0=${RED}/${YELLOW}`,
      `face:1:1=${GREEN}/${YELLOW}`, `face:1:-1=${GREEN}/${YELLOW}`, `axis:1=${GREEN}/${YELLOW}`, `arc:1=${GREEN}/${YELLOW}`,
      `face:2:1=${BLUE}/${YELLOW}`, `face:2:-1=${BLUE}/${YELLOW}`, `axis:2=${BLUE}/${YELLOW}`, `arc:2=${BLUE}/${YELLOW}`,
    ]);
  });

  it('UT-1053 3. crop-layer.ts の原文', () => {
    const src = readFileSync(join(process.cwd(), 'packages/bundle-editor-app/src/renderer/view/crop-layer.ts'), 'utf8');
    expect(src).toMatch(/import \{[^}]*\bcropHandleColor\b[^}]*\} from '\.\/crop-box\.ts'/);
    expect(src).not.toMatch(/#[0-9a-fA-F]{6}\b|0x[0-9a-fA-F]{6}\b/);
  });
});
