// 点群表示のマーカーの遮蔽と浮かせる高さ(詳細設計 §4.68・§5.51。test-unit/app-marker-occlusion.yml の UT-1640〜UT-1646)。
// MarkerLayer は実物の Scene に実物を置いて読み、ViewController は view-harness の偽物で渡す値を読む(WebGL は要らない)。
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { BufferGeometry, Float32BufferAttribute, InstancedMesh, Matrix4, Mesh, type MeshBasicMaterial, type Object3D, OrthographicCamera, PerspectiveCamera, Points, PointsMaterial, Scene, Vector2, Vector3, WebGLRenderTarget } from 'three';
import { describe, expect, it } from 'vitest';
import { CloudSettings, MARKER_OCCLUSION_DEFAULT, MARKER_OCCLUSION_MODES } from '../../../src/renderer/services/cloud-settings.service.ts';
import { CloudDepthPass, type DepthPassRenderer } from '../../../src/renderer/view/cloud-depth.ts';
import { CLOUD_MARKER_LIFT_M } from '../../../src/renderer/view/constants.ts';
import { MarkerLayer } from '../../../src/renderer/view/marker-layer.ts';
import type { SummaryPanorama } from '../../../src/shared/summary.ts';
import { equirectHarness, pano as eqPano, summaryOf as eqSummaryOf } from './equirect-harness.ts';
import { controllerHarness, pano, summaryOf } from './view-harness.ts';

const read = (p: string): string => readFileSync(join(process.cwd(), p), 'utf8');

const point = (key: string, z = 0): SummaryPanorama => ({
  key,
  dataset: 0,
  index: 1,
  name: key,
  position: [0, 0, z + 1.6],
  quaternion: [1, 0, 0, 0],
  footprint: [0, 0, z],
  hidden: false,
  hasNvr: true,
  floor: null,
});

/** シーンの中のマーカーの 4 つの部品。 */
function parts(scene: Scene) {
  const insts = scene.children.filter((o): o is InstancedMesh => o instanceof InstancedMesh);
  const singles = scene.children.filter((o): o is Mesh => o instanceof Mesh && !(o instanceof InstancedMesh));
  return {
    fill: insts.find((m) => (m.material as MeshBasicMaterial).transparent)!,
    edge: insts.find((m) => !(m.material as MeshBasicMaterial).transparent)!,
    disk: singles.find((m) => m.geometry.type === 'CircleGeometry')!,
    ring: singles.find((m) => m.geometry.type === 'RingGeometry')!,
  };
}
const instanceZ = (m: InstancedMesh): number => {
  const mat = new Matrix4();
  m.getMatrixAt(0, mat);
  return new Vector3().setFromMatrixPosition(mat).z;
};

describe('UT-1640 MarkerLayer.show の depthTest は円盤・縁・強調の 4 つの材質の深度の比べ方と描く順を決め、深度へは書かない', () => {
  const look = (depthTest: boolean) => {
    const scene = new Scene();
    new MarkerLayer(scene).show([point('a')], depthTest);
    const { fill, edge, disk, ring } = parts(scene);
    return [fill, edge, disk, ring].map((m) => {
      const mat = m.material as MeshBasicMaterial;
      return [mat.depthTest, mat.depthWrite, m.renderOrder];
    });
  };
  it('UT-1640 a. 真(遮蔽有り)', () => {
    expect(look(true)).toEqual([[true, false, 0], [true, false, 0], [true, false, 1], [true, false, 1]]);
  });
  it('UT-1640 b. 偽(遮蔽無し)', () => {
    expect(look(false)).toEqual([[false, false, 5], [false, false, 5], [false, false, 6], [false, false, 6]]);
  });
  it('UT-1640 c. 同じ層で出し直すと値が替わる', () => {
    const scene = new Scene();
    const layer = new MarkerLayer(scene);
    layer.show([point('a')], false);
    layer.show([point('a')], true);
    const { fill, edge, disk, ring } = parts(scene);
    expect([fill, edge, disk, ring].map((m) => [(m.material as MeshBasicMaterial).depthTest, m.renderOrder])).toEqual([[true, 0], [true, 0], [true, 1], [true, 1]]);
  });
});

