// 正距円筒の表示の区画の形と材質(詳細設計 §4.39・機能設計 §4.28)。区画ごとに覆う緯度・経度の外接の長方形を平面の座標(X = −経度・Y = 緯度、
// z = 0)に置き、フラグメントで画素の緯度・経度から区画の中の位置を求めて引く。正距円筒は長方形がそのまま区画、キューブは自分の面へ写して
// 区画の格子の外(余白を足した外)の画素を捨てる。面の基底は core の cubeDirection から求めて uniform で渡す(面の向きの正を 1 か所にするため)。
// 形は型ごとに 1 度だけ作り、PanoNode と OverlayLayer で共有する。
import { BufferAttribute, BufferGeometry, DoubleSide, ShaderMaterial, type Texture } from 'three';
import { cubeDirection, REGION_COUNT, regionBounds, regionCell, type PanoFormat, type Vec3 } from '../../shared/pano-geometry.ts';

/**
 * キューブの区画の格子の範囲に足す余白(面の一辺を 1 とした長さ。最上段の半画素ほど)。区画の中の位置では横 2 倍・縦 4 倍になる
 * (区画は面の 1/2 × 1/4)。
 */
export const CUBE_MARGIN = 1 / 4096;

/** キューブの面の基底: 軸 n(面の中央の方向)と、面の上の位置 u・v が増える向き U・V(d ∝ n + u U + v V)。 */
export interface FaceBasis {
  readonly n: Vec3;
  readonly u: Vec3;
  readonly v: Vec3;
}

const sub = (a: Vec3, b: Vec3): Vec3 => [a[0] - b[0], a[1] - b[1], a[2] - b[2]];
const scale = (a: Vec3, k: number): Vec3 => [a[0] * k, a[1] * k, a[2] * k];
const dot = (a: Vec3, b: Vec3): number => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];

/** 面 face の基底(cubeDirection は正規化した方向を返すので、u = 1 の方向を √2 倍して n を引く)。 */
export function faceBasis(face: number): FaceBasis {
  const n = cubeDirection(2, face, 1, 1);
  return { n, u: sub(scale(cubeDirection(2, face, 2, 1), Math.SQRT2), n), v: sub(scale(cubeDirection(2, face, 1, 2), Math.SQRT2), n) };
}

/** 平面の座標 (X, Y) の方向(局所座標の単位ベクトル。経度 = −X・緯度 = Y)。 */
export function planeDirection(x: number, y: number): Vec3 {
  const lon = (-x * Math.PI) / 180;
  const lat = (y * Math.PI) / 180;
  return [Math.cos(lat) * Math.cos(lon), Math.cos(lat) * Math.sin(lon), Math.sin(lat)];
}

/**
 * シェーダの区画の判定と同じ式の写し(試験用。詳細設計 §5.36)。平面の座標 (X, Y) の画素が区画 m のどこを引くか([s, t]。t は画像の上端が 0)、
 * 捨てる画素は null。
 */
export function regionTexel(format: PanoFormat, m: number, x: number, y: number, margin = CUBE_MARGIN): readonly [number, number] | null {
  const ms = margin * 2;
  const mt = margin * 4;
  const c = regionCell(format, m);
  if (format === 'equirect') {
    const x0 = -180 + 45 * c.col;
    const y1 = 90 - 45 * c.row;
    return [(x - x0) / 45, (y1 - y) / 45];
  }
  const basis = faceBasis(c.face as number);
  const d = planeDirection(x, y);
  const w = dot(d, basis.n);
  if (w <= 0) return null;
  const s = dot(d, basis.u) / w + 1 - c.col;
  const t = 2 * (dot(d, basis.v) / w + 1) - c.row;
  if (s < -ms || s > 1 + ms || t < -mt || t > 1 + mt) return null;
  return [s, t];
}

function planeGeometry(format: PanoFormat, m: number): BufferGeometry {
  const b = regionBounds(format, m);
  const x0 = -b.lonMax;
  const x1 = -b.lonMin;
  const g = new BufferGeometry();
  g.setAttribute('position', new BufferAttribute(new Float32Array([x0, b.latMin, 0, x1, b.latMin, 0, x1, b.latMax, 0, x0, b.latMax, 0]), 3));
  g.setIndex([0, 1, 2, 0, 2, 3]);
  return g;
}

