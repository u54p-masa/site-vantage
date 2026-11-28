// パノラマ表示の裏の判定(詳細設計 §4.72・機能設計 §2.31)。読み取りプロセスが送る地点の深度の 1 枚の画像で、ボリュームの辺と面の描く位置が裏かを決める。
// 判定の式の正はこのファイルの純関数で、シェーダの文字列(PANO_HIDE_GLSL)は同じ式を GLSL で書いたもの。画素は補間しない(深度 0 を混ぜないため)。
import { DataTexture, FloatType, NearestFilter, RedFormat, Vector2, Vector3, Vector4, type IUniform, type Texture } from 'three';
import { cubePosition, equirectPosition, rotateByQuatInverse, type Quat, type Vec3 } from '../../shared/pano-geometry.ts';
import type { PanoDepthImage } from '../../shared/protocol.ts';

/** 局所の方向 d の画素 [x, y](行は上から)。キューブは 6 面を横に並べた画像(一辺 N = height)で、x は面の番号 × N から始まる。 */
export function panoDepthTexel(format: PanoDepthImage['format'], d: Vec3, width: number, height: number): readonly [number, number] {
  const clamp = (v: number, n: number): number => Math.min(n - 1, Math.max(0, Math.floor(v)));
  if (format === 'equirect') {
    const [x, y] = equirectPosition(width, height, d);
    return [clamp(x, width), clamp(y, height)];
  }
  const { face, a, b } = cubePosition(height, d);
  return [face * height + clamp(a, height), clamp(b, height)];
}

/** 局所の方向 d の深度(m。0 は深度なし)。 */
export function panoDepthAt(image: PanoDepthImage, d: Vec3): number {
  const [x, y] = panoDepthTexel(image.format, d, image.width, image.height);
  return image.values[y * image.width + x] as number;
}

/** 裏か: 深度 s があり、距離 t より余裕 tolerance を超えて手前にある。s = 0 と s = t − tolerance ちょうどは裏でない。 */
export function isBehindPano(s: number, t: number, tolerance: number): boolean {
  return s > 0 && s < t - tolerance;
}

/** サイト座標の点 p が地点(cam_head の位置 position・siteQuaternion)から見て裏か。p が地点と同じ位置なら裏でない。 */
export function pointBehindPano(image: PanoDepthImage, position: Vec3, quaternion: Quat, p: Vec3, tolerance: number): boolean {
  const v: Vec3 = [p[0] - position[0], p[1] - position[1], p[2] - position[2]];
  const t = Math.hypot(v[0], v[1], v[2]);
  if (t === 0) return false;
  return isBehindPano(panoDepthAt(image, rotateByQuatInverse(quaternion, v)), t, tolerance);
}

/** 判定の uniform(編集の層の材質で同じ参照を共有する)。 */
export interface PanoHideUniforms {
  readonly [name: string]: IUniform;
  readonly uPanoOn: IUniform<boolean>;
  readonly uPanoDepth: IUniform<Texture | null>;
  readonly uPanoCube: IUniform<boolean>;
  readonly uPanoSize: IUniform<Vector2>;
  readonly uPanoPos: IUniform<Vector3>;
  /** 四元数(x に w、y・z・w に虚部。Quat の並びのまま)。 */
  readonly uPanoQuat: IUniform<Vector4>;
  readonly uPanoTolerance: IUniform<number>;
}

export function createPanoHideUniforms(tolerance: number): PanoHideUniforms {
  return {
    uPanoOn: { value: false },
    uPanoDepth: { value: null },
    uPanoCube: { value: false },
    uPanoSize: { value: new Vector2(1, 1) },
    uPanoPos: { value: new Vector3() },
    uPanoQuat: { value: new Vector4(1, 0, 0, 0) },
    uPanoTolerance: { value: tolerance },
  };
}

/** 地点の深度と姿勢。 */
export interface PanoDepth {
  readonly image: PanoDepthImage;
  readonly position: Vec3;
  readonly quaternion: Quat;
}

/** 画像のテクスチャ(1 チャンネルの float。最近傍で、mipmap を作らない)。行は上からのまま(texelFetch の y と同じ)。 */
export function panoDepthTexture(image: PanoDepthImage): DataTexture {
  const texture = new DataTexture(image.values as Float32Array<ArrayBuffer>, image.width, image.height, RedFormat, FloatType);
  texture.magFilter = NearestFilter;
  texture.minFilter = NearestFilter;
  texture.generateMipmaps = false;
  texture.needsUpdate = true;
  return texture;
}

