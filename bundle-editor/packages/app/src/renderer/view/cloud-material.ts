// 点の材質(詳細設計 §4.23)。ノードごとに 1 つの ShaderMaterial を作り、同じシェーダの文字列で three のプログラムを共有させる。
// 全ノードで共有する値は 1 つの { value } の組を全材質の uniforms に同じ参照で入れ、ノードの値(点の間隔 s・データセットの色)だけを材質ごとに持つ。
// 点の色は共有の uColorMode で頂点の色とデータセットの色から選ぶ(§4.48)。強調の点(aHighlight が 1)はどちらでも頂点の色で描く。
// 重なりの整理(§4.73)は印 aOverlap で勝者でない点を描かず、勝者の点を少し大きく描く(uOverlapOn が偽なら印を見ない)。
// 点群のプレビューの印 aPreview(§4.53。cloud-preview-apply.ts の PREVIEW_MARK)が 2 の点は描かず、1 の点(塗った点)はどちらでも頂点の色で描く。
import { Color, Matrix4, ShaderMaterial, type IUniform } from 'three';
import { OVERLAP_ATTRIBUTE, OVERLAP_GLSL } from './cloud-overlap.ts';
import { ADAPTIVE_MAX_PX, ADAPTIVE_MIN_PX, ADAPTIVE_POINT_PX_GLSL, ATTENUATED_MAX_PX, ATTENUATED_MIN_PX, ATTENUATED_POINT_M } from './point-size.ts';

/** 全ノードで共有する uniform。 */
export interface SharedCloudUniforms {
  readonly [name: string]: IUniform;
  /** クロップの有無と箱の逆の変換(サイト座標 → 半分の辺を 1 とする箱の座標。詳細設計 §4.34)。 */
  readonly uCrop: IUniform<boolean>;
  readonly uCropInverse: IUniform<Matrix4>;
  /** オルソか(アダプティブの奥行きを 1 にする)。 */
  readonly uOrtho: IUniform<boolean>;
  /** 点の大きさの別(真がアダプティブ)。 */
  readonly uAdaptive: IUniform<boolean>;
  readonly uAttenuated: IUniform<boolean>;
  /** 点の不透明度(1 で不透明)。 */
  readonly uOpacity: IUniform<number>;
  /** 固定の px。 */
  readonly uFixedPx: IUniform<number>;
  /** 投影の倍率(パースペクティブは H / (2 tan(θ / 2))、オルソは H ÷ orthoHeight)。 */
  readonly uProjScale: IUniform<number>;
  /** 挟む px の下限と上限。 */
  readonly uMinPx: IUniform<number>;
  readonly uMaxPx: IUniform<number>;
  /** 画素比。 */
  readonly uPixelRatio: IUniform<number>;
  /** 点の色の選び方(CLOUD_COLOR_MODE の値。0 はカラー、1 はデータセットの色)。 */
  readonly uColorMode: IUniform<number>;
  /** 重なりの整理を当てるか(§4.73)。 */
  readonly uOverlapOn: IUniform<boolean>;
}

/** 点の色の選び方 → uColorMode の値。 */
export const CLOUD_COLOR_MODE = { rgb: 0, dataset: 1 } as const;

/** '#rrggbb' を各成分 0〜1 の [r, g, b] へ(three の色の管理を通さない)。 */
export function datasetColorRgb(hex: string): [number, number, number] {
  const v = Number.parseInt(hex.slice(1), 16);
  return [((v >> 16) & 0xff) / 255, ((v >> 8) & 0xff) / 255, (v & 0xff) / 255];
}

export function createSharedUniforms(): SharedCloudUniforms {
  return {
    uCrop: { value: false },
    uCropInverse: { value: new Matrix4() },
    uOrtho: { value: false },
    uAdaptive: { value: false },
    uAttenuated: { value: false },
    uOpacity: { value: 1 },
    uFixedPx: { value: 2 },
    uProjScale: { value: 1 },
    uMinPx: { value: ADAPTIVE_MIN_PX },
    uMaxPx: { value: ADAPTIVE_MAX_PX },
    uPixelRatio: { value: 1 },
    uColorMode: { value: CLOUD_COLOR_MODE.rgb },
    uOverlapOn: { value: false },
  };
}

