// 当たる範囲の重ね表示の面(詳細設計 §73.15.4。単体試験仕様 test-unit/mask-5.yml の UT-9586〜UT-9588)。
// 面の形を core の equirectDirection・cubeDirection(be-core.ts を通す)と写真の球の正距円筒の式で確かめ、three のオブジェクトは WebGL を持たない Scene で見る。
// PanoViewController・Viewport の配線は原文で見る。
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { DataTexture, DoubleSide, Mesh, Scene, type ShaderMaterial, Vector3 } from 'three';
import { describe, expect, it, vi } from 'vitest';
import { FACE, cubeDirection, cubePosition, equirectDirection, equirectPosition, rotateByQuat } from '../../../src/shared/be-core.ts';
import type { MaskOverlayValue } from '../../../src/shared/mask-service-api.ts';
import { PANO_OVERLAY_RENDER_ORDER, PanoOverlay, cubeFaceSurface, equirectSurface, type OverlaySurface } from '../../../src/renderer/view/pano-overlay.ts';
import { PANO_SPHERE_RENDER_ORDER } from '../../../src/renderer/view/pano-sphere.ts';

const read = (p: string): string => readFileSync(join(process.cwd(), 'src/renderer', p), 'utf8');
const vertex = (s: OverlaySurface, k: number) => ({ p: [s.positions[k * 3]!, s.positions[k * 3 + 1]!, s.positions[k * 3 + 2]!] as const, uv: [s.uvs[k * 2]!, s.uvs[k * 2 + 1]!] as const });
const close = (a: readonly number[], b: readonly number[], digits = 5): void => a.forEach((x, i) => expect(x).toBeCloseTo(b[i]!, digits));
const norm = (v: readonly number[]): number[] => {
  const n = Math.hypot(...v);
  return v.map((x) => x / n);
};

/** 写真の球(PANO_SPHERE_FRAGMENT の equirect)と同じ式: 局所の向き → UV。 */
function photoSphereUv(d: readonly number[]): [number, number] {
  const [x, y, z] = norm(d);
  const lon = Math.atan2(y!, x!);
  const lat = Math.asin(Math.max(-1, Math.min(1, z!)));
  const u = 0.5 - lon / (2 * Math.PI);
  return [u - Math.floor(u), 0.5 - lat / Math.PI];
}

describe('UT-9586 正距円筒の球の頂点は UV の位置の core の equirectDirection で、写真の球と同じ経度・緯度の決まり。キューブの面の隅は core の cubeDirection', () => {
  it('UT-9586 a. 正距円筒: 頂点 = equirectDirection(1, 1, u, v)。段の画素 (x, y) の中心の方向(core の pixelDirection と同じ x + 0.5)は UV ((x + 0.5) / W, (y + 0.5) / H)', () => {
    const s = equirectSurface(16, 8);
    expect(s.positions.length / 3).toBe(17 * 9);
    expect(s.index.length).toBe(16 * 8 * 6);
    for (let k = 0; k < 17 * 9; k++) {
      const { p, uv } = vertex(s, k);
      close(p, equirectDirection(1, 1, uv[0], uv[1]));
      // 写真の球の式でも同じ UV に戻る(極と継ぎ目の u は除く)。
      if (uv[1] > 0 && uv[1] < 1 && uv[0] > 0 && uv[0] < 1) close(photoSphereUv(p), uv);
    }
    // 段の画素 (x, y) → core の方向 → 正距円筒の位置。UV は位置 ÷ 大きさ。経度 = 180° − x / W × 360°、緯度 = 90° − y / H × 180°。
    const W = 2048;
    const H = 1024;
    for (const [x, y] of [[0, 0], [100, 300], [1023, 511], [1500, 900], [2047, 1023]] as const) {
      const d = equirectDirection(W, H, x + 0.5, y + 0.5);
      const [px, py] = equirectPosition(W, H, d);
      close([px / W, py / H], [(x + 0.5) / W, (y + 0.5) / H], 6);
      close(photoSphereUv(d), [(x + 0.5) / W, (y + 0.5) / H], 6);
    }
    // 向きの確かめ: 画像の真ん中(u = 0.5)は +x、u = 0.75 は −y(経度 −90°)、上の端は +z。
    close(equirectDirection(1, 1, 0.5, 0.5), [1, 0, 0]);
    close(equirectDirection(1, 1, 0.75, 0.5), [0, -1, 0]);
    close(equirectDirection(1, 1, 0.5, 0), [0, 0, 1]);
  });
  it('UT-9586 b. キューブ: 面ごとの四角の隅 = cubeDirection(1, face, u, v)(長さ 1)、UV は (u, v)。面の中の画素の中心の方向は同じ面・同じ位置に戻る', () => {
    for (const face of Object.values(FACE)) {
      const s = cubeFaceSurface(face);
      expect(s.positions.length / 3).toBe(4);
      for (let k = 0; k < 4; k++) {
        const { p, uv } = vertex(s, k);
        close(p, cubeDirection(1, face, uv[0], uv[1]));
        expect(Math.hypot(...p)).toBeCloseTo(1, 6);
      }
      // 四角は平面で UV は面の上で線形なので、画素 (a, b) の中心は UV ((a + 0.5) / S, (b + 0.5) / S) の点に出る。
      const S = 512;
      for (const [a, b] of [[0, 0], [100, 400], [511, 511]] as const) {
        const u = (a + 0.5) / S;
        const v = (b + 0.5) / S;
        // 四角の上の点(双線形。隅 00・10・01・11)。
        const c = [0, 1, 2, 3].map((k) => vertex(s, k).p);
        const at = [0, 1, 2].map((i) => (1 - u) * (1 - v) * c[0]![i]! + u * (1 - v) * c[1]![i]! + (1 - u) * v * c[2]![i]! + u * v * c[3]![i]!);
        close(norm(at), norm(cubeDirection(S, face, a + 0.5, b + 0.5)));
        const back = cubePosition(S, [at[0]!, at[1]!, at[2]!]);
        expect(back.face).toBe(face);
        close([back.a, back.b], [a + 0.5, b + 0.5], 4);
      }
    }
  });
});

