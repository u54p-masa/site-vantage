// 光を受ける材質の出力の符号化(model3d-layer.ts、詳細設計 §14.6.1、機能設計 §13.18.2)。WebGL の無い Node で three の材質と ShaderLib の文字列だけを見る。
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it, vi } from 'vitest';
import {
  BoxGeometry,
  Group,
  LineBasicMaterial,
  Mesh,
  MeshBasicMaterial,
  MeshLambertMaterial,
  MeshPhongMaterial,
  MeshStandardMaterial,
  Scene,
  ShaderLib,
  type Material,
  type WebGLProgramParametersWithUniforms,
  type WebGLRenderer,
} from 'three';
import {
  LIT_OUTPUT_CACHE_KEY,
  LIT_OUTPUT_VERTEX_SRGB_CACHE_KEY,
  Model3dLayer,
  type Model3dLayerEngine,
  applyLitOutputEncoding,
  applyLitOutputEncodingTo,
  applyResolvedLoadCorrections,
  encodeLitOutputShader,
} from '../../../../src/renderer/view/model3d/model3d-layer.ts';

const OETF_LINE = 'gl_FragColor = sRGBTransferOETF( gl_FragColor );';
const count = (text: string, part: string): number => text.split(part).length - 1;
const hasOwn = (m: Material, key: string): boolean => Object.prototype.hasOwnProperty.call(m, key);

/** onBeforeCompile に渡す shader の偽(断片シェーダだけを持つ)。 */
function compile(material: Material, fragmentShader: string): string {
  const shader = { fragmentShader, vertexShader: '', uniforms: {} } as unknown as WebGLProgramParametersWithUniforms;
  material.onBeforeCompile(shader, {} as WebGLRenderer);
  return shader.fragmentShader;
}

function engine(): Model3dLayerEngine {
  return { scene: new Scene(), beforeEachRender: () => () => undefined, requestRender: vi.fn() };
}

describe('UT-1447 光を受ける材質の断片シェーダは出力の後で sRGB へ符号化し、頂点色の復号は指定したときだけ、2 回通しても 1 回と同じ', () => {
  for (const [name, source] of [['standard', ShaderLib.standard.fragmentShader], ['lambert', ShaderLib.lambert.fragmentShader]] as const) {
    it(`${name}: 既定は符号化の行を colorspace_fragment の直後に 1 回足し、頂点色を復号しない`, () => {
      const out = encodeLitOutputShader(source);
      expect(count(out, OETF_LINE)).toBe(1);
      const at = out.indexOf('#include <colorspace_fragment>');
      expect(out.indexOf(OETF_LINE)).toBeGreaterThan(at);
      expect(out.slice(at, out.indexOf(OETF_LINE)).split('\n')).toHaveLength(2);
      expect(out).toContain('#include <color_fragment>');
      expect(out).not.toContain('sRGBTransferEOTF');
      expect(encodeLitOutputShader(out)).toBe(out);
    });

    it(`${name}: decodeVertexColors 真なら color_fragment を頂点色の復号に置き換える`, () => {
      const out = encodeLitOutputShader(source, { decodeVertexColors: true });
      expect(count(out, OETF_LINE)).toBe(1);
      expect(out).not.toContain('#include <color_fragment>');
      expect(out).toContain('#if defined( USE_COLOR_ALPHA )');
      expect(out).toContain('diffuseColor *= sRGBTransferEOTF( vColor );');
      expect(out).toContain('#elif defined( USE_COLOR )');
      expect(out).toContain('diffuseColor.rgb *= sRGBTransferEOTF( vec4( vColor, 1.0 ) ).rgb;');
      expect(encodeLitOutputShader(out, { decodeVertexColors: true })).toBe(out);
    });
  }

  it('colorspace_fragment を持たない文字列は入力のまま', () => {
    const src = 'void main() { gl_FragColor = vec4( 1.0 ); }';
    expect(encodeLitOutputShader(src, { decodeVertexColors: true })).toBe(src);
  });
});

