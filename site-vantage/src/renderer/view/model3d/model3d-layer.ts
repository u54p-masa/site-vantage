// 3D 表示の中の 3D モデルの層(詳細設計 §14.6.1・§14.6.2・§14.6.4、機能設計 §13.18)。Angular を知らない。
// `ViewEngine.scene` に名前 `sv-model3d` の Group を 1 つ足し、モデル 1 つを外側(記録の位置・姿勢・スケール)・補正(X 軸の反転・Y-up→Z-up・
// 原点補正)・中身(ローダの結果)の 3 段で持つ。光源の組は層の外のシーン直下に 1 回置く。補助の表示(枠・エッジ・バウンディングボックス・座標軸、
// ギズモ・基準面)はモデルの外側の子にせず層の中の別の Group に置き、描くたびに外側の行列を写す(拾う源と選択の走査が補助の表示を辿らない)。
// 解放は mmview2 `cad/cad-dispose.ts`、光源は `cad/cad-scene-lights.ts`、座標軸は `cad/cad-axes-helper.ts`、密な箱は `cad/cad-tight-bbox.ts` の写し。
import {
  AmbientLight,
  Box3 as ThreeBox3,
  Box3Helper,
  type Points,
  Color,
  CylinderGeometry,
  DirectionalLight,
  EdgesGeometry,
  Group,
  LineBasicMaterial,
  LineSegments,
  Matrix4,
  Mesh,
  MeshStandardMaterial,
  type PointsMaterial,
  Quaternion,
  Vector3,
} from 'three';
import type { BufferAttribute, InterleavedBufferAttribute, Material, Object3D, Scene, Texture } from 'three';
import type { Box3 as SiteBox } from '../../../shared/node-box.ts';
import type { ViewEngine } from '../view-engine.ts';
import { COLLISION_SPHERE_RADIUS_DEFAULT, createCollisionHighlight, createCollisionPoints } from './collision-points.ts';
import { createCollisionPreview } from './collision-preview.ts';
import type { CollisionPreview } from '../../model-collision/collision-judge.ts';
import { type PhysicsTint, createPhysicsContacts, createTintMesh } from './physics-marks.ts';
import type { ResolvedLoadCorrections } from './load-corrections.ts';
import { normalizeOriginCorrection, type OriginCorrection } from './origin-correction.ts';

// ---------------------------------------------------------------------------------------------------------------
// 解放(mmview2 `cad/cad-dispose.ts`)

/** 1 回の解放で実際に `dispose()` を呼んだ数(診断と単体試験のための観測値)。 */
export interface DisposeStats {
  geometries: number;
  materials: number;
  textures: number;
}

interface Disposable {
  dispose: () => void;
}

function isDisposable(value: unknown): value is Disposable {
  return value !== null && typeof value === 'object' && typeof (value as Partial<Disposable>).dispose === 'function';
}

/** テクスチャかどうかを three の判別フラグで見る(`instanceof` は別の three の実体で偽になりうる)。 */
function isTextureLike(value: unknown): value is Texture & Disposable {
  return value !== null && typeof value === 'object' && (value as Partial<Texture>).isTexture === true && isDisposable(value);
}

/**
 * 部分木が抱えるジオメトリ・材質・テクスチャを解放する。シーンからの取り外しは呼び手が行う。
 * 同じ実体は 1 回だけ解放する(IFC は 1 モデルの中で同じジオメトリ・材質を共有する)。null・undefined は何もしない。
 */
export function disposeThreeResources(root: Object3D | null | undefined): DisposeStats {
  const stats: DisposeStats = { geometries: 0, materials: 0, textures: 0 };
  if (!root) return stats;
  const seenGeometries = new Set<unknown>();
  const seenMaterials = new Set<unknown>();
  const seenTextures = new Set<unknown>();
  root.traverse((node) => {
    // Mesh・LineSegments・Box3Helper・Points を型で分けない(ローダが返す型が増えても漏らさない)
    const geometry = (node as Partial<Mesh>).geometry;
    if (isDisposable(geometry) && !seenGeometries.has(geometry)) {
      seenGeometries.add(geometry);
      geometry.dispose();
      stats.geometries++;
    }
    const material = (node as Partial<Mesh>).material;
    for (const item of Array.isArray(material) ? material : [material]) {
      if (!isDisposable(item) || seenMaterials.has(item)) continue;
      seenMaterials.add(item);
      // 材質の自前のプロパティを 1 段だけ見てテクスチャを探す(名前を列挙すると材質の型が増えたときに漏れる)。
      // material.dispose() はテクスチャを解放しないので、先にテクスチャを解放する。
      for (const value of Object.values(item as unknown as Material)) {
        if (isTextureLike(value) && !seenTextures.has(value)) {
          seenTextures.add(value);
          value.dispose();
          stats.textures++;
        }
      }
      item.dispose();
      stats.materials++;
    }
  });
  return stats;
}

// ---------------------------------------------------------------------------------------------------------------
// 光源(mmview2 `cad/cad-scene-lights.ts`。値は同じ)

const AMBIENT_LIGHT_COLOR = 0x404040;
const AMBIENT_LIGHT_INTENSITY = 0.5;
const AMBIENT_LIGHT_Z = 100;
const DIRECTIONAL_LIGHT_COLOR = 0xffffff;
const DIRECTIONAL_LIGHT_INTENSITY = 0.7;
const DIRECTIONAL_LIGHT_POSITION = 100;

/** 光源の名前(試験の口が光源の名前の列を読む。コードは名前で光源を探さない)。 */
export const AMBIENT_LIGHT_NAME = 'sv-model3d-ambient-light';
export const DIRECTIONAL_LIGHT_NAME = 'sv-model3d-directional-light';

/** 光源の組を新しく作る([環境光, 平行光])。平行光の target はシーンへ足さない(照らす先は原点。mmview2 と同じ)。 */
export function createSceneLights(): readonly [AmbientLight, DirectionalLight] {
  const ambient = new AmbientLight(AMBIENT_LIGHT_COLOR, AMBIENT_LIGHT_INTENSITY);
  ambient.position.z = AMBIENT_LIGHT_Z;
  ambient.name = AMBIENT_LIGHT_NAME;
  const directional = new DirectionalLight(DIRECTIONAL_LIGHT_COLOR, DIRECTIONAL_LIGHT_INTENSITY);
  directional.position.set(DIRECTIONAL_LIGHT_POSITION, DIRECTIONAL_LIGHT_POSITION, DIRECTIONAL_LIGHT_POSITION);
  directional.name = DIRECTIONAL_LIGHT_NAME;
  return [ambient, directional];
}

/** シーン直下に光源の組が無ければ置く(1 組を超えない)。 */
export function ensureSceneLights(scene: Scene): void {
  if (scene.children.some((child) => child.name === AMBIENT_LIGHT_NAME || child.name === DIRECTIONAL_LIGHT_NAME)) return;
  scene.add(...createSceneLights());
}

