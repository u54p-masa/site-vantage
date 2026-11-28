// model3d-layer.ts(詳細設計 §14.6.1・§14.6.2・§14.6.4、機能設計 §13.18)。WebGL の無い Node で three のオブジェクトだけを作る。
import { describe, expect, it, vi } from 'vitest';
import { AmbientLight, BoxGeometry, DirectionalLight, Group, LineBasicMaterial, LineSegments, Mesh, MeshBasicMaterial, MeshStandardMaterial, Points, PointsMaterial, Scene, Texture, type Material } from 'three';
import { IfcLoader } from '../../../../src/renderer/view/model3d/ifc-loader.ts';
import type { ResolvedLoadCorrections } from '../../../../src/renderer/view/model3d/load-corrections.ts';
import {
  FRAME_RENDER_ORDER,
  MODEL3D_LAYER_NAME,
  Model3dLayer,
  type Model3dLayerEngine,
  type ModelPose,
  OVERLAY_RENDER_ORDER,
  SCENE_LIGHT_NAMES,
  TRANSPARENT_OPACITY,
  applyOverlayDrawOrder,
  createSceneLights,
  disposeThreeResources,
  isSceneLight,
} from '../../../../src/renderer/view/model3d/model3d-layer.ts';
import { fakeIfcApi } from './model3d-fakes.ts';

const NO_CORRECTION: ResolvedLoadCorrections = { leftToRight: false, upCorrection: 'none', originCorrection: 'none' };

function pose(x: number, y = 0, z = 0, scale = 1): ModelPose {
  return { position: [x, y, z], quaternion: [0, 0, Math.sin(Math.PI / 8), Math.cos(Math.PI / 8)], scale: [scale, scale, scale] };
}

/** 層が使うエンジンの偽(描くたびの関数を溜めて、frame() で 1 フレーム進める)。 */
function engine() {
  const scene = new Scene();
  const each = new Set<() => void>();
  const requestRender = vi.fn();
  const port: Model3dLayerEngine = {
    scene,
    beforeEachRender: (fn) => {
      each.add(fn);
      return () => each.delete(fn);
    },
    requestRender,
  };
  return { port, scene, requestRender, frame: () => each.forEach((fn) => fn()) };
}

/** 箱 1 つの中身(一辺 size、原点が中心)。 */
function boxContent(size = 2, material: Material = new MeshStandardMaterial()): Group {
  const content = new Group();
  content.add(new Mesh(new BoxGeometry(size, size, size), material));
  return content;
}

const layersIn = (scene: Scene) => scene.children.filter((c) => c.name === MODEL3D_LAYER_NAME);
const lightsIn = (scene: Scene) => scene.children.filter(isSceneLight);

