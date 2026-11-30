// 点の材質(詳細設計 §1.5・§5.6・§10.5)。固定 px と頂点の色、クロップの箱の切り取りを持つ。ノードごとに 1 つの ShaderMaterial を作り、
// 同じシェーダの文字列で three のプログラムを共有させる。modelViewMatrix で変換する(three は倍精度で掛けてから渡すので、サイト座標が原点から遠くても桁が落ちない)。
// クロップは、ノード基準の座標から箱の座標への行列 uCropMatrix(ノードごと。倍精度で合成して渡す)を当て、3 軸のどれかで絶対値が 1 を超える点を描かない。
// クロップの奥行きのモード(詳細設計 §10.15.4)は、ノード基準の座標から 視線 · (点 − 視点) を求める係数 uDepthPlane(ノードごと)を当て、共有の uDepthRange(near, far)の外の点を描かない(2026-11-07 に階の切り取りの uCeiling・uCeilingPlane を置き換えた)。
// ドールハウス(詳細設計 §12.12.2)は、ノードごとの uNormals が真のとき視点の座標の法線とカメラから点への向き(平行投影は視線の向き)の内積が uBackfaceDot を超える点を描かない(IVION の camera normal filtering と同じ式)。拾う側も同じ条件を当てる(§12.12.3)。
// 点の大きさ(詳細設計 §12.13)は固定 px か減衰(IVION の attenuated。幅 uAttenuatedSize m を 2〜50 px に挟む)。平行投影の減衰は奥行きで割らず、画面の 1 px の長さで点の画素数を求める(§53.11)。
// 点の色と不透明度(詳細設計 §47.4。bundle-editor の cloud-material.ts と同じ): 共有の uColorMode が 1 ならノードの uDatasetColor の単色、2 なら共有の uMonoColor の単色(X-Ray)、0 なら頂点の色。uOpacity が 1 未満なら混ぜて描き深度を書かない。
// スペースクリア(詳細設計 §62.5・§62.25.4): 共有の形の表 uHideTable と個数 uHideCount、ノードの uHideMatrix(ノードの座標 → 表の原点からの相対のサイト座標)で、立体の中の点を描かない。
// 作成・編集中の点群の見せ方(詳細設計 §62.26.2): 表の HIDE_EDIT_ROW の立体について、共有の uHideEditInside が真なら外の点を描かず、uHideEditHighlight が真なら中の点をマゼンタにする(除去の判定の後)。
// マスクの点の印(詳細設計 §73.16.4): 点の属性 svMask の a が小さい点(切り取り)を除去の後で描かず、中くらいの点(塗り)を svMask.rgb で塗る(作成・編集中のマゼンタの前)。
// 重なりの整理(詳細設計 §74.4.2): 共有の uOverlapOn が真のとき、点の属性 svOverlap が負けの点をマスクの切り取りの後で描かず、勝ちの点を大きさを決めた後で 1.5 倍にする(判定は cloud-overlap.ts の OVERLAP_GLSL)。
import { Color, Matrix4, ShaderMaterial, Vector2, Vector4, type DataTexture, type IUniform } from 'three';
import { DOLLHOUSE_BACKFACE_DOT } from './dollhouse-cull.ts';
import { OVERLAP_ATTRIBUTE, OVERLAP_GLSL } from './cloud-overlap.ts';
import { HIDE_EDIT_ROW, HIDE_HIGHLIGHT_RGB, HIDE_MAX_VERTICES, HIDE_MAX_VOLUMES, HIDE_TABLE_HEIGHT, HIDE_TABLE_WIDTH, createHideTexture } from './hide-volume.ts';
import { ATTENUATED_MAX_PX, ATTENUATED_MIN_PX, attenuatedWorldSize } from './point-size.ts';

/** 減衰の大きさの既定(IVION の透視の既定と同じ)。 */
export const DEFAULT_ATTENUATED_SIZE = 0.7;