// ---------------------------------------------------------------------------------------------------------------
// 光を受ける材質の出力の符号化(詳細設計 §14.6.1)
// 3D 表示のレンダラは出力を線形のまま(自前のシェーダは sRGB の値をそのまま通す)なので、光を受ける材質だけ光の計算の線形の結果を
// 出力で sRGB へ符号化し、three の既定の出力(プレビュー・IVION)と同じ見え方にする。自前のレンダラで既定の出力のもの(プレビュー・
// メッシュの比較・メッシュの描き出し)には当てない(二重になる)。

/** 符号化を当てた印(断片シェーダの中のコメント。2 回目の置き換えをしない)。 */
export const LIT_OUTPUT_MARK = '// sv-lit-srgb-output';
/** プログラムのキャッシュの鍵(頂点色を復号しない / する)。 */
export const LIT_OUTPUT_CACHE_KEY = 'sv-lit-srgb-output';
export const LIT_OUTPUT_VERTEX_SRGB_CACHE_KEY = 'sv-lit-srgb-output+vertex-srgb';

export interface LitOutputOptions {
  /** 頂点色をデータの sRGB の値として読み、光の計算の前に線形へ復号する(メッシュ・タイル・部材の頂点色)。既定は偽。 */
  readonly decodeVertexColors?: boolean;
}

const COLORSPACE_INCLUDE = '#include <colorspace_fragment>';
const COLOR_INCLUDE = '#include <color_fragment>';
const DECODED_COLOR_FRAGMENT = [
  '#if defined( USE_COLOR_ALPHA )',
  '\tdiffuseColor *= sRGBTransferEOTF( vColor );',
  '#elif defined( USE_COLOR )',
  '\tdiffuseColor.rgb *= sRGBTransferEOTF( vec4( vColor, 1.0 ) ).rgb;',
  '#endif',
].join('\n');

/**
 * 断片シェーダの文字列に符号化を足す純関数。`#include <colorspace_fragment>` の直後に `sRGBTransferOETF` を通す行を足し、
 * `decodeVertexColors` なら `#include <color_fragment>` を頂点色を `sRGBTransferEOTF` で復号する形に置き換える。印があれば何もしない。
 */
export function encodeLitOutputShader(fragmentShader: string, options: LitOutputOptions = {}): string {
  if (fragmentShader.includes(LIT_OUTPUT_MARK) || !fragmentShader.includes(COLORSPACE_INCLUDE)) return fragmentShader;
  let out = fragmentShader.replace(COLORSPACE_INCLUDE, `${COLORSPACE_INCLUDE}\n\tgl_FragColor = sRGBTransferOETF( gl_FragColor ); ${LIT_OUTPUT_MARK}`);
  if (options.decodeVertexColors === true) out = out.replace(COLOR_INCLUDE, DECODED_COLOR_FRAGMENT);
  return out;
}

/** 光を受ける材質か(環境光・平行光で陰が付く材質)。 */
export function isLitMaterial(material: Material): boolean {
  const m = material as Material & Partial<Record<'isMeshStandardMaterial' | 'isMeshLambertMaterial' | 'isMeshPhongMaterial' | 'isMeshToonMaterial', boolean>>;
  return m.isMeshStandardMaterial === true || m.isMeshLambertMaterial === true || m.isMeshPhongMaterial === true || m.isMeshToonMaterial === true;
}

const litOutputApplied = new WeakSet<Material>();

/**
 * 光を受ける材質に符号化を当てる(`onBeforeCompile` と `customProgramCacheKey`)。光を受けない材質と、当て済みの材質には何もしない。
 * 当てたら真を返す。材質がもとから持つ `onBeforeCompile` は先に呼ぶ。
 */
export function applyLitOutputEncoding(material: Material, options: LitOutputOptions = {}): boolean {
  if (!isLitMaterial(material) || litOutputApplied.has(material)) return false;
  litOutputApplied.add(material);
  const own = Object.prototype.hasOwnProperty.call(material, 'onBeforeCompile') ? material.onBeforeCompile : null;
  const ownKey = Object.prototype.hasOwnProperty.call(material, 'customProgramCacheKey') ? material.customProgramCacheKey.bind(material) : null;
  const key = options.decodeVertexColors === true ? LIT_OUTPUT_VERTEX_SRGB_CACHE_KEY : LIT_OUTPUT_CACHE_KEY;
  material.onBeforeCompile = (shader, renderer) => {
    own?.call(material, shader, renderer);
    shader.fragmentShader = encodeLitOutputShader(shader.fragmentShader, options);
  };
  material.customProgramCacheKey = () => (ownKey === null ? key : `${ownKey()}|${key}`);
  material.needsUpdate = true;
  return true;
}

/** 木の下のメッシュの光を受ける材質すべてに符号化を当てる(当てた材質の数を返す)。 */
export function applyLitOutputEncodingTo(root: Object3D, options: LitOutputOptions = {}): number {
  let count = 0;
  root.traverse((node) => {
    if (!(node as Mesh).isMesh) return;
    for (const material of materialsOf(node as Mesh)) if (applyLitOutputEncoding(material, options)) count += 1;
  });
  return count;
}

// ---------------------------------------------------------------------------------------------------------------
// 描く順(詳細設計 §14.6.2)

/** 枠・バウンディングボックスの renderOrder。 */
export const FRAME_RENDER_ORDER = 900;
/** ギズモ・基準面・座標軸の renderOrder。 */
export const OVERLAY_RENDER_ORDER = 1000;

/**
 * 補助の表示を透過の列の後ろへ出す: 部分木のすべての材質を `transparent` 真(不透明度 1 でも)・`depthTest` 偽・`depthWrite` 偽にし、
 * すべてのオブジェクトの renderOrder を `renderOrder` にする。three は不透明の列を透過の列より先に描くので、不透明の列のままでは
 * renderOrder を上げても透過のモデルより先に描かれて隠れる。ギズモ(gizmo.ts)も同じ関数で設定する。
 */
export function applyOverlayDrawOrder(object: Object3D, renderOrder: typeof FRAME_RENDER_ORDER | typeof OVERLAY_RENDER_ORDER): void {
  object.traverse((node) => {
    node.renderOrder = renderOrder;
    const material = (node as Partial<Mesh>).material;
    for (const item of Array.isArray(material) ? material : [material]) {
      if (item === undefined) continue;
      item.transparent = true;
      item.depthTest = false;
      item.depthWrite = false;
    }
  });
}

/** 透過のモデルの不透明度(mmview2 と同じ)。 */
export const TRANSPARENT_OPACITY = 0.35;

// ---------------------------------------------------------------------------------------------------------------
// 座標軸(mmview2 `cad/cad-axes-helper.ts`。素材は描く順の規則に替えた)

