// プロジェクトファイルのスキーマ(詳細設計 §2.6)。どの階層のオブジェクトも zod の loose なオブジェクトにして、
// 知らない項目を保持して書き戻す。検査の違反は PROJECT_INVALID にまとめ、issue ごとに項目の位置と種類を引数に入れる。
// 下の型は zod のスキーマの出力(z.infer)と一致させる。
import { z } from 'zod';
import { BundleEditorError, ERROR_CODES } from '../errors.ts';
import { FILL_COLOR_HEX, STRENGTH_CM_MAX, STRENGTH_CM_MIN, STRENGTH_DEG_MAX } from '../mask/settings.ts';
import { migrateProject, type ProjectMigration } from './migrate.ts';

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
  /** 点群への処理(切り取り / ぼかす / モザイク / べた塗り)。前の形の blurColor は読み替えて現れない(§2.6)。 */
  readonly pointCloud: CloudProcess;
  readonly panorama: 'blur' | 'none';
}

/** 点群への処理。 */
export type CloudProcess = 'cut' | 'blur' | 'mosaic' | 'fill';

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

/** パノラマのぼかし方(機能設計 §3.8)。 */
export type PanoramaMethod = 'gaussian' | 'mosaic' | 'fill';
/** 前の形の点群の色のぼかしの色(export.pointCloud.color。読むときだけ検査し、読み替えで消す)。 */
export type CloudColorMode = 'average' | 'gray';

// 強さの上限は幾何の入口から出すため mask/settings.ts に置く(詳細設計 §1.9)。
export { STRENGTH_DEG_MAX };

/**
 * 書き出し設定(詳細設計 §2.6)。どの項目も省ける。省いた項目は検査では埋めず、書き戻しても現れない
 * (既定値で埋めるのはマスクの計画。mask/plan.ts の resolveExportSettings)。
 */
export interface ProjectExport extends UnknownFields {
  readonly panorama?: UnknownFields & {
    readonly method?: PanoramaMethod;
    /** 0 < 強さ ≤ 5(視角の度)。fill のときも値があれば検査し、使わない。 */
    readonly strengthDeg?: number;
    /** 塗りつぶしの色(`#rrggbb` か `average`)。パノラマの fill と点群の fill の両方に使う。 */
    readonly fillColor?: string;
  };
  readonly pointCloud?: UnknownFields & {
    /** 点群のぼかしの強さ(ボクセルの一辺の cm。整数 1〜30)。 */
    readonly strengthCm?: number;
  };
  readonly occlusion?: UnknownFields & {
    /** 整数 ≥ 0(深度の画素の数)。 */
    readonly marginPx?: number;
    /** ≥ 0(m)。 */
    readonly toleranceM?: number;
  };
}

export interface MaskProjectData extends UnknownFields {
  readonly version: 1;
  readonly source: ProjectSource;
  readonly volumes: readonly Volume[];
  readonly masks2d: readonly Mask2d[];
  readonly export: ProjectExport;
}

/** 読む形のボリューム(前の形の blurColor を受ける)。Omit は知らない項目の索引の型で既知の項目を落とすので使わない。 */
export interface ReadVolume extends UnknownFields {
  readonly id: string;
  readonly name: string;
  readonly shape: VolumeShape;
  readonly zBottom: number;
  readonly zTop: number;
  readonly pointCloud: CloudProcess | 'blurColor';
  readonly panorama: 'blur' | 'none';
}

/** 読む形の書き出し設定(前の形の export.pointCloud.color を受ける)。 */
export interface ReadProjectExport extends UnknownFields {
  readonly panorama?: ProjectExport['panorama'];
  readonly pointCloud?: UnknownFields & { readonly strengthCm?: number; readonly color?: CloudColorMode };
  readonly occlusion?: ProjectExport['occlusion'];
}

/** zod のスキーマが受ける読む形(読み替える前)。コードの型 MaskProjectData は読み替えた後の形(§2.6)。 */
export interface ReadProjectData extends UnknownFields {
  readonly version: 1;
  readonly source: ProjectSource;
  readonly volumes: readonly ReadVolume[];
  readonly masks2d: readonly Mask2d[];
  readonly export: ReadProjectExport;
}

/** 検査の違反 1 件(params.issues の要素)。 */
export interface ProjectIssue {
  /** 項目の位置(volumes.0.shape.width の形)。 */
  readonly path: string;
  /** 種類(zod の issue の code)。 */
  readonly kind: string;
  readonly [key: string]: string;
}

const point2 = z.tuple([z.number(), z.number()]);

/** 配列の中で id が重複しない(2 つ目以降の重複の位置を指す)。 */
function uniqueIds(items: readonly { readonly id: string }[], ctx: z.RefinementCtx): void {
  const seen = new Set<string>();
  items.forEach((item, i) => {
    if (seen.has(item.id)) ctx.addIssue({ code: 'custom', path: [i, 'id'], message: 'duplicate id', params: { kind: 'duplicate' } });
    seen.add(item.id);
  });
}

const volumeShapeSchema = z.discriminatedUnion('type', [
  z.looseObject({
    type: z.literal('polygon'),
    points: z.array(point2).min(3),
  }),
  z.looseObject({
    type: z.literal('rect'),
    center: point2,
    width: z.number().positive(),
    depth: z.number().positive(),
    rotationDeg: z.number(),
  }),
]);

