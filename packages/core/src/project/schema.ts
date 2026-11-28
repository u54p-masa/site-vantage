// プロジェクトファイルのスキーマ(詳細設計 §2.6)。どの階層のオブジェクトも zod の loose なオブジェクトにして、
// 知らない項目を保持して書き戻す。検査の違反は PROJECT_INVALID にまとめ、issue ごとに項目の位置と種類を引数に入れる。
// 下の型は zod のスキーマの出力(z.infer)と一致させる。
import { z } from 'zod';
import { BundleEditorError, ERROR_CODES } from '../errors.ts';
import { FILL_COLOR_HEX, FILL_SECRET, STRENGTH_CM_MAX, STRENGTH_CM_MIN, STRENGTH_DEG_MAX } from '../mask/settings.ts';
import { migrateProject, type ProjectMigration } from './migrate.ts';

/** 今の版。 */
export const PROJECT_FILE_VERSION = 3;
/** 読み替えて読む前の版(機能設計 §3.8.1)。 */
export const PROJECT_FILE_VERSION_V1 = 1;
export const PROJECT_FILE_VERSION_V2 = 2;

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

/** ボリュームの向き(水平 / 垂直 / 自由。省けば水平。§2.22・§2.31)。 */
export type VolumeOrientation = 'horizontal' | 'vertical' | 'free';

/** 垂直のボリュームの面(§2.22)。 */
export interface VolumePlane extends UnknownFields {
  /** 面の上の点(サイト座標の [x, y])。 */
  readonly origin: Point2;
  /** 局所座標の u 軸の、サイトの X 軸から反時計回りの角度(度)。 */
  readonly headingDeg: number;
}

/** 自由のボリュームの面(§2.31)。u・w はサイト座標の単位ベクトルで直交する。 */
export interface VolumeFreePlane extends UnknownFields {
  /** 面の上の点(サイト座標の [x, y, z])。 */
  readonly origin: readonly [number, number, number];
  /** 局所座標の u 軸。 */
  readonly u: readonly [number, number, number];
  /** 法線(局所座標の w 軸)。 */
  readonly w: readonly [number, number, number];
  readonly headingDeg?: undefined;
}

export interface Volume extends UnknownFields {
  readonly id: string;
  readonly name: string;
  /** 向き(省けば水平)。 */
  readonly orientation?: VolumeOrientation;
  /** 垂直・自由のときの面(水平では使わない)。 */
  readonly plane?: VolumePlane | VolumeFreePlane;
  /** 水平はサイト座標の xy、垂直・自由は面の上の (u, v)(局所座標。§2.22)。 */
  readonly shape: VolumeShape;
  readonly zBottom: number;
  readonly zTop: number;
  /** 点群への処理(方式と強さ・色。§2.6)。 */
  readonly pointCloud: VolumePointCloud;
  /** パノラマへの処理(方式と強さ・色。§2.6)。 */
  readonly panorama: VolumePanorama;
}

/** 点群への処理の方式(切り取り / ぼかす / モザイク / べた塗り)。 */
export type CloudProcess = 'cut' | 'blur' | 'mosaic' | 'fill';
/** ボリュームのパノラマへの処理の方式(ぼかす / モザイク / べた塗り / 無し)。 */
export type VolumePanoramaMethod = PanoramaMethod | 'none';

/** ボリュームのパノラマへの処理。強さと色は方式が使わないときも持ち続ける(機能設計 §3.7)。 */
export interface VolumePanorama extends UnknownFields {
  readonly method: VolumePanoramaMethod;
  /** 0 < 強さ ≤ 5(視角の度)。省けば方式ごとの既定。 */
  readonly strengthDeg?: number;
  /** べた塗りの色(`#rrggbb` か `average`)。省けば #808080。 */
  readonly fillColor?: string;
}