export const AXIS_RADIUS_RATIO = 0.012;
export const AXIS_ARROW_SIZE_RATIO = 0.073;
export const RELOCATION_AXIS_DIAGONAL_RATIO = 0.15;
export const RELOCATION_AXIS_MIN_LENGTH = 0.075;
export const RELOCATION_AXIS_FALLBACK_LENGTH = 0.125;
/** 軸の色(X 赤・Y 緑・Z 青)。 */
export const AXIS_COLORS = { x: 0xff0000, y: 0x00ff00, z: 0x0000ff } as const;

type AxisKey = 'x' | 'y' | 'z';

interface AxesUserData {
  readonly cylinders: Record<AxisKey, Mesh>;
  readonly arrows: Record<AxisKey, Mesh>;
  readonly directions: Record<AxisKey, Vector3>;
}

/** 円柱の +Y(既定の伸び方向)を軸の向きへ向ける回転。 */
const AXIS_ROTATIONS: Record<AxisKey, [number, number, number]> = {
  x: [0, 0, -Math.PI / 2],
  y: [0, 0, 0],
  z: [Math.PI / 2, 0, 0],
};

function axisMaterial(hex: number): MeshStandardMaterial {
  return new MeshStandardMaterial({ color: hex, emissive: hex, emissiveIntensity: 0.35, metalness: 0, roughness: 0.35, fog: false, toneMapped: false });
}

/** 座標軸の組を作る(既定は隠す)。円柱 x・y・z、矢印 x・y・z の順に子に持ち、長さは `applyAxesLength` で割り付ける。 */
export function createAxesHelper(name: string): Group {
  const axes = new Group();
  axes.name = name;
  axes.visible = false;
  const part = (geometry: CylinderGeometry, axis: AxisKey): Mesh => {
    geometry.translate(0, 0.5, 0);
    const mesh = new Mesh(geometry, axisMaterial(AXIS_COLORS[axis]));
    const [rx, ry, rz] = AXIS_ROTATIONS[axis];
    mesh.rotation.set(rx, ry, rz);
    return mesh;
  };
  const cylinders = { x: part(new CylinderGeometry(1, 1, 1, 12), 'x'), y: part(new CylinderGeometry(1, 1, 1, 12), 'y'), z: part(new CylinderGeometry(1, 1, 1, 12), 'z') };
  const arrows = { x: part(new CylinderGeometry(0, 1 / 3, 1, 14), 'x'), y: part(new CylinderGeometry(0, 1 / 3, 1, 14), 'y'), z: part(new CylinderGeometry(0, 1 / 3, 1, 14), 'z') };
  const directions = { x: new Vector3(1, 0, 0), y: new Vector3(0, 1, 0), z: new Vector3(0, 0, 1) };
  axes.add(cylinders.x, cylinders.y, cylinders.z, arrows.x, arrows.y, arrows.z);
  axes.userData = { cylinders, arrows, directions } satisfies AxesUserData;
  applyOverlayDrawOrder(axes, OVERLAY_RENDER_ORDER);
  return axes;
}

/** 座標軸の長さを割り付ける(太さ・矢印の大きさは長さに比例させる)。 */
export function applyAxesLength(axes: Group, length: number): void {
  const userData = axes.userData as AxesUserData;
  const radius = length * AXIS_RADIUS_RATIO;
  const arrowSize = length * AXIS_ARROW_SIZE_RATIO;
  for (const axis of ['x', 'y', 'z'] as const) {
    userData.cylinders[axis].scale.set(radius, length, radius);
    userData.arrows[axis].position.copy(userData.directions[axis]).multiplyScalar(length);
    userData.arrows[axis].scale.setScalar(arrowSize);
  }
}

/** 座標軸の長さ: 寸法の対角 × 0.15(最小 0.075 m)。寸法が無ければ 0.125 m。 */
export function relocationAxisLength(size: { readonly x: number; readonly y: number; readonly z: number } | null): number {
  if (size === null) return RELOCATION_AXIS_FALLBACK_LENGTH;
  const diagonal = Math.sqrt(size.x * size.x + size.y * size.y + size.z * size.z);
  return Math.max(RELOCATION_AXIS_MIN_LENGTH, diagonal * RELOCATION_AXIS_DIAGONAL_RATIO);
}

// ---------------------------------------------------------------------------------------------------------------
// 密な箱(mmview2 `cad/cad-tight-bbox.ts`)

function isFiniteVector(vertex: Vector3): boolean {
  return Number.isFinite(vertex.x) && Number.isFinite(vertex.y) && Number.isFinite(vertex.z);
}

/**
 * 頂点を広げる中核: `mesh` の position 属性(itemSize 3)の頂点を変形前の位置で読み、`first`、続けて `second`(渡したときだけ)を掛け、
 * 非有限の頂点を飛ばして `box` を広げる。2 つの行列は 1 つに畳まない(丸めを mmview2 とそろえる)。
 */
export function expandBoxByMeshVertices(box: ThreeBox3, mesh: Mesh, first: Matrix4, second?: Matrix4): ThreeBox3 {
  const position = mesh.geometry?.attributes?.['position'];
  if (!position || position.itemSize !== 3) return box;
  const vertex = new Vector3();
  for (let i = 0; i < position.count; i++) {
    vertex.fromBufferAttribute(position, i);
    if (!isFiniteVector(vertex)) continue;
    vertex.applyMatrix4(first);
    if (second) vertex.applyMatrix4(second);
    if (!isFiniteVector(vertex)) continue;
    box.expandByPoint(vertex);
  }
  return box;
}

/**
 * 原点補正の基準の密な箱: 表示中の Mesh の頂点を、親の座標系(親が無ければ世界)へ移して広げる。対象自身の逆行列は使わない
 * (補正の回転・反転を自身に持つので、それまで打ち消すと加算先と違う座標系になる)。有効な頂点が無ければ空の箱。
 */
export function computeOriginCorrectionBox(object: Object3D): ThreeBox3 {
  object.updateMatrixWorld(true);
  const basis = object.parent ? new Matrix4().copy(object.parent.matrixWorld).invert() : new Matrix4();
  const box = new ThreeBox3();
  object.traverseVisible((child) => {
    if ((child as Mesh).isMesh) expandBoxByMeshVertices(box, child as Mesh, (child as Mesh).matrixWorld, basis);
  });
  return box;
}

/** 根のローカルへの走査で集めた Mesh 1 つ分(Mesh と、根の直下からその Mesh までの局所行列の積)。 */
export interface RootLocalMesh {
  readonly mesh: Mesh;
  readonly toRoot: Matrix4;
}

/**
 * 根の子から深さ優先で辿り、`visible` が偽か `skip` が真のものは部分木ごと辿らずに、position 属性を持つ Mesh と局所行列の積を集める。
 * 根自身の `visible` と変換は見ない(根を動かしても結果は変わらない)。`matrix` は読むだけ(呼び手が先に最新化する)。
 */
