// 点の材質(詳細設計 §4.23)。ノードごとに 1 つの ShaderMaterial を作り、同じシェーダの文字列で three のプログラムを共有させる。
// 全ノードで共有する値は 1 つの { value } の組を全材質の uniforms に同じ参照で入れ、ノードの値(点の間隔 s)だけを材質ごとに持つ。
import { ShaderMaterial, type IUniform } from 'three';
import { ADAPTIVE_MAX_PX, ADAPTIVE_MIN_PX, ADAPTIVE_POINT_PX_GLSL } from './point-size.ts';

/** 全ノードで共有する uniform。 */
export interface SharedCloudUniforms {
  readonly [name: string]: IUniform;
  /** 階の範囲の下端と上端(サイト座標の z。下端を含み上端を含まない)。 */
  readonly uZMin: IUniform<number>;
  readonly uZMax: IUniform<number>;
  /** 切り取りの有無。 */
  readonly uClip: IUniform<boolean>;
  /** 点の大きさの別(真がアダプティブ)。 */
  readonly uAdaptive: IUniform<boolean>;
  /** 固定の px。 */
  readonly uFixedPx: IUniform<number>;
  /** 投影の倍率 H / (2 tan(θ / 2))。 */
  readonly uProjScale: IUniform<number>;
  /** 挟む px の下限と上限。 */
  readonly uMinPx: IUniform<number>;
  readonly uMaxPx: IUniform<number>;
  /** 画素比。 */
  readonly uPixelRatio: IUniform<number>;
}

export function createSharedUniforms(): SharedCloudUniforms {
  return {
    uZMin: { value: 0 },
    uZMax: { value: 0 },
    uClip: { value: false },
    uAdaptive: { value: false },
    uFixedPx: { value: 2 },
    uProjScale: { value: 1 },
    uMinPx: { value: ADAPTIVE_MIN_PX },
    uMaxPx: { value: ADAPTIVE_MAX_PX },
    uPixelRatio: { value: 1 },
  };
}

export const CLOUD_VERTEX_SHADER = `
uniform float uZMin;
uniform float uZMax;
uniform bool uClip;
uniform bool uAdaptive;
uniform float uFixedPx;
uniform float uProjScale;
uniform float uMinPx;
uniform float uMaxPx;
uniform float uPixelRatio;
uniform float uSpacing;
varying vec3 vColor;
${ADAPTIVE_POINT_PX_GLSL}
void main() {
  vec4 world = modelMatrix * vec4(position, 1.0);
  if (uClip && (world.z < uZMin || world.z >= uZMax)) {
    // 切り取りの空間の外へ置いて描かない。
    gl_Position = vec4(2.0, 2.0, 2.0, 1.0);
    gl_PointSize = 0.0;
    vColor = vec3(0.0);
    return;
  }
  vec4 mv = viewMatrix * world;
  gl_Position = projectionMatrix * mv;
  float px = uAdaptive ? adaptivePointPx(uSpacing, uProjScale, -mv.z, uMinPx, uMaxPx) : uFixedPx;
  gl_PointSize = px * uPixelRatio;
  vColor = color;
}
`;

export const CLOUD_FRAGMENT_SHADER = `
varying vec3 vColor;
void main() {
  gl_FragColor = vec4(vColor, 1.0);
}
`;

/** ノードの材質(点の間隔 s を持つ)。 */
export function createCloudMaterial(shared: SharedCloudUniforms, spacing: number): ShaderMaterial {
  return new ShaderMaterial({
    uniforms: { ...shared, uSpacing: { value: spacing } },
    vertexShader: CLOUD_VERTEX_SHADER,
    fragmentShader: CLOUD_FRAGMENT_SHADER,
    vertexColors: true,
  });
}

/** 材質の点の間隔を書き換える。 */
export function setMaterialSpacing(material: ShaderMaterial, spacing: number): void {
  (material.uniforms['uSpacing'] as IUniform<number>).value = spacing;
}
