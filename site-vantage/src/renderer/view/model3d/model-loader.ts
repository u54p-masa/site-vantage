// 3D モデルの読み込みの 1 つの入口(詳細設計 §14.5.1、機能設計 §13.17.1)。拡張子とバイト列と取り消しの signal を受け、three のオブジェクトを返す。
// プレビュー・3D 表示・試し読みがここを通る。材質・包み方(FBX・DAE を Group で包む)は mmview2 `cad/cad-model-file-loader.service.ts` のまま写し、
// URL からの取得をバイト列からの解析に替えた。取得の関数と object URL の生成を呼ばない(three の内側で埋め込み画像に使われるものを除く)。
// ローダに渡す LoadingManager は URL の書き換えで `blob:` と `data:` 以外を空の `data:` に替え、外の画像を読まない(画像の無い材質になる)。
import { BufferAttribute, BufferGeometry, DoubleSide, Group, LoadingManager, Mesh, MeshLambertMaterial, MeshPhongMaterial, type Object3D } from 'three';
import { ColladaLoader } from 'three/examples/jsm/loaders/ColladaLoader.js';
import { GLTFLoader } from 'three/examples/jsm/loaders/GLTFLoader.js';
import { OBJLoader } from 'three/examples/jsm/loaders/OBJLoader.js';
import { PLYLoader } from 'three/examples/jsm/loaders/PLYLoader.js';
import { STLLoader } from 'three/examples/jsm/loaders/STLLoader.js';
import { CadDaeNoSceneError } from './file-validation.ts';
import { modelExtensionOf, occtFormatOfExtension } from './file-types.ts';
import { IfcLoader } from './ifc-loader.ts';
import { disposeThreeResources } from './model3d-layer.ts';
import { ModelLoadAbortedError, OcctLoader } from './occt-loader.ts';
import { OcctConvertSwitch } from './occt-convert-switch.ts';
import type { CadConvertRecord } from '../../../shared/cad-api.ts';
import { buildOcctGroup } from './occt-result-json.ts';
import type { OcctReadResult } from './occt.worker.ts';
import { UrdfLoader, type UrdfMeshParsers } from './urdf-loader.ts';
import { parseTiledManifest } from '../../../shared/mesh-tiled-api.ts';
import { parseTileGlb } from '../mesh-tiled/tile-glb-parse.ts';
import { DRAW_EXTENSION, DrawModelFormatError, buildDrawObject, readDrawModel } from './draw-model.ts';

export { ModelLoadAbortedError, isModelLoadAborted } from './occt-loader.ts';

/** 書き換え先の空の data: の URL(読んでも画像にならず、材質は画像を持たないまま)。 */
export const EMPTY_DATA_URL = 'data:,';

/** 資源の URL の書き換え: `blob:` と `data:` で始まるものだけを残し、他(相対の名前・app:・https:・file: など)を空の data: に替える。 */
export function rewriteResourceUrl(url: string): string {
  return url.startsWith('blob:') || url.startsWith('data:') ? url : EMPTY_DATA_URL;
}

/** URL の書き換えを持つ LoadingManager(three のローダが画像などを読むときに通る)。 */
export function createModelLoadingManager(): LoadingManager {
  const manager = new LoadingManager();
  manager.setURLModifier(rewriteResourceUrl);
  return manager;
}

/** 表に無い拡張子・受けない拡張子(json・gltf。REQ-99)の失敗。 */
export class UnsupportedModelFormatError extends Error {
  constructor(extension: string) {
    super(`Unsupported model file type: ${extension}`);
    this.name = 'UnsupportedModelFormatError';
  }
}

export interface ModelLoadResult {
  readonly root: Object3D;
  /** STEP・IGES・BREP の変換結果(変換結果の保存に使う)。他の形式は null。 */
  readonly occtResult: OcctReadResult | null;
  /** STEP・IGES・BREP の変換の記録(方式・時間・落ちた理由。詳細設計 §67.6)。他の形式は null。 */
  readonly convert: CadConvertRecord | null;
}

export interface ModelLoadOptions {
  /** STEP・IGES・BREP で、真なら渡したバイト列を worker へ transfer する(呼び出しの後は使えない)。既定は偽で写しを渡す。 */
  readonly transfer?: boolean;
  /** 変換の札に出す名前(表示の読み込みは行のタイトル、配置のダイアログはファイル名。詳細設計 §67.8.1)。無ければ形式の名前。 */
  readonly label?: string;
}

/** 形式別のローダ(試験は偽で差し替える)。 */
export interface ModelLoaderDeps {
  readonly ifc: Pick<IfcLoader, 'load'>;
  /** STEP・IGES・BREP の変換の口(ネイティブ → wasm の切り替え。詳細設計 §67.6)。 */
  readonly occt: Pick<OcctConvertSwitch, 'convert'>;
  readonly urdf: Pick<UrdfLoader, 'load'>;
}