export function collectRootLocalMeshes(root: Object3D, skip: (object: Object3D) => boolean): RootLocalMesh[] {
  const meshes: RootLocalMesh[] = [];
  const visit = (object: Object3D, parentToRoot: Matrix4 | null): void => {
    if (!object.visible || skip(object)) return;
    const toRoot = parentToRoot ? new Matrix4().multiplyMatrices(parentToRoot, object.matrix) : object.matrix.clone();
    const mesh = object as Mesh;
    if (mesh.isMesh) {
      const position = mesh.geometry?.attributes?.['position'] as BufferAttribute | InterleavedBufferAttribute | undefined;
      if (position && position.itemSize === 3) meshes.push({ mesh, toRoot });
    }
    for (const child of object.children) visit(child, toRoot);
  };
  for (const child of root.children) visit(child, null);
  return meshes;
}

/** 集めた Mesh の頂点を根のローカルへ移して広げた密な箱。有効な頂点が無ければ null。 */
export function computeRootLocalBox(meshes: readonly RootLocalMesh[]): ThreeBox3 | null {
  const box = new ThreeBox3();
  for (const { mesh, toRoot } of meshes) expandBoxByMeshVertices(box, mesh, toRoot);
  return box.isEmpty() ? null : box;
}

// ---------------------------------------------------------------------------------------------------------------
// 読み込みの補正(mmview2 `cad/cad-scene.service.ts` の `applyResolvedLoadCorrections`)

/** 原点補正の寄せ方(none 以外の 3 値)。 */
const ORIGIN_CORRECTION_OFFSETS: { readonly [K in Exclude<OriginCorrection, 'none'>]: (box: ThreeBox3, center: Vector3) => Vector3 } = {
  center: (_box, center) => new Vector3(-center.x, -center.y, -center.z),
  'bottom-center': (box, center) => new Vector3(-center.x, -center.y, -box.min.z),
  'smallest-xyz': (box) => new Vector3(-box.min.x, -box.min.y, -box.min.z),
};

/**
 * 補正の段に、左手系の反転 → Y-up→Z-up(X 軸まわり +90°)→ 原点補正の順で当てる。原点補正はその時点の姿勢での密な箱を基準に寄せるので、
 * 反転と回転の後に当てる。段の位置・回転・スケールは先に既定へ戻す(当て直しで重ねない)。
 */
export function applyResolvedLoadCorrections(correction: Object3D, corrections: ResolvedLoadCorrections): void {
  correction.position.set(0, 0, 0);
  correction.rotation.set(0, 0, 0);
  correction.scale.set(1, 1, 1);
  if (corrections.leftToRight) correction.scale.x *= -1;
  if (corrections.upCorrection === 'y-up') correction.rotation.x = Math.PI / 2;
  const mode = normalizeOriginCorrection(corrections.originCorrection);
  if (mode === 'none') return;
  correction.updateMatrixWorld(true);
  const box = computeOriginCorrectionBox(correction);
  if (box.isEmpty()) return;
  correction.position.add(ORIGIN_CORRECTION_OFFSETS[mode](box, box.getCenter(new Vector3())));
}

// ---------------------------------------------------------------------------------------------------------------
// 層

/** 層の Group の名前。 */
export const MODEL3D_LAYER_NAME = 'sv-model3d';
/** エッジの色・角度の閾値(mmview2 と同じ)。 */
export const EDGE_COLOR = 0x222222;
export const EDGE_THRESHOLD_DEG = 30;
/** 手動のバウンディングボックスの色(mmview2 と同じ)。 */
export const BOUNDING_BOX_COLOR = 0xffaa00;
/** 干渉した点の点滅の間隔(ms。mmview2 と同じ 500)。 */
export const COLLISION_FLASH_INTERVAL_MS = 500;

/** 記録の位置(サイト座標 m)・姿勢(クォータニオン x, y, z, w)・スケール。 */
export interface ModelPose {
  readonly position: readonly [number, number, number];
  readonly quaternion: readonly [number, number, number, number];
  readonly scale: readonly [number, number, number];
}

/** 選択の枠の見た目(色は CSS の色、不透明度 0〜1)。 */
export interface SelectionBoxStyle {
  readonly color: string;
  readonly opacity: number;
}

/** 層が使うエンジンの口。 */
export type Model3dLayerEngine = Pick<ViewEngine, 'scene' | 'beforeEachRender' | 'requestRender'> & Partial<Pick<ViewEngine, 'registerOccluder'>>;

/** モデル 1 つの 3 段と補助の表示。 */
export interface Model3dEntry {
  readonly id: string;
  /** 外側(記録の位置・姿勢・スケール。`matrixAutoUpdate` は真)。拾う口・ギズモはこの変形を読み書きする。 */
  readonly outer: Group;
  /** 補正(X 軸の反転・Y-up→Z-up・原点補正)。 */
  readonly correction: Group;
  /** 中身(ローダの結果)。 */
  readonly content: Object3D;
  /** このモデルの補助の表示の根(層の補助の Group の子。外側の子ではない)。 */
  readonly helpers: Group;
  /** 外側の世界行列を写す Group(枠・バウンディングボックスを外側のローカルの箱で置く)。 */
  readonly frame: Group;
  /** 外側の位置と姿勢だけを写す Group(スケールを持たない。座標軸・基準面を置く)。 */
  readonly pose: Group;
}

/** 拾う口が辿る、表示中のモデル 1 つの中身のメッシュ。 */
export interface Model3dPickTarget {
  readonly id: string;
  readonly outer: Group;
  readonly meshes: readonly Mesh[];
}

interface EntryState extends Model3dEntry {
  readonly edges: { readonly mesh: Mesh; readonly line: LineSegments }[];
  edgesShown: boolean;
  boundingBox: Box3Helper | null;
  selectionBox: Box3Helper | null;
  axes: Group | null;
  localBox: ThreeBox3 | null;
  /** 一覧の表示の要求(干渉チェックの隠しの間も覚える。詳細設計 §61.7)。 */
  requestedVisible: boolean;
  readonly originalOpacity: Map<Material, number>;
  readonly originalDepthWrite: Map<Material, boolean>;
  readonly originalTransparent: Map<Material, boolean>;
  /** 簡易物理の上掛け(詳細設計 §65.13)。 */
  tint: { readonly kind: PhysicsTint; readonly meshes: { readonly mesh: Mesh; readonly over: Mesh }[] } | null;
  /** 形の版(載せたとき・補正を替えたときに増やす)。 */
  shapeRevision: number;
}

/** 形の版の通し番号(同じ ID を載せ直しても前と違う版になる)。 */
let shapeRevisionSeq = 0;

/** シーンごとの生きている層(同じシーンに 2 つ目を作ったら 1 つ目を捨てる)。 */
const liveLayers = new WeakMap<Scene, Model3dLayer>();

