// パノラマの画質調整の GLSL(詳細設計 §68.5。単体試験仕様 test-unit/pano-adjust.yml の UT-7318)。
// 本体(SNIPPET)と宣言(DECLS)が mmview2 の pano-adjust-shader.ts(移植元 rvc-app2 の定数)と 1 文字も違わないことを、移植元の文字列の SHA-256 で見る
// (移植元のファイルはこのブランチに無いので、写したときの値を固定した。origin/moha-devel-main の ng-apps/projects/mmview2/src/app/pano-adjust/pano-adjust-shader.ts)。
import { createHash } from 'node:crypto';
import { describe, expect, it } from 'vitest';
import { PANO_ADJUST_ADAPTER, PANO_ADJUST_DECLS, PANO_ADJUST_SNIPPET, PANO_ADJUST_TAG, PANO_ADJUST_UNIFORMS } from '../../../src/renderer/view/pano-adjust-shader.ts';

const sha = (s: string): string => createHash('sha256').update(s).digest('hex');

describe('UT-7318 補正の本体と宣言は移植元と 1 文字も違わず、本体が前提にする名前を写真の球の側で用意する', () => {
  it('移植元と同じ', () => {
    expect(PANO_ADJUST_TAG).toBe('// rvc-pano-adjust');
    expect(PANO_ADJUST_SNIPPET.length).toBe(9190);
    expect(sha(PANO_ADJUST_SNIPPET)).toBe('3d53ddbef04a2d4e06f3132e63276aece12033d1092c463a53f3a8b074877bbe');
    expect(PANO_ADJUST_DECLS.length).toBe(877);
    expect(sha(PANO_ADJUST_DECLS)).toBe('16f86695797a1fd7cb32fe743bc617615a23ee1bef888bcb0162ae95d0120076');
    expect(PANO_ADJUST_SNIPPET.startsWith(PANO_ADJUST_TAG)).toBe(true);
  });
  it('前提の名前と uniform', () => {
    // 本体が読む IVION 側の名前(移植元の REQUIRED_SHADER_TOKENS のうち関数・定数)を用意する
    for (const s of ['const float blurStrength = 0.0;', 'float rvcDepthAt(vec2 uv) { return 0.0; }', 'vec4 rvcSample(sampler2D s, vec2 uv) { return textureLod(s, uv, 0.0); }', 'vec4 rvcSample(sampler2D s, vec2 uv, float lod)']) expect(PANO_ADJUST_ADAPTER, s).toContain(s);
    for (const s of ['texture2D(map, vUv', 'blurStrength', 'rvcDepthAt(vUv)', 'color.rgb = clamp(c, 0.0, 1.0);']) expect(PANO_ADJUST_SNIPPET, s).toContain(s);
    // 宣言の 17 個と入切 rvcOn
    expect(PANO_ADJUST_UNIFORMS).toHaveLength(18);
    for (const u of PANO_ADJUST_UNIFORMS.filter((n) => n !== 'rvcOn')) expect(PANO_ADJUST_DECLS, u).toMatch(new RegExp(`uniform \\w+ ${u};`));
  });
});
