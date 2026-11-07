// 点の材質と色の管理(詳細設計 §1.5・§5.6)。
import { readFileSync, readdirSync } from 'node:fs';
import { join } from 'node:path';
import { Scene } from 'three';
import { describe, expect, it } from 'vitest';
import { CLOUD_FRAGMENT_SHADER, CLOUD_VERTEX_SHADER, createCloudMaterial, createSharedUniforms, setCeilingPlane, setCropMatrix } from '../../../src/renderer/view/cloud-material.ts';
import { CloudView } from '../../../src/renderer/view/cloud-view.ts';
import { DOLLHOUSE_BACKFACE_DOT } from '../../../src/renderer/view/dollhouse-cull.ts';

describe('cloud-material', () => {
  it('UT-252 シェーダは modelViewMatrix を使い、点の大きさと頂点の色と切り取りだけを持つ', () => {
    const shared = createSharedUniforms();
    const material = createCloudMaterial(shared);
    const vs = material.vertexShader;
    expect(vs).toContain('vec4 mvPosition = modelViewMatrix * vec4(position, 1.0);');
    expect(vs).toContain('gl_Position = projectionMatrix * mvPosition;');
    expect(vs).not.toMatch(/\bmodelMatrix\b/);
    expect(vs).not.toMatch(/\bviewMatrix\b/);
    expect(material.vertexColors).toBe(true);
    // uniform は点の大きさ(固定・減衰)と画素比とクロップ・階の切り取り・ドールハウスと点群の表示の設定(点の色・単色の色・範囲・不透明度。詳細設計 §47.4)とスペースクリア(詳細設計 §62.5)だけで、プレビュー・強調を持たない(詳細設計 §10.5・§12.5・§12.12・§12.13)。
    expect([...(vs + CLOUD_FRAGMENT_SHADER).matchAll(/uniform\s+\w+\s+(\w+)/g)].map((m) => m[1])).toEqual(['uFixedPx', 'uPixelRatio', 'uCrop', 'uCropMatrix', 'uCeiling', 'uCeilingPlane', 'uDollhouse', 'uBackfaceDot', 'uNormals', 'uAttenuated', 'uAttenuatedSize', 'uViewportHeight', 'uColorMode', 'uDatasetColor', 'uMonoColor', 'uRangeFar', 'uHideCount', 'uHideTable', 'uHideMatrix', 'uOpacity']);
    expect(Object.keys(material.uniforms)).toEqual(['uFixedPx', 'uPixelRatio', 'uCrop', 'uCeiling', 'uDollhouse', 'uBackfaceDot', 'uAttenuated', 'uAttenuatedSize', 'uViewportHeight', 'uColorMode', 'uMonoColor', 'uOpacity', 'uRangeFar', 'uHideCount', 'uHideTable', 'uCropMatrix', 'uCeilingPlane', 'uNormals', 'uDatasetColor', 'uHideMatrix']);
    expect(vs + CLOUD_FRAGMENT_SHADER).not.toMatch(/preview|highlight/i);
    // 共有の uniform は全ノードで同じ物で、設定で変えられる。
    for (const name of ['uFixedPx', 'uPixelRatio', 'uCrop']) expect(material.uniforms[name]).toBe(shared[name]);
    const view = new CloudView(new Scene(), { loadNode: () => new Promise(() => undefined), loadProxy: () => new Promise(() => undefined) }, { stats: () => undefined, changed: () => undefined });
    view.setPointSize(5);
    expect(view.sharedUniforms.uFixedPx.value).toBe(5);
    material.dispose();
  });

  it('UT-253 色の管理を切る', () => {
    const dir = join(process.cwd(), 'src/renderer/view');
    const sources = readdirSync(dir).filter((f) => f.endsWith('.ts')).map((f) => readFileSync(join(dir, f), 'utf8'));
    expect(sources.some((s) => s.includes('ColorManagement.enabled = false'))).toBe(true);
  });
});

describe('UT-839 シェーダは共有の uCrop が真のときだけ K × (l, 1) の 3 軸のどれかが 1 を超える点を捨てる', () => {
  it('uCrop は 2 つの材質で同じ物、uCropMatrix はノードごとに別', () => {
    const shared = createSharedUniforms();
    const a = createCloudMaterial(shared);
    const b = createCloudMaterial(shared);
    expect(a.uniforms.uCrop).toBe(b.uniforms.uCrop);
    expect(a.uniforms.uCropMatrix).not.toBe(b.uniforms.uCropMatrix);
    setCropMatrix(a, [1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12]);
    // three の行列は列優先で持つ。
    expect([...a.uniforms.uCropMatrix.value.elements]).toEqual([1, 5, 9, 0, 2, 6, 10, 0, 3, 7, 11, 0, 4, 8, 12, 1]);
    expect([...b.uniforms.uCropMatrix.value.elements]).toEqual([1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1]);
    a.dispose();
    b.dispose();
  });

  it('判定は uCrop の条件の内で、abs の 3 軸と 1.0 を比べ、modelMatrix を使わない', () => {
    const block = /if \(uCrop\) \{([\s\S]*?)\n  \}/.exec(CLOUD_VERTEX_SHADER)![1]!;
    expect(block).toContain('(uCropMatrix * vec4(position, 1.0)).xyz');
    expect(block).toContain('any(greaterThan(abs(q), vec3(1.0)))');
    expect(CLOUD_VERTEX_SHADER).not.toMatch(/\bmodelMatrix\b/);
    // 判定の外では uCropMatrix を使わない。
    expect(CLOUD_VERTEX_SHADER.replace(block, '').match(/uCropMatrix/g)).toHaveLength(1);
  });
});