/** 全ノードで共有する uniform。 */
export interface SharedCloudUniforms {
  readonly [name: string]: IUniform;
  /** 固定の px。 */
  readonly uFixedPx: IUniform<number>;
  /** 画素比。 */
  readonly uPixelRatio: IUniform<number>;
  /** クロップ中か(偽なら uCropMatrix を見ない)。 */
  readonly uCrop: IUniform<boolean>;
  /** 奥行きで切っているか(偽なら uDepthPlane を見ない)。 */
  readonly uDepth: IUniform<boolean>;
  /** 奥行きの範囲(x = near、y = far。m)。 */
  readonly uDepthRange: IUniform<Vector2>;
  /** ドールハウスか(偽なら法線を見ない)。 */
  readonly uDollhouse: IUniform<boolean>;
  /** 裏側とみなす内積の閾値。 */
  readonly uBackfaceDot: IUniform<number>;
  /** 減衰で描くか(偽なら固定 px)。 */
  readonly uAttenuated: IUniform<boolean>;
  /** 減衰の点の幅(m)。 */
  readonly uAttenuatedSize: IUniform<number>;
  /** 描く面の高さ(CSS px)。 */
  readonly uViewportHeight: IUniform<number>;
  /** 点の色の選び方(CLOUD_COLOR_MODE の値)。 */
  readonly uColorMode: IUniform<number>;
  /** 単色(uColorMode が 2)の色(詳細設計 §47.4。2026-11-07)。 */
  readonly uMonoColor: IUniform<Color>;
  /** 点の不透明度(1 で不透明)。 */
  readonly uOpacity: IUniform<number>;
  /** 範囲で点を描かない奥行き(m。透視だけ。0 以下は切らない。詳細設計 §47.6)。 */
  readonly uRangeFar: IUniform<number>;
  /** スペースクリアの立体の数(0 なら判定しない。詳細設計 §62.5)。 */
  readonly uHideCount: IUniform<number>;
  /** スペースクリアの形の表(hide-volume.ts の packHideTable)。 */
  readonly uHideTable: IUniform<DataTexture>;
  /** 作成・編集中の立体の外の点を描かない(表の HIDE_EDIT_ROW に立体があるときだけ真にする。詳細設計 §62.26.2)。 */
  readonly uHideEditInside: IUniform<boolean>;
  /** 作成・編集中の立体の中の点をマゼンタにする(同上)。 */
  readonly uHideEditHighlight: IUniform<boolean>;
  /** 重なりの整理の入切(偽なら svOverlap を見ない。詳細設計 §74.4.2)。 */
  readonly uOverlapOn: IUniform<boolean>;
}

/** 点の色の選び方 → uColorMode の値。 */
export const CLOUD_COLOR_MODE = { rgb: 0, dataset: 1, mono: 2 } as const;

/** ノードごとの uniform(共有の uniform は同じ参照のまま持つ)。 */
export interface CloudNodeUniforms extends SharedCloudUniforms {
  /** ノード基準の座標 → クロップの箱の座標(詳細設計 §10.5 の K)。 */
  readonly uCropMatrix: IUniform<Matrix4>;
  /** ノード基準の座標 l から dot(P.xyz, l) + P.w = 視線 · (サイト座標の点 − 視点)(詳細設計 §10.15.4 の P)。 */
  readonly uDepthPlane: IUniform<Vector4>;
  /** このノードが法線の属性を持つか。 */
  readonly uNormals: IUniform<boolean>;
  /** このノードのデータセットの色。 */
  readonly uDatasetColor: IUniform<Color>;
  /** ノード基準の座標 → 形の表の原点からの相対のサイト座標(詳細設計 §62.6)。 */
  readonly uHideMatrix: IUniform<Matrix4>;
}

export function createSharedUniforms(): SharedCloudUniforms {
  return {
    uFixedPx: { value: 2 },
    uPixelRatio: { value: 1 },
    uCrop: { value: false },
    uDepth: { value: false },
    uDepthRange: { value: new Vector2(0, 0) },
    uDollhouse: { value: false },
    uBackfaceDot: { value: DOLLHOUSE_BACKFACE_DOT },
    uAttenuated: { value: true },
    uAttenuatedSize: { value: attenuatedWorldSize(DEFAULT_ATTENUATED_SIZE) },
    uViewportHeight: { value: 1 },
    uColorMode: { value: CLOUD_COLOR_MODE.rgb },
    uMonoColor: { value: new Color(1, 1, 1) },
    uOpacity: { value: 1 },
    uRangeFar: { value: 0 },
    uHideCount: { value: 0 },
    uHideTable: { value: createHideTexture() },
    uHideEditInside: { value: false },
    uHideEditHighlight: { value: false },
    uOverlapOn: { value: false },
  };
}