const volumeSchema = z
  .looseObject({
    id: z.string().min(1),
    name: z.string(),
    shape: volumeShapeSchema,
    zBottom: z.number(),
    zTop: z.number(),
    pointCloud: z.enum(['cut', 'blur', 'mosaic', 'fill', 'blurColor']),
    panorama: z.enum(['blur', 'none']),
  })
  .refine((v) => v.zBottom < v.zTop, { path: ['zTop'], message: 'zBottom < zTop', params: { kind: 'order' } });

const latitude = z.number().min(-90).max(90);
const longitude = z.number().min(-180).max(180);

const mask2dShapeSchema = z.discriminatedUnion('type', [
  z
    .looseObject({
      type: z.literal('rect'),
      latMin: latitude,
      latMax: latitude,
      lonMin: longitude,
      lonMax: longitude,
    })
    .refine((r) => r.latMin < r.latMax, { path: ['latMax'], message: 'latMin < latMax', params: { kind: 'order' } }),
  z.looseObject({
    type: z.literal('polygon'),
    points: z.array(point2).min(3),
  }),
]);

const mask2dSchema = z.looseObject({
  id: z.string().min(1),
  target: z.looseObject({
    dataset: z.string(),
    index: z.number().int().min(0),
  }),
  shape: mask2dShapeSchema,
});

/** 書き出し設定のスキーマ。下の panorama・pointCloud・occlusion も loose なオブジェクトにする。既定値を zod の default で入れない。 */
const exportSchema = z.looseObject({
  panorama: z
    .looseObject({
      method: z.enum(['gaussian', 'mosaic', 'fill']).optional(),
      strengthDeg: z.number().positive().max(STRENGTH_DEG_MAX).optional(),
      fillColor: z
        .string()
        .refine((v) => v === 'average' || FILL_COLOR_HEX.test(v), { message: '#rrggbb or average', params: { kind: 'format' } })
        .optional(),
    })
    .optional(),
  pointCloud: z
    .looseObject({
      strengthCm: z.number().int().min(STRENGTH_CM_MIN).max(STRENGTH_CM_MAX).optional(),
      color: z.enum(['average', 'gray']).optional(),
    })
    .optional(),
  occlusion: z
    .looseObject({
      marginPx: z.number().int().min(0).optional(),
      toleranceM: z.number().min(0).optional(),
    })
    .optional(),
});

/** プロジェクトファイルのスキーマ(version は validateProject が先に見る)。 */
const projectSchema = z.looseObject({
  version: z.literal(PROJECT_FILE_VERSION),
  source: z.looseObject({
    fileName: z.string(),
    size: z.number().int().min(0),
    serial: z.string(),
  }),
  volumes: z.array(volumeSchema).superRefine(uniqueIds),
  masks2d: z.array(mask2dSchema).superRefine(uniqueIds),
  export: exportSchema,
});

// z.infer が上の手書きの読む形の型へ代入できることを型で確かめる(食い違えば型検査が落ちる)。
type Assignable<T extends ReadProjectData> = T;
type ProjectSchemaOutput = Assignable<z.infer<typeof projectSchema>>;

/** zod の issue を ProjectIssue にする。refine の違反は params.kind(duplicate・order)を種類にする。 */
function toProjectIssue(issue: z.core.$ZodIssue): ProjectIssue {
  const params = issue.code === 'custom' ? (issue.params as { kind?: unknown } | undefined) : undefined;
  const kind = typeof params?.kind === 'string' ? params.kind : issue.code;
  return { path: issue.path.map(String).join('.'), kind };
}

function versionError(path: string, kind: 'missing' | 'newer', version: unknown): BundleEditorError {
  const text = version === undefined ? '' : JSON.stringify(version);
  return new BundleEditorError(ERROR_CODES.PROJECT_VERSION, { path, kind, version: text });
}

/**
 * version を見てから(無い・整数でない・1 未満・2 以上は PROJECT_VERSION)スキーマで検査し、前の形を読み替えた値(知らない項目を含む)を返す。
 * 違反は PROJECT_INVALID(params.issues に ProjectIssue の配列)。path はエラーの params に入れるファイルのパス。
 */
export function validateProject(value: unknown, path = ''): MaskProjectData {
  return validateAndMigrate(value, path).data;
}

/** validateProject に読み替えの結果(読み替えたボリュームが無ければ null)を添えたもの。MaskProject が使う。 */
export function validateAndMigrate(value: unknown, path = ''): { readonly data: MaskProjectData; readonly migration: ProjectMigration | null } {
  // 版の違いを検査違反に埋もれさせないため、version を先に見る(詳細設計 §4.7)。
  const version = typeof value === 'object' && value !== null && !Array.isArray(value) ? (value as { version?: unknown }).version : undefined;
  if (typeof version !== 'number' || !Number.isInteger(version) || version < PROJECT_FILE_VERSION) {
    throw versionError(path, 'missing', version);
  }
  if (version > PROJECT_FILE_VERSION) throw versionError(path, 'newer', version);

  const result = projectSchema.safeParse(value);
  if (!result.success) {
    const issues = result.error.issues.map(toProjectIssue);
    const detail = issues.map((i) => `${i.path}: ${i.kind}`).join(', ');
    throw new BundleEditorError(ERROR_CODES.PROJECT_INVALID, { path, issues, detail });
  }
  // 前の形の読み替え(§2.6)は検査の後に毎回当てる。zod の出力は既知の項目をスキーマの順に並べ直す(知らない項目は後ろへ回る)ので、
  // キーの順を保つために検査を通った入力の写しを読み替える(既定値を入れない検査なので値は zod の出力と同じ)。
  return migrateProject(structuredClone(value) as ReadProjectData);
}
