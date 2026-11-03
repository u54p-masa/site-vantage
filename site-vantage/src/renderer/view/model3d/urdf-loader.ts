// 可動モデル(URDF 一式の ZIP)の解析(詳細設計 §14.5.1、機能設計 §13.17.1)。mmview2 `cad/cad-urdf-loader.service.ts` の写しで、
// 取得をやめてバイト列を fflate の `unzipSync` でメモリの中に展開する。メッシュは ZIP の中のファイル名の末尾(小文字)で引き、
// urdf-loader の `loadMeshCb` から、`model-loader.ts` が渡す同じ表の解析(同じ URL の書き換えの LoadingManager を持つ)で読む。
// ZIP に無いメッシュは飛ばし、残りを返す。どこにもファイルを書かない。
import { strFromU8, unzipSync } from 'fflate';
import type { BufferGeometry, LoadingManager, Material } from 'three';
import { Mesh, MeshStandardMaterial, Object3D } from 'three';
import URDFLoader from 'urdf-loader';

/** ZIP の中のメッシュの形式(mmview2 と同じ)。 */
const URDF_MESH_EXTENSIONS: readonly string[] = ['stl', 'dae', 'obj', 'glb', 'gltf'];

/** URDF のメッシュの解析の表(`model-loader.ts` が作る。形式ごとに同じ表の parse を呼ぶ)。 */
export interface UrdfMeshParsers {
  /** URL の書き換えを持つ LoadingManager(urdf-loader に渡す)。 */
  readonly manager: LoadingManager;
  stl(buffer: ArrayBuffer): BufferGeometry;
  obj(text: string): Object3D;
  /** シーンが無ければ例外。 */
  dae(text: string): Object3D;
  gltf(buffer: ArrayBuffer): Promise<Object3D>;
}

interface ZipMeshEntry {
  readonly bytes: Uint8Array;
  readonly extension: string;
}

export class UrdfLoader {
  /** ZIP のバイト列を展開して解析する。ZIP の中に `.urdf` が無ければ例外。 */
  async load(zipBytes: Uint8Array, parsers: UrdfMeshParsers): Promise<Object3D> {
    const files = unzipSync(zipBytes);
    const urdfPath = Object.keys(files).find((path) => path.toLowerCase().endsWith('.urdf'));
    const urdfBytes = urdfPath === undefined ? undefined : files[urdfPath];
    if (urdfPath === undefined || urdfBytes === undefined) throw new Error('ZIP内にURDFファイル(.urdf)が見つかりません。');
    const urdfText = strFromU8(urdfBytes);

    // メッシュの引き当て: ファイル名(末尾、小文字)→ バイト列。package:// や相対パスの記法に関わらず名前の一致で引く。
    const meshByBasename = new Map<string, ZipMeshEntry>();
    for (const [path, bytes] of Object.entries(files)) {
      if (path === urdfPath || path.endsWith('/')) continue;
      const basename = path.split('/').pop() ?? path;
      const extension = basename.toLowerCase().split('.').pop() ?? '';
      if (URDF_MESH_EXTENSIONS.includes(extension)) meshByBasename.set(basename.toLowerCase(), { bytes, extension });
    }
    return parseUrdf(urdfText, meshByBasename, parsers);
  }
}

function parseUrdf(urdfText: string, meshByBasename: Map<string, ZipMeshEntry>, parsers: UrdfMeshParsers): Promise<Object3D> {
  const loader = new URDFLoader(parsers.manager);
  // package:// のパッケージ名はそのままパスの一部として残す(名前の末尾の一致で引くため)
  loader.packages = (pkg: string) => pkg;

  let pending = 0;
  let dispatched = false;
  let resolvePending: (() => void) | null = null;
  const onSettle = (): void => {
    if (dispatched && pending === 0) resolvePending?.();
  };

  loader.loadMeshCb = (path, _manager, material, done) => {
    const basename = path.split('/').pop()?.toLowerCase() ?? '';
    const entry = meshByBasename.get(basename);
    if (!entry) {
      done(new Object3D(), new Error(`メッシュファイルがZIP内に見つかりません: ${path}`));
      return;
    }
    pending++;
    loadMesh(entry, material, parsers)
      .then((mesh) => done(mesh))
      .catch((error: unknown) => done(new Object3D(), error as Error))
      .finally(() => {
        pending--;
        onSettle();
      });
  };

  const robot = loader.parse(urdfText);
  dispatched = true;
  return new Promise<Object3D>((resolve) => {
    resolvePending = () => resolve(robot);
    onSettle();
  });
}

/** ZIP の中のメッシュ 1 件を、実際の拡張子に応じた解析で変換する。 */
async function loadMesh(entry: ZipMeshEntry, material: Material, parsers: UrdfMeshParsers): Promise<Object3D> {
  const { bytes, extension } = entry;
  if (extension === 'stl') {
    const geometry = parsers.stl(toArrayBuffer(bytes));
    if (!geometry.hasAttribute('normal')) geometry.computeVertexNormals();
    return new Mesh(geometry, resolveMaterial(material));
  }
  if (extension === 'obj') {
    const object = parsers.obj(strFromU8(bytes));
    applyFallbackMaterial(object, material);
    return object;
  }
  if (extension === 'dae') return parsers.dae(strFromU8(bytes));
  if (extension === 'glb' || extension === 'gltf') return parsers.gltf(toArrayBuffer(bytes));
  throw new Error(`未対応のメッシュ形式です: ${extension}`);
}

/** fflate が返す Uint8Array は大きなバッファの view であることがあるので、範囲を明示して写す。 */
function toArrayBuffer(bytes: Uint8Array): ArrayBuffer {
  return bytes.buffer.slice(bytes.byteOffset, bytes.byteOffset + bytes.byteLength) as ArrayBuffer;
}

/** urdf-loader が渡す材質(既定は MeshPhongMaterial)を、他の形式と質感をそろえて MeshStandardMaterial にする。 */
function resolveMaterial(material: Material): MeshStandardMaterial {
  const color = (material as MeshStandardMaterial | undefined)?.color;
  return new MeshStandardMaterial({ color: color ?? 0x9aa4b2, metalness: 0.1, roughness: 0.8 });
}

function applyFallbackMaterial(object: Object3D, material: Material): void {
  const resolved = resolveMaterial(material);
  object.traverse((child) => {
    if ((child as Mesh).isMesh) (child as Mesh).material = resolved;
  });
}
