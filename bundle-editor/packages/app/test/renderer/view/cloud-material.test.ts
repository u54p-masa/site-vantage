// renderer/view/cloud-material.ts(詳細設計 §4.23・§4.34・§4.48。test-unit/app-floors.yml の UT-761、app-cloud-crop.yml の UT-821、app-cloud-color-mode.yml の UT-1031・UT-1032、app-cloud-process-preview.yml の UT-1074)。
import { Color, Matrix4 } from 'three';
import { describe, expect, it } from 'vitest';
import { CLOUD_COLOR_MODE, CLOUD_FRAGMENT_SHADER, CLOUD_VERTEX_SHADER, createCloudMaterial, createSharedUniforms, datasetColorRgb, setMaterialDatasetColor } from '../../../src/renderer/view/cloud-material.ts';
import { setMaterialTranslucent } from '../../../src/renderer/view/cloud-material.ts';
import { ADAPTIVE_MAX_PX, ADAPTIVE_MIN_PX, ADAPTIVE_POINT_PX_GLSL } from '../../../src/renderer/view/point-size.ts';

const SHARED = ['uAdaptive', 'uAttenuated', 'uFixedPx', 'uProjScale', 'uMinPx', 'uMaxPx', 'uPixelRatio'] as const;

describe('UT-761 点の材質はノードごとに作り、共有の uniform は全材質で同じ参照・点の間隔 s だけ材質ごとで、階の範囲の uniform を持たない', () => {
  it('UT-761 a・b', () => {
    const shared = createSharedUniforms();
    const mats = [0.5, 0.25, 0.125].map((s) => createCloudMaterial(shared, s, [1, 1, 1]));
    for (const name of SHARED) for (const m of mats) expect(m.uniforms[name]).toBe(shared[name]);
    expect(mats.map((m) => m.uniforms['uSpacing']!.value)).toEqual([0.5, 0.25, 0.125]);
    expect(new Set(mats.map((m) => m.vertexShader)).size).toBe(1);
    expect([shared.uMinPx.value, shared.uMaxPx.value]).toEqual([ADAPTIVE_MIN_PX, ADAPTIVE_MAX_PX]);
    const before = [...mats];
    shared.uAdaptive.value = true;
    shared.uFixedPx.value = 4;
    for (const m of mats) expect([m.uniforms['uAdaptive']!.value, m.uniforms['uFixedPx']!.value]).toEqual([true, 4]);
    for (const name of ['uZMin', 'uZMax', 'uClip']) for (const m of mats) expect(name in m.uniforms).toBe(false);
    expect(mats.every((m, i) => m === before[i])).toBe(true);
  });

  it('UT-761 c 頂点シェーダの原文', () => {
    const src = CLOUD_VERTEX_SHADER.replace(/\s+/g, ' ');
    expect(src).toContain('vec4 world = modelMatrix * vec4(position, 1.0);');
    for (const word of ['uZMin', 'uZMax', 'uClip']) expect(src).not.toContain(word);
    expect(src).toContain('float depth = uOrtho ? 1.0 : -mv.z;');
    expect(src).toContain(': uAdaptive ? adaptivePointPx(uSpacing, uProjScale, depth, uMinPx, uMaxPx) : uFixedPx;');
    expect(src).toContain('float px = uAttenuated ? adaptivePointPx(');
    expect(src).toContain('gl_PointSize = px * overlapPointScale() * uPixelRatio;');
    expect(CLOUD_VERTEX_SHADER).toContain(ADAPTIVE_POINT_PX_GLSL);
  });
});