describe('model3d-layer', () => {
  it('UT-1442 層は名前 sv-model3d の Group 1 つで、モデルを外側・補正・中身の 3 段で持ち、光源を層の外に 1 回置く', () => {
    const e = engine();
    const layer = new Model3dLayer(e.port);
    const a = boxContent();
    const b = boxContent();
    const ea = layer.add('a', a, { leftToRight: false, upCorrection: 'y-up', originCorrection: 'none' }, pose(10, 20, 3, 2));
    const eb = layer.add('b', b, NO_CORRECTION, pose(-5));
    layer.setSelectionBox('a', { color: '#1a73e8', opacity: 1 });
    layer.setAxes('a', true);
    e.frame();
    // 1. scene の子に sv-model3d が 1 つ
    expect(layersIn(e.scene)).toHaveLength(1);
    // 2. 外側が記録の変形、その子が補正、その子がローダの結果
    expect(ea.outer.position.toArray()).toEqual([10, 20, 3]);
    expect(ea.outer.scale.toArray()).toEqual([2, 2, 2]);
    expect(ea.outer.matrixAutoUpdate).toBe(true);
    expect(ea.outer.children).toEqual([ea.correction]);
    expect(ea.correction.children).toEqual([a]);
    expect(ea.correction.rotation.x).toBeCloseTo(Math.PI / 2);
    expect(eb.correction.children).toEqual([b]);
    expect(layer.models.children).toEqual([ea.outer, eb.outer]);
    // 3. 補助の表示は外側の子でなく別の Group にあり、行列が外側と同じ
    let helperUnderOuter = false;
    ea.outer.traverse((n) => {
      if (n instanceof LineSegments || n.name === 'sv-model3d-axes') helperUnderOuter = true;
    });
    expect(helperUnderOuter).toBe(false);
    expect(ea.helpers.parent).toBe(layer.helpers);
    expect(ea.frame.getObjectByName('sv-model3d-selection-bbox')).toBeDefined();
    expect(ea.pose.getObjectByName('sv-model3d-axes')).toBeDefined();
    expect(ea.frame.matrixWorld.elements).toEqual(ea.outer.matrixWorld.elements);
    // 座標軸はスケールを持たず、位置と姿勢だけを写す
    expect(ea.pose.matrixWorld.elements[12]).toBeCloseTo(10);
    expect(ea.pose.matrixWorld.elements[13]).toBeCloseTo(20);
    expect(Math.hypot(ea.pose.matrixWorld.elements[0]!, ea.pose.matrixWorld.elements[1]!, ea.pose.matrixWorld.elements[2]!)).toBeCloseTo(1);
    // 外側を動かすと、次のフレームで補助の表示が追う
    layer.setPose('a', pose(1, 2, 3));
    e.frame();
    expect(ea.frame.matrixWorld.elements).toEqual(ea.outer.matrixWorld.elements);
    // 4. 光源の組がシーン直下に 1 組だけ(層の外)。層をもう一度作っても 1 組・層も 1 つ
    expect(lightsIn(e.scene).map((l) => l.name)).toEqual([...SCENE_LIGHT_NAMES]);
    const again = new Model3dLayer(e.port);
    expect(layersIn(e.scene)).toEqual([again.root]);
    expect(lightsIn(e.scene)).toHaveLength(5);
    again.dispose();
    new Model3dLayer(e.port);
    expect(layersIn(e.scene)).toHaveLength(1);
    expect(lightsIn(e.scene)).toHaveLength(5);
    // 拾う口の対象は中身のメッシュだけで、どのモデルかを引ける
    expect(layer.modelIdOf(a.children[0]!)).toBeNull(); // 捨てた層
  });

  it('UT-1450 光源の組は IVION の平行光 3 本(0x555555 × 5.5)と mmview2 の 1 組(環境光 0x404040 × 0.5・平行光 0xffffff × 0.7)の 5 つ', () => {
    const lights = createSceneLights();
    expect(lights).toHaveLength(5);
    const dirs: [number, number, number][] = [
      [1, 0, 0.5],
      [-0.7, 0.7, 0.5],
      [-0.7, -0.7, -0.5],
    ];
    dirs.forEach((d, i) => {
      const l = lights[i] as DirectionalLight;
      expect(l).toBeInstanceOf(DirectionalLight);
      expect(l.color.getHex()).toBe(0x555555);
      expect(l.intensity).toBe(5.5);
      const n = Math.hypot(...d);
      l.position.toArray().forEach((v, k) => expect(v).toBeCloseTo(d[k]! / n, 12));
      expect(l.target.position.toArray()).toEqual([0, 0, 0]);
    });
    const ambient = lights[3];
    expect(ambient).toBeInstanceOf(AmbientLight);
    expect(ambient.color.getHex()).toBe(0x404040);
    expect(ambient.intensity).toBe(0.5);
    const directional = lights[4];
    expect(directional).toBeInstanceOf(DirectionalLight);
    expect(directional.color.getHex()).toBe(0xffffff);
    expect(directional.intensity).toBe(0.7);
    expect(directional.position.toArray()).toEqual([100, 100, 100]);
    expect(directional.target.position.toArray()).toEqual([0, 0, 0]);
    // 名前は SCENE_LIGHT_NAMES の順で重ならず、isSceneLight で見分けられる
    expect(lights.map((l) => l.name)).toEqual([...SCENE_LIGHT_NAMES]);
    expect(new Set(SCENE_LIGHT_NAMES).size).toBe(5);
    for (const l of lights) expect(isSceneLight(l)).toBe(true);
    expect(isSceneLight(new Group())).toBe(false);
  });

  it('UT-1443 描く順の材質の設定', () => {
    const e = engine();
    const layer = new Model3dLayer(e.port);
    const opaque = new MeshStandardMaterial();
    const translucent = new MeshStandardMaterial();
    layer.add('o', boxContent(1, opaque), NO_CORRECTION, pose(0));
    const et = layer.add('t', boxContent(1, translucent), NO_CORRECTION, pose(3));
    layer.setEdges('o', true);
    layer.setTransparent('t', true);
    layer.setBoundingBox('o', true);
    layer.setSelectionBox('t', { color: '#ff0000', opacity: 0.5 });
    layer.setAxes('o', true);
    e.frame();
    // 1. 不透明とエッジは depthWrite・depthTest 真
    expect([opaque.depthWrite, opaque.depthTest, opaque.transparent]).toEqual([true, true, false]);
    const edges = layer.get('o')!.helpers.children.filter((c): c is LineSegments => c instanceof LineSegments);
    expect(edges).toHaveLength(1);
    const edgeMaterial = edges[0]!.material as LineBasicMaterial;
    expect([edgeMaterial.depthWrite, edgeMaterial.depthTest, edgeMaterial.transparent]).toEqual([true, true, false]);
    // 2. 透過は transparent 真・depthWrite 偽(OFF で戻る)
    expect([translucent.transparent, translucent.depthWrite, translucent.opacity]).toEqual([true, false, TRANSPARENT_OPACITY]);
    // 3. 枠とバウンディングボックスは transparent 真・depthTest 真・depthWrite 偽・renderOrder 900(後ろの辺は不透明のモデルに隠れる)
    const frames = [layer.get('o')!.frame.getObjectByName('sv-model3d-bbox')!, et.frame.getObjectByName('sv-model3d-selection-bbox')!];
    for (const f of frames) {
      const m = (f as LineSegments).material as LineBasicMaterial;
      expect([m.transparent, m.depthTest, m.depthWrite, f.renderOrder]).toEqual([true, true, false, FRAME_RENDER_ORDER]);
    }
    expect(((frames[0] as LineSegments).material as LineBasicMaterial).opacity).toBe(1);
    expect(((frames[1] as LineSegments).material as LineBasicMaterial).opacity).toBe(0.5);
    // 4. ギズモ・基準面・座標軸は transparent 真・depthTest 偽で renderOrder 1000(ギズモ・基準面は同じ関数で設定する)
    const axes = layer.get('o')!.pose.getObjectByName('sv-model3d-axes')!;
    const gizmo = new Group();
    gizmo.add(new Mesh(new BoxGeometry(), new MeshBasicMaterial()));
    applyOverlayDrawOrder(gizmo, OVERLAY_RENDER_ORDER);
    for (const root of [axes, gizmo]) {
      let count = 0;
      root.traverse((n) => {
        expect(n.renderOrder).toBe(OVERLAY_RENDER_ORDER);
        if ((n as Mesh).isMesh) {
          const m = (n as Mesh).material as Material;
          expect([m.transparent, m.depthTest]).toEqual([true, false]);
          count++;
        }
      });
      expect(count).toBeGreaterThan(0);
    }
    layer.setTransparent('t', false);
    expect([translucent.transparent, translucent.depthWrite, translucent.opacity]).toEqual([false, true, 1]);
  });

  it('UT-1444 解放はジオメトリ・材質・テクスチャと補助の表示を捨て、IFC のモデルを閉じ直さない', async () => {
    const e = engine();
    const layer = new Model3dLayer(e.port);
    // テクスチャ付きのメッシュ 2 つのモデル(材質とジオメトリは別々)
    const content = new Group();
    const parts = [0, 1].map(() => {
      const texture = new Texture();
      const material = new MeshStandardMaterial({ map: texture });
      const geometry = new BoxGeometry();
      content.add(new Mesh(geometry, material));
      return { texture: vi.spyOn(texture, 'dispose'), material: vi.spyOn(material, 'dispose'), geometry: vi.spyOn(geometry, 'dispose') };
    });
    const textured = layer.add('tex', content, NO_CORRECTION, pose(0));
    layer.setSelectionBox('tex', { color: '#1a73e8', opacity: 1 });
    layer.setEdges('tex', true);
    const helperDisposals: ReturnType<typeof vi.spyOn>[] = [];
    textured.helpers.traverse((n) => {
      const g = (n as Mesh).geometry;
      if (g) helperDisposals.push(vi.spyOn(g, 'dispose'));
    });
    expect(helperDisposals.length).toBe(3); // 選択の枠と、メッシュ 2 つのエッジ
    // IFC のモデル
    const api = fakeIfcApi();
    const ifcRoot = await new IfcLoader(api).load(new Uint8Array(1), new AbortController().signal);
    layer.add('ifc', ifcRoot, NO_CORRECTION, pose(5));

    layer.remove('tex');
    for (const p of parts) {
      expect(p.texture).toHaveBeenCalledTimes(1);
      expect(p.material).toHaveBeenCalledTimes(1);
      expect(p.geometry).toHaveBeenCalledTimes(1);
    }
    for (const d of helperDisposals) expect(d).toHaveBeenCalledTimes(1);
    expect(textured.helpers.parent).toBeNull();
    expect(textured.outer.parent).toBeNull();
    // IFC は読み込みの直後に閉じてある。外すのはジオメトリ・材質の解放だけで、CloseModel を重ねて呼ばない
    expect(api.CloseModel).toHaveBeenCalledTimes(1);
    const ifcGeometries: ReturnType<typeof vi.spyOn>[] = [];
    ifcRoot.traverse((n) => {
      const g = (n as Mesh).geometry;
      if (g) ifcGeometries.push(vi.spyOn(g, 'dispose'));
    });
    expect(ifcGeometries.length).toBeGreaterThan(0);
    layer.remove('ifc');
    for (const d of ifcGeometries) expect(d).toHaveBeenCalledTimes(1);
    expect(api.CloseModel).toHaveBeenCalledTimes(1);
    expect(layer.ids()).toEqual([]);
    // 層を捨てると scene に sv-model3d が無い(光源は 3D 表示のものなので残る)
    layer.add('x', boxContent(), NO_CORRECTION, pose(0));
    layer.dispose();
    expect(layersIn(e.scene)).toHaveLength(0);
    expect(lightsIn(e.scene)).toHaveLength(5);
    expect(layer.ids()).toEqual([]);
    // 同じ実体は 1 回だけ数える
    const shared = new BoxGeometry();
    const sharedMaterial = new MeshBasicMaterial();
    const g = new Group();
    g.add(new Mesh(shared, sharedMaterial), new Mesh(shared, [sharedMaterial]));
    expect(disposeThreeResources(g)).toEqual({ geometries: 1, materials: 1, textures: 0 });
    expect(disposeThreeResources(null)).toEqual({ geometries: 0, materials: 0, textures: 0 });
  });

  it('UT-1445 遠平面に使う箱は表示中のモデルの世界の箱の和で、切り替え・確定・読み込みで求め直す', () => {
    const e = engine();
    const layer = new Model3dLayer(e.port);
    const changed = vi.fn();
    layer.onBoundsChanged(changed);
    // サイトの箱(0..10)の外にあるモデル M(中心 100, 0, 0、一辺 2)
    layer.add('M', boxContent(2), NO_CORRECTION, { position: [100, 0, 0], quaternion: [0, 0, 0, 1], scale: [1, 1, 1] });
    expect(changed).toHaveBeenCalledTimes(1);
    expect(layer.bounds()).toEqual({ min: [99, -1, -1], max: [101, 1, 1] });
    // 表示の切り替え: 1 回ずつ
    layer.setVisible('M', false);
    expect(changed).toHaveBeenCalledTimes(2);
    expect(layer.bounds()).toBeNull();
    layer.setVisible('M', false);
    expect(changed).toHaveBeenCalledTimes(2);
    layer.setVisible('M', true);
    expect(changed).toHaveBeenCalledTimes(3);
    // 変形の確定: 動かす途中では求め直さず、確定で 1 回
    layer.setPose('M', { position: [200, 0, 0], quaternion: [0, 0, 0, 1], scale: [2, 2, 2] });
    expect(changed).toHaveBeenCalledTimes(3);
    layer.commitTransform('M');
    expect(changed).toHaveBeenCalledTimes(4);
    expect(layer.bounds()).toEqual({ min: [198, -2, -2], max: [202, 2, 2] });
    // 非表示のモデル N の読み込みの完了: 1 回。N の箱は和に入らない
    layer.add('N', boxContent(2), NO_CORRECTION, { position: [-500, 0, 0], quaternion: [0, 0, 0, 1], scale: [1, 1, 1] }, { visible: false });
    expect(changed).toHaveBeenCalledTimes(5);
    expect(layer.bounds()).toEqual({ min: [198, -2, -2], max: [202, 2, 2] });
    expect(layer.worldBox('N')!.min.x).toBe(-501);
    // 拾う口の対象は表示中のモデルの中身のメッシュだけ
    const targets = layer.pickTargets();
    expect(targets.map((t) => t.id)).toEqual(['M']);
    expect(targets[0]!.meshes).toHaveLength(1);
    expect(layer.modelIdOf(targets[0]!.meshes[0]!)).toBe('M');
    expect(layer.meshesOf('N')).toHaveLength(1);
    // 外すときも求め直す
    layer.remove('M');
    expect(changed).toHaveBeenCalledTimes(6);
    expect(layer.bounds()).toBeNull();
  });
});