const EQUI: MaskOverlayValue = { imageId: 1000001, format: 'equirect', width: 8, height: 4, volumes: [{ id: 'a', rects: [{ face: 0, x: 2, y: 1, width: 2, height: 2, classes: Uint8Array.from([1, 1, 1, 1]) }] }], invalid: [] };
const CUBE: MaskOverlayValue = { imageId: 1000002, format: 'cubemap', width: 4, height: 4, volumes: [{ id: 'a', rects: [{ face: 2, x: 0, y: 0, width: 1, height: 1, classes: Uint8Array.from([1]) }, { face: 4, x: 3, y: 3, width: 1, height: 1, classes: Uint8Array.from([2]) }] }], invalid: [] };
const PAINT = [{ id: 'a', rgb: [77, 148, 255] as const, edgeOnly: false }];
const meshes = (o: PanoOverlay): Mesh[] => o.group.children.filter((c): c is Mesh => c instanceof Mesh);

describe('UT-9587 PanoOverlay は正距円筒を球 1 つ、キューブを塗る面だけの四角にし、写真の球の後(−9)・深度を比べず書かない・透明で描く。update(null) と dispose で捨てる', () => {
  it('UT-9587 a. 正距円筒・キューブの面と材質', () => {
    const scene = new Scene();
    const o = new PanoOverlay(scene);
    expect(scene.children).toContain(o.group);
    expect(o.visible).toBe(false);
    o.update(EQUI, PAINT);
    expect(o.visible).toBe(true);
    const [m] = meshes(o);
    expect(meshes(o)).toHaveLength(1);
    expect(m!.renderOrder).toBe(PANO_OVERLAY_RENDER_ORDER);
    expect(PANO_OVERLAY_RENDER_ORDER).toBe(-9);
    expect(PANO_OVERLAY_RENDER_ORDER).toBeGreaterThan(PANO_SPHERE_RENDER_ORDER);
    const mat = m!.material as ShaderMaterial;
    expect([mat.transparent, mat.depthTest, mat.depthWrite, mat.side]).toEqual([true, false, false, DoubleSide]);
    const tex = mat.uniforms['uMap']!.value as DataTexture;
    expect(tex).toBeInstanceOf(DataTexture);
    expect([tex.image.width, tex.image.height, tex.flipY]).toEqual([8, 4, false]);
    // テクスチャの 1 行目が画像の上(UV v = 0)。画素 (2, 1) は 1 行目の 3 列目。
    expect(tex.image.data![(1 * 8 + 2) * 4 + 3]).toBeGreaterThan(0);
    expect(m!.geometry.getAttribute('position').count).toBe(129 * 65);
    o.update(CUBE, PAINT);
    expect(meshes(o).map((x) => x.name)).toEqual(['pano-mask-overlay-2', 'pano-mask-overlay-4']);
    for (const x of meshes(o)) expect(x.geometry.getAttribute('position').count).toBe(4);
    // 塗る画素の無い値は面を置かず、見えない。
    o.update({ ...EQUI, volumes: [] }, PAINT);
    expect(o.visible).toBe(false);
    o.dispose();
  });
  it('UT-9587 b. update(null) は見えなくし、テクスチャと材質を捨てる。dispose は全部捨ててシーンから外す', () => {
    const scene = new Scene();
    const o = new PanoOverlay(scene);
    o.update(EQUI, PAINT);
    const [m] = meshes(o);
    const mat = m!.material as ShaderMaterial;
    const tex = mat.uniforms['uMap']!.value as DataTexture;
    const texGone = vi.fn();
    const matGone = vi.fn();
    tex.addEventListener('dispose', texGone);
    mat.addEventListener('dispose', matGone);
    o.update(null, []);
    expect(o.visible).toBe(false);
    expect(meshes(o)).toHaveLength(0);
    expect([texGone.mock.calls.length, matGone.mock.calls.length]).toEqual([1, 1]);
    o.update(EQUI, PAINT);
    const geo = meshes(o)[0]!.geometry;
    const tex2 = (meshes(o)[0]!.material as ShaderMaterial).uniforms['uMap']!.value as DataTexture;
    const geoGone = vi.fn();
    const tex2Gone = vi.fn();
    geo.addEventListener('dispose', geoGone);
    tex2.addEventListener('dispose', tex2Gone);
    o.dispose();
    expect([geoGone.mock.calls.length, tex2Gone.mock.calls.length]).toEqual([1, 1]);
    expect(scene.children).toEqual([]);
  });
  it('UT-9587 c. setPano はパノラマの向き(局所 → サイト [w, x, y, z])で群を回し(core の rotateByQuat と同じ)、place は位置と写真の球の内側の大きさにする', () => {
    const o = new PanoOverlay(new Scene());
    const q = [Math.cos(0.4), 0.3 * Math.sin(0.4), -0.5 * Math.sin(0.4), Math.sqrt(1 - 0.34) * Math.sin(0.4)] as const;
    o.setPano(q);
    o.place([10, -2, 1.5], 50);
    const local = [0.2, -0.7, 0.4] as const;
    const world = new Vector3(...local).applyQuaternion(o.group.quaternion);
    close([world.x, world.y, world.z], rotateByQuat(q, local));
    expect(o.group.position.toArray()).toEqual([10, -2, 1.5]);
    expect(o.group.scale.x).toBeCloseTo(45);
    o.dispose();
  });
});