export class Model3dLayer {
  /** 層の根(名前 `sv-model3d`)。 */
  readonly root = new Group();
  /** モデルの外側を置く Group。拾う口と選択はここだけを辿る。 */
  readonly models = new Group();
  /** 補助の表示を置く Group(モデルごとの `helpers` と、モデルに付かない `overlay`)。 */
  readonly helpers = new Group();
  /** モデルに付かない補助の表示(ギズモなど。置く側が毎フレームの位置を決める)。 */
  readonly overlay = new Group();
  readonly #engine: Model3dLayerEngine;
  readonly #entries = new Map<string, EntryState>();
  readonly #boundsChanged = new Set<() => void>();
  readonly #offFrame: () => void;
  readonly #offOccluder: () => void;
  #disposed = false;
  /** 干渉チェックの「モデルを非表示」で隠すモデル(詳細設計 §61.7)。 */
  #checkHidden: string | null = null;
  /** 描画の編集の間に隠すモデル(詳細設計 §69.8)。 */
  #drawHidden: string | null = null;
  /** 干渉した点の組と、その表示。 */
  #collision: Points | null = null;
  #collisionVisible = true;
  /** 干渉した点を描く球半径(m)。 */
  #collisionRadius = COLLISION_SPHERE_RADIUS_DEFAULT;
  /** 点滅(500 ms ごとに表示を反転)。 */
  #collisionFlashing = false;
  #flashTimer: ReturnType<typeof setInterval> | null = null;
  #flashOff = false;
  /** マージンプレビューの組。 */
  #collisionPreview: Group | null = null;
  /** 重ねたクラスターの強調の組(詳細設計 §61.13)。 */
  #collisionHighlight: Points | null = null;
  /** 簡易物理の接触点の組(詳細設計 §65.13)。 */
  #physicsContacts: Points | null = null;

  constructor(engine: Model3dLayerEngine) {
    this.#engine = engine;
    liveLayers.get(engine.scene)?.dispose();
    liveLayers.set(engine.scene, this);
    this.root.name = MODEL3D_LAYER_NAME;
    this.models.name = 'sv-model3d-models';
    this.helpers.name = 'sv-model3d-helpers';
    this.overlay.name = 'sv-model3d-overlay';
    this.helpers.add(this.overlay);
    this.root.add(this.models, this.helpers);
    engine.scene.add(this.root);
    ensureSceneLights(engine.scene);
    this.#offFrame = engine.beforeEachRender(() => this.syncHelpers());
    // 遮蔽 ON の間、層の面はロケーションマーカーを寄せ無しの深度で隠す(詳細設計 §21.4.16)。
    this.#offOccluder = engine.registerOccluder?.(this.root) ?? (() => undefined);
  }