/** PLY の基色(mmview2 と同じ値)。 */
const PLY_BASE_COLOR = 0xcccccc;

/** PLY の材質。呼ぶたびに新しい両面の MeshPhongMaterial を返す(頂点色に基色が掛かる。mmview2 と同じ)。 */
export function createPlyMaterial(vertexColors: boolean): MeshPhongMaterial {
  return new MeshPhongMaterial({ color: PLY_BASE_COLOR, vertexColors, side: DoubleSide });
}

export class ModelLoader {
  readonly #deps: ModelLoaderDeps;

  constructor(deps: ModelLoaderDeps = { ifc: new IfcLoader(), occt: new OcctConvertSwitch({ native: null, wasm: new OcctLoader() }), urdf: new UrdfLoader() }) {
    this.#deps = deps;
  }

  /**
   * 拡張子(ドットの有無・大文字小文字は問わない)とバイト列から読む。表に無い拡張子・json・gltf はどの解析も呼ばずに
   * `UnsupportedModelFormatError`、取り消しは `ModelLoadAbortedError`、解析の失敗はローダの例外をそのまま投げる
   * (試し読みの判定が例外の名前と文で原因を分ける)。解析の後で取り消されていたら、作ったオブジェクトを捨ててから投げる。
   */
  async load(extension: string, bytes: ArrayBuffer, signal: AbortSignal, options: ModelLoadOptions = {}): Promise<ModelLoadResult> {
    // 描画モデル(.svdraw。詳細設計 §69.8)は 13 の表の外で、他の解析より先に読む。読めなければ DrawModelFormatError。
    if (extension.replace(/^\./, '').toLowerCase() === DRAW_EXTENSION) {
      if (signal.aborted) throw new ModelLoadAbortedError();
      const spec = readDrawModel(bytes);
      if (spec === null) throw new DrawModelFormatError();
      return { root: buildDrawObject(spec), occtResult: null, convert: null };
    }
    const ext = modelExtensionOf(extension.replace(/^\./, ''));
    if (ext === null) throw new UnsupportedModelFormatError(extension);
    if (signal.aborted) throw new ModelLoadAbortedError();
    const loaded = await this.#parse(ext, bytes, signal, options);
    if (loaded.root === null || loaded.root === undefined) throw new Error(`The ${ext.toUpperCase()} loader returned no model.`);
    if (signal.aborted) {
      discardModelObject(loaded.root);
      throw new ModelLoadAbortedError();
    }
    return loaded;
  }