const GEOMETRY_CACHE: Partial<Record<PanoFormat, BufferGeometry[]>> = {};

/** 区画ごとの平面の長方形(型ごとに 1 度だけ作って共有する)。 */
export function planeGeometries(format: PanoFormat): BufferGeometry[] {
  let list = GEOMETRY_CACHE[format];
  if (list === undefined) {
    list = Array.from({ length: REGION_COUNT[format] }, (_, m) => planeGeometry(format, m));
    GEOMETRY_CACHE[format] = list;
  }
  return list;
}

const VERTEX = /* glsl */ `
varying vec2 vPlane;
void main() {
  vPlane = position.xy;
  gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
}
`;

// 色は MeshBasicMaterial と同じく変換を入れない(タイルの画素をそのまま出す)。
const FRAGMENT = /* glsl */ `
uniform sampler2D map;
uniform float hasMap;
uniform float opacity;
uniform float cube;
uniform vec2 eqOrigin;
uniform vec3 faceN;
uniform vec3 faceU;
uniform vec3 faceV;
uniform vec2 cell;
uniform vec2 margin;
varying vec2 vPlane;
const float DEG = 0.017453292519943295;
void main() {
  vec2 st;
  if (cube < 0.5) {
    st = vec2((vPlane.x - eqOrigin.x) / 45.0, (eqOrigin.y - vPlane.y) / 45.0);
  } else {
    float lon = -vPlane.x * DEG;
    float lat = vPlane.y * DEG;
    vec3 d = vec3(cos(lat) * cos(lon), cos(lat) * sin(lon), sin(lat));
    float w = dot(d, faceN);
    if (w <= 0.0) discard;
    st = vec2(dot(d, faceU) / w + 1.0 - cell.x, 2.0 * (dot(d, faceV) / w + 1.0) - cell.y);
    if (st.x < -margin.x || st.x > 1.0 + margin.x || st.y < -margin.y || st.y > 1.0 + margin.y) discard;
  }
  vec4 c = hasMap > 0.5 ? texture2D(map, clamp(st, 0.0, 1.0)) : vec4(0.0, 0.0, 0.0, 1.0);
  gl_FragColor = vec4(c.rgb, c.a * opacity);
}
`;

/** 区画 m を平面に描く材質(テクスチャを貼る前は黒)。 */
export function createPlaneMaterial(format: PanoFormat, m: number, texture: Texture | null = null): ShaderMaterial {
  const c = regionCell(format, m);
  const basis = format === 'cubemap' ? faceBasis(c.face as number) : { n: [0, 0, 0] as Vec3, u: [0, 0, 0] as Vec3, v: [0, 0, 0] as Vec3 };
  return new ShaderMaterial({
    vertexShader: VERTEX,
    fragmentShader: FRAGMENT,
    uniforms: {
      map: { value: texture },
      hasMap: { value: texture === null ? 0 : 1 },
      opacity: { value: 1 },
      cube: { value: format === 'cubemap' ? 1 : 0 },
      eqOrigin: { value: [-180 + 45 * c.col, 90 - 45 * c.row] },
      faceN: { value: [...basis.n] },
      faceU: { value: [...basis.u] },
      faceV: { value: [...basis.v] },
      cell: { value: [c.col, c.row] },
      margin: { value: [CUBE_MARGIN * 2, CUBE_MARGIN * 4] },
    },
    transparent: true,
    depthTest: false,
    depthWrite: false,
    side: DoubleSide,
  });
}

/** 平面の材質へテクスチャを貼る(前のテクスチャの dispose は呼ぶ側が持つ)。 */
export function setPlaneTexture(material: ShaderMaterial, texture: Texture): void {
  material.uniforms['map']!.value = texture;
  material.uniforms['hasMap']!.value = 1;
}

/** 平面の材質の不透明度。 */
export function setPlaneOpacity(material: ShaderMaterial, opacity: number): void {
  material.uniforms['opacity']!.value = opacity;
}