describe('UT-1027 材質は共有の uCeiling とノードごとの uCeilingPlane で天井より上の点を捨てる', () => {
  it('1〜3', () => {
    const shared = createSharedUniforms();
    const a = createCloudMaterial(shared);
    const b = createCloudMaterial(shared);
    expect(a.uniforms.uCeiling).toBe(b.uniforms.uCeiling);
    expect(a.uniforms.uCeiling).toBe(shared.uCeiling);
    expect(shared.uCeiling.value).toBe(false);
    expect(a.uniforms.uCeilingPlane).not.toBe(b.uniforms.uCeilingPlane);
    setCeilingPlane(a, [1, 2, 3, 4]);
    expect(a.uniforms.uCeilingPlane.value.toArray()).toEqual([1, 2, 3, 4]);
    expect(b.uniforms.uCeilingPlane.value.toArray()).toEqual([0, 0, 0, 0]);
    // 天井の判定は uCeiling が真で dot(P.xyz, position) + P.w > 0 の点を、クロップの外と同じ形で捨てる。
    const vs = a.vertexShader;
    const ceiling = /if \(uCeiling && dot\(uCeilingPlane\.xyz, position\) \+ uCeilingPlane\.w > 0\.0\) \{([\s\S]*?)\}/.exec(vs);
    expect(ceiling).not.toBeNull();
    const discard = (body: string) => body.replace(/\/\/.*\n/g, '').replace(/\s+/g, ' ').trim();
    const crop = /if \(any\(greaterThan\(abs\(q\), vec3\(1\.0\)\)\)\) \{([\s\S]*?)\}/.exec(vs);
    expect(discard(ceiling![1]!)).toBe(discard(crop![1]!));
    expect(discard(ceiling![1]!)).toContain('gl_PointSize = 0.0; return;');
  });
});

describe('UT-1067 材質は共有の uDollhouse と uBackfaceDot、ノードごとの uNormals を持ち、シェーダが判定と同じ閾値を使う', () => {
  it('a〜c', () => {
    const shared = createSharedUniforms();
    expect(shared.uDollhouse.value).toBe(false);
    expect(shared.uBackfaceDot.value).toBe(DOLLHOUSE_BACKFACE_DOT);
    const a = createCloudMaterial(shared, true);
    const b = createCloudMaterial(shared, false);
    expect(a.uniforms.uNormals.value).toBe(true);
    expect(b.uniforms.uNormals.value).toBe(false);
    expect(createCloudMaterial(shared).uniforms.uNormals.value).toBe(false);
    expect(a.uniforms.uDollhouse).toBe(shared.uDollhouse);
    expect(a.uniforms.uDollhouse).toBe(b.uniforms.uDollhouse);
    const vs = a.vertexShader.replace(/\s+/g, ' ');
    expect(vs).toContain('vec3 viewVec = projectionMatrix[3][3] != 1.0 ? mvPosition.xyz : vec3(0.0, 0.0, -1.0);');
    expect(vs).toContain('if (uDollhouse && uNormals && length(normal) >= 0.5 && dot(normalize(normalMatrix * normal), normalize(viewVec)) > uBackfaceDot)');
  });
});

describe('UT-1073 材質は減衰の uniform を共有し、平行投影の減衰は奥行きで割らない', () => {
  it('a・d', () => {
    const shared = createSharedUniforms();
    expect(shared.uAttenuated.value).toBe(true);
    expect(shared.uAttenuatedSize.value).toBeCloseTo(0.7 / 23, 12);
    expect(shared.uViewportHeight.value).toBe(1);
    const vs = createCloudMaterial(shared).vertexShader.replace(/\s+/g, ' ');
    expect(vs).toContain('if (uAttenuated) {');
    expect(vs).toContain('float depth = projectionMatrix[3][3] != 1.0 ? max(-mvPosition.z, 1e-6) : 1.0;');
    expect(vs).toContain('float projFactor = 0.5 * uViewportHeight * uPixelRatio * projectionMatrix[1][1] / depth;');
    expect(vs).toContain('gl_PointSize = clamp(uAttenuatedSize * projFactor, 2.0 * uPixelRatio, 50.0 * uPixelRatio);');
    expect(vs).toContain('gl_PointSize = uFixedPx * uPixelRatio;');
  });
});
