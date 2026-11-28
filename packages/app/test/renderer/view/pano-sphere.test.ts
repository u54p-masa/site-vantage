// 写真の球の画質調整(詳細設計 §68.7。単体試験仕様 test-unit/pano-adjust.yml の UT-7319〜UT-7321)。
// WebGL は使わず、three の Scene と ShaderMaterial の uniform を見る。写真は寸法だけの偽の ImageBitmap、統計は決めた画素を返す偽の文脈(ctx2d)で測る。
import { Scene, Vector2, Vector3 } from 'three';
import { describe, expect, it } from 'vitest';
import { NEUTRAL } from '../../../src/shared/pano-adjust.ts';
import { adaptValues } from '../../../src/renderer/view/pano-adjust-math.ts';
import { PANO_ADJUST_ADAPTER, PANO_ADJUST_DECLS, PANO_ADJUST_SNIPPET } from '../../../src/renderer/view/pano-adjust-shader.ts';
import { PANO_ADJUST_OFF, PANO_SPHERE_FRAGMENT, PanoSphere } from '../../../src/renderer/view/pano-sphere.ts';
import type { SamplerContextFactory } from '../../../src/renderer/view/pano-adjust-sampler.ts';

const bitmap = (width = 4096, height = 2048): ImageBitmap => ({ width, height, close: () => undefined }) as unknown as ImageBitmap;

/** 一様な色の画素を返す文脈と、描いた回数。 */
function ctx(rgb: [number, number, number]): { ctx2d: SamplerContextFactory; draws: () => number } {
  let n = 0;
  return {
    ctx2d: () => ({
      clearRect: () => undefined,
      drawImage: () => {
        n++;
      },
      getImageData: (_x: number, _y: number, w: number, h: number) => {
        const data = new Uint8ClampedArray(w * h * 4);
        for (let i = 0; i < data.length; i += 4) data.set([...rgb, 255], i);
        return { data };
      },
    }),
    draws: () => n,
  };
}

describe('UT-7319 写真の球の断片シェーダは補正の宣言・本体・前提の名前を含み、色を引いた直後に入切 rvcOn で補正を当てる', () => {
  it('原文', () => {
    for (const part of [PANO_ADJUST_DECLS, PANO_ADJUST_ADAPTER, PANO_ADJUST_SNIPPET]) expect(PANO_SPHERE_FRAGMENT.includes(part)).toBe(true);
    const f = PANO_SPHERE_FRAGMENT;
    // 本体は関数の中で、texture2D を段を明示する rvcSample へ一時的に替える
    expect(f).toContain('#undef texture2D\n#define texture2D rvcSample\n');
    expect(f).toContain('vec4 rvcAdjust(sampler2D map, vec2 vUv, vec4 color) {');
    expect(f.indexOf('#define texture2D rvcSample')).toBeLessThan(f.indexOf(PANO_ADJUST_SNIPPET));
    expect(f.indexOf('#define texture2D texture')).toBeGreaterThan(f.indexOf(PANO_ADJUST_SNIPPET));
    expect(f).toContain('uniform float rvcOn;');
    expect(f).toContain('vec4 color = textureLod(uTex, uv, 0.0);\n  if (rvcOn > 0.5) color = rvcAdjust(uTex, uv, color);');
    // 切り替わりの前の写真にも同じ補正
    expect(f).toContain('if (rvcOn > 0.5) prev = rvcAdjust(uPrevTex, puv, prev);');
  });
});

