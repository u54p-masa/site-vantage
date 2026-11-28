// renderer/view/pano-depth.ts と EditLayer の地点の深度(詳細設計 §4.72。test-unit/app-pano-depth-occlusion.yml の UT-1840〜UT-1843・UT-1846・UT-1847)。
import { describe, expect, it, vi } from 'vitest';
import { FloatType, Mesh, NearestFilter, RedFormat, Scene, ShaderMaterial, Texture } from 'three';
import { LineMaterial } from 'three/examples/jsm/lines/LineMaterial.js';
import { LineSegments2 } from 'three/examples/jsm/lines/LineSegments2.js';
import type { Quat, Vec3, Volume } from '@bundle-editor/core/geometry';
import { EditLayer, type EditSceneState } from '../../../src/renderer/view/edit-layer.ts';
import { FACE_VERTEX_SHADER } from '../../../src/renderer/view/cloud-depth.ts';
import { isBehindPano, PANO_HIDE_GLSL, panoDepthAt, panoDepthTexel, pointBehindPano, withLineHidePos } from '../../../src/renderer/view/pano-depth.ts';
import type { PanoDepthImage } from '../../../src/shared/protocol.ts';
import { horizontal, V1 } from '../edit/vertical-fixtures.ts';

vi.mock('../../../src/renderer/view/edit-icons.ts', () => ({ iconTexture: () => new Texture() }));

const SIZES = { equirect: [64, 32], cubemap: [96, 16] } as const;
const FORMATS = ['equirect', 'cubemap'] as const;

function image(format: PanoDepthImage['format'], at: (x: number, y: number) => number): PanoDepthImage {
  const [width, height] = SIZES[format];
  const values = new Float32Array(width * height);
  for (let y = 0; y < height; y++) for (let x = 0; x < width; x++) values[y * width + x] = at(x, y);
  return { format, width, height, values };
}

const ID: Quat = [1, 0, 0, 0];

describe('UT-1840 isBehindPano は s > 0 かつ s < t − τ だけ真', () => {
  it('UT-1840 裏・τ の直前・τ ちょうど・手前・深度なし', () => {
    const t = 3;
    const tol = 0.5;
    expect([2, 2.4999, 2.5, 5, 0].map((s) => isBehindPano(s, t, tol))).toEqual([true, true, false, false, false]);
  });
});

describe('UT-1841 pointBehindPano は裏・手前・τ ちょうど・s = 0 を両方の型で判定する', () => {
  for (const format of FORMATS) {
    it(`UT-1841 ${format}`, () => {
      const pos: Vec3 = [10, 20, 1];
      const p: Vec3 = [10, 17, 1];
      const at = (s: number) => pointBehindPano(image(format, () => s), pos, ID, p, 0.5);
      expect([2, 2.5, 5, 0].map(at)).toEqual([true, false, false, false]);
      expect(pointBehindPano(image(format, () => 2), pos, ID, pos, 0.5)).toBe(false);
    });
  }
});

describe('UT-1842 pointBehindPano は siteQuaternion の逆回転で局所へ移して深度を引く', () => {
  const QZ90: Quat = [Math.SQRT1_2, 0, 0, Math.SQRT1_2];
  for (const format of FORMATS) {
    it(`UT-1842 ${format}`, () => {
      // 局所の +x の方向の画素だけ深度 1 m。
      const [x0, y0] = panoDepthTexel(format, [1, 0, 0], SIZES[format][0], SIZES[format][1]);
      const img = image(format, (x, y) => (x === x0 && y === y0 ? 1 : 0));
      const at = (q: Quat, p: Vec3) => pointBehindPano(img, [0, 0, 0], q, p, 0.3);
      expect([at(QZ90, [0, 3, 0]), at(QZ90, [3, 0, 0]), at(ID, [0, 3, 0]), at(ID, [3, 0, 0])]).toEqual([true, false, false, true]);
    });
  }
});