describe('UT-1641 点群の点は不透明の組で描く順は既定の 0 なので、遮蔽無しのマーカーは点の後に描かれる(編集の層とクロップの箱より先)', () => {
  it('UT-1641 原文と値', () => {
    for (const f of ['cloud-material.ts', 'cloud-view.ts']) {
      const src = read(`packages/bundle-editor-app/src/renderer/view/${f}`);
      expect(src).not.toContain('renderOrder');
      expect(src).not.toMatch(/transparent:\s*true/);
    }
    const scene = new Scene();
    new MarkerLayer(scene).show([point('a')], false);
    const { edge, fill, ring } = parts(scene);
    // 不透明の縁・強調は点の後、透明の塗りは不透明の組すべての後。
    expect([edge.renderOrder > 0, ring.renderOrder > 0, (edge.material as MeshBasicMaterial).transparent, (fill.material as MeshBasicMaterial).transparent]).toEqual([true, true, false, true]);
    // ハンドルの群(ORDER の最小 19 と group の 20)・クロップの箱(group の 20)より先に描く。
    expect(read('packages/bundle-editor-app/src/renderer/view/crop-layer.ts')).toContain('this.group.renderOrder = 20;');
    expect(read('packages/bundle-editor-app/src/renderer/view/edit-layer.ts')).toContain('this.group.renderOrder = 20;');
    expect(ring.renderOrder).toBeLessThan(19);
  });
});

/** 描くたびに、見えているものと autoClear を記録する。 */
function recording(scene: Scene, cloud: Object3D, marker: Object3D, edit: Object3D) {
  const log: string[] = [];
  const renderer: DepthPassRenderer = {
    autoClear: true,
    getPixelRatio: () => 1,
    getDrawingBufferSize: (v: Vector2) => v.set(4, 3),
    setRenderTarget: () => undefined,
    render: (s: Object3D) => {
      const on = (o: Object3D, name: string): string => (o.visible ? name : '');
      log.push(s === scene ? `scene:${on(cloud, 'cloud')}:${on(marker, 'marker')}:${on(edit, 'edit')}:clear=${renderer.autoClear}` : s === edit ? `edit:clear=${renderer.autoClear}` : 'copy');
    },
  } as unknown as DepthPassRenderer;
  return { log, renderer };
}

describe('UT-1642 遮蔽無しのマーカーは、エッジの強調の ON でも OFF でも点群の後の段で描かれ、点群の深度を見ないので消えない', () => {
  const run = (edl: boolean) => {
    const scene = new Scene();
    const cloud = new Points(new BufferGeometry().setAttribute('position', new Float32BufferAttribute([0, 0, 0], 3)), new PointsMaterial());
    const edit = new Mesh();
    scene.add(cloud, edit);
    new MarkerLayer(scene).show([point('a')], false);
    const { fill } = parts(scene);
    const { log, renderer } = recording(scene, cloud, fill, edit);
    const pass = new CloudDepthPass((w, h) => new WebGLRenderTarget(w, h));
    pass.setOverlay({ group: edit, setCloudDepth: () => undefined }, () => true);
    if (edl) pass.setEdl(cloud);
    pass.render(renderer, scene, new PerspectiveCamera());
    return log;
  };
  it('UT-1642 a. OFF は同じ描画で点の後(順は UT-1641)、そのあと層', () => {
    expect(run(false)).toEqual(['scene:cloud:marker::clear=true', 'copy', 'edit:clear=false']);
  });
  it('UT-1642 b. ON は点だけ → 陰の写し → 点を隠してマーカー → 層', () => {
    expect(run(true)).toEqual(['scene:cloud:::clear=true', 'copy', 'scene::marker::clear=false', 'edit:clear=false']);
  });
});