describe('UT-821 点の頂点シェーダはクロップが有効なとき箱の逆の変換を当てた 3 軸のどれかの絶対値が 1 を超える点を描かず、オルソでは奥行きを 1 にして投影の倍率を当てる', () => {
  it('UT-821 1・2. a・b 共有の uniform', () => {
    const shared = createSharedUniforms();
    const mats = [createCloudMaterial(shared, 1, [1, 1, 1]), createCloudMaterial(shared, 0.5, [1, 1, 1])];
    for (const name of ['uCrop', 'uCropInverse', 'uOrtho'] as const) for (const m of mats) expect(m.uniforms[name]).toBe(shared[name]);
    const before = [...mats];
    shared.uCrop.value = true;
    shared.uCropInverse.value.copy(new Matrix4().makeTranslation(1, 2, 3));
    for (const m of mats) expect((m.uniforms['uCropInverse']!.value as Matrix4).elements[12]).toBe(1);
    expect(mats.every((m, i) => m === before[i])).toBe(true);
  });

  it('UT-821 3. c 頂点シェーダの原文', () => {
    const src = CLOUD_VERTEX_SHADER.replace(/\s+/g, ' ');
    // modelMatrix を当てたサイト座標(world)に逆の変換を当て、クロップが無効なら比べない。
    expect(src).toMatch(/if \(uCrop\) \{ (?:\/\/.*?。 )?vec3 c = \(uCropInverse \* world\)\.xyz;/);
    // 絶対値と 1 を「超えたら描かない」で比べる(1 以上で捨てる形ではない)。
    expect(src).toContain('if (abs(c.x) > 1.0 || abs(c.y) > 1.0 || abs(c.z) > 1.0) outside = true;');
    expect(src).not.toMatch(/abs\(c\.[xyz]\) >= 1\.0/);
    expect(src).toContain('float depth = uOrtho ? 1.0 : -mv.z;');
  });
});

describe('UT-1031 点の色の選び方は共有の uColorMode(既定 0 = カラー)、データセットの色は材質ごとの uDatasetColor で持ち、色の換算は #rrggbb を 255 で割った成分', () => {
  it('UT-1031 1 datasetColorRgb', () => {
    expect(datasetColorRgb('#56b4e9')).toEqual([0x56 / 255, 0xb4 / 255, 0xe9 / 255]);
    expect(datasetColorRgb('#000000')).toEqual([0, 0, 0]);
    expect(datasetColorRgb('#ffffff')).toEqual([1, 1, 1]);
    expect(datasetColorRgb('#d55e00')).toEqual([0xd5 / 255, 0x5e / 255, 0]);
    expect(CLOUD_COLOR_MODE).toEqual({ rgb: 0, dataset: 1 });
  });

  it('UT-1031 2 共有の uColorMode と材質ごとの uDatasetColor・強調の印の既定の値', () => {
    const shared = createSharedUniforms();
    expect(shared.uColorMode.value).toBe(0);
    const a = createCloudMaterial(shared, 1, [0.1, 0.2, 0.3]);
    const b = createCloudMaterial(shared, 1, [0.4, 0.5, 0.6]);
    expect(a.uniforms['uColorMode']).toBe(shared.uColorMode);
    expect(b.uniforms['uColorMode']).toBe(shared.uColorMode);
    expect(a.uniforms['uDatasetColor']).not.toBe(b.uniforms['uDatasetColor']);
    const rgb = (m: typeof a): number[] => (m.uniforms['uDatasetColor']!.value as Color).toArray();
    expect([rgb(a), rgb(b)]).toEqual([[0.1, 0.2, 0.3], [0.4, 0.5, 0.6]]);
    expect((a.defaultAttributeValues as Record<string, number[]>)['aHighlight']).toEqual([0]);
    // 選び方は共有の値の書き換えだけで全材質に当たる。色の書き換えはその材質だけで、uniform の組は同じもの。
    shared.uColorMode.value = CLOUD_COLOR_MODE.dataset;
    expect([a.uniforms['uColorMode']!.value, b.uniforms['uColorMode']!.value]).toEqual([1, 1]);
    const before = a.uniforms['uDatasetColor']!.value as Color;
    setMaterialDatasetColor(a, [1, 0, 0.5]);
    expect(a.uniforms['uDatasetColor']!.value).toBe(before);
    expect([rgb(a), rgb(b)]).toEqual([[1, 0, 0.5], [0.4, 0.5, 0.6]]);
  });
});

describe('UT-1032 頂点シェーダは uColorMode が 1 で強調の印の無い点をデータセットの色の単色で、それ以外を頂点の色で描く', () => {
  it('UT-1032 原文', () => {
    const src = CLOUD_VERTEX_SHADER.replace(/\s+/g, ' ');
    expect(src).toContain('uniform int uColorMode;');
    expect(src).toContain('uniform vec3 uDatasetColor;');
    expect(src).toContain('attribute float aHighlight;');
    expect(src).toContain('vColor = (uColorMode == 1 && aHighlight < 0.5 && aPreview < 0.5) ? uDatasetColor : color;');
    expect(src.match(/vColor = /g)).toHaveLength(2);
    expect(src).toContain('vColor = vec3(0.0);');
    // 陰影を付けない(色に掛ける値が無い)。フラグメントは vColor をそのまま出す。
    expect(src).not.toMatch(/uDatasetColor \*|\* uDatasetColor|normal/);
    expect(CLOUD_FRAGMENT_SHADER.replace(/\s+/g, ' ')).toContain('gl_FragColor = vec4(vColor, uOpacity);');
  });
});

describe('UT-1074 点群のプレビューの印 aPreview は無いノードで 0 と読み、2 の点を切り取りの空間の外へ置き、1 の点はデータセットの色でも頂点の色で描く', () => {
  it('UT-1074 1. 既定の値と原文', () => {
    const material = createCloudMaterial(createSharedUniforms(), 1, [0, 0, 0]);
    expect((material.defaultAttributeValues as Record<string, number[]>)['aPreview']).toEqual([0]);
    const src = CLOUD_VERTEX_SHADER.replace(/\s+/g, ' ');
    expect(src).toContain('attribute float aPreview;');
    expect(src).toContain('if (aPreview > 1.5) outside = true;');
    expect(src).toContain('vColor = (uColorMode == 1 && aHighlight < 0.5 && aPreview < 0.5) ? uDatasetColor : color;');
    // 印を見るのは外に置く判定と色の選び方の 2 か所だけ。
    expect(src.match(/aPreview [<>]/g)).toHaveLength(2);
  });
});

describe('UT-1957 半透明の点は混ぜて描き、深度を書かない', () => {
  it('UT-1957 切り替えと戻し', () => {
    const m = createCloudMaterial(createSharedUniforms(), 1, [0, 0, 0]);
    expect([m.transparent, m.depthWrite]).toEqual([false, true]);
    setMaterialTranslucent(m, true);
    expect([m.transparent, m.depthWrite]).toEqual([true, false]);
    setMaterialTranslucent(m, false);
    expect([m.transparent, m.depthWrite]).toEqual([false, true]);
  });
});
