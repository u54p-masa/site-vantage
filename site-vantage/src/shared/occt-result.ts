// STEP・IGES・BREP の変換結果の形(詳細設計 §14.5.2・§67.1.2)。occt-import-js の Read*File の結果と同じ形で、
// renderer の worker(wasm)と main の CAD 変換の部品(ネイティブ。glb-to-occt.ts)が同じ形を返す。
// 組み立て(occt-result-json.ts の buildOcctGroup)と変換結果の JSON はこの形だけを読む。

/** occt-import-js が対応する解析対象の形式。 */
export type OcctFormat = 'step' | 'iges' | 'brep';

/** occt-import-js の Read*File が返すメッシュ 1 件分の生データ。 */
export interface OcctMeshResult {
  name?: string;
  attributes: {
    position: { array: number[] | Float32Array };
    normal?: { array: number[] | Float32Array };
  };
  index: { array: number[] | Uint32Array };
  color?: [number, number, number];
  brep_faces?: { first: number; last: number; color?: [number, number, number] }[];
}

/** occt-import-js の `root`(ノードの木。`meshes` は結果の `meshes` の添字)。 */
export interface OcctNodeResult {
  name?: string;
  meshes: number[];
  children: OcctNodeResult[];
}

export interface OcctReadResult {
  success: boolean;
  /** ノードの木。組み立ては読まないが、変換結果の JSON に書き出すときに落とさない。 */
  root?: OcctNodeResult;
  meshes: OcctMeshResult[];
}
