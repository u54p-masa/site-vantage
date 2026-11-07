// draw-model.ts(詳細設計 §69.3・§69.8)と ModelLoader の svdraw、draw-layer.ts の材質(§69.6)。WebGL の無い Node で three のオブジェクトだけを作る。
import { GreaterDepth, Group, LessEqualDepth, LineBasicMaterial, LineDashedMaterial, LineSegments, Mesh, MeshBasicMaterial, ObjectLoader, PerspectiveCamera, Scene } from 'three';
import { describe, expect, it, vi } from 'vitest';
import { ACCEPTED_MODEL_EXTENSIONS, modelExtensionOf } from '../../../../src/renderer/view/model3d/file-types.ts';
import { horizontalFrame, verticalFrame, type Point2 } from '../../../../src/renderer/view/model3d/draw-geometry.ts';
import { DRAW_ACCENT, DrawLayer } from '../../../../src/renderer/view/model3d/draw-layer.ts';
import {
  DRAW_EDGE_COLOR,
  DRAW_EXTENSION,
  DRAW_FACE_COLOR,
  DRAW_FILE_NAME,
  DrawModelFormatError,
  buildDrawObject,
  drawPlacement,
  drawTitleParams,
  isDrawModelFile,
  parseDrawSpec,
  readDrawModel,
  serializeDrawModel,
  type DrawSpec,
} from '../../../../src/renderer/view/model3d/draw-model.ts';
import { ModelLoader, type ModelLoaderDeps } from '../../../../src/renderer/view/model3d/model-loader.ts';
import { isModelLoadAborted } from '../../../../src/renderer/view/model3d/occt-loader.ts';
import { Model3dLayer } from '../../../../src/renderer/view/model3d/model3d-layer.ts';

const SQUARE: Point2[] = [[-1, -0.5], [1, -0.5], [1, 0.5], [-1, 0.5]];
const SPEC: DrawSpec = { shape: 'polygon', orientation: 'horizontal', points: SQUARE, height: 1.5 };
const raw = (over: Record<string, unknown> = {}): Record<string, unknown> => ({ format: 'sv-draw', version: 1, shape: 'polygon', orientation: 'horizontal', points: [[0, 0], [1, 0], [0, 1]], height: 1, ...over });

describe('UT-7610 形の値の検証: 印・版・形・向き・3〜64 個の有限の頂点・矩形は 4 個・高さの範囲', () => {
  it('受ける', () => {
    expect(parseDrawSpec(raw())).toEqual({ shape: 'polygon', orientation: 'horizontal', points: [[0, 0], [1, 0], [0, 1]], height: 1 });
    expect(parseDrawSpec(raw({ shape: 'rect', orientation: 'vertical', points: [[0, 0], [1, 0], [1, 1], [0, 1]] }))?.shape).toBe('rect');
    expect(parseDrawSpec(raw({ points: Array.from({ length: 64 }, (_, i) => [Math.cos(i), Math.sin(i)]) }))).not.toBeNull();
  });
  it('拒む', () => {
    for (const bad of [
      null,
      [],
      raw({ format: 'x' }),
      raw({ version: 2 }),
      raw({ shape: 'line' }),
      raw({ orientation: 'free' }),
      raw({ height: 0 }),
      raw({ height: 101 }),
      raw({ height: '1' }),
      raw({ points: [[0, 0], [1, 0]] }),
      raw({ points: Array.from({ length: 65 }, () => [0, 0]) }),
      raw({ points: [[0, 0], [1, 0], [0, Number.NaN]] }),
      raw({ points: [[0, 0], [1, 0], [0]] }),
      raw({ shape: 'rect' }),
    ])
      expect(parseDrawSpec(bad), JSON.stringify(bad)).toBeNull();
  });
});

describe('UT-7611 ファイルは three の toJSON の JSON で userData.svDraw に形の値を持ち、往復で同じ値に戻り、ObjectLoader でも読める(mmview2 draw.json と同じ形)', () => {
  it('往復と互換', () => {
    const bytes = serializeDrawModel(SPEC);
    expect(readDrawModel(bytes)).toEqual(SPEC);
    const json = JSON.parse(new TextDecoder().decode(bytes)) as { metadata: { type: string }; object: { userData: { svDraw: unknown } } };
    expect(json.metadata.type).toBe('Object');
    expect(json.object.userData.svDraw).toMatchObject({ format: 'sv-draw', version: 1 });
    const loaded = new ObjectLoader().parse(json);
    const meshes: Mesh[] = [];
    const lines: LineSegments[] = [];
    loaded.traverse((o) => {
      if (o instanceof Mesh) meshes.push(o);
      if (o instanceof LineSegments) lines.push(o);
    });
    expect(meshes).toHaveLength(1);
    expect(lines).toHaveLength(1);
  });
  it('JSON でない・userData.svDraw が無い・形が違えば null', () => {
    const enc = (v: string): Uint8Array => new TextEncoder().encode(v);
    expect(readDrawModel(enc('not json'))).toBeNull();
    expect(readDrawModel(enc('{"object":{}}'))).toBeNull();
    expect(readDrawModel(enc('{"object":{"userData":{"svDraw":{"format":"sv-draw"}}}}'))).toBeNull();
    expect(readDrawModel(enc('[]'))).toBeNull();
  });
  it('名前と拡張子(大文字小文字を問わない)', () => {
    expect(DRAW_FILE_NAME).toBe('draw.svdraw');
    expect(isDrawModelFile('DRAW.SVDRAW')).toBe(true);
    expect(isDrawModelFile('draw.json')).toBe(false);
  });
});

