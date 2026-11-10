// パノラマの表示で 3D モデルなどを奥行きの画像で隠す配線(詳細設計 §21.4.19、機能設計 §20.3.5・§20.3.1。単体試験仕様 test-unit/pano-marks.yml)。
// PanoDepthSphere の作り方の違い(寄せと名前)を WebGL を持たない three の Scene で、PanoViewController・SiteViewController・Viewport の配線を原文で見る。
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { Scene } from 'three';
import { describe, expect, it } from 'vitest';
import { MARK_OCCLUDE_BIAS_M, PANO_MODEL_OCCLUDE_BIAS_M } from '../../../src/renderer/view/mark-occlusion.ts';
import { PANO_DEPTH_SPHERE_RENDER_ORDER, PanoDepthSphere } from '../../../src/renderer/view/pano-depth-sphere.ts';
import { PANO_SPHERE_RENDER_ORDER } from '../../../src/renderer/view/pano-sphere.ts';

const read = (p: string): string => readFileSync(join(process.cwd(), 'src/renderer', p), 'utf8');

describe('UT-4354 PanoDepthSphere は寄せと名前を受け(省けば印の重ねの 0.3 m と pano-depth-sphere)、写真の球と同じ順で 3D モデル(順 0)より先に描き、奥行きが無い間は描かない', () => {
  it('a 既定 b 3D モデル用 c 奥行きの有無と visible', () => {
    const scene = new Scene();
    const mark = new PanoDepthSphere(scene);
    const model = new PanoDepthSphere(scene, { bias: PANO_MODEL_OCCLUDE_BIAS_M, name: 'pano-model-depth-sphere' });
    // a. 既定は印の寄せと名前。
    expect(mark.mesh.name).toBe('pano-depth-sphere');
    expect(mark.mesh.material.uniforms['uBias']!.value).toBe(MARK_OCCLUDE_BIAS_M);
    // b. 3D モデル用は 0.1 m と別の名前。深度だけを書き、比べずに上書きする。
    expect(model.mesh.name).toBe('pano-model-depth-sphere');
    expect(model.mesh.material.uniforms['uBias']!.value).toBe(0.1);
    expect(model.mesh.material.colorWrite).toBe(false);
    expect(model.mesh.material.depthWrite).toBe(true);
    expect(model.mesh.renderOrder).toBe(PANO_DEPTH_SPHERE_RENDER_ORDER);
    expect(PANO_DEPTH_SPHERE_RENDER_ORDER).toBe(PANO_SPHERE_RENDER_ORDER);
    expect(PANO_DEPTH_SPHERE_RENDER_ORDER).toBeLessThan(0);
    expect(scene.children).toContain(model.mesh);
    // c. 奥行きが無い間は visible を真にしても描かず、奥行きが届くと描き、null で捨てると描かない。
    model.visible = true;
    expect(model.visible).toBe(false);
    model.setDepth({ width: 2, height: 1, mm: Uint16Array.from([1000, 0]) });
    expect(model.visible).toBe(true);
    model.visible = false;
    expect(model.visible).toBe(false);
    model.visible = true;
    model.setDepth(null);
    expect(model.visible).toBe(false);
    model.dispose();
    mark.dispose();
    expect(scene.children).toEqual([]);
  });
});

describe('UT-4357 PanoViewController は 3D 表示のシーンに 3D モデル用の奥行きの球を置いて今のパノラマの奥行きがある間だけ描き、Viewport は再配置のモードをパノラマへ入れない条件から外し点群の表示の印の当たりからは外したままにする', () => {
  it('a コントローラの原文 b Viewport の原文 c SiteViewController の原文', () => {
    const c = read('view/pano-view-controller.ts');
    // a. 3D 表示のシーンに寄せ 0.1 m の球を作り、描く前に今のパノラマの奥行きがあるかで見せ、写真の球と同じ置き方をする。遮蔽の設定には関わらない。
    expect(c).toContain("this.#modelDepth = new PanoDepthSphere(deps.engine.scene, { bias: PANO_MODEL_OCCLUDE_BIAS_M, name: 'pano-model-depth-sphere' });");
    expect(c).toContain('this.#modelDepth.visible = current !== null && d !== null && d.imageId === current.imageId;');
    expect(c).toContain('if (this.#modelDepth.visible) this.#modelDepth.place([p.x, p.y, p.z], (camera.near + camera.far) / 2);');
    expect(c).toContain('this.#modelDepth.setPano(pano.position, pano.quaternion);');
    expect(c).toContain('this.#modelDepth.setDepth(depth);');
    expect(c).toContain('this.#modelDepth.setDepth(null);');
    expect(c).toContain('this.#modelDepth.visible = false;');
    expect(c).toContain('this.#modelDepth.dispose();');
    expect(c).toContain('panoHidden(point: Vec3, bias: number = MARK_OCCLUDE_BIAS_M): boolean {');
    expect(c).toContain('return hiddenByDepth(d.depth, current.quaternion, current.position, point, bias);');
    // b. 入れない条件は体積の計測とメッシュ化の面の選択だけ。点群の表示の印は再配置のモードの間も受けない。隠れの判定へ寄せを通す。
    const v = read('app/viewport.ts');
    expect(v).toContain('const blocked = this.volume.measuring() || this.mesh.selecting();');
    expect(v).not.toContain("this.mesh.selecting() || this.#scene.mode() === 'relocate'");
    expect(v).toContain("blocked: () => this.panoView.blocked() || this.measure.tool() !== null || this.#scene.mode() === 'relocate' ||");
    expect(v).toContain("relocating: () => this.#scene.mode() === 'relocate',");
    expect(v).toContain('controller.setPanoHidden((p, bias) => pano.panoHidden(p, bias));');
    expect(v).toContain('modelDepth: pc?.modelDepth ?? false');
    // c. パノラマの表示へ入る・戻るで POI の印の深度の比較を切り替える。
    const s = read('view/site-view-controller.ts');
    expect(s).toContain('this.#poiLayer.setDepthTest(!on);');
  });
});
