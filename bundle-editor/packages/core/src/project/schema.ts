// プロジェクトファイルのスキーマ(詳細設計 §2.6)。どの階層のオブジェクトも zod の loose なオブジェクトにして、
// 知らない項目を保持して書き戻す。検査の違反は PROJECT_INVALID にまとめ、issue ごとに項目の位置と種類を引数に入れる。
// 下の型は zod のスキーマの出力(z.infer)と一致させる。

/** 今の版。 */
export const PROJECT_FILE_VERSION = 1;

/** 知らない項目(loose なオブジェクトが保持する)。 */
export type UnknownFields = { readonly [key: string]: unknown };

export type Point2 = readonly [number, number];

export interface ProjectSource extends UnknownFields {
  /** 元 bundle のファイル名(フォルダを含まない)。 */
  readonly fileName: string;
  /** 元 bundle のバイト数(整数 ≥ 0)。 */
  readonly size: number;
  /** bundle_<serial>.json の serial。 */
  readonly serial: string;
}

export type VolumeShape =
  | (UnknownFields & {
      readonly type: 'polygon';
      /** サイト座標の [x, y] の配列、3 点以上。閉じる点は繰り返さない。 */
      readonly points: readonly Point2[];
    })
  | (UnknownFields & {
      readonly type: 'rect';
      readonly center: Point2;
      readonly width: number;
      readonly depth: number;
      /** +z 軸まわりの反時計回り、度。 */
      readonly rotationDeg: number;
    });

export interface Volume extends UnknownFields {
  readonly id: string;
  readonly name: string;
  readonly shape: VolumeShape;
  readonly zBottom: number;
  readonly zTop: number;
  readonly pointCloud: 'cut' | 'blurColor';
  readonly panorama: 'blur' | 'none';
}

export type Mask2dShape =
  | (UnknownFields & {
      readonly type: 'rect';
      readonly latMin: number;
      readonly latMax: number;
      /** lonMin > lonMax は ±180 をまたぐ範囲。 */
      readonly lonMin: number;
      readonly lonMax: number;
    })
  | (UnknownFields & {
      readonly type: 'polygon';
      /** [lat, lon] の配列、3 点以上。 */
      readonly points: readonly Point2[];
    });

export interface Mask2dTarget extends UnknownFields {
  /** データセットのフォルダ名。 */
  readonly dataset: string;
  /** パノラマの番号(整数 ≥ 0)。 */
  readonly index: number;
}

export interface Mask2d extends UnknownFields {
  readonly id: string;
  readonly target: Mask2dTarget;
  readonly shape: Mask2dShape;
}

export interface MaskProjectData extends UnknownFields {
  readonly version: 1;
  readonly source: ProjectSource;
  readonly volumes: readonly Volume[];
  readonly masks2d: readonly Mask2d[];
  /** 書き出し設定の枠。01 では項目を定めない。 */
  readonly export: UnknownFields;
}

/** 検査の違反 1 件(params.issues の要素)。 */
export interface ProjectIssue {
  /** 項目の位置(volumes.0.shape.width の形)。 */
  readonly path: string;
  /** 種類(zod の issue の code)。 */
  readonly kind: string;
  readonly [key: string]: string;
}

/**
 * version を見てから(無い・整数でない・1 未満・2 以上は PROJECT_VERSION)スキーマで検査し、zod の出力(知らない項目を含む)を返す。
 * 違反は PROJECT_INVALID(params.issues に ProjectIssue の配列)。
 */
export function validateProject(value: unknown): MaskProjectData {
  throw new Error('未実装: validateProject');
}
