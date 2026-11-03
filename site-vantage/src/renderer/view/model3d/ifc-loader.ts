// IFC の解析(詳細設計 §14.5.1・§14.5.3、機能設計 §13.17)。mmview2 `cad/cad-ifc-loader.service.ts` の写しで、取得をやめてバイト列を
// `OpenModel` に渡す。web-ifc は `app://site-vantage/wasm/web-ifc/` の wasm を単一スレッド(COOP・COEP を付けない)で使い、`IfcAPI` は
// 1 つを使い回す。開いたモデルは 3D モデルの層が解放するまで開いたままにし、解放で `CloseModel` する(詳細設計 §14.6.1)。
import {
  BufferAttribute,
  BufferGeometry,
  Color,
  DoubleSide,
  Group,
  InterleavedBuffer,
  InterleavedBufferAttribute,
  Matrix4,
  Mesh,
  MeshLambertMaterial,
  type Object3D,
  SRGBColorSpace,
} from 'three';
import { IfcAPI, type FlatMesh, type PlacedGeometry } from 'web-ifc';
import { ModelLoadAbortedError } from './occt-loader.ts';

/** web-ifc の wasm の置き場(詳細設計 §14.5.3)。 */
export const IFC_WASM_PATH = 'app://site-vantage/wasm/web-ifc/';

/** IFC の読み込みが使う IfcAPI の口(試験は偽で差し替える)。 */
export type IfcApiPort = Pick<
  IfcAPI,
  'SetWasmPath' | 'Init' | 'OpenModel' | 'CloseModel' | 'StreamAllMeshes' | 'StreamAllMeshesWithTypes' | 'GetTypeCodeFromName' | 'GetGeometry' | 'GetVertexArray' | 'GetIndexArray'
>;

const VERTEX_STRIDE = 6;

/** 開いたままの IFC のモデルの閉じ方(読み込みの結果の根 → 閉じる関数)。 */
const openModels = new WeakMap<Object3D, () => void>();

/** 根が開いたままの IFC のモデルなら `CloseModel` して真を返す(2 回目からは何もせず偽)。 */
export function releaseIfcModel(root: Object3D): boolean {
  const close = openModels.get(root);
  if (close === undefined) return false;
  openModels.delete(root);
  close();
  return true;
}

export class IfcLoader {
  readonly #api: IfcApiPort;
  #initialization: Promise<void> | null = null;

  constructor(api: IfcApiPort = new IfcAPI()) {
    this.#api = api;
  }

