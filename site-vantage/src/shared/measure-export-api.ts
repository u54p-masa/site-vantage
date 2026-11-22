// 計測の書き出しの口の形と検証(詳細設計 §13.14.4)。CSV・DXF はレンダラが作ったバイト列を、PDF はレンダラが作った表の文字列をメインへ渡す。
// shared は Node も electron も import しない。
import { isMeasureColor } from './measure.ts';
import type { Result } from './result.ts';

export const MEASURE_EXPORT_CHANNELS = {
  saveFile: 'measure:export-file',
  savePdf: 'measure:export-pdf',
} as const;

export const MEASURE_EXPORT_FORMATS = ['csv', 'dxf', 'pdf'] as const;
export type MeasureExportFormat = (typeof MEASURE_EXPORT_FORMATS)[number];
/** バイト列で渡す形式。 */
export type MeasureFileExtension = Exclude<MeasureExportFormat, 'pdf'>;

/** 上限(詳細設計 §13.14.4)。 */
export const MEASURE_EXPORT_LIMITS = {
  fileNameMax: 200,
  bytesMax: 64 * 1024 * 1024,
  /** PDF の表の行(1 サイトの計測の上限と同じ)。 */
  rowsMax: 1000,
  /** PDF の表の列(名前・種類・値・点・フォルダ・説明)。 */
  columns: 6,
  /** 表の 1 つの欄・題・副題の字数。 */
  cellMax: 20_000,
  /** 写す範囲の辺(DIP)。 */
  captureMax: 16_384,
} as const;

export interface MeasureFileSave {
  readonly name: string;
  readonly extension: MeasureFileExtension;
  readonly bytes: Uint8Array;
}

/** 写す範囲(アプリの窓の中の DIP)。 */
export interface MeasureCaptureRect {
  readonly x: number;
  readonly y: number;
  readonly width: number;
  readonly height: number;
}

export interface MeasurePdfSave {
  readonly name: string;
  /** 文書の言語(html の lang)。 */
  readonly lang: string;
  readonly title: string;
  readonly subtitle: string;
  /** 表の見出し(6 列)。 */
  readonly columns: readonly string[];
  /** 表の行(各 6 列)。 */
  readonly rows: readonly (readonly string[])[];
  /** 行ごとの色の見本(`#rrggbb` の小文字。行と同じ数)。名前の欄の前に置く。 */
  readonly swatches: readonly string[];
  /** 3D 表示を写す範囲。null は図を載せない。 */
  readonly capture: MeasureCaptureRect | null;
}

export interface MeasureExportBridge {
  /** 保存したファイルの名前。保存の画面でやめたら null。 */
  measureExportFile(request: MeasureFileSave): Promise<Result<string | null>>;
  measureExportPdf(request: MeasurePdfSave): Promise<Result<string | null>>;
}

const isRecord = (v: unknown): v is Record<string, unknown> => typeof v === 'object' && v !== null && !Array.isArray(v);
const isText = (v: unknown): v is string => typeof v === 'string' && v.length <= MEASURE_EXPORT_LIMITS.cellMax;

function fileName(v: unknown): v is string {
  return typeof v === 'string' && v.length > 0 && v.length <= MEASURE_EXPORT_LIMITS.fileNameMax && !/[\\/]/.test(v);
}

/** measure:export-file の引数。 */
export function parseMeasureFileSave(v: unknown): MeasureFileSave | null {
  if (!isRecord(v)) return null;
  const { name, extension, bytes } = v;
  if (!fileName(name)) return null;
  if (extension !== 'csv' && extension !== 'dxf') return null;
  if (!(bytes instanceof Uint8Array) || bytes.byteLength > MEASURE_EXPORT_LIMITS.bytesMax) return null;
  return { name, extension, bytes };
}

function parseCapture(v: unknown): MeasureCaptureRect | null | undefined {
  if (v === null) return null;
  if (!isRecord(v)) return undefined;
  const { x, y, width, height } = v;
  const int = (n: unknown, min: number): n is number => typeof n === 'number' && Number.isSafeInteger(n) && n >= min && n <= MEASURE_EXPORT_LIMITS.captureMax;
  if (!int(x, 0) || !int(y, 0) || !int(width, 1) || !int(height, 1)) return undefined;
  return { x, y, width, height };
}

/** measure:export-pdf の引数。 */
export function parseMeasurePdfSave(v: unknown): MeasurePdfSave | null {
  if (!isRecord(v)) return null;
  const { name, lang, title, subtitle, columns, rows, swatches, capture } = v;
  if (!fileName(name)) return null;
  if (typeof lang !== 'string' || !/^[A-Za-z]{2,8}(-[A-Za-z0-9]{1,8})*$/.test(lang)) return null;
  if (!isText(title) || !isText(subtitle)) return null;
  const n = MEASURE_EXPORT_LIMITS.columns;
  const isRow = (r: unknown): r is string[] => Array.isArray(r) && r.length === n && r.every(isText);
  if (!isRow(columns)) return null;
  if (!Array.isArray(rows) || rows.length > MEASURE_EXPORT_LIMITS.rowsMax || !rows.every(isRow)) return null;
  if (!Array.isArray(swatches) || swatches.length !== rows.length || !swatches.every(isMeasureColor)) return null;
  const rect = parseCapture(capture);
  if (rect === undefined) return null;
  return { name, lang, title, subtitle, columns: [...columns], rows: rows.map((r) => [...r]), swatches: [...swatches], capture: rect };
}