describe('UT-7043 setPhysicsTint は hit を赤・outside を灰色の半透明の上掛けにして材質を書き換えず、null・clear・remove で外し、edge では出さない(詳細設計 §65.13)', () => {
  const tintIn = (layer: Model3dLayer, id: string): Mesh[] => {
    const out: Mesh[] = [];
    layer.get(id)?.helpers.traverse((o) => {
      if (o.name === 'sv-model3d-physics-tint') out.push(o as Mesh);
    });
    return out;
  };
  const setup = () => {
    const e = engine();
    const layer = new Model3dLayer(e.port);
    const material = new MeshStandardMaterial({ color: 0x3366cc });
    const content = boxContent(2, material);
    layer.add('m', content, NO_CORRECTION, pose(0));
    return { e, layer, material, mesh: content.children[0] as Mesh };
  };
  it('a. hit は同じジオメトリの上掛けで #ff0000・0.35・transparent・depthWrite 偽・polygonOffset、材質はそのまま、拾わない', () => {
    const { e, layer, material, mesh } = setup();
    layer.setPhysicsTint('m', 'hit');
    e.frame();
    const [over] = tintIn(layer, 'm');
    expect(over).toBeDefined();
    expect(over!.geometry).toBe(mesh.geometry);
    const m = over!.material as MeshBasicMaterial;
    expect(m.color.getHex()).toBe(0xff0000);
    expect(m).toMatchObject({ opacity: 0.35, transparent: true, depthWrite: false, polygonOffset: true });
    expect(material.color.getHex()).toBe(0x3366cc);
    expect(layer.pickTargets().flatMap((t) => t.meshes)).not.toContain(over);
    expect(over!.matrix.equals(mesh.matrixWorld)).toBe(true);
  });
  it('b. outside は #e0e0e0・0.35(色は値のまま持つ)', () => {
    const { layer } = setup();
    layer.setPhysicsTint('m', 'outside');
    const m = tintIn(layer, 'm')[0]!.material as MeshBasicMaterial;
    expect([m.color.r, m.color.g, m.color.b].map((v) => Math.round(v * 255))).toEqual([0xe0, 0xe0, 0xe0]);
    expect(m.opacity).toBe(0.35);
  });
  it('c. edge では上掛けを出さない(呼び手が null を渡す)', () => {
    const { layer } = setup();
    layer.setPhysicsTint('m', null);
    expect(tintIn(layer, 'm')).toEqual([]);
    expect(layer.physicsTint('m')).toBeNull();
  });
  it('d. 透過を入れて hit、null で透過の不透明度を保ったまま外れる', () => {
    const { layer, material } = setup();
    layer.setTransparent('m', true);
    layer.setPhysicsTint('m', 'hit');
    layer.setPhysicsTint('m', null);
    expect(tintIn(layer, 'm')).toEqual([]);
    expect(material.opacity).toBe(TRANSPARENT_OPACITY);
  });
  it('e. clear・remove で外れる', () => {
    const a = setup();
    a.layer.setPhysicsTint('m', 'hit');
    a.layer.clear();
    expect(a.layer.physicsTint('m')).toBeNull();
    const b = setup();
    b.layer.setPhysicsTint('m', 'hit');
    const over = tintIn(b.layer, 'm')[0]!;
    b.layer.remove('m');
    expect(over.parent).toBeNull();
    // 共有の材質は解放せず、次の上掛けにも使える
    const c = setup();
    c.layer.setPhysicsTint('m', 'hit');
    expect(tintIn(c.layer, 'm')[0]!.material).toBe(over.material);
  });
});