export const CLOUD_VERTEX_SHADER = `
uniform float uFixedPx;
uniform float uPixelRatio;
uniform bool uCrop;
uniform mat4 uCropMatrix;
uniform bool uDepth;
uniform vec2 uDepthRange;
uniform vec4 uDepthPlane;
uniform bool uDollhouse;
uniform float uBackfaceDot;
uniform bool uNormals;
uniform bool uAttenuated;
uniform float uAttenuatedSize;
uniform float uViewportHeight;
uniform int uColorMode;
uniform vec3 uDatasetColor;
uniform vec3 uMonoColor;
uniform float uRangeFar;
uniform int uHideCount;
uniform sampler2D uHideTable;
uniform mat4 uHideMatrix;
uniform bool uHideEditInside;
uniform bool uHideEditHighlight;
// マスクの点の印(詳細設計 §73.16.4): rgb = 塗る色、a = 1 そのまま・0.5 塗る・0 描かない。属性の無いノードは既定の (0, 0, 0, 1) でそのまま。
attribute vec4 svMask;
// 重なりの整理の点の印(詳細設計 §74.4.2): 0 なし・1 勝ち・2 負け。属性の無いノードは既定の 0。
${OVERLAP_GLSL}
varying vec3 vColor;
vec4 svHideTexel(int col, int row) {
  return texture2D(uHideTable, (vec2(float(col), float(row)) + 0.5) / vec2(${HIDE_TABLE_WIDTH.toFixed(1)}, ${HIDE_TABLE_HEIGHT.toFixed(1)}));
}
// スペースクリア: 写像の 3 行で p(表の原点からの相対)を局所の q へ戻してから、高さ → 外接矩形 → 偶奇の交差の数(hide-volume.ts の shapeContains と同じ順と式。詳細設計 §62.25.4)。
// 基準の点との差を先に取ってから Rᵀ の行と内積を取る(大きな値に掛けてから引くと単精度の桁が落ちる)。
bool svInside(vec3 p, int i) {
  vec4 m0 = svHideTexel(${HIDE_MAX_VERTICES + 2}, i);
  vec4 m1 = svHideTexel(${HIDE_MAX_VERTICES + 3}, i);
  vec4 m2 = svHideTexel(${HIDE_MAX_VERTICES + 4}, i);
  vec3 d = p - vec3(m0.w, m1.w, m2.w);
  vec3 q = vec3(dot(m0.xyz, d), dot(m1.xyz, d), dot(m2.xyz, d));
  vec4 h = svHideTexel(${HIDE_MAX_VERTICES + 1}, i);
  if (q.z < h.x || q.z > h.y) return false;
  vec4 b = svHideTexel(${HIDE_MAX_VERTICES}, i);
  if (q.x < b.x || q.y < b.y || q.x > b.z || q.y > b.w) return false;
  int n = int(h.z + 0.5);
  bool inside = false;
  vec2 a = svHideTexel(n - 1, i).xy;
  for (int j = 0; j < ${HIDE_MAX_VERTICES}; j++) {
    if (j >= n) break;
    vec2 c = svHideTexel(j, i).xy;
    if ((c.y > q.y) != (a.y > q.y) && q.x < (a.x - c.x) * (q.y - c.y) / (a.y - c.y) + c.x) inside = !inside;
    a = c;
  }
  return inside;
}
bool svHidden(vec3 p) {
  for (int i = 0; i < ${HIDE_MAX_VOLUMES}; i++) {
    if (i >= uHideCount) break;
    if (svInside(p, i)) return true;
  }
  return false;
}
void main() {
  vColor = uColorMode == 1 ? uDatasetColor : uColorMode == 2 ? uMonoColor : color;
  vec4 mvPosition = modelViewMatrix * vec4(position, 1.0);
  // ドールハウスの裏側の向き: 透視は視点から点への向き、平行投影(projectionMatrix[3][3] == 1)は視線の向き。拾う側の pick-hidden.ts の isPointHidden と同じ式(詳細設計 §12.12.3)。
  vec3 viewVec = projectionMatrix[3][3] != 1.0 ? mvPosition.xyz : vec3(0.0, 0.0, -1.0);
  if (uDollhouse && uNormals && length(normal) >= 0.5 && dot(normalize(normalMatrix * normal), normalize(viewVec)) > uBackfaceDot) {
    // ドールハウスの裏側: クロップの外と同じく切り取りの空間の外へ置いて描かない。
    gl_Position = vec4(2.0, 2.0, 2.0, 1.0);
    gl_PointSize = 0.0;
    return;
  }
  if (uDepth && (dot(uDepthPlane.xyz, position) + uDepthPlane.w < uDepthRange.x || dot(uDepthPlane.xyz, position) + uDepthPlane.w > uDepthRange.y)) {
    // 奥行きの範囲の外: クロップの外と同じく切り取りの空間の外へ置いて描かない。
    gl_Position = vec4(2.0, 2.0, 2.0, 1.0);
    gl_PointSize = 0.0;
    return;
  }
  if (uCrop) {
    vec3 q = (uCropMatrix * vec4(position, 1.0)).xyz;
    if (any(greaterThan(abs(q), vec3(1.0)))) {
      // 箱の外: 切り取りの空間の外へ置いて描かない。
      gl_Position = vec4(2.0, 2.0, 2.0, 1.0);
      gl_PointSize = 0.0;
      return;
    }
  }
  vec3 hideP = (uHideMatrix * vec4(position, 1.0)).xyz;
  if (uHideCount > 0 && svHidden(hideP)) {
    // スペースクリアの立体の中: クロップの外と同じく描かない。
    gl_Position = vec4(2.0, 2.0, 2.0, 1.0);
    gl_PointSize = 0.0;
    return;
  }
  if (svMask.a < 0.25) {
    // マスクの切り取りの区画の中(スペースクリアの除去の後。詳細設計 §73.16.4): クロップの外と同じく描かない。
    gl_Position = vec4(2.0, 2.0, 2.0, 1.0);
    gl_PointSize = 0.0;
    return;
  }
  if (overlapDrops()) {
    // 重なりの整理の負けの点(マスクの切り取りの後。詳細設計 §74.4.2): クロップの外と同じく描かない。
    gl_Position = vec4(2.0, 2.0, 2.0, 1.0);
    gl_PointSize = 0.0;
    return;
  }
  // マスクの塗りの区画の中: 色のモード(データセットの色・単色)より強く、作成・編集中の立体のマゼンタより弱い。
  if (svMask.a < 0.75) vColor = svMask.rgb;
  if (uHideEditInside || uHideEditHighlight) {
    // 作成・編集中の立体(除去の判定の後): 外の点は描かず、中の点はマゼンタにする(詳細設計 §62.26.2)。
    bool inEdit = svInside(hideP, ${HIDE_EDIT_ROW});
    if (uHideEditInside && !inEdit) {
      gl_Position = vec4(2.0, 2.0, 2.0, 1.0);
      gl_PointSize = 0.0;
      return;
    }
    if (uHideEditHighlight && inEdit) vColor = vec3(${HIDE_HIGHLIGHT_RGB.map((v) => v.toFixed(1)).join(', ')});
  }
  if (uRangeFar > 0.0 && projectionMatrix[3][3] != 1.0 && -mvPosition.z > uRangeFar) {
    // 範囲より奥(一人称の透視だけ): クロップの外と同じく描かない。
    gl_Position = vec4(2.0, 2.0, 2.0, 1.0);
    gl_PointSize = 0.0;
    return;
  }
  gl_Position = projectionMatrix * mvPosition;
  if (uAttenuated) {
    // 透視は奥行きで割り、平行投影(projectionMatrix[3][3] == 1)は割らない(P[1][1] = 2 ÷ 見える高さ なので、幅 ÷ 1 px の長さ になる)。
    float depth = projectionMatrix[3][3] != 1.0 ? max(-mvPosition.z, 1e-6) : 1.0;
    float projFactor = 0.5 * uViewportHeight * uPixelRatio * projectionMatrix[1][1] / depth;
    gl_PointSize = clamp(uAttenuatedSize * projFactor, ${ATTENUATED_MIN_PX.toFixed(1)} * uPixelRatio, ${ATTENUATED_MAX_PX.toFixed(1)} * uPixelRatio);
  } else {
    gl_PointSize = uFixedPx * uPixelRatio;
  }
  // 重なりの整理の勝ちの点は固定 px・減衰のどちらでも 1.5 倍(詳細設計 §74.4.2)。
  gl_PointSize *= overlapPointScale();
}
`;