describe('UT-7612 保存したモデルの見た目は押し出しの面(黄・0.5・両面)と、底面・上面・縦の辺の 3n 本の線(青)', () => {
  it('組み立て', () => {
    const root = buildDrawObject(SPEC);
    expect(root.name).toBe('sv-draw');
    const mesh = root.children.find((c): c is Mesh => c instanceof Mesh)!;
    const lines = root.children.find((c): c is LineSegments => c instanceof LineSegments)!;
    const m = mesh.material as MeshBasicMaterial;
    expect(m.color.getHex()).toBe(DRAW_FACE_COLOR);
    expect(m.opacity).toBe(0.5);
    expect(m.side).toBe(2);
    expect((lines.material as LineBasicMaterial).color.getHex()).toBe(DRAW_EDGE_COLOR);
    expect(lines.geometry.getAttribute('position').count).toBe(SQUARE.length * 3 * 2);
    mesh.geometry.computeBoundingBox();
    const box = mesh.geometry.boundingBox!;
    expect(box.min.toArray()).toEqual([-1, -0.5, 0]);
    expect(box.max.toArray()).toEqual([1, 0.5, 1.5]);
    // 時計回りの頂点の列でも同じ面を作る(反時計回りに直してから押し出す)。
    const cw = buildDrawObject({ ...SPEC, points: [...SQUARE].reverse() });
    expect((cw.children[0] as Mesh).geometry.getAttribute('position').count).toBe(mesh.geometry.getAttribute('position').count);
  });
});

describe('UT-7613 保存の値は形の範囲の中心を位置にし、向きは面の向き、局所の値は中心からの差をスケールで割って 0.001 m に丸める', () => {
  it('水平', () => {
    const f = horizontalFrame([10, 20, 1]);
    const p = drawPlacement(f, [[0, 0], [2, 0], [2, 1], [0, 1]], 1.2345, 'polygon', 'horizontal');
    expect(p.position).toEqual({ x: 11, y: 20.5, z: 1 });
    expect(p.quaternion).toEqual({ x: 0, y: 0, z: 0, w: 1 });
    expect(p.spec).toEqual({ shape: 'polygon', orientation: 'horizontal', points: [[-1, -0.5], [1, -0.5], [1, 0.5], [-1, 0.5]], height: 1.235 });
  });
  it('垂直・スケールあり', () => {
    const f = verticalFrame([0, 0, 0], [1, 0, 0], [5, 0, 0], [-1, 0, 0]);
    const p = drawPlacement(f, [[0, 0], [4, 0], [4, 2], [0, 2]], 0.4, 'rect', 'vertical', { x: 2, y: 2, z: 0.5 });
    expect(p.position.x).toBeCloseTo(0);
    expect(p.position.z).toBeCloseTo(1);
    expect(p.position.y).toBeCloseTo(f.u[1] * 2);
    expect(p.spec.points).toEqual([[-1, -0.5], [1, -0.5], [1, 0.5], [-1, 0.5]]);
    expect(p.spec.height).toBe(0.8);
    expect(Math.hypot(p.quaternion.x, p.quaternion.y, p.quaternion.z, p.quaternion.w)).toBeCloseTo(1);
  });
  it('題とメモの値(小数 3 桁)', () => {
    expect(drawTitleParams(SPEC)).toEqual({ area: '2.000', perimeter: '6.000', height: '1.500', width: '2.000', depth: '1.000' });
  });
});

describe('UT-7614 ModelLoader は svdraw を 13 の表の外で先に読み、読めなければ DrawModelFormatError、取り消しは中止の例外', () => {
  const deps = (): ModelLoaderDeps => ({ ifc: { load: vi.fn() }, occt: { convert: vi.fn() }, urdf: { load: vi.fn() } });
  it('読む', async () => {
    const d = deps();
    const loaded = await new ModelLoader(d).load('.SVDRAW', serializeDrawModel(SPEC).slice().buffer, new AbortController().signal);
    expect(loaded.root).toBeInstanceOf(Group);
    expect(loaded.root.name).toBe('sv-draw');
    expect(loaded.occtResult).toBeNull();
    expect(loaded.convert).toBeNull();
    expect(d.ifc.load).not.toHaveBeenCalled();
    expect(d.occt.convert).not.toHaveBeenCalled();
  });
  it('壊れた中身・取り消し', async () => {
    const loader = new ModelLoader(deps());
    await expect(loader.load(DRAW_EXTENSION, new TextEncoder().encode('{}').buffer, new AbortController().signal)).rejects.toBeInstanceOf(DrawModelFormatError);
    const abort = new AbortController();
    abort.abort();
    const err = await loader.load(DRAW_EXTENSION, serializeDrawModel(SPEC).slice().buffer, abort.signal).catch((e: unknown) => e);
    expect(isModelLoadAborted(err)).toBe(true);
  });
  it('ファイルの選択で受ける 13 の拡張子には入れない', () => {
    expect((ACCEPTED_MODEL_EXTENSIONS as readonly string[]).includes(DRAW_EXTENSION)).toBe(false);
    expect(modelExtensionOf(DRAW_EXTENSION)).toBeNull();
  });
});