/** uniform へ書く(null なら判定を切る。texture は depth のテクスチャ)。 */
export function applyPanoDepth(uniforms: PanoHideUniforms, depth: PanoDepth | null, texture: Texture | null): void {
  uniforms.uPanoOn.value = depth !== null;
  uniforms.uPanoDepth.value = texture;
  if (depth === null) return;
  uniforms.uPanoCube.value = depth.image.format === 'cubemap';
  uniforms.uPanoSize.value.set(depth.image.width, depth.image.height);
  uniforms.uPanoPos.value.set(...depth.position);
  uniforms.uPanoQuat.value.set(...depth.quaternion);
}

/** 描く位置(サイト座標)の varying。 */
export const HIDE_POS_VARYING = 'varying vec3 vHidePos;';

/** 判定の GLSL(panoDepthTexel・panoDepthAt・isBehindPano・pointBehindPano と同じ式)。フラグメントの main の前に置く。 */
export const PANO_HIDE_GLSL = `
uniform bool uPanoOn;
uniform highp sampler2D uPanoDepth;
uniform bool uPanoCube;
uniform vec2 uPanoSize;
uniform vec3 uPanoPos;
uniform vec4 uPanoQuat;
uniform float uPanoTolerance;
${HIDE_POS_VARYING}
ivec2 panoDepthTexel(vec3 d) {
  float W = uPanoSize.x;
  float H = uPanoSize.y;
  if (!uPanoCube) {
    float lon = degrees(atan(d.y, d.x));
    float lat = degrees(atan(d.z, length(d.xy)));
    float x = ((180.0 - lon) / 360.0) * W;
    if (x >= W) x -= W;
    float y = ((90.0 - lat) / 180.0) * H;
    return ivec2(int(clamp(floor(x), 0.0, W - 1.0)), int(clamp(floor(y), 0.0, H - 1.0)));
  }
  vec3 s = abs(d);
  float face;
  float u;
  float v;
  if (s.x >= s.y && s.x >= s.z) {
    if (d.x > 0.0) { face = 0.0; u = -d.y / s.x; v = -d.z / s.x; }
    else { face = 1.0; u = d.y / s.x; v = -d.z / s.x; }
  } else if (s.y >= s.z) {
    if (d.y > 0.0) { face = 2.0; u = d.x / s.y; v = -d.z / s.y; }
    else { face = 3.0; u = -d.x / s.y; v = -d.z / s.y; }
  } else if (d.z > 0.0) { face = 4.0; u = -d.y / s.z; v = d.x / s.z; }
  else { face = 5.0; u = -d.y / s.z; v = -d.x / s.z; }
  float a = ((u + 1.0) * H) / 2.0;
  float b = ((v + 1.0) * H) / 2.0;
  return ivec2(int(face * H + clamp(floor(a), 0.0, H - 1.0)), int(clamp(floor(b), 0.0, H - 1.0)));
}
bool behindPano() {
  if (!uPanoOn) return false;
  vec3 v = vHidePos - uPanoPos;
  float t = length(v);
  if (t == 0.0) return false;
  vec3 q = -uPanoQuat.yzw;
  vec3 r = 2.0 * cross(q, v);
  vec3 d = v + uPanoQuat.x * r + cross(q, r);
  float s = texelFetch(uPanoDepth, panoDepthTexel(d), 0).r;
  return s > 0.0 && s < t - uPanoTolerance;
}
`;

function insertOnce(source: string, anchor: string, text: (anchor: string) => string): string {
  const at = source.indexOf(anchor);
  if (at < 0 || source.indexOf(anchor, at + 1) >= 0) throw new Error(`shader: 目印が 1 つでない: ${anchor}`);
  return `${source.slice(0, at)}${text(anchor)}${source.slice(at + anchor.length)}`;
}

/**
 * LineMaterial の頂点の原文へ、描く位置の varying を差し込む(目印が 1 つでなければ投げる)。カメラの近い面で切り詰めたあとの端の点をサイト座標へ戻す
 * (切り詰める前の点を使うと、カメラの後ろへ回る辺で位置がずれる)。
 */
export function withLineHidePos(vertexShader: string): string {
  const withVarying = insertOnce(vertexShader, 'void main() {', (a) => `${HIDE_POS_VARYING}\n${a}`);
  return insertOnce(withVarying, 'vec4 clipStart = projectionMatrix * start;', (a) => `vHidePos = (inverse(viewMatrix) * ((position.y < 0.5) ? start : end)).xyz;\n${a}`);
}