describe('UT-7044 接触点の組は根の直下に橙・6 px で置かれて拾わず、差し替えと null で解放し、shapeRevision は載せたときと補正で増える(詳細設計 §65.13)', () => {
  const contactsIn = (layer: Model3dLayer) => layer.root.children.filter((c) => c.name === 'sv-model3d-physics-contacts');
  it('a. 根の直下の Points・位置・色・大きさ・深度・描く順・拾わない・数', () => {
    const e = engine();
    const layer = new Model3dLayer(e.port);
    layer.setPhysicsContacts([5, 6, 7], new Float32Array(9));
    const [p] = contactsIn(layer) as Points[];
    expect(p).toBeDefined();
    expect(p!.position.toArray()).toEqual([5, 6, 7]);
    const m = p!.material as PointsMaterial;
    expect([m.color.r, m.color.g, m.color.b].map((v) => Math.round(v * 255))).toEqual([0xff, 0x8c, 0x00]);
    expect(m).toMatchObject({ size: 6, sizeAttenuation: false, depthTest: false });
    expect(p!.renderOrder).toBe(1100);
    expect(p!.parent).toBe(layer.root);
    expect(layer.pickTargets()).toEqual([]);
    expect(layer.bounds()).toBeNull();
    expect(layer.physicsContactCount()).toBe(3);
  });
  it('b. 差し替えで前の組のジオメトリを解放する', () => {
    const layer = new Model3dLayer(engine().port);
    layer.setPhysicsContacts([0, 0, 0], new Float32Array(9));
    const old = (contactsIn(layer)[0] as Points).geometry;
    const disposed = vi.fn();
    old.addEventListener('dispose', disposed);
    layer.setPhysicsContacts([0, 0, 0], new Float32Array(6));
    expect(disposed).toHaveBeenCalled();
    expect(layer.physicsContactCount()).toBe(2);
  });
  it('c. null と空の組は置かない', () => {
    const layer = new Model3dLayer(engine().port);
    layer.setPhysicsContacts([0, 0, 0], new Float32Array(3));
    layer.setPhysicsContacts(null, null);
    expect(contactsIn(layer)).toEqual([]);
    layer.setPhysicsContacts([0, 0, 0], new Float32Array(0));
    expect(layer.physicsContactCount()).toBe(0);
  });
  it('d. shapeRevision は載せたときと補正で増え、位置では変わらない', () => {
    const layer = new Model3dLayer(engine().port);
    layer.add('m', boxContent(), NO_CORRECTION, pose(0));
    const r1 = layer.shapeRevision('m')!;
    layer.setCorrections('m', { leftToRight: true, upCorrection: 'none', originCorrection: 'none' });
    const r2 = layer.shapeRevision('m')!;
    expect(r2).toBeGreaterThan(r1);
    layer.setPose('m', pose(3));
    expect(layer.shapeRevision('m')).toBe(r2);
    layer.add('m', boxContent(), NO_CORRECTION, pose(0));
    expect(layer.shapeRevision('m')!).toBeGreaterThan(r2);
  });
});
