// 点の材質(詳細設計 §1.5・§5.6・§10.5)。固定 px と頂点の色、クロップの箱の切り取りを持つ。ノードごとに 1 つの ShaderMaterial を作り、
// 同じシェーダの文字列で three のプログラムを共有させる。modelViewMatrix で変換する(three は倍精度で掛けてから渡すので、サイト座標が原点から遠くても桁が落ちない)。
// クロップは、ノード基準の座標から箱の座標への行列 uCropMatrix(ノードごと。倍精度で合成して渡す)を当て、3 軸のどれかで絶対値が 1 を超える点を描かない。
import { Matrix4, ShaderMaterial, type IUniform } from 'three';

/** 全ノードで共有する uniform。 */
export interface SharedCloudUniforms {
  readonly [name: string]: IUniform;
  /** 固定の px。 */
  readonly uFixedPx: IUniform<number>;
  /** 画素比。 */
  readonly uPixelRatio: IUniform<number>;
  /** クロップ中か(偽なら uCropMatrix を見ない)。 */
  readonly uCrop: IUniform<boolean>;
}

/** ノードごとの uniform(共有の uniform は同じ参照のまま持つ)。 */
export interface CloudNodeUniforms extends SharedCloudUniforms {
  /** ノード基準の座標 → クロップの箱の座標(詳細設計 §10.5 の K)。 */
  readonly uCropMatrix: IUniform<Matrix4>;
}

export function createSharedUniforms(): SharedCloudUniforms {
  return { uFixedPx: { value: 2 }, uPixelRatio: { value: 1 }, uCrop: { value: false } };
}

export const CLOUD_VERTEX_SHADER = `
uniform float uFixedPx;
uniform float uPixelRatio;
uniform bool uCrop;
uniform mat4 uCropMatrix;
varying vec3 vColor;
void main() {
  vColor = color;
  if (uCrop) {
    vec3 q = (uCropMatrix * vec4(position, 1.0)).xyz;
    if (any(greaterThan(abs(q), vec3(1.0)))) {
      // 箱の外: 切り取りの空間の外へ置いて描かない。
      gl_Position = vec4(2.0, 2.0, 2.0, 1.0);
      gl_PointSize = 0.0;
      return;
    }
  }
  gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
  gl_PointSize = uFixedPx * uPixelRatio;
}
`;

export const CLOUD_FRAGMENT_SHADER = `
varying vec3 vColor;
void main() {
  gl_FragColor = vec4(vColor, 1.0);
}
`;

export function createCloudMaterial(shared: SharedCloudUniforms): ShaderMaterial & { uniforms: CloudNodeUniforms } {
  const uniforms: CloudNodeUniforms = { ...shared, uCropMatrix: { value: new Matrix4() } };
  return new ShaderMaterial({
    uniforms,
    vertexShader: CLOUD_VERTEX_SHADER,
    fragmentShader: CLOUD_FRAGMENT_SHADER,
    vertexColors: true,
  }) as ShaderMaterial & { uniforms: CloudNodeUniforms };
}

/** クロップの行列(行優先の 12 項目)を材質へ書く。 */
export function setCropMatrix(material: ShaderMaterial, k: readonly number[]): void {
  (material.uniforms as CloudNodeUniforms).uCropMatrix.value.set(k[0]!, k[1]!, k[2]!, k[3]!, k[4]!, k[5]!, k[6]!, k[7]!, k[8]!, k[9]!, k[10]!, k[11]!, 0, 0, 0, 1);
}