describe('UT-7615 描いている間の層: 面は LessEqualDepth で塗り、線は手前を LessEqualDepth の実線・裏を GreaterDepth の点線で 2 回描き、取っ手は深度で隠さない', () => {
  it('材質', () => {
    const scene = new Scene();
    const camera = new PerspectiveCamera();
    const layer = new DrawLayer(scene, () => camera);
    expect(scene.children).toContain(layer.group);
    const f = horizontalFrame([0, 0, 0]);
    layer.update({
      frame: f,
      closed: true,
      points: SQUARE,
      height: 1,
      figure: { solid: [], dashed: [], closable: null, invalid: false },
      handles: [{ kind: 'vertex', index: 0, at: [-1, -0.5, 0], x: 10, y: 10, depth: 5 }],
      hover: null,
      placed: [],
      selected: null,
      metersPerPx: () => 0.01,
      depthOf: () => 5,
    });
    const mats = layer.materials();
    const face = mats.find((m) => m instanceof MeshBasicMaterial && m.depthTest && m.depthFunc === LessEqualDepth) as MeshBasicMaterial;
    expect(face.opacity).toBe(0.3);
    expect(face.color.getHexString()).toBe(DRAW_ACCENT.slice(1));
    expect(mats.some((m) => m instanceof LineBasicMaterial && !(m instanceof LineDashedMaterial) && m.depthFunc === LessEqualDepth)).toBe(true);
    expect(mats.some((m) => m instanceof LineDashedMaterial && m.depthFunc === GreaterDepth)).toBe(true);
    expect(mats.some((m) => m instanceof MeshBasicMaterial && !m.depthTest)).toBe(true);
    expect(layer.group.visible).toBe(true);
    layer.update(null);
    expect(layer.group.visible).toBe(false);
    expect(layer.materials()).toEqual([]);
    layer.dispose();
    expect(scene.children).not.toContain(layer.group);
  });
  it('下書きの破線は受け付けない位置で赤', () => {
    const layer = new DrawLayer(new Scene(), () => new PerspectiveCamera());
    layer.update({
      frame: horizontalFrame([0, 0, 0]),
      closed: false,
      points: [[0, 0]],
      height: 1,
      figure: { solid: [], dashed: [[[0, 0], [1, 1]]], closable: null, invalid: true },
      handles: [],
      hover: null,
      placed: [[0, 0]],
      selected: null,
      metersPerPx: () => 0.01,
      depthOf: () => 5,
    });
    const dashed = layer.materials().find((m): m is LineDashedMaterial => m instanceof LineDashedMaterial)!;
    expect(dashed.color.getHexString()).toBe('ff4040');
    expect(dashed.depthTest).toBe(false);
  });
});

describe('UT-7616 描画の編集の間は Model3dLayer.setDrawHidden でそのモデルを 3D 表示の上だけ隠し(干渉チェックの隠しと重なっても別に解く)、足し直したモデルにも当てる', () => {
  it('隠しと戻し', () => {
    const scene = new Scene();
    const requestRender = vi.fn();
    const layer = new Model3dLayer({ scene, beforeEachRender: () => () => undefined, requestRender });
    const pose = { position: [0, 0, 0], quaternion: [0, 0, 0, 1], scale: [1, 1, 1] } as const;
    const none = { leftToRight: false, upCorrection: 'none', originCorrection: 'none' } as const;
    const a = layer.add('a', buildDrawObject(SPEC), none, pose);
    layer.add('b', buildDrawObject(SPEC), none, pose);
    layer.setDrawHidden('a');
    expect(layer.drawHidden()).toBe('a');
    expect(a.outer.visible).toBe(false);
    expect(layer.get('b')!.outer.visible).toBe(true);
    layer.setCheckHidden('a');
    layer.setDrawHidden(null);
    expect(layer.get('a')!.outer.visible).toBe(false);
    layer.setCheckHidden(null);
    expect(layer.get('a')!.outer.visible).toBe(true);
    layer.setDrawHidden('a');
    const again = layer.add('a', buildDrawObject(SPEC), none, pose);
    expect(again.outer.visible).toBe(false);
    expect(requestRender).toHaveBeenCalled();
    layer.dispose();
  });
});