  /**
   * 読み込みを終えたモデルを足す(同じ ID があれば先に外して解放する)。補正を当て、記録の変形を外側に置き、遠平面の箱を求め直させる。
   */
  add(id: string, content: Object3D, corrections: ResolvedLoadCorrections, pose: ModelPose, options: { readonly visible?: boolean } = {}): Model3dEntry {
    if (this.#entries.has(id)) this.#detach(id);
    const outer = new Group();
    outer.name = `sv-model3d-model:${id}`;
    const correction = new Group();
    correction.name = 'sv-model3d-correction';
    outer.add(correction);
    correction.add(content);
    this.models.add(outer);
    applyResolvedLoadCorrections(correction, corrections);
    // 頂点色は復号しない(glTF の頂点色は線形。プレビューと同じ見え方にする)
    applyLitOutputEncodingTo(content);
    applyPose(outer, pose);
    const requestedVisible = options.visible ?? true;
    outer.visible = requestedVisible && id !== this.#checkHidden && id !== this.#drawHidden;

    const helpers = new Group();
    helpers.name = `sv-model3d-helpers:${id}`;
    const frame = new Group();
    frame.name = 'sv-model3d-frame';
    const pose3 = new Group();
    pose3.name = 'sv-model3d-pose';
    for (const g of [helpers, frame, pose3]) g.matrixAutoUpdate = false;
    helpers.add(frame, pose3);
    this.helpers.add(helpers);

    const entry: EntryState = {
      id,
      outer,
      correction,
      content,
      helpers,
      frame,
      pose: pose3,
      edges: [],
      edgesShown: false,
      boundingBox: null,
      selectionBox: null,
      axes: null,
      localBox: null,
      requestedVisible,
      originalOpacity: new Map(),
      originalDepthWrite: new Map(),
      originalTransparent: new Map(),
      tint: null,
      shapeRevision: ++shapeRevisionSeq,
    };
    this.#entries.set(id, entry);
    entry.localBox = this.#computeLocalBox(entry);
    this.syncHelpers();
    this.#emitBoundsChanged();
    return entry;
  }

  has(id: string): boolean {
    return this.#entries.has(id);
  }

  get(id: string): Model3dEntry | null {
    return this.#entries.get(id) ?? null;
  }

  ids(): string[] {
    return [...this.#entries.keys()];
  }

  /** モデルを外して、ジオメトリ・材質・テクスチャと補助の表示を解放する(IFC のモデルは読み込みの直後に閉じてある)。 */
  remove(id: string): void {
    if (!this.#entries.has(id)) return;
    this.#detach(id);
    this.#emitBoundsChanged();
  }

  /** すべてのモデルを外して解放する(サイト・インスタンスの切り替え、ログアウト)。 */
  clear(): void {
    if (this.#entries.size === 0) return;
    for (const id of [...this.#entries.keys()]) this.#detach(id);
    this.#emitBoundsChanged();
  }

  /** 外側に記録の変形を置く(ドラッグの途中など。遠平面は求め直さない)。 */
  setPose(id: string, pose: ModelPose): void {
    const entry = this.#entries.get(id);
    if (!entry) return;
    applyPose(entry.outer, pose);
    this.#engine.requestRender();
  }

  /** 変形の確定(ギズモを離す・数値の入力・再配置)。座標軸の長さを合わせ、遠平面の箱を求め直させる。 */
  commitTransform(id: string): void {
    const entry = this.#entries.get(id);
    if (!entry) return;
    this.#fitAxes(entry);
    this.#emitBoundsChanged();
  }

  /** 表示の切り替え(非表示でも実体を残す)。遠平面の箱を求め直させる。 */
  setVisible(id: string, visible: boolean): void {
    const entry = this.#entries.get(id);
    if (!entry) return;
    entry.requestedVisible = visible;
    this.#applyVisible(entry);
  }

  /** 表示の要求と干渉チェックの隠しから見え方を当てる。変わったら遠平面の箱を求め直させる。 */
  #applyVisible(entry: EntryState): void {
    const visible = entry.requestedVisible && entry.id !== this.#checkHidden && entry.id !== this.#drawHidden;
    if (entry.outer.visible === visible) return;
    entry.outer.visible = visible;
    entry.helpers.visible = visible;
    this.#emitBoundsChanged();
  }

  /** 干渉チェックの「モデルを非表示」: id のモデルを 3D 表示の上だけ隠す(null で解く。一覧の表示の要求は変えない。詳細設計 §61.7)。 */
  setCheckHidden(id: string | null): void {
    if (this.#checkHidden === id) return;
    const prev = this.#checkHidden;
    this.#checkHidden = id;
    for (const target of [prev, id]) {
      const entry = target === null ? undefined : this.#entries.get(target);
      if (entry) this.#applyVisible(entry);
    }
    this.#engine.requestRender();
  }

  /** 描画の編集(詳細設計 §69.8): id のモデルを 3D 表示の上だけ隠す(null で解く。一覧の表示の要求は変えない)。 */
  setDrawHidden(id: string | null): void {
    if (this.#drawHidden === id) return;
    const prev = this.#drawHidden;
    this.#drawHidden = id;
    for (const target of [prev, id]) {
      const entry = target === null ? undefined : this.#entries.get(target);
      if (entry) this.#applyVisible(entry);
    }
    this.#engine.requestRender();
  }

  /** 描画の編集で隠しているモデル(試験の口)。 */
  drawHidden(): string | null {
    return this.#drawHidden;
  }

  /** 干渉した点の組を差し替える(null か長さ 0 で外す)。組は根の直下に置き、拾う口と遠平面の箱は辿らない(詳細設計 §61.7)。 */
  setCollisionPoints(origin: readonly [number, number, number] | null, positions: Float32Array | null): void {
    if (this.#collision !== null) {
      this.#collision.removeFromParent();
      disposeThreeResources(this.#collision);
      this.#collision = null;
    }
    if (origin !== null && positions !== null && positions.length >= 3) {
      this.#collision = createCollisionPoints(origin, positions, this.#collisionRadius);
      this.#collision.visible = this.#collisionVisible;
      this.root.add(this.#collision);
    }
    this.#syncFlash();
    this.#engine.requestRender();
  }

  /** 干渉した点の組の表示。 */
  setCollisionPointsVisible(visible: boolean): void {
    this.#collisionVisible = visible;
    if (this.#collision !== null) this.#collision.visible = visible && !this.#flashOff;
    this.#engine.requestRender();
  }

  /** 干渉した点を描く球半径(m。点の大きさはその直径。mmview2 `updateVisualizationRadius`)。 */
  setCollisionPointRadius(radius: number): void {
    if (!(radius > 0) || !Number.isFinite(radius)) return;
    this.#collisionRadius = radius;
    if (this.#collision !== null) {
      (this.#collision.material as PointsMaterial).size = radius * 2;
      this.#engine.requestRender();
    }
  }

  /** 干渉した点の点滅(mmview2 `setVisualizationFlashing`。500 ms ごとに表示を反転。組が無ければ時計を持たない)。 */
  setCollisionFlashing(on: boolean): void {
    this.#collisionFlashing = on;
    this.#syncFlash();
  }

  /** 点滅しているか(時計が動いているか)。 */
  collisionFlashing(): boolean {
    return this.#flashTimer !== null;
  }

  #syncFlash(): void {
    const want = this.#collisionFlashing && this.#collision !== null && !this.#disposed;
    if (want && this.#flashTimer === null) {
      this.#flashTimer = setInterval(() => {
        this.#flashOff = !this.#flashOff;
        if (this.#collision !== null) this.#collision.visible = this.#collisionVisible && !this.#flashOff;
        this.#engine.requestRender();
      }, COLLISION_FLASH_INTERVAL_MS);
    } else if (!want && this.#flashTimer !== null) {
      clearInterval(this.#flashTimer);
      this.#flashTimer = null;
      this.#flashOff = false;
      if (this.#collision !== null) this.#collision.visible = this.#collisionVisible;
      this.#engine.requestRender();
    }
  }

  /** マージンプレビュー(マージンの前後の箱と接地面のガイド)を差し替える(null で外す。詳細設計 §61.7)。 */
  setCollisionPreview(preview: CollisionPreview | null): void {
    if (this.#collisionPreview !== null) {
      this.#collisionPreview.removeFromParent();
      disposeThreeResources(this.#collisionPreview);
      this.#collisionPreview = null;
    }
    if (preview !== null) {
      this.#collisionPreview = createCollisionPreview(preview);
      if (this.#collisionPreview !== null) this.root.add(this.#collisionPreview);
    }
    this.#engine.requestRender();
  }

  /** 重ねたクラスターの点を黄色で手前に描く(null か長さ 0 で外す。点滅しない。詳細設計 §61.13)。 */
  setCollisionHighlight(origin: readonly [number, number, number] | null, positions: Float32Array | null, radius: number): void {
    if (this.#collisionHighlight !== null) {
      this.#collisionHighlight.removeFromParent();
      disposeThreeResources(this.#collisionHighlight);
      this.#collisionHighlight = null;
    }
    if (origin !== null && positions !== null && positions.length >= 3 && radius > 0 && Number.isFinite(radius)) {
      this.#collisionHighlight = createCollisionHighlight(origin, positions, radius);
      this.root.add(this.#collisionHighlight);
    }
    this.#engine.requestRender();
  }

  /** 置いている強調の点の数(無ければ 0)。 */
  collisionHighlightCount(): number {
    return this.#collisionHighlight?.geometry.getAttribute('position').count ?? 0;
  }

  /** マージンプレビューを置いているか。 */
  collisionPreviewShown(): boolean {
    return this.#collisionPreview !== null;
  }

  /** 置いている干渉した点の組の点の数(無ければ 0)。 */
  collisionPointCount(): number {
    return this.#collision?.geometry.getAttribute('position').count ?? 0;
  }

  /** 干渉した点の組を置いていて、見える状態か。 */
  collisionPointsShown(): boolean {
    return this.#collision !== null && this.#collision.visible;
  }

  /** 簡易物理の上掛け(hit は赤・outside は灰色の半透明、null で外す)。中身の材質は書き換えない(詳細設計 §65.13)。 */
  setPhysicsTint(id: string, tint: PhysicsTint | null): void {
    const entry = this.#entries.get(id);
    if (!entry || (entry.tint?.kind ?? null) === tint) return;
    this.#removeTint(entry);
    if (tint !== null) {
      const meshes = meshesOf(entry.content).map((mesh) => ({ mesh, over: createTintMesh(mesh, tint) }));
      for (const { over } of meshes) entry.helpers.add(over);
      entry.tint = { kind: tint, meshes };
    }
    this.syncHelpers();
    this.#engine.requestRender();
  }

  /** 今の上掛け(無ければ null)。 */
  physicsTint(id: string): PhysicsTint | null {
    return this.#entries.get(id)?.tint?.kind ?? null;
  }

  /** 上掛けを外す(ジオメトリは中身のもの、材質は共有なので解放しない)。 */
  #removeTint(entry: EntryState): void {
    if (entry.tint === null) return;
    for (const { over } of entry.tint.meshes) over.removeFromParent();
    entry.tint = null;
  }

  /** 簡易物理の接触点の組を差し替える(null か空なら置かない)。層の根の直下(models の外)に置く。 */
  setPhysicsContacts(origin: readonly [number, number, number] | null, positions: Float32Array | null): void {
    if (this.#physicsContacts !== null) {
      this.#physicsContacts.removeFromParent();
      disposeThreeResources(this.#physicsContacts);
      this.#physicsContacts = null;
    }
    if (origin !== null && positions !== null && positions.length > 0) {
      this.#physicsContacts = createPhysicsContacts(origin, positions);
      this.root.add(this.#physicsContacts);
    }
    this.#engine.requestRender();
  }

  /** 置いている接触点の数。 */
  physicsContactCount(): number {
    return this.#physicsContacts?.geometry.getAttribute('position').count ?? 0;
  }

  /** 外側の変形(サイト座標の位置・姿勢・尺度。無ければ null。簡易物理が読む)。 */
  pose(id: string): { readonly position: readonly [number, number, number]; readonly quaternion: readonly [number, number, number, number]; readonly scale: readonly [number, number, number] } | null {
    const o = this.#entries.get(id)?.outer;
    if (o === undefined) return null;
    return { position: [o.position.x, o.position.y, o.position.z], quaternion: [o.quaternion.x, o.quaternion.y, o.quaternion.z, o.quaternion.w], scale: [o.scale.x, o.scale.y, o.scale.z] };
  }

  /** 形の版(載せたとき・補正を替えたときに増える。無ければ null)。 */
  shapeRevision(id: string): number | null {
    return this.#entries.get(id)?.shapeRevision ?? null;
  }

  /** 補正を当て直す(属性編集の保存で補正が変わったとき)。 */
  setCorrections(id: string, corrections: ResolvedLoadCorrections): void {
    const entry = this.#entries.get(id);
    if (!entry) return;
    applyResolvedLoadCorrections(entry.correction, corrections);
    entry.localBox = this.#computeLocalBox(entry);
    entry.shapeRevision = ++shapeRevisionSeq;
    this.#refreshBoxes(entry);
    this.#emitBoundsChanged();
  }

  /** エッジ(輪郭線)の表示。初めて ON にしたときに中身のメッシュごとに作る。 */
  setEdges(id: string, show: boolean): void {
    const entry = this.#entries.get(id);
    if (!entry) return;
    if (show && entry.edges.length === 0) {
      for (const mesh of meshesOf(entry.content)) {
        const line = new LineSegments(new EdgesGeometry(mesh.geometry, EDGE_THRESHOLD_DEG), new LineBasicMaterial({ color: EDGE_COLOR }));
        line.name = 'sv-model3d-edges';
        line.matrixAutoUpdate = false;
        line.raycast = () => undefined;
        entry.helpers.add(line);
        entry.edges.push({ mesh, line });
      }
    }
    entry.edgesShown = show;
    for (const { line } of entry.edges) line.visible = show;
    this.syncHelpers();
    this.#engine.requestRender();
  }

  /** 透過の表示: 中身の材質を不透明度 0.35・`transparent` 真・`depthWrite` 偽にし、OFF で元の値へ戻す。 */
  setTransparent(id: string, transparent: boolean): void {
    const entry = this.#entries.get(id);
    if (!entry) return;
    for (const mesh of meshesOf(entry.content)) {
      for (const material of materialsOf(mesh)) {
        if (transparent) {
          // 退避は初めて見たときだけ(共有の材質を 2 回見て 0.35 を元の値として上書きしない)
          if (!entry.originalOpacity.has(material)) entry.originalOpacity.set(material, material.opacity ?? 1);
          if (!entry.originalDepthWrite.has(material)) entry.originalDepthWrite.set(material, material.depthWrite);
          if (!entry.originalTransparent.has(material)) entry.originalTransparent.set(material, material.transparent);
          material.transparent = true;
          material.opacity = TRANSPARENT_OPACITY;
          material.depthWrite = false;
        } else {
          material.opacity = entry.originalOpacity.get(material) ?? material.opacity;
          material.transparent = entry.originalTransparent.get(material) ?? material.opacity < 1;
          material.depthWrite = entry.originalDepthWrite.get(material) ?? material.depthWrite;
        }
        material.needsUpdate = true;
      }
    }
    this.#engine.requestRender();
  }

  /** 手動のバウンディングボックスの表示(外側のローカルの密な箱。renderOrder 900)。 */
  setBoundingBox(id: string, show: boolean): void {
    const entry = this.#entries.get(id);
    if (!entry) return;
    disposeHelper(entry.boundingBox);
    entry.boundingBox = show ? this.#boxHelper(entry, new Color(BOUNDING_BOX_COLOR), 'sv-model3d-bbox', 1) : null;
    this.#engine.requestRender();
  }

  /** 選択の枠の表示(null で消す。renderOrder 900)。 */
  setSelectionBox(id: string, style: SelectionBoxStyle | null): void {
    const entry = this.#entries.get(id);
    if (!entry) return;
    disposeHelper(entry.selectionBox);
    entry.selectionBox = style === null ? null : this.#boxHelper(entry, new Color(style.color), 'sv-model3d-selection-bbox', style.opacity);
    this.#engine.requestRender();
  }

  /** 座標軸の表示(外側の位置と姿勢に置く。renderOrder 1000)。 */
  setAxes(id: string, show: boolean): void {
    const entry = this.#entries.get(id);
    if (!entry) return;
    if (show && entry.axes === null) {
      entry.axes = createAxesHelper('sv-model3d-axes');
      applyLitOutputEncodingTo(entry.axes);
      entry.pose.add(entry.axes);
    }
    if (entry.axes !== null) entry.axes.visible = show;
    this.#fitAxes(entry);
    this.#engine.requestRender();
  }

  /** モデルの中身のメッシュの列(読み込み済みなら表示によらない)。 */
  meshesOf(id: string): Mesh[] {
    const entry = this.#entries.get(id);
    return entry ? meshesOf(entry.content) : [];
  }

  /** 拾う口が辿る対象: 表示中のモデルの中身の、表示中のメッシュ(補助の表示・非表示のモデルを含めない)。 */
  pickTargets(): Model3dPickTarget[] {
    const targets: Model3dPickTarget[] = [];
    for (const entry of this.#entries.values()) {
      if (!entry.outer.visible) continue;
      const meshes: Mesh[] = [];
      entry.content.traverseVisible((node) => {
        if ((node as Mesh).isMesh) meshes.push(node as Mesh);
      });
      targets.push({ id: entry.id, outer: entry.outer, meshes });
    }
    return targets;
  }

  /** オブジェクトがどのモデルの外側の下にあるか(無ければ null)。 */
  modelIdOf(object: Object3D): string | null {
    for (let node: Object3D | null = object; node !== null; node = node.parent) {
      if (node.parent === this.models) {
        for (const entry of this.#entries.values()) if (entry.outer === node) return entry.id;
        return null;
      }
    }
    return null;
  }

  /** 外側のローカルの密な箱(読み込みと補正の当て直しで求める。頂点が無ければ null)。 */
  localBox(id: string): ThreeBox3 | null {
    return this.#entries.get(id)?.localBox?.clone() ?? null;
  }

  /** モデルの世界(サイト座標)の箱(外側のローカルの箱を外側の世界行列で移した外接箱)。 */
  worldBox(id: string): ThreeBox3 | null {
    const entry = this.#entries.get(id);
    if (!entry || entry.localBox === null) return null;
    entry.outer.updateMatrixWorld(true);
    return entry.localBox.clone().applyMatrix4(entry.outer.matrixWorld);
  }

  /** 遠平面の計算に使う、表示中のモデルの世界の箱の和(詳細設計 §14.6.4)。表示中のモデルが無ければ null。 */
  bounds(): SiteBox | null {
    const union = new ThreeBox3();
    for (const entry of this.#entries.values()) {
      if (!entry.outer.visible) continue;
      const box = this.worldBox(entry.id);
      if (box !== null) union.union(box);
    }
    if (union.isEmpty()) return null;
    return { min: [union.min.x, union.min.y, union.min.z], max: [union.max.x, union.max.y, union.max.z] };
  }

  /** 遠平面の箱を求め直す時機(表示の切り替え・変形の確定・読み込みの完了・外す)に呼ぶ関数。 */
  onBoundsChanged(fn: () => void): () => void {
    this.#boundsChanged.add(fn);
    return () => this.#boundsChanged.delete(fn);
  }

  /** 補助の表示へ外側の行列を写す(描くたびに直前に呼ばれる)。 */
  syncHelpers(): void {
    this.models.updateMatrixWorld(true);
    const position = new Vector3();
    const quaternion = new Quaternion();
    const scale = new Vector3();
    for (const entry of this.#entries.values()) {
      entry.helpers.visible = entry.outer.visible;
      entry.frame.matrix.copy(entry.outer.matrixWorld);
      entry.outer.matrixWorld.decompose(position, quaternion, scale);
      entry.pose.matrix.compose(position, quaternion, new Vector3(1, 1, 1));
      if (entry.edgesShown) for (const { mesh, line } of entry.edges) line.matrix.copy(mesh.matrixWorld);
      if (entry.tint !== null) for (const { mesh, over } of entry.tint.meshes) over.matrix.copy(mesh.matrixWorld);
      entry.helpers.updateMatrixWorld(true);
    }
  }

  /** 層を捨てる(すべてのモデルを解放し、シーンから層を外す。光源は 3D 表示のものなので残す)。 */
  dispose(): void {
    if (this.#disposed) return;
    this.#disposed = true;
    this.#offFrame();
    this.#offOccluder();
    for (const id of [...this.#entries.keys()]) this.#detach(id);
    this.setCollisionPoints(null, null);
    this.setCollisionPreview(null);
    this.setCollisionHighlight(null, null, 0);
    this.setPhysicsContacts(null, null);
    disposeThreeResources(this.overlay);
    this.root.removeFromParent();
    this.#boundsChanged.clear();
    if (liveLayers.get(this.#engine.scene) === this) liveLayers.delete(this.#engine.scene);
  }

  #detach(id: string): void {
    const entry = this.#entries.get(id);
    if (!entry) return;
    this.#entries.delete(id);
    if (this.#checkHidden === id) this.#checkHidden = null;
    // 上掛けは共有の材質を持つので、補助の表示を解放する前に外す。
    this.#removeTint(entry);
    entry.outer.removeFromParent();
    entry.helpers.removeFromParent();
    disposeThreeResources(entry.outer);
    disposeThreeResources(entry.helpers);
    entry.originalOpacity.clear();
    entry.originalDepthWrite.clear();
    entry.originalTransparent.clear();
  }

  #computeLocalBox(entry: EntryState): ThreeBox3 | null {
    entry.outer.updateMatrixWorld(true);
    return computeRootLocalBox(collectRootLocalMeshes(entry.outer, () => false));
  }

  #boxHelper(entry: EntryState, color: Color, name: string, opacity: number): Box3Helper | null {
    if (entry.localBox === null) return null;
    const helper = new Box3Helper(entry.localBox.clone(), color);
    helper.name = name;
    helper.raycast = () => undefined;
    applyOverlayDrawOrder(helper, FRAME_RENDER_ORDER);
    (helper.material as LineBasicMaterial).opacity = opacity;
    entry.frame.add(helper);
    return helper;
  }

  /** 補正が変わって箱が変わったら、出ている枠を作り直す。 */
  #refreshBoxes(entry: EntryState): void {
    if (entry.boundingBox !== null) this.setBoundingBox(entry.id, true);
    if (entry.selectionBox !== null) {
      const material = entry.selectionBox.material as LineBasicMaterial;
      this.setSelectionBox(entry.id, { color: `#${material.color.getHexString()}`, opacity: material.opacity });
    }
    this.#fitAxes(entry);
  }

  #fitAxes(entry: EntryState): void {
    if (entry.axes === null) return;
    // 寸法は外側のローカルの箱に外側のスケールを掛けた値(mmview2 と同じ)
    const s = entry.outer.scale;
    const size = entry.localBox?.getSize(new Vector3()).multiply(new Vector3(Math.abs(s.x), Math.abs(s.y), Math.abs(s.z))) ?? null;
    applyAxesLength(entry.axes, relocationAxisLength(size));
  }

  #emitBoundsChanged(): void {
    for (const fn of [...this.#boundsChanged]) fn();
    this.#engine.requestRender();
  }
}

function applyPose(outer: Object3D, pose: ModelPose): void {
  outer.position.set(pose.position[0], pose.position[1], pose.position[2]);
  outer.quaternion.set(pose.quaternion[0], pose.quaternion[1], pose.quaternion[2], pose.quaternion[3]);
  outer.scale.set(pose.scale[0], pose.scale[1], pose.scale[2]);
}

function meshesOf(root: Object3D): Mesh[] {
  const meshes: Mesh[] = [];
  root.traverse((node) => {
    if ((node as Mesh).isMesh) meshes.push(node as Mesh);
  });
  return meshes;
}

function materialsOf(mesh: Mesh): Material[] {
  return Array.isArray(mesh.material) ? mesh.material : [mesh.material];
}

function disposeHelper(helper: Object3D | null): void {
  if (helper === null) return;
  helper.removeFromParent();
  disposeThreeResources(helper);
}