describe('UT-1643 浮かせる高さの値は 0.05 m で、円盤・縁・強調のすべてを同じだけ上げる。既定は 0', () => {
  const zs = (liftM?: number) => {
    const scene = new Scene();
    const layer = new MarkerLayer(scene);
    layer.show([point('a', 2)], true, new Map(), liftM);
    layer.setHover('a');
    const { fill, edge, disk, ring } = parts(scene);
    return [instanceZ(fill), instanceZ(edge), disk.position.z, ring.position.z];
  };
  it('UT-1643 a. 定数', () => {
    expect(CLOUD_MARKER_LIFT_M).toBe(0.05);
  });
  it('UT-1643 b. 4 つとも 0.05 m 上がる', () => {
    const base = zs();
    const lifted = zs(CLOUD_MARKER_LIFT_M);
    expect(lifted).toHaveLength(4);
    lifted.forEach((z, i) => expect(z - base[i]!).toBeCloseTo(0.05, 5));
  });
  it('UT-1643 c. 省くと今の高さ(床 + 塗り 1 cm から順)', () => {
    const [fill, edge, disk, ring] = zs();
    expect(fill).toBeCloseTo(2.01, 5);
    expect(edge).toBeCloseTo(2.011, 5);
    expect(disk).toBeCloseTo(2.012, 5);
    expect(ring).toBeCloseTo(2.013, 5);
  });
  it('UT-1643 d. 地点のデータは書き換えない', () => {
    const p = point('a', 2);
    new MarkerLayer(new Scene()).show([p], true, new Map(), CLOUD_MARKER_LIFT_M);
    expect([p.footprint, p.position]).toEqual([[0, 0, 2], [0, 0, 3.6]]);
  });
});