export const CLOUD_FRAGMENT_SHADER = `
uniform float uOpacity;
varying vec3 vColor;
void main() {
  gl_FragColor = vec4(vColor, uOpacity);
}
`;

/** datasetColor はデータセットの色の各成分(0〜1)。 */
export function createCloudMaterial(shared: SharedCloudUniforms, hasNormals = false, datasetColor: readonly [number, number, number] = [1, 1, 1]): ShaderMaterial & { uniforms: CloudNodeUniforms } {
  const uniforms: CloudNodeUniforms = {
    ...shared,
    uCropMatrix: { value: new Matrix4() },
    uDepthPlane: { value: new Vector4(0, 0, 0, 0) },
    uNormals: { value: hasNormals },
    uDatasetColor: { value: new Color(datasetColor[0], datasetColor[1], datasetColor[2]) },
    uHideMatrix: { value: new Matrix4() },
  };
  const material = new ShaderMaterial({
    uniforms,
    vertexShader: CLOUD_VERTEX_SHADER,
    fragmentShader: CLOUD_FRAGMENT_SHADER,
    vertexColors: true,
  }) as ShaderMaterial & { uniforms: CloudNodeUniforms };
  // マスクの点の印の無いノードは「そのまま」(§73.16.4)。ほかの材質が同じ場所に残した既定の値を使わず、毎回 (0, 0, 0, 1) を置く。
  (material.defaultAttributeValues as Record<string, readonly number[]>)['svMask'] = [0, 0, 0, 1];
  // 重なりの整理の印の無いノードは「なし」(§74.4.2)。
  (material.defaultAttributeValues as Record<string, readonly number[]>)[OVERLAP_ATTRIBUTE] = [0];
  return material;
}

