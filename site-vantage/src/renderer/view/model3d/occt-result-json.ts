// OCCT の変換結果の組み立てと、変換結果の JSON の読み書き(詳細設計 §14.5.2、機能設計 §13.23)。主スレッドで動く。
// 組み立ては mmview2 `cad/cad-occt-loader.service.ts` の `convertToThreeObject`、JSON は `cad/cad-occt-result-json.ts` の写しで、
// 形と名前(元の版の欄 `mmviewSourceVersion`)は mmview2 と同じにし、元の版の欄に保存先の版を入れる。S3 の版の印と鮮度の関数は持たない。
import { BufferAttribute, BufferGeometry, Color, DoubleSide, Float32BufferAttribute, Group, Mesh, MeshLambertMaterial } from 'three';
import type { OcctFormat, OcctMeshResult, OcctReadResult } from './occt.worker.ts';

/** 色の無いメッシュの既定色(mmview2 と同じ値)。 */
const DEFAULT_COLOR = 0xcccccc;

/** 変換結果の JSON が持つ、元ファイルの版の欄の名前(mmview2 と同じ)。 */
export const OCCT_SOURCE_VERSION_FIELD = 'mmviewSourceVersion';

/** 置いておいた変換結果(版の欄を持つことがある)。 */
export type OcctResultJson = OcctReadResult & { [OCCT_SOURCE_VERSION_FIELD]?: string };

/** 変換結果の判定。壊れたもの(0 バイト・JSON でない・変換結果の形でない)は corrupt で、例外を外へ出さない。 */
export type OcctResultJudgement = { readonly kind: 'usable'; readonly result: OcctResultJson } | { readonly kind: 'corrupt' } | { readonly kind: 'foreign' };

/**
 * 変換結果の置き場所の名前: 元のファイルの名前から最後の `.` 以降を除いた名前 + `.json`(機能設計 §13.23)。
 * `.` が無ければそのまま `.json` を付ける。大文字の拡張子もそのまま除く(`A.STEP` → `A.json`)。
 */
export function occtResultJsonName(fileName: string): string {
  const dot = fileName.lastIndexOf('.');
  return `${dot >= 0 ? fileName.slice(0, dot) : fileName}.json`;
}

/** 変換結果の書き出し: worker の結果の全項目に元の版を足して JSON にする(型付き配列は同じ値の配列として書く)。 */
export function serializeOcctResult(result: OcctReadResult, sourceVersion: string): string {
  return JSON.stringify({ ...result, [OCCT_SOURCE_VERSION_FIELD]: sourceVersion }, (_key, value: unknown) =>
    ArrayBuffer.isView(value) ? Array.from(value as unknown as ArrayLike<number>) : value,
  );
}

/**
 * 変換結果の判定。本文(バイト列)を見て「使える」「壊れている」「別の用途」を返す。
 * `root` が無いことは壊れている理由にしない(組み立ては `meshes` だけを読む)。
 */
export function judgeOcctResultJson(bytes: Uint8Array): OcctResultJudgement {
  if (bytes.byteLength === 0) return { kind: 'corrupt' };
  let parsed: unknown;
  try {
    parsed = JSON.parse(new TextDecoder('utf-8').decode(bytes));
  } catch {
    return { kind: 'corrupt' };
  }
  if (typeof parsed !== 'object' || parsed === null || Array.isArray(parsed)) return { kind: 'corrupt' };
  const record = parsed as Record<string, unknown>;
  if (!('meshes' in record) && !('root' in record) && !('success' in record)) return { kind: 'foreign' };
  if (record['success'] === false) return { kind: 'corrupt' };
  const meshes = record['meshes'];
  if (!Array.isArray(meshes) || meshes.length === 0 || !meshes.every(isUsableMesh)) return { kind: 'corrupt' };
  return { kind: 'usable', result: parsed as OcctResultJson };
}

/** 使える変換結果のうち、元の版の欄が `sourceVersion` と一致するものだけを返す(版の欄が無い・違うなら null)。 */
export function usableOcctResult(bytes: Uint8Array, sourceVersion: string): OcctResultJson | null {
  const judged = judgeOcctResultJson(bytes);
  return judged.kind === 'usable' && judged.result[OCCT_SOURCE_VERSION_FIELD] === sourceVersion ? judged.result : null;
}

/**
 * 組み立て: occt-import-js の結果(変換の直後のもの、または変換結果の JSON を解析したもの)を `Group` にする。
 * `meshes` だけを読み、向きは変えない。変換の直後と変換結果の再利用の両方がこの 1 本を通る。
 */
