// 点の材質(詳細設計 §1.5・§5.6)。固定 px と頂点の色だけを持つ。ノードごとに 1 つの ShaderMaterial を作り、同じシェーダの文字列で three のプログラムを共有させる。
// modelViewMatrix で変換する(three は倍精度で掛けてから渡すので、サイト座標が原点から遠くても桁が落ちない)。
import { ShaderMaterial, type IUniform } from 'three';

/** 全ノードで共有する uniform。 */
export interface SharedCloudUniforms {
  readonly [name: string]: IUniform;
  /** 固定の px。 */
  readonly uFixedPx: IUniform<number>;
  /** 画素比。 */
  readonly uPixelRatio: IUniform<number>;
}

export function createSharedUniforms(): SharedCloudUniforms {
  return { uFixedPx: { value: 2 }, uPixelRatio: { value: 1 } };
}

export const CLOUD_VERTEX_SHADER = `
uniform float uFixedPx;
uniform float uPixelRatio;
varying vec3 vColor;
void main() {
  gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
  gl_PointSize = uFixedPx * uPixelRatio;
  vColor = color;
}
`;

export const CLOUD_FRAGMENT_SHADER = `
varying vec3 vColor;
void main() {
  gl_FragColor = vec4(vColor, 1.0);
}
`;

export function createCloudMaterial(shared: SharedCloudUniforms): ShaderMaterial {
  return new ShaderMaterial({
    uniforms: shared,
    vertexShader: CLOUD_VERTEX_SHADER,
    fragmentShader: CLOUD_FRAGMENT_SHADER,
    vertexColors: true,
  });
}