describe('UT-1843 panoDepthTexel は core の式の画素と一致し、画像の中に丸まる', () => {
  it('UT-1843 1 正距円筒: 軸の向き・極・経度 ±180°', () => {
    const at = (d: Vec3) => panoDepthTexel('equirect', d, 64, 32);
    expect([at([1, 0, 0]), at([0, 1, 0]), at([0, -1, 0]), at([-1, 0, 0]), at([-1, -0, 0]), at([-1, -1e-9, 0]), at([0, 0, 1]), at([0, 0, -1])]).toEqual([
      [32, 16],
      [16, 16],
      [48, 16],
      [0, 16],
      [0, 16],
      [63, 16],
      [32, 0],
      [32, 31],
    ]);
  });
  it('UT-1843 2 キューブ: 面の中心は面の番号 × N + N / 2、等しい成分は前の面、どれも画像の中', () => {
    const at = (d: Vec3) => panoDepthTexel('cubemap', d, 96, 16);
    const faces: Vec3[] = [[1, 0, 0], [-1, 0, 0], [0, 1, 0], [0, -1, 0], [0, 0, 1], [0, 0, -1]];
    expect(faces.map(at)).toEqual([0, 1, 2, 3, 4, 5].map((f) => [f * 16 + 8, 8]));
    expect(at([1, 1, 1])[0]).toBeLessThan(16);
    expect(at([1, 1, 0])[0]).toBeLessThan(16);
    expect(at([0, 1, 1])[0]).toBeGreaterThanOrEqual(32);
    expect(at([0, 1, 1])[0]).toBeLessThan(48);
    for (let i = 0; i < 400; i++) {
      const a = i * 2.399963;
      const z = 1 - (2 * i + 1) / 400;
      const r = Math.sqrt(1 - z * z);
      const [x, y] = at([r * Math.cos(a), r * Math.sin(a), z]);
      expect(x >= 0 && x < 96 && y >= 0 && y < 16).toBe(true);
    }
  });
  it('UT-1843 3 panoDepthAt はその画素の値を引く', () => {
    const img = image('cubemap', (x, y) => x * 100 + y);
    expect(panoDepthAt(img, [0, 0, -1])).toBe((5 * 16 + 8) * 100 + 8);
  });
});

describe('UT-1846 判定の GLSL は純関数と同じ式で、差し込みは目印が 1 つのときだけ行う', () => {
  it('UT-1846 1 式の行', () => {
    for (const line of [
      'float s = texelFetch(uPanoDepth, panoDepthTexel(d), 0).r;',
      'return s > 0.0 && s < t - uPanoTolerance;',
      'if (t == 0.0) return false;',
      'vec3 q = -uPanoQuat.yzw;',
      'if (s.x >= s.y && s.x >= s.z) {',
      '} else if (s.y >= s.z) {',
      'if (d.x > 0.0) { face = 0.0; u = -d.y / s.x; v = -d.z / s.x; }',
      'else { face = 1.0; u = d.y / s.x; v = -d.z / s.x; }',
      'if (d.y > 0.0) { face = 2.0; u = d.x / s.y; v = -d.z / s.y; }',
      'else { face = 3.0; u = -d.x / s.y; v = -d.z / s.y; }',
      '} else if (d.z > 0.0) { face = 4.0; u = -d.y / s.z; v = d.x / s.z; }',
      'else { face = 5.0; u = -d.y / s.z; v = -d.x / s.z; }',
    ])
      expect(PANO_HIDE_GLSL).toContain(line);
  });
  it('UT-1846 2 LineMaterial の頂点へ差し込む: vHidePos は切り詰めの後に書く。目印が 0・2 なら投げる', () => {
    const source = (new LineMaterial() as ShaderMaterial).vertexShader;
    const out = withLineHidePos(source);
    expect(out.indexOf('varying vec3 vHidePos;')).toBeLessThan(out.indexOf('void main() {'));
    expect(out.indexOf('trimSegmentAlpha( end, start )')).toBeLessThan(out.indexOf('vHidePos = (inverse(viewMatrix)'));
    expect(out.indexOf('vHidePos = (inverse(viewMatrix)')).toBeLessThan(out.indexOf('vec4 clipStart = projectionMatrix * start;'));
    expect(() => withLineHidePos('void f() {}')).toThrow();
    expect(() => withLineHidePos('void main() {}\nvoid main() {}\nvec4 clipStart = projectionMatrix * start;')).toThrow();
    expect(() => withLineHidePos('void main() {}')).toThrow();
    expect(FACE_VERTEX_SHADER).toContain('vHidePos = (modelMatrix * vec4(position, 1.0)).xyz;');
  });
});