export function buildOcctGroup(result: OcctReadResult, format: OcctFormat): Group {
  const root = new Group();
  root.name = `${format}-model`;
  for (const occtMesh of result.meshes) {
    const mesh = buildMesh(occtMesh, format);
    if (mesh) root.add(mesh);
  }
  return root;
}

/** occt-import-js の 1 メッシュを、面ごとの色(brep_faces)を反映した Mesh へ変換する。 */
function buildMesh(occtMesh: OcctMeshResult, format: OcctFormat): Mesh | null {
  if (!occtMesh.attributes?.position || !occtMesh.index) return null;

  const geometry = new BufferGeometry();
  geometry.setAttribute('position', new Float32BufferAttribute(occtMesh.attributes.position.array as ArrayLike<number>, 3));
  if (occtMesh.attributes.normal) {
    geometry.setAttribute('normal', new Float32BufferAttribute(occtMesh.attributes.normal.array as ArrayLike<number>, 3));
  } else {
    geometry.computeVertexNormals();
  }
  const index = Uint32Array.from(occtMesh.index.array);
  geometry.setIndex(new BufferAttribute(index, 1));
  if (occtMesh.name) geometry.name = occtMesh.name;

  const defaultMaterial = createMaterial(occtMesh.color);
  const materials: MeshLambertMaterial[] = [defaultMaterial];

  if (occtMesh.brep_faces && occtMesh.brep_faces.length > 0) {
    // 部品(面)ごとに色が異なることが多いため、三角形の範囲ごとに材質のグループを割り当てる。
    const triangleCount = index.length / 3;
    let triangleIndex = 0;
    let faceGroupIndex = 0;
    while (triangleIndex < triangleCount) {
      const firstIndex = triangleIndex;
      let lastIndex: number;
      let materialIndex: number;
      const faceGroup = occtMesh.brep_faces[faceGroupIndex];
      if (!faceGroup) {
        lastIndex = triangleCount;
        materialIndex = 0;
      } else if (triangleIndex < faceGroup.first) {
        lastIndex = faceGroup.first;
        materialIndex = 0;
      } else {
        lastIndex = faceGroup.last + 1;
        materialIndex = faceGroupIndex + 1;
        materials.push(createMaterial(faceGroup.color, defaultMaterial.color));
        faceGroupIndex++;
      }
      geometry.addGroup(firstIndex * 3, (lastIndex - firstIndex) * 3, materialIndex);
      triangleIndex = lastIndex;
    }
  }

  const mesh = new Mesh(geometry, materials.length > 1 ? materials : defaultMaterial);
  mesh.name = occtMesh.name ?? `${format}-mesh`;
  return mesh;
}

function createMaterial(color: [number, number, number] | undefined, fallback?: Color): MeshLambertMaterial {
  return new MeshLambertMaterial({
    color: color ? new Color(color[0], color[1], color[2]) : (fallback ?? DEFAULT_COLOR),
    side: DoubleSide,
  });
}

/** 変換結果のメッシュ 1 件が組み立てられる形か。 */
function isUsableMesh(mesh: unknown): boolean {
  if (typeof mesh !== 'object' || mesh === null) return false;
  const { attributes, index } = mesh as { attributes?: unknown; index?: unknown };
  if (typeof attributes !== 'object' || attributes === null) return false;
  const { position, normal } = attributes as { position?: unknown; normal?: unknown };
  const positions = arrayOf(position);
  if (!positions || positions.length === 0 || positions.length % 3 !== 0 || !positions.every(isFiniteNumber)) return false;
  const indices = arrayOf(index);
  const vertexCount = positions.length / 3;
  if (!indices || indices.length === 0 || indices.length % 3 !== 0 || !indices.every((value) => Number.isInteger(value) && (value as number) >= 0 && (value as number) < vertexCount)) {
    return false;
  }
  if (normal !== undefined) {
    const normals = arrayOf(normal);
    if (!normals || normals.length !== positions.length || !normals.every(isFiniteNumber)) return false;
  }
  return true;
}

/** `{ array: [...] }` の配列を取り出す(形が違えば null)。 */
function arrayOf(holder: unknown): unknown[] | null {
  if (typeof holder !== 'object' || holder === null) return null;
  const array = (holder as { array?: unknown }).array;
  return Array.isArray(array) ? array : null;
}

function isFiniteNumber(value: unknown): boolean {
  return typeof value === 'number' && Number.isFinite(value);
}