describe('UT-7320 モードが入で値が無調整でないときだけ、写真の統計で意図を量へ直して uniform へ書き、それ以外は素通し', () => {
  it('素通しと書き込み', () => {
    const { ctx2d } = ctx([51, 51, 51]);
    const sphere = new PanoSphere(new Scene(), ctx2d);
    // 写真が無い間は素通し
    sphere.setAdjust({ on: true, values: { ...NEUTRAL, gamma: 2.5 } });
    expect(sphere.adjusting).toBe(false);
    sphere.setImage(bitmap());
    expect(sphere.adjusting).toBe(true);
    const stats = sphere.analyze()!;
    expect(stats.median).toBeCloseTo(51 / 255, 10);
    const want = adaptValues({ ...NEUTRAL, gamma: 2.5 }, stats);
    expect(sphere.adjustUniform('rvcGamma')).toBeCloseTo(want.gamma, 10);
    expect(sphere.adjustUniform('rvcBrightness')).toBe(1);
    expect(sphere.adjustUniform('rvcNoise')).toBe(stats.noise);
    expect((sphere.adjustUniform('rvcTexel') as Vector2).toArray()).toEqual([1 / 4096, 1 / 2048]);
    expect((sphere.adjustUniform('rvcWbGain') as Vector3).toArray()).toEqual([1, 1, 1]);
    // 切り・無調整・PANO_ADJUST_OFF は素通し
    sphere.setAdjust({ on: false, values: { ...NEUTRAL, gamma: 2.5 } });
    expect(sphere.adjusting).toBe(false);
    sphere.setAdjust({ on: true, values: { ...NEUTRAL } });
    expect(sphere.adjusting).toBe(false);
    sphere.setAdjust(PANO_ADJUST_OFF);
    expect(sphere.adjusting).toBe(false);
    // 色かぶりの強さと黒の締め直し・自動補正の曲線
    sphere.setAdjust({ on: true, values: { ...NEUTRAL, wb: 1, compress: 0.5, autoTone: 1 } });
    expect(sphere.adjusting).toBe(true);
    expect(sphere.adjustUniform('rvcBlackFloor')).toBe(0.06);
    expect(sphere.adjustUniform('rvcCurveStrength')).toBe(1);
    const curve = sphere.adjustUniform('rvcCurve') as { image: { width: number } };
    expect(curve.image.width).toBe(256);
    sphere.setAdjust({ on: true, values: { ...NEUTRAL, wb: 1 } });
    expect(sphere.adjustUniform('rvcCurve')).not.toBe(curve);
    sphere.dispose();
  });
  it('統計が取れない写真では意図をそのまま当てる', () => {
    const sphere = new PanoSphere(new Scene(), () => null);
    sphere.setImage(bitmap());
    sphere.setAdjust({ on: true, values: { ...NEUTRAL, gamma: 2.5, wb: 1 } });
    expect(sphere.adjusting).toBe(true);
    expect(sphere.adjustUniform('rvcGamma')).toBe(2.5);
    expect(sphere.adjustUniform('rvcNoise')).toBe(0.02);
    expect(sphere.analyze()).toBeNull();
    sphere.dispose();
  });
});

describe('UT-7321 統計は写真ごとに 1 回だけ測り、写真を替えると測り直す。写真が無ければ解析できない', () => {
  it('測る回数', () => {
    const c = ctx([51, 51, 51]);
    const sphere = new PanoSphere(new Scene(), c.ctx2d);
    expect(sphere.analyze()).toBeNull();
    expect(c.draws()).toBe(0);
    sphere.setImage(bitmap());
    // 切りの間は測らない(プリセットの解析で初めて測る)
    expect(c.draws()).toBe(0);
    sphere.analyze();
    const once = c.draws();
    expect(once).toBeGreaterThan(0);
    sphere.setAdjust({ on: true, values: { ...NEUTRAL, denoise: 0.5 } });
    sphere.setAdjust({ on: true, values: { ...NEUTRAL, denoise: 0.8 } });
    sphere.analyze();
    expect(c.draws()).toBe(once);
    // 細かい写真へ差し替えると、効いている間はすぐ測り直す
    sphere.setImage(bitmap(4096, 2048));
    expect(c.draws()).toBe(once * 2);
    expect(sphere.adjusting).toBe(true);
    // 切り替わりの間(前の写真へ移した直後)は今の写真が無く、新しい写真が届くと当て直す
    expect(sphere.beginWipe()).toBe(true);
    sphere.setImage(bitmap(2048, 1024));
    expect((sphere.adjustUniform('rvcTexel') as Vector2).toArray()).toEqual([1 / 2048, 1 / 1024]);
    sphere.endWipe();
    sphere.dispose();
  });
});