const base = (volumes: readonly Volume[], selectedId: string): EditSceneState => ({
  mode: 'pano',
  volumes,
  selectedId,
  invalidId: null,
  hoverId: null,
  masks2d: [],
  pano: { position: [0, 0, 0], quaternion: ID },
  handles: [{ handle: { kind: 'corner', index: 0 }, position: [0, 0, 0] }],
  draft: { points: [[0, 0, 0]], closable: null, solid: [[[0, 0, 0], [1, 0, 0]]], dashed: [], invalid: false },
  guide: null,
  outlinesOnly: false,
  worldPerPx: () => 0.01,
});

describe('UT-1847 EditLayer は深度と τ を辺と面の材質で同じ uniform に書き、点群の判定の uniform を動かさない', () => {
  const FREE: Volume = { ...V1, id: 'F', orientation: 'free', plane: { origin: [0, 0, 1], u: [1, 0, 0], w: [0, 0.6, 0.8] } };
  for (const [name, volume] of [['horizontal', horizontal('H', { type: 'rect', center: [0, 2], width: 1, depth: 1, rotationDeg: 0 }, 0, 1)], ['vertical', V1], ['free', FREE]] as const) {
    it(`UT-1847 ${name}`, () => {
      const layer = new EditLayer(new Scene());
      layer.update(base([volume], volume.id));
      const volumeMaterials = layer.group.children.flatMap((c) => {
        const m = (c as Mesh).material as ShaderMaterial;
        return m.uniforms?.['uPanoOn'] === undefined ? [] : [m];
      });
      // 辺の 2 つ(裏の点線・見える実線)と面の 1 つだけが判定を持つ(ハンドル・下書きは持たない)。
      expect(volumeMaterials.map((m) => m.constructor.name).sort()).toEqual(['LineMaterial', 'LineMaterial', 'ShaderMaterial']);
      expect(layer.group.children.filter((c) => c instanceof LineSegments2 || c instanceof Mesh).length).toBeGreaterThan(3);
      const first = volumeMaterials[0]!;
      for (const m of volumeMaterials) for (const u of ['uPanoOn', 'uPanoDepth', 'uPanoCube', 'uPanoSize', 'uPanoPos', 'uPanoQuat', 'uPanoTolerance', 'uHideOn']) expect(m.uniforms[u]).toBe(first.uniforms[u]);
      for (const m of volumeMaterials.filter((x) => x instanceof LineMaterial)) expect(m.vertexShader).toContain('vHidePos');
      const u = first.uniforms;
      const tex = () => u['uPanoDepth']!.value as Texture | null;
      expect([u['uPanoOn']!.value, tex(), u['uPanoTolerance']!.value]).toEqual([false, null, 0.1]);
      layer.setPanoTolerance(0.7);
      const img = image('cubemap', () => 1);
      layer.setPanoDepth({ image: img, position: [1, 2, 3], quaternion: [0.5, 0.5, 0.5, 0.5] });
      const t1 = tex()!;
      expect([u['uPanoOn']!.value, u['uPanoCube']!.value, u['uPanoTolerance']!.value, u['uHideOn']!.value]).toEqual([true, true, 0.7, false]);
      expect((u['uPanoPos']!.value as { toArray(): number[] }).toArray()).toEqual([1, 2, 3]);
      expect((u['uPanoQuat']!.value as { toArray(): number[] }).toArray()).toEqual([0.5, 0.5, 0.5, 0.5]);
      expect((u['uPanoSize']!.value as { toArray(): number[] }).toArray()).toEqual([96, 16]);
      expect([t1.magFilter, t1.minFilter, t1.format, t1.type, t1.generateMipmaps]).toEqual([NearestFilter, NearestFilter, RedFormat, FloatType, false]);
      const dispose = vi.fn();
      t1.addEventListener('dispose', dispose);
      layer.setPanoDepth({ image: image('equirect', () => 1), position: [0, 0, 0], quaternion: ID });
      expect(dispose).toHaveBeenCalledTimes(1);
      expect(u['uPanoCube']!.value).toBe(false);
      layer.setPanoDepth(null);
      expect([u['uPanoOn']!.value, tex()]).toEqual([false, null]);
      layer.dispose();
    });
  }
});