/** 奥行きの係数(4 項目)を材質へ書く。 */
export function setDepthPlane(material: ShaderMaterial, p: readonly number[]): void {
  (material.uniforms as CloudNodeUniforms).uDepthPlane.value.set(p[0]!, p[1]!, p[2]!, p[3]!);
}

/** クロップの行列(行優先の 12 項目)を材質へ書く。 */
export function setCropMatrix(material: ShaderMaterial, k: readonly number[]): void {
  (material.uniforms as CloudNodeUniforms).uCropMatrix.value.set(k[0]!, k[1]!, k[2]!, k[3]!, k[4]!, k[5]!, k[6]!, k[7]!, k[8]!, k[9]!, k[10]!, k[11]!, 0, 0, 0, 1);
}

/** スペースクリアの行列(行優先の 12 項目)を材質へ書く。 */
export function setHideMatrix(material: ShaderMaterial, k: readonly number[]): void {
  (material.uniforms as CloudNodeUniforms).uHideMatrix.value.set(k[0]!, k[1]!, k[2]!, k[3]!, k[4]!, k[5]!, k[6]!, k[7]!, k[8]!, k[9]!, k[10]!, k[11]!, 0, 0, 0, 1);
}

/** 半透明なら混ぜて描き、深度を書かない(同じなら何もしない)。 */
export function setMaterialTranslucent(material: ShaderMaterial, translucent: boolean): void {
  if (material.transparent === translucent) return;
  material.transparent = translucent;
  material.depthWrite = !translucent;
  material.needsUpdate = true;
}

/** 材質のデータセットの色を書き換える(材質は作り直さない)。 */
export function setMaterialDatasetColor(material: ShaderMaterial, rgb: readonly [number, number, number]): void {
  (material.uniforms as CloudNodeUniforms).uDatasetColor.value.setRGB(rgb[0], rgb[1], rgb[2]);
}