/** ボリュームの点群への処理。強さと色は方式が使わないときも持ち続ける(機能設計 §3.7)。 */
export interface VolumePointCloud extends UnknownFields {
  readonly method: CloudProcess;
  /** ボクセルの一辺の cm(整数 1〜30)。省けば 5。 */
  readonly strengthCm?: number;
  /** べた塗りの色(`#rrggbb` か `average`)。省けば #808080。 */
  readonly fillColor?: string;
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

/** 2D マスクのパノラマへの処理(無し は持たない)。強さと色は方式が使わないときも持ち続ける(機能設計 §3.7)。 */
export interface Mask2dPanorama extends UnknownFields {
  readonly method: PanoramaMethod;
  /** 0 < 強さ ≤ 5(視角の度)。省けば方式ごとの既定。 */
  readonly strengthDeg?: number;
  /** べた塗りの色(`#rrggbb` か `average`)。省けば #808080。 */
  readonly fillColor?: string;
}

export interface Mask2d extends UnknownFields {
  readonly id: string;
  /** 名前(省略可。省いたマスクは表示で並びの番号を使う)。 */
  readonly name?: string;
  readonly target: Mask2dTarget;
  readonly shape: Mask2dShape;
  /** パノラマへの処理(方式と強さ・色。§2.6)。 */
  readonly panorama: Mask2dPanorama;
}

/** 版 1・2 の 2D マスク(処理を持たない)。 */
export interface ReadMask2dLegacy extends UnknownFields {
  readonly id: string;
  readonly target: Mask2dTarget;
  readonly shape: Mask2dShape;
}

/** パノラマのぼかし方(機能設計 §3.8)。 */
export type PanoramaMethod = 'gaussian' | 'mosaic' | 'fill';
/** 版 1 の点群の色のぼかしの色(export.pointCloud.color。読むときだけ検査し、読み替えで消す)。 */
export type CloudColorMode = 'average' | 'gray';

// 強さの上限は幾何の入口から出すため mask/settings.ts に置く(詳細設計 §1.9)。
export { STRENGTH_DEG_MAX };

/**
 * 書き出し設定(詳細設計 §2.6)。どの項目も省ける。省いた項目は検査では埋めず、書き戻しても現れない。
 * 書き出しで使うのは occlusion だけ。panorama・pointCloud は版 1・2 の読み替えの元で、知らない項目と同じく書き戻す(§2.6)。
 */
export interface ProjectExport extends UnknownFields {
  readonly panorama?: UnknownFields & {
    readonly method?: PanoramaMethod;
    /** 0 < 強さ ≤ 5(視角の度)。fill のときも値があれば検査し、使わない。 */
    readonly strengthDeg?: number;
    /** べた塗りの色(`#rrggbb` か `average`)。 */
    readonly fillColor?: string;
  };
  readonly pointCloud?: UnknownFields & {
    /** ボクセルの一辺の cm(整数 1〜30)。 */
    readonly strengthCm?: number;
    /** `#rrggbb` か `average`。 */
    readonly fillColor?: string;
  };
  readonly occlusion?: UnknownFields & {
    /** 整数 ≥ 0(深度の画素の数)。 */
    readonly marginPx?: number;
    /** ≥ 0(m)。 */
    readonly toleranceM?: number;
  };
}

export interface MaskProjectData extends UnknownFields {
  readonly version: 3;
  readonly source: ProjectSource;
  readonly volumes: readonly Volume[];
  readonly masks2d: readonly Mask2d[];
  readonly export: ProjectExport;
}

/** 版 2 の zod のスキーマが受ける形(読み替える前。2D マスクが処理を持たない)。 */
export interface ReadProjectDataV2 extends UnknownFields {
  readonly version: 2;
  readonly source: ProjectSource;
  readonly volumes: readonly Volume[];
  readonly masks2d: readonly ReadMask2dLegacy[];
  readonly export: ProjectExport;
}

/** 版 1 のボリューム(処理は方式の文字列だけ。前の形の blurColor を受ける)。Omit は知らない項目の索引の型で既知の項目を落とすので使わない。 */
export interface ReadVolumeV1 extends UnknownFields {
  readonly id: string;
  readonly name: string;
  readonly shape: VolumeShape;
  readonly zBottom: number;
  readonly zTop: number;
  readonly pointCloud: CloudProcess | 'blurColor';
  readonly panorama: 'blur' | 'none';
}

/** 版 1 の書き出し設定(export.pointCloud.color を受け、export.pointCloud.fillColor は無い)。 */
export interface ReadProjectExportV1 extends UnknownFields {
  readonly panorama?: ProjectExport['panorama'];
  readonly pointCloud?: UnknownFields & { readonly strengthCm?: number; readonly color?: CloudColorMode };
  readonly occlusion?: ProjectExport['occlusion'];
}

/** 版 1 の zod のスキーマが受ける形(読み替える前)。コードの型 MaskProjectData は今の版の形(§2.6)。 */
export interface ReadProjectDataV1 extends UnknownFields {
  readonly version: 1;
  readonly source: ProjectSource;
  readonly volumes: readonly ReadVolumeV1[];
  readonly masks2d: readonly ReadMask2dLegacy[];
  readonly export: ReadProjectExportV1;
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

const fillColor = z.string().refine((v) => v === 'average' || FILL_COLOR_HEX.test(v), { message: '#rrggbb or average', params: { kind: 'format' } });
const panoFillColor = z.string().refine((v) => v === 'average' || v === FILL_SECRET || FILL_COLOR_HEX.test(v), { message: '#rrggbb, average or secret', params: { kind: 'format' } });
const strengthDeg = z.number().positive().max(STRENGTH_DEG_MAX);
const strengthCm = z.number().int().min(STRENGTH_CM_MIN).max(STRENGTH_CM_MAX);

const verticalPlaneSchema = z.looseObject({ origin: point2, headingDeg: z.number() });
const vec3Schema = z.tuple([z.number(), z.number(), z.number()]);
/** 単位長さと直交の許容誤差(§2.31)。 */
const PLANE_AXIS_TOLERANCE = 1e-6;
const isUnit = (a: readonly number[]): boolean => Math.abs(Math.hypot(...a) - 1) <= PLANE_AXIS_TOLERANCE;
const freePlaneSchema = z
  .looseObject({ origin: vec3Schema, u: vec3Schema, w: vec3Schema })
  .refine((p) => isUnit(p.u), { path: ['u'], message: 'unit vector', params: { kind: 'unit' } })
  .refine((p) => isUnit(p.w), { path: ['w'], message: 'unit vector', params: { kind: 'unit' } })
  .refine((p) => Math.abs(p.u[0] * p.w[0] + p.u[1] * p.w[1] + p.u[2] * p.w[2]) <= PLANE_AXIS_TOLERANCE, { path: ['w'], message: 'u ⟂ w', params: { kind: 'orthogonal' } });

const isFreePlaneForm = (plane: object): boolean => !('headingDeg' in plane) && ('u' in plane || 'w' in plane);

/** 面の検査(§2.31): headingDeg を持つか、u・w のどちらも持たなければ垂直の形、それ以外は自由の形で見る。違反はそのままの path で返す。 */
const planeSchema = z.looseObject({}).superRefine((plane, ctx): void => {
  const result = (isFreePlaneForm(plane) ? freePlaneSchema : verticalPlaneSchema).safeParse(plane);
  if (!result.success) for (const issue of result.error.issues) ctx.addIssue(issue as unknown as Parameters<typeof ctx.addIssue>[0]);
}) as unknown as z.ZodType<VolumePlane | VolumeFreePlane>;

/** 版 2・3 のボリューム(処理は方式と強さ・色の組。§2.6)。 */
const volumeSchema = z
  .looseObject({
    id: z.string().min(1),
    name: z.string(),
    orientation: z.enum(['horizontal', 'vertical', 'free']).optional(),
    plane: planeSchema.optional(),
    shape: volumeShapeSchema,
    zBottom: z.number(),
    zTop: z.number(),
    pointCloud: z.looseObject({
      method: z.enum(['cut', 'blur', 'mosaic', 'fill']),
      strengthCm: strengthCm.optional(),
      fillColor: fillColor.optional(),
    }),
    panorama: z.looseObject({
      method: z.enum(['gaussian', 'mosaic', 'fill', 'none']),
      strengthDeg: strengthDeg.optional(),
      fillColor: panoFillColor.optional(),
    }),
  })
  .refine((v) => v.zBottom < v.zTop, { path: ['zTop'], message: 'zBottom < zTop', params: { kind: 'order' } })
  // 垂直・自由はそれぞれの形の面が要る(水平の面は受け付けて使わない。§2.22・§2.31)。
  .refine((v) => v.orientation !== 'vertical' || (v.plane !== undefined && !isFreePlaneForm(v.plane)), { path: ['plane'], message: 'plane required', params: { kind: 'required' } })
  .refine((v) => v.orientation !== 'free' || (v.plane !== undefined && isFreePlaneForm(v.plane)), { path: ['plane'], message: 'plane required', params: { kind: 'required' } });

/** 版 1 のボリューム(処理は方式の文字列)。 */
const volumeSchemaV1 = z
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

/** 版 1・2 の 2D マスク(処理を持たない)。 */
const mask2dSchemaLegacy = z.looseObject({
  id: z.string().min(1),
  target: z.looseObject({
    dataset: z.string(),
    index: z.number().int().min(0),
  }),
  shape: mask2dShapeSchema,
});

/** 版 3 の 2D マスク(処理は方式と強さ・色の組。無し は持たない。§2.6)。 */
const mask2dSchema = mask2dSchemaLegacy.extend({
  name: z.string().optional(),
  panorama: z.looseObject({
    method: z.enum(['gaussian', 'mosaic', 'fill']),
    strengthDeg: strengthDeg.optional(),
    fillColor: panoFillColor.optional(),
  }),
});

const panoramaExportSchema = z
  .looseObject({
    method: z.enum(['gaussian', 'mosaic', 'fill']).optional(),
    strengthDeg: strengthDeg.optional(),
    fillColor: panoFillColor.optional(),
  })
  .optional();
const occlusionSchema = z
  .looseObject({
    marginPx: z.number().int().min(0).optional(),
    toleranceM: z.number().min(0).optional(),
  })
  .optional();

/** 版 2・3 の書き出し設定のスキーマ。下の panorama・pointCloud・occlusion も loose なオブジェクトにする。既定値を zod の default で入れない。 */
const exportSchema = z.looseObject({
  panorama: panoramaExportSchema,
  pointCloud: z
    .looseObject({
      strengthCm: strengthCm.optional(),
      fillColor: fillColor.optional(),
    })
    .optional(),
  occlusion: occlusionSchema,
});

/** 版 1 の書き出し設定のスキーマ(export.pointCloud.color を受ける)。 */
const exportSchemaV1 = z.looseObject({
  panorama: panoramaExportSchema,
  pointCloud: z
    .looseObject({
      strengthCm: strengthCm.optional(),
      color: z.enum(['average', 'gray']).optional(),
    })
    .optional(),
  occlusion: occlusionSchema,
});

const sourceSchema = z.looseObject({
  fileName: z.string(),
  size: z.number().int().min(0),
  serial: z.string(),
});

/** 今の版のプロジェクトファイルのスキーマ(version は validateAndMigrate が先に見る)。 */
const projectSchema = z.looseObject({
  version: z.literal(PROJECT_FILE_VERSION),
  source: sourceSchema,
  volumes: z.array(volumeSchema).superRefine(uniqueIds),
  masks2d: z.array(mask2dSchema).superRefine(uniqueIds),
  export: exportSchema,
});

/** 版 2 のプロジェクトファイルのスキーマ。 */
const projectSchemaV2 = z.looseObject({
  version: z.literal(PROJECT_FILE_VERSION_V2),
  source: sourceSchema,
  volumes: z.array(volumeSchema).superRefine(uniqueIds),
  masks2d: z.array(mask2dSchemaLegacy).superRefine(uniqueIds),
  export: exportSchema,
});

/** 版 1 のプロジェクトファイルのスキーマ。 */
const projectSchemaV1 = z.looseObject({
  version: z.literal(PROJECT_FILE_VERSION_V1),
  source: sourceSchema,
  volumes: z.array(volumeSchemaV1).superRefine(uniqueIds),
  masks2d: z.array(mask2dSchemaLegacy).superRefine(uniqueIds),
  export: exportSchemaV1,
});

// z.infer が上の手書きの型へ代入できることを型で確かめる(食い違えば型検査が落ちる)。
type Assignable<T extends MaskProjectData> = T;
type AssignableV1<T extends ReadProjectDataV1> = T;
type AssignableV2<T extends ReadProjectDataV2> = T;
type ProjectSchemaOutput = Assignable<z.infer<typeof projectSchema>>;
type ProjectSchemaV1Output = AssignableV1<z.infer<typeof projectSchemaV1>>;
type ProjectSchemaV2Output = AssignableV2<z.infer<typeof projectSchemaV2>>;

/** zod の issue を ProjectIssue にする。refine の違反は params.kind(duplicate・order・required)を種類にする。 */
function toProjectIssue(issue: z.core.$ZodIssue): ProjectIssue {
  const params = issue.code === 'custom' ? (issue.params as { kind?: unknown } | undefined) : undefined;
  const kind = typeof params?.kind === 'string' ? params.kind : issue.code;
  return { path: issue.path.map(String).join('.'), kind };
}

function versionError(path: string, kind: 'missing' | 'newer', version: unknown): BundleEditorError {
  const text = version === undefined ? '' : JSON.stringify(version);
  return new BundleEditorError(ERROR_CODES.PROJECT_VERSION, { path, kind, version: text });
}

/** zod の検査。違反は PROJECT_INVALID(params.issues に ProjectIssue の配列)。 */
function parseOrThrow<T>(schema: z.ZodType<T>, value: unknown, path: string): T {
  const result = schema.safeParse(value);
  if (!result.success) {
    const issues = result.error.issues.map(toProjectIssue);
    const detail = issues.map((i) => `${i.path}: ${i.kind}`).join(', ');
    throw new BundleEditorError(ERROR_CODES.PROJECT_INVALID, { path, issues, detail });
  }
  return result.data;
}

/**
 * version を見てから(無い・整数でない・1 未満は PROJECT_VERSION の missing、4 以上は newer)その版のスキーマで検査し、
 * 版 1・2 は今の版の形へ読み替えた値(知らない項目を含む)を返す。違反は PROJECT_INVALID。path はエラーの params に入れるファイルのパス。
 */
export function validateProject(value: unknown, path = ''): MaskProjectData {
  return validateAndMigrate(value, path).data;
}

/** validateProject に読み替えの結果(今の版なら null)を添えたもの。MaskProject が使う。 */
export function validateAndMigrate(value: unknown, path = ''): { readonly data: MaskProjectData; readonly migration: ProjectMigration | null } {
  // 版の違いを検査違反に埋もれさせないため、version を先に見る(詳細設計 §4.7)。
  const version = typeof value === 'object' && value !== null && !Array.isArray(value) ? (value as { version?: unknown }).version : undefined;
  if (typeof version !== 'number' || !Number.isInteger(version) || version < PROJECT_FILE_VERSION_V1) {
    throw versionError(path, 'missing', version);
  }
  if (version > PROJECT_FILE_VERSION) throw versionError(path, 'newer', version);

  // zod の出力は既知の項目をスキーマの順に並べ直す(知らない項目は後ろへ回る)ので、キーの順を保つために検査を通った入力の写しを返す
  // (既定値を入れない検査なので値は zod の出力と同じ)。
  if (version === PROJECT_FILE_VERSION_V1) {
    parseOrThrow(projectSchemaV1, value, path);
    // 読み替え(§2.6)は検査の後に毎回当てる。
    return migrateProject(structuredClone(value) as ReadProjectDataV1);
  }
  if (version === PROJECT_FILE_VERSION_V2) {
    parseOrThrow(projectSchemaV2, value, path);
    return migrateProject(structuredClone(value) as ReadProjectDataV2);
  }
  parseOrThrow(projectSchema, value, path);
  return { data: structuredClone(value) as MaskProjectData, migration: null };
}