describe('UT-1448 符号化は光を受ける材質にだけ当たり、customProgramCacheKey で頂点色の扱いごとにプログラムを分け、2 回当てても 1 回と同じ', () => {
  it('光を受ける 3 つの材質に当たり、光を受けない材質には当たらない', () => {
    for (const m of [new MeshStandardMaterial(), new MeshLambertMaterial(), new MeshPhongMaterial()]) {
      expect(applyLitOutputEncoding(m)).toBe(true);
      expect(m.customProgramCacheKey()).toBe(LIT_OUTPUT_CACHE_KEY);
    }
    const vc = new MeshLambertMaterial({ vertexColors: true });
    expect(applyLitOutputEncoding(vc, { decodeVertexColors: true })).toBe(true);
    expect(vc.customProgramCacheKey()).toBe(LIT_OUTPUT_VERTEX_SRGB_CACHE_KEY);
    for (const m of [new MeshBasicMaterial(), new LineBasicMaterial()]) {
      expect(applyLitOutputEncoding(m)).toBe(false);
      expect(hasOwn(m, 'onBeforeCompile')).toBe(false);
    }
  });

  it('2 回当てても符号化の行は 1 回だけ', () => {
    const m = new MeshStandardMaterial();
    expect(applyLitOutputEncoding(m)).toBe(true);
    expect(applyLitOutputEncoding(m, { decodeVertexColors: true })).toBe(false);
    expect(m.customProgramCacheKey()).toBe(LIT_OUTPUT_CACHE_KEY);
    const out = compile(m, ShaderLib.standard.fragmentShader);
    expect(count(out, OETF_LINE)).toBe(1);
    expect(out).toContain('#include <color_fragment>');
  });

  it('もとの onBeforeCompile も呼び、鍵はもとの鍵の後ろに足す', () => {
    const m = new MeshLambertMaterial();
    const own = vi.fn();
    m.onBeforeCompile = own;
    m.customProgramCacheKey = () => 'own';
    applyLitOutputEncoding(m, { decodeVertexColors: true });
    const out = compile(m, ShaderLib.lambert.fragmentShader);
    expect(own).toHaveBeenCalledTimes(1);
    expect(count(out, OETF_LINE)).toBe(1);
    expect(m.customProgramCacheKey()).toBe(`own|${LIT_OUTPUT_VERTEX_SRGB_CACHE_KEY}`);
  });

  it('applyLitOutputEncodingTo は木の下の光を受ける材質の数を返す(配列の材質も数える)', () => {
    const root = new Group();
    root.add(new Mesh(new BoxGeometry(), new MeshStandardMaterial()));
    root.add(new Mesh(new BoxGeometry(), [new MeshLambertMaterial(), new MeshBasicMaterial()]));
    expect(applyLitOutputEncodingTo(root)).toBe(2);
    expect(applyLitOutputEncodingTo(root)).toBe(0);
  });
});

describe('UT-1449 層は足したモデルの中身と座標軸の材質に符号化を当て、ローダの結果や補正の経路(プレビューと共有)には当てない', () => {
  it('中身の光を受ける材質と座標軸に当たり、MeshBasicMaterial と補正だけの経路には当たらない', () => {
    const layer = new Model3dLayer(engine());
    const lit = new MeshStandardMaterial({ color: 0xff6600 });
    const basic = new MeshBasicMaterial();
    const content = new Group();
    content.add(new Mesh(new BoxGeometry(), lit), new Mesh(new BoxGeometry(), basic));
    layer.add('a', content, { leftToRight: false, upCorrection: 'y-up', originCorrection: 'none' }, { position: [0, 0, 0], quaternion: [0, 0, 0, 1], scale: [1, 1, 1] });
    expect(lit.customProgramCacheKey()).toBe(LIT_OUTPUT_CACHE_KEY);
    expect(hasOwn(basic, 'onBeforeCompile')).toBe(false);

    layer.setAxes('a', true);
    const axisMaterials: Material[] = [];
    layer.helpers.traverse((node) => {
      if (node.name !== 'sv-model3d-axes') return;
      node.traverse((c) => {
        if ((c as Mesh).isMesh) axisMaterials.push((c as Mesh).material as Material);
      });
    });
    expect(axisMaterials).toHaveLength(6);
    for (const m of axisMaterials) expect(m.customProgramCacheKey()).toBe(LIT_OUTPUT_CACHE_KEY);

    const previewMaterial = new MeshStandardMaterial();
    const preview = new Group();
    preview.add(new Mesh(new BoxGeometry(), previewMaterial));
    const correction = new Group();
    correction.add(preview);
    applyResolvedLoadCorrections(correction, { leftToRight: true, upCorrection: 'y-up', originCorrection: 'none' });
    expect(hasOwn(previewMaterial, 'onBeforeCompile')).toBe(false);
    layer.dispose();
  });
});

describe('UT-W862 符号化を当てるのは 3D 表示の層(3D モデル・メッシュ・タイル・部材)だけで、自前のレンダラ(プレビュー・メッシュの比較・メッシュの描き出し)には当てない', () => {
  const src = (path: string): string => readFileSync(join(process.cwd(), path), 'utf8');
  it.each(['src/renderer/view/mesh/mesh-layer.ts', 'src/renderer/view/mesh-tiled/tiled-layer.ts', 'src/renderer/view/bim/bim-object-layer.ts'])('%s は頂点色を復号して当てる', (path) => {
    expect(src(path)).toMatch(/applyLitOutputEncoding\([^)]*\{ decodeVertexColors: true \}\)/);
  });
  it.each(['src/renderer/view/model3d/preview-engine.ts', 'src/renderer/view/mesh/mesh-compare-view.ts', 'src/renderer/view/mesh/mesh-render.ts'])('%s は当てない', (path) => {
    expect(src(path)).not.toContain('applyLitOutputEncoding');
  });
});