describe('UT-9588 PanoViewController は重ね表示の面を 1 つ持ち、今のパノラマの区分だけを写真の球と同じ置き方で描き、パノラマを出ると消す。Viewport は overlayLayer を新しい effect で渡す', () => {
  it('a コントローラの原文 b Viewport の原文', () => {
    const c = read('view/pano-view-controller.ts');
    expect(c).toContain('this.#maskOverlay = new PanoOverlay(deps.engine.scene);');
    expect(c).toContain('if (this.#maskOverlay.visible) this.#maskOverlay.place([p.x, p.y, p.z], (camera.near + camera.far) / 2);');
    expect(c).toContain('this.#maskOverlay.setPano(pano.quaternion);');
    expect(c).toContain('const show = w !== null && w.value.imageId === this.#current?.imageId ? w : null;');
    expect(c).toMatch(/exit\(\): void \{[\s\S]*?this\.#applyMaskOverlay\(\);[\s\S]*?\n {2}\}/);
    expect(c).toMatch(/setOverlay\(value: MaskOverlayValue \| null, paints: readonly OverlayPaint\[\]\): void \{[\s\S]*?this\.#deps\.engine\.requestRender\(\);/);
    expect(c).toContain('this.#maskOverlay.dispose();');
    const v = read('app/viewport.ts');
    expect(v).toMatch(/effect\(\(\) => \{\s*this\.controller\(\);\s*const layer = this\.#maskPreview\.overlayLayer\(\);\s*untracked\(\(\) => this\.#panoController\?\.setOverlay\(layer\?\.value \?\? null, layer === null \? \[\] : overlayPaints\(this\.mask\.effectiveVolumes\(\), layer\.editingId\)\)\);\s*\}\);/);
    expect(v).toContain('overlay: this.#maskPreview.probeOverlay(),');
  });
});
