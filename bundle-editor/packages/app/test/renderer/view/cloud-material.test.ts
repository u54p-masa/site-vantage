// renderer/view/cloud-material.ts(詳細設計 §4.23。test-unit/app-floors.yml の UT-761)。
import { describe, expect, it } from 'vitest';
import { CLOUD_VERTEX_SHADER, createCloudMaterial, createSharedUniforms } from '../../../src/renderer/view/cloud-material.ts';
import { ADAPTIVE_MAX_PX, ADAPTIVE_MIN_PX, ADAPTIVE_POINT_PX_GLSL } from '../../../src/renderer/view/point-size.ts';

const SHARED = ['uZMin', 'uZMax', 'uClip', 'uAdaptive', 'uFixedPx', 'uProjScale', 'uMinPx', 'uMaxPx', 'uPixelRatio'] as const;

describe('UT-761 点の材質はノードごとに作り、共有の uniform は全材質で同じ参照・点の間隔 s だけ材質ごと、頂点シェーダは modelMatrix を当てた z が下端以上・上端未満の点だけを描く', () => {
  it('UT-761 a・b', () => {
    const shared = createSharedUniforms();
    const mats = [0.5, 0.25, 0.125].map((s) => createCloudMaterial(shared, s));
    for (const name of SHARED) for (const m of mats) expect(m.uniforms[name]).toBe(shared[name]);
    expect(mats.map((m) => m.uniforms['uSpacing']!.value)).toEqual([0.5, 0.25, 0.125]);
    expect(new Set(mats.map((m) => m.vertexShader)).size).toBe(1);
    expect([shared.uMinPx.value, shared.uMaxPx.value]).toEqual([ADAPTIVE_MIN_PX, ADAPTIVE_MAX_PX]);
    const before = [...mats];
    shared.uClip.value = true;
    shared.uZMin.value = 3;
    shared.uZMax.value = 6;
    shared.uAdaptive.value = true;
    for (const m of mats) expect([m.uniforms['uClip']!.value, m.uniforms['uZMin']!.value, m.uniforms['uZMax']!.value, m.uniforms['uAdaptive']!.value]).toEqual([true, 3, 6, true]);
    expect(mats.every((m, i) => m === before[i])).toBe(true);
  });

  it('UT-761 c 頂点シェーダの原文', () => {
    const src = CLOUD_VERTEX_SHADER.replace(/\s+/g, ' ');
    expect(src).toContain('vec4 world = modelMatrix * vec4(position, 1.0);');
    // 下端以上・上端未満を残す(外を描かない)。
    expect(src).toContain('if (uClip && (world.z < uZMin || world.z >= uZMax))');
    expect(src).toContain('float px = uAdaptive ? adaptivePointPx(uSpacing, uProjScale, -mv.z, uMinPx, uMaxPx) : uFixedPx;');
    expect(src).toContain('gl_PointSize = px * uPixelRatio;');
    expect(CLOUD_VERTEX_SHADER).toContain(ADAPTIVE_POINT_PX_GLSL);
  });
});