describe('UT-1644 pick は描いた高さの円盤で当たり、点群の点の有無と depthTest では変わらない', () => {
  const cam = new PerspectiveCamera(60, 1, 0.1, 150);
  cam.up.set(0, 0, 1);
  cam.position.set(1, 0, 1);
  cam.lookAt(0, 0, 0);
  cam.updateMatrixWorld();
  cam.updateProjectionMatrix();
  /** サイト座標の点を狙って pick する。 */
  const aim = (layer: MarkerLayer, x: number, z: number): string | null => {
    const v = new Vector3(x, 0, z).project(cam);
    return layer.pick(cam, v.x, v.y);
  };
  const layerOf = (liftM: number, depthTest = true, scene = new Scene()): MarkerLayer => {
    const layer = new MarkerLayer(scene);
    layer.show([point('a')], depthTest, new Map(), liftM);
    return layer;
  };
  it('UT-1644 a. 奥の縁の少し内側(高さ 6 cm): 浮かせると当たり、浮かせないと外れる', () => {
    expect(aim(layerOf(CLOUD_MARKER_LIFT_M), -0.24, 0.06)).toBe('a');
    expect(aim(layerOf(0), -0.24, 0.06)).toBeNull();
  });
  it('UT-1644 b. 手前の縁の少し内側(高さ 1 cm): 浮かせないと当たり、浮かせると外れる', () => {
    expect(aim(layerOf(0), 0.24, 0.01)).toBe('a');
    expect(aim(layerOf(CLOUD_MARKER_LIFT_M), 0.24, 0.01)).toBeNull();
  });
  it('UT-1644 c. カメラと地点のあいだに点があっても、遮蔽有り・無しとも当たる', () => {
    for (const depthTest of [true, false]) {
      const scene = new Scene();
      scene.add(new Points(new BufferGeometry().setAttribute('position', new Float32BufferAttribute([0.5, 0, 0.5], 3)), new PointsMaterial()));
      expect(aim(layerOf(CLOUD_MARKER_LIFT_M, depthTest, scene), 0, 0.06)).toBe('a');
    }
  });
  it('UT-1644 d. ViewController の当たりは MarkerLayer.pick だけで点との奥行きを見ない', () => {
    const src = read('packages/bundle-editor-app/src/renderer/view/view-controller.ts');
    expect(src.match(/#markers\.pick\(/g)).toHaveLength(2);
    expect(src.match(/this\.#markers\.pick\(this\.#engine\.camera, x, y\)/g)).toHaveLength(2);
  });
  it('UT-1644 e. オルソの真上からも同じ地点に当たる', () => {
    const o = new OrthographicCamera(-5, 5, 5, -5, -10000, 10000);
    o.up.set(0, 1, 0);
    o.position.set(0, 0, 20);
    o.lookAt(0, 0, 0);
    o.updateMatrixWorld();
    o.updateProjectionMatrix();
    expect(layerOf(CLOUD_MARKER_LIFT_M, false).pick(o, 0, 0)).toBe('a');
  });
});

describe('UT-1645 ViewController は点群表示のすべての出し方で今の遮蔽の設定と 0.05 m を渡し、切り替えは出し直して再描画を求める。パノラマ表示は変えない', () => {
  const summary = () => summaryOf([pano('0/00001', [0, 0, 1.6], { footprint: [0, 0, 0], floor: 0 }), pano('0/00002', [5, 0, 1.6], { footprint: [5, 0, 0], floor: 0 })]);

  it('UT-1645 a. 既定は遮蔽有り、切り替えは再描画を求め、ノードを選び直さない', () => {
    const h = controllerHarness({ summary: summary() });
    try {
      h.enterCloud({ position: [0, 0, 1.5] });
      expect([h.shown.at(-1)!.depthTest, h.markerLifts.at(-1)]).toEqual([true, 0.05]);
      const [shows, renders, selects] = [h.shown.length, h.renders, h.selects.length];
      h.settings.setMarkerOcclusion('unoccluded');
      h.controller.refreshMarkerOcclusion();
      expect([h.shown.length, h.shown.at(-1)!.depthTest, h.markerLifts.at(-1)]).toEqual([shows + 1, false, 0.05]);
      expect(h.renders).toBeGreaterThan(renders);
      expect(h.selects).toHaveLength(selects);
      h.settings.setMarkerOcclusion('occluded');
      h.controller.refreshMarkerOcclusion();
      expect(h.shown.at(-1)!.depthTest).toBe(true);
    } finally {
      h.dispose();
    }
  });

  it('UT-1645 b. 階の切り替え・クロップの出し入れ・表示の往復を通しても遮蔽無しのまま', () => {
    const h = controllerHarness({ summary: summary() });
    try {
      h.settings.setMarkerOcclusion('unoccluded');
      h.enterCloud({ position: [0, 0, 1.5] });
      const from = h.shown.length;
      h.controller.refreshFloor();
      h.controller.toggleCrop();
      h.controller.toggleCrop();
      h.nav.mode.set('pano');
      h.controller.setMode('cloud');
      const after = h.shown.slice(from);
      expect(after).toHaveLength(4);
      expect(new Set(after.map((s) => s.depthTest))).toEqual(new Set([false]));
      expect(new Set(h.markerLifts.slice(from))).toEqual(new Set([0.05]));
    } finally {
      h.dispose();
    }
  });

  it('UT-1645 c. #showMarkers の呼び出しは #showCloudMarkers とパノラマ表示の 2 か所だけ、点群側の呼び出しは 5 か所すべて #showCloudMarkers', () => {
    const src = read('packages/bundle-editor-app/src/renderer/view/view-controller.ts');
    expect([...src.matchAll(/this\.#showMarkers\(([^;]*)\);/g)].map((m) => m[1])).toEqual([
      'shown, false',
      "this.#cloudMarkerPoints(), this.#deps.settings.markerOcclusion() === 'occluded', CLOUD_MARKER_LIFT_M",
    ]);
    expect(src.match(/this\.#showCloudMarkers\(\);/g)).toHaveLength(6);
  });

  it('UT-1645 d. 点群表示でなければ refreshMarkerOcclusion は何もしない', () => {
    const h = controllerHarness({ summary: summary() });
    try {
      const [shows, renders] = [h.shown.length, h.renders];
      h.settings.setMarkerOcclusion('unoccluded');
      h.controller.refreshMarkerOcclusion();
      expect([h.shown.length, h.renders]).toEqual([shows, renders]);
    } finally {
      h.dispose();
    }
  });

  it('UT-1645 e. 番号はマーカーと同じ 0.05 m 上に出す(地点の値は変えない)', () => {
    const h = controllerHarness({ summary: summary() });
    try {
      h.style.numbered.set(new Set([0]));
      h.enterCloud({ position: [0, 0, 1.5] });
      h.frame(16);
      expect(h.labelDraws.at(-1)!.positions).toEqual([[0, 0, 0.05], [5, 0, 0.05]]);
      expect(h.summary.panoramas[0]!.footprint).toEqual([0, 0, 0]);
    } finally {
      h.dispose();
    }
  });

  it('UT-1645 f. パノラマ表示は遮蔽無しの設定でも depthTest 偽・高さ 0', async () => {
    const at = (name: string, x: number): SummaryPanorama => ({ ...eqPano(name), position: [x, 0, 1.6], footprint: [x, 0, 0] });
    const h = equirectHarness({ summary: eqSummaryOf([at('C', 0), at('p', 1)]) });
    try {
      await h.open();
      await h.settle();
      const req = h.sent.find((r) => r.op === 'markers')!;
      await h.respond(req.id, ['0/p']);
      expect(h.markerShows.at(-1)).toEqual({ depthTest: false, liftM: 0 });
    } finally {
      h.dispose();
    }
  });
});

describe('UT-1646 遮蔽の選び口は点群の欄にあり、既定は遮蔽有りで起動ごとに戻し、プロジェクトへ入れず、辞書を持つ', () => {
  it('UT-1646 a. CloudSettings', () => {
    expect([MARKER_OCCLUSION_MODES, MARKER_OCCLUSION_DEFAULT]).toEqual([['occluded', 'unoccluded'], 'occluded']);
    const s = new CloudSettings();
    expect(s.markerOcclusion()).toBe('occluded');
    s.setMarkerOcclusion('unoccluded');
    expect(s.markerOcclusion()).toBe('unoccluded');
    s.setMarkerOcclusion('other');
    expect(s.markerOcclusion()).toBe('unoccluded');
    expect(new CloudSettings().markerOcclusion()).toBe('occluded');
  });
  it('UT-1646 b. 選び口の原文と配線', () => {
    const v = read('packages/bundle-editor-app/src/renderer/app/viewport.ts');
    const at = (s: string): number => v.indexOf(s);
    expect(v.split('data-testid="cloud-marker-occlusion"').length - 1).toBe(1);
    expect(at('} @else {')).toBeLessThan(at('data-testid="cloud-marker-occlusion"'));
    expect(at('data-testid="cloud-point-size-mode"')).toBeLessThan(at('data-testid="cloud-marker-occlusion"'));
    expect(at('data-testid="cloud-marker-occlusion"')).toBeLessThan(at('data-testid="cloud-quality-preset"'));
    expect(v).toMatch(/effect\(\(\) => \{\s*this\.settings\.markerOcclusion\(\);\s*untracked\(\(\) => this\.#controller\?\.refreshMarkerOcclusion\(\)\);\s*\}\);/);
    expect(v).toMatch(/this\.settings\.setMarkerOcclusion\(\(event\.target as HTMLSelectElement\)\.value\);/);
  });
  it('UT-1646 c. 辞書', () => {
    const cloud = (JSON.parse(read('packages/bundle-editor-app/src/renderer/i18n/ja.json')) as { cloud: Record<string, string> }).cloud;
    expect([cloud['markerOcclusion'], cloud['markerOccluded'], cloud['markerUnoccluded']]).toEqual(['マーカー', '遮蔽有り', '遮蔽無し']);
  });
  it('UT-1646 d. プロジェクト・編集の状態の側は遮蔽を持たない', () => {
    for (const f of ['packages/core/src/project/schema.ts', 'packages/bundle-editor-app/src/renderer/services/edit-store.service.ts', 'packages/bundle-editor-app/src/renderer/services/project-store.service.ts']) {
      expect(read(f)).not.toMatch(/markerOcclusion/);
    }
  });
});