  /**
   * バイト列を開いて three のオブジェクトにする。返した根は開いたままのモデルで、`releaseIfcModel(root)` で閉じる。
   * 取り消し(初期化の待ちの後で signal が切れていた)と変換の失敗では、開いたモデルを閉じて投げる。
   */
  async load(bytes: Uint8Array, signal: AbortSignal): Promise<Group> {
    await this.#initialize();
    if (signal.aborted) throw new ModelLoadAbortedError();
    // OpenModel → 変換 → 登録の間に await を置かない(共有の IfcAPI を他の読み込みに割り込まれない)。
    const modelId = this.#api.OpenModel(bytes, { COORDINATE_TO_ORIGIN: false, CIRCLE_SEGMENTS: 36 });
    if (modelId < 0) throw new Error('web-ifc could not open the IFC model.');
    let root: Group;
    try {
      root = this.#convertToThreeObject(modelId);
    } catch (error) {
      this.#api.CloseModel(modelId);
      throw error;
    }
    openModels.set(root, () => this.#api.CloseModel(modelId));
    return root;
  }

  #initialize(): Promise<void> {
    this.#initialization ??= (async () => {
      this.#api.SetWasmPath(IFC_WASM_PATH, true);
      // マルチスレッドの wasm には COOP・COEP の応答ヘッダが要るので、単一スレッドで動かす。
      await this.#api.Init(undefined, true);
    })();
    return this.#initialization;
  }

  #convertToThreeObject(modelId: number): Group {
    const root = new Group();
    root.name = `ifc-model-${modelId}`;
    const geometries = new Map<number, BufferGeometry>();
    const materials = new Map<string, MeshLambertMaterial>();
    this.#api.StreamAllMeshes(modelId, (flatMesh) => this.#appendFlatMesh(root, modelId, flatMesh, geometries, materials));
    // StreamAllMeshes は IfcSpace(部屋)の形状を流さないので、型を指定して別に読む(mmview2 と同じく部屋を表示する)。
    // 型コードは定数を値で読まず実行時に引く。
    this.#api.StreamAllMeshesWithTypes(modelId, [this.#api.GetTypeCodeFromName('IFCSPACE')], (flatMesh) =>
      this.#appendFlatMesh(root, modelId, flatMesh, geometries, materials),
    );
    return root;
  }

  #appendFlatMesh(root: Group, modelId: number, flatMesh: FlatMesh, geometries: Map<number, BufferGeometry>, materials: Map<string, MeshLambertMaterial>): void {
    for (let i = 0; i < flatMesh.geometries.size(); i++) {
      const placedGeometry = flatMesh.geometries.get(i);
      const geometry = this.#getGeometry(modelId, placedGeometry, geometries);
      if (!geometry) continue;
      const mesh = new Mesh(geometry, getMaterial(placedGeometry, materials));
      mesh.name = `ifc-${flatMesh.expressID}`;
      mesh.userData['ifcExpressId'] = flatMesh.expressID;
      mesh.matrix.copy(new Matrix4().fromArray(placedGeometry.flatTransformation));
      mesh.matrixAutoUpdate = false;
      root.add(mesh);
    }
  }

  #getGeometry(modelId: number, placedGeometry: PlacedGeometry, cache: Map<number, BufferGeometry>): BufferGeometry | null {
    const cached = cache.get(placedGeometry.geometryExpressID);
    if (cached) return cached;
    const ifcGeometry = this.#api.GetGeometry(modelId, placedGeometry.geometryExpressID);
    try {
      const vertexCount = ifcGeometry.GetVertexDataSize();
      const indexCount = ifcGeometry.GetIndexDataSize();
      if (vertexCount === 0 || indexCount === 0) return null;
      // web-ifc の戻り値は wasm のヒープの view なので写す。
      const vertexData = new Float32Array(this.#api.GetVertexArray(ifcGeometry.GetVertexData(), vertexCount));
      const indexData = new Uint32Array(this.#api.GetIndexArray(ifcGeometry.GetIndexData(), indexCount));
      const interleaved = new InterleavedBuffer(vertexData, VERTEX_STRIDE);
      const geometry = new BufferGeometry();
      geometry.setAttribute('position', new InterleavedBufferAttribute(interleaved, 3, 0));
      geometry.setAttribute('normal', new InterleavedBufferAttribute(interleaved, 3, 3));
      geometry.setIndex(new BufferAttribute(indexData, 1));
      geometry.computeBoundingBox();
      geometry.computeBoundingSphere();
      cache.set(placedGeometry.geometryExpressID, geometry);
      return geometry;
    } finally {
      ifcGeometry.delete();
    }
  }
}

/** 色ごとに 1 つの材質(mmview2 と同じく、色は sRGB として受けて線形へ変換し、両面の Lambert にする)。 */
function getMaterial(placedGeometry: PlacedGeometry, cache: Map<string, MeshLambertMaterial>): MeshLambertMaterial {
  const { x, y, z, w } = placedGeometry.color;
  const key = `${x}:${y}:${z}:${w}`;
  let material = cache.get(key);
  if (!material) {
    const opacity = Math.max(0, Math.min(1, w));
    material = new MeshLambertMaterial({ color: new Color().setRGB(x, y, z, SRGBColorSpace), opacity, transparent: opacity < 1, side: DoubleSide });
    cache.set(key, material);
  }
  return material;
}