export const CLOUD_VERTEX_SHADER = `
uniform bool uCrop;
uniform mat4 uCropInverse;
uniform bool uOrtho;
uniform bool uAdaptive;
uniform bool uAttenuated;
uniform float uFixedPx;
uniform float uProjScale;
uniform float uMinPx;
uniform float uMaxPx;
uniform float uPixelRatio;
uniform float uSpacing;
uniform int uColorMode;
uniform vec3 uDatasetColor;
attribute float aHighlight;
attribute float aPreview;
varying vec3 vColor;
${ADAPTIVE_POINT_PX_GLSL}
${OVERLAP_GLSL}
void main() {
  vec4 world = modelMatrix * vec4(position, 1.0);
  bool outside = false;
  // 点群のプレビューで落とす点(aPreview が 2)。
  if (aPreview > 1.5) outside = true;
  // 重なりの整理で勝者でない点。
  if (overlapDrops()) outside = true;
  if (uCrop) {
    // 箱の座標で 3 軸のどれかの絶対値が 1 を超えたら箱の外。
    vec3 c = (uCropInverse * world).xyz;
    if (abs(c.x) > 1.0 || abs(c.y) > 1.0 || abs(c.z) > 1.0) outside = true;
  }
  if (outside) {
    // 切り取りの空間の外へ置いて描かない。
    gl_Position = vec4(2.0, 2.0, 2.0, 1.0);
    gl_PointSize = 0.0;
    vColor = vec3(0.0);
    return;
  }
  vec4 mv = viewMatrix * world;
  gl_Position = projectionMatrix * mv;
  float depth = uOrtho ? 1.0 : -mv.z;
  float px = uAttenuated ? adaptivePointPx(${ATTENUATED_POINT_M.toFixed(4)}, uProjScale, depth, ${ATTENUATED_MIN_PX.toFixed(1)}, ${ATTENUATED_MAX_PX.toFixed(1)}) : uAdaptive ? adaptivePointPx(uSpacing, uProjScale, depth, uMinPx, uMaxPx) : uFixedPx;
  gl_PointSize = px * overlapPointScale() * uPixelRatio;
  // データセットの色は単色(陰影なし)。強調の点とプレビューで塗った点は頂点の色のまま。
  vColor = (uColorMode == 1 && aHighlight < 0.5 && aPreview < 0.5) ? uDatasetColor : color;
}
`;

export const CLOUD_FRAGMENT_SHADER = `
uniform float uOpacity;
varying vec3 vColor;
void main() {
  gl_FragColor = vec4(vColor, uOpacity);
}
`;

/** ノードの材質(点の間隔 s・データセットの色を持つ)。 */
export function createCloudMaterial(shared: SharedCloudUniforms, spacing: number, datasetColor: readonly [number, number, number]): ShaderMaterial {
  const material = new ShaderMaterial({
    uniforms: { ...shared, uSpacing: { value: spacing }, uDatasetColor: { value: new Color(datasetColor[0], datasetColor[1], datasetColor[2]) } },
    vertexShader: CLOUD_VERTEX_SHADER,
    fragmentShader: CLOUD_FRAGMENT_SHADER,
    vertexColors: true,
  });
  // 強調の印・プレビューの印・重なりの整理の印の無いノードは 0 として読む(three が vertexAttrib1fv で入れる)。
  (material.defaultAttributeValues as Record<string, number[]>)['aHighlight'] = [0];
  (material.defaultAttributeValues as Record<string, number[]>)['aPreview'] = [0];
  (material.defaultAttributeValues as Record<string, number[]>)[OVERLAP_ATTRIBUTE] = [0];
  return material;
}

/** 半透明なら重ねて混ぜ、深度を書かない(奥の点と点群の裏のマスクが透ける)。 */
export function setMaterialTranslucent(material: ShaderMaterial, translucent: boolean): void {
  if (material.transparent === translucent) return;
  material.transparent = translucent;
  material.depthWrite = !translucent;
  material.needsUpdate = true;
}

/** 材質のデータセットの色を書き換える(成分だけ。材質は作り直さない)。 */
export function setMaterialDatasetColor(material: ShaderMaterial, rgb: readonly [number, number, number]): void {
  (material.uniforms['uDatasetColor'] as IUniform<Color>).value.setRGB(rgb[0], rgb[1], rgb[2]);
}

/** 材質の点の間隔を書き換える。 */
export function setMaterialSpacing(material: ShaderMaterial, spacing: number): void {
  (material.uniforms['uSpacing'] as IUniform<number>).value = spacing;
}