  async #parse(ext: string, bytes: ArrayBuffer, signal: AbortSignal, options: ModelLoadOptions): Promise<ModelLoadResult> {
    const manager = createModelLoadingManager();
    const occtFormat = occtFormatOfExtension(ext);
    if (occtFormat !== null) {
      const { result, record } = await this.#deps.occt.convert(bytes, occtFormat, signal, { transfer: options.transfer === true, ...(options.label === undefined ? {} : { label: options.label }) });
      return { root: buildOcctGroup(result, occtFormat), occtResult: result, convert: record };
    }
    switch (ext) {
      case 'obj':
        // 材質は差し替えない(OBJLoader の材質のまま。.mtl は読まない。mmview2 と同じ)
        return { root: new OBJLoader(manager).parse(decodeText(bytes)), occtResult: null, convert: null };
      case 'ply': {
        const geometry = new PLYLoader(manager).parse(bytes);
        if (!geometry.hasAttribute('normal')) geometry.computeVertexNormals();
        return { root: new Mesh(geometry, createPlyMaterial(geometry.hasAttribute('color'))), occtResult: null, convert: null };
      }
      case 'glb':
        return { root: (await new GLTFLoader(manager).parseAsync(bytes, '')).scene, occtResult: null, convert: null };
      case 'fbx': {
        // 遅延 import: FBX を開かない大半の利用者に FBXLoader のコードを払わせない。回転は掛けない(mmview2 と同じ)。
        const { FBXLoader } = await import('three/examples/jsm/loaders/FBXLoader.js');
        const object = new FBXLoader(manager).parse(bytes, '');
        if (object.animations.length > 0) object.userData['animations'] = object.animations;
        return { root: wrapInGroup(object), occtResult: null, convert: null };
      }
      case 'dae':
        return { root: wrapInGroup(parseCollada(manager, decodeText(bytes))), occtResult: null, convert: null };
      case 'ifc':
        return { root: await this.#deps.ifc.load(new Uint8Array(bytes), signal), occtResult: null, convert: null };
      default:
        // 13 の残りは zip(URDF の ZIP)だけ
        return { root: await this.#deps.urdf.load(new Uint8Array(bytes), meshParsers(manager)), occtResult: null, convert: null };
    }
  }
}

/** タイルのファイルを名前で読む関数(同じアイテム・配置の置き場の兄弟のファイル)。 */
export type TiledFileReader = (name: string, signal: AbortSignal) => Promise<Uint8Array>;

/**
 * タイル化したモデル(.svtiles の目録 + タイルの GLB。詳細設計 §19.3.4)を、全タイルの段 level の面を 1 つの Group にして返す。
 * GLB の原点は全タイルで R の原点なので、Group を目録の center・yaw に置けばサイト座標に重なる(位置は配置の記録が持つ)。プレビューは段 2 だけを読む。
 * 目録が読めない・タイルの GLB が 1 つも読めなければ投げる。読めないタイルは外す。
 */
export async function loadTiledModel(manifestBytes: Uint8Array, readFile: TiledFileReader, signal: AbortSignal, level: 0 | 1 | 2 = 2): Promise<Object3D> {
  const parsed = parseTiledManifest(new TextDecoder().decode(manifestBytes));
  if (!parsed.ok) throw new Error(`The tiled model manifest is ${parsed.reason}.`);
  const root = new Group();
  const inner = new Group();
  // GLB は Y が上なので R(Z が上)へ戻す。
  inner.rotation.x = Math.PI / 2;
  root.add(inner);
  for (const tile of parsed.manifest.tiles) {
    const file = tile.levels?.[level]?.file;
    if (file === undefined) continue;
    if (signal.aborted) {
      disposeThreeResources(root);
      throw new ModelLoadAbortedError();
    }
    const arrays = parseTileGlb(await readFile(file, signal));
    if (arrays === null) continue;
    const g = new BufferGeometry();
    g.setAttribute('position', new BufferAttribute(arrays.positions, 3));
    g.setAttribute('normal', new BufferAttribute(arrays.normals, 3));
    g.setAttribute('color', new BufferAttribute(arrays.colors, 3, true));
    g.setIndex(new BufferAttribute(arrays.indices, 1));
    const mesh = new Mesh(g, new MeshLambertMaterial({ vertexColors: true, side: DoubleSide }));
    mesh.name = tile.name;
    inner.add(mesh);
  }
  if (inner.children.length === 0) throw new Error('The tiled model has no readable tile.');
  return root;
}

/** 読み込みの途中で要らなくなったオブジェクトを捨てる(ジオメトリ・材質・テクスチャ。IFC のモデルは読み込みの直後に閉じてある)。 */
export function discardModelObject(root: Object3D): void {
  disposeThreeResources(root);
}

/** URDF の ZIP の中のメッシュの解析の表(同じ LoadingManager を持つ同じローダの parse)。 */
function meshParsers(manager: LoadingManager): UrdfMeshParsers {
  return {
    manager,
    stl: (buffer) => new STLLoader(manager).parse(buffer),
    obj: (text) => new OBJLoader(manager).parse(text),
    dae: (text) => parseCollada(manager, text),
    gltf: async (buffer) => (await new GLTFLoader(manager).parseAsync(buffer, '')).scene,
  };
}

/**
 * COLLADA の解析。結果かそのシーンが無いときはシーン無しのエラーで投げる(試し読みの判定が name で見分ける。message は英語の文のまま)。
 * 移植元 kepco の回転(rotateX(π/2))は掛けず、Y-up の補正(補正の段)が受け持つ。
 */
function parseCollada(manager: LoadingManager, text: string): Object3D {
  const collada = new ColladaLoader(manager).parse(text, '');
  if (!collada) throw new CadDaeNoSceneError('Failed to parse COLLADA file');
  const scene = collada.scene as Object3D | undefined;
  if (!scene) throw new CadDaeNoSceneError('The COLLADA file does not contain a scene');
  if (scene.animations.length > 0) scene.userData['animations'] = scene.animations;
  if (hasKinematicsJoints(collada.kinematics)) scene.userData['kinematics'] = collada.kinematics;
  return scene;
}

function decodeText(bytes: ArrayBuffer): string {
  return new TextDecoder().decode(bytes);
}

/** ローダの結果を子に 1 つだけ持つ Group を返す(根の変形を補正の段に明け渡すため)。 */
function wrapInGroup(object: Object3D): Group {
  const group = new Group();
  group.add(object);
  return group;
}

/** COLLADA のキネマティクスが関節を 1 つ以上持つか(関節の無い `{}` は写さない)。 */
function hasKinematicsJoints(kinematics: { joints: unknown } | undefined): boolean {
  const joints = kinematics?.joints;
  return typeof joints === 'object' && joints !== null && Object.keys(joints).length > 0;
}
