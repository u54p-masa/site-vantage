// 計測の書き出し(詳細設計 §13.14.5)。OS の保存の画面で利用者が選んだパスだけへ書き、レンダラへパスを渡さない。
// PDF は 3D 表示を写した画像と表を、メインが組んだ HTML から表示しない窓で印刷して作る(HTML の値はすべてエスケープする)。
import { basename, extname } from 'node:path';
import type { IpcMain, WebContents } from 'electron';
import {
  MEASURE_EXPORT_CHANNELS,
  type MeasureCaptureRect,
  type MeasureExportFormat,
  type MeasureFileSave,
  type MeasurePdfSave,
  parseMeasureFileSave,
  parseMeasurePdfSave,
} from '../shared/measure-export-api.ts';
import { isMeasureColor } from '../shared/measure.ts';
import type { ResultError } from '../shared/result.ts';
import { type IpcRecord, createRegistrar } from './ipc.ts';

export interface MeasureExportDeps {
  /** 保存の画面(選ばなければ null)。 */
  pickSave(defaultName: string, format: MeasureExportFormat): Promise<string | null>;
  write(path: string, bytes: Uint8Array): Promise<void>;
  /** アプリの窓の範囲を JPEG で写す(写せなければ null)。 */
  capture(rect: MeasureCaptureRect): Promise<Uint8Array | null>;
  /** HTML を A4 の PDF にする。 */
  renderPdf(html: string): Promise<Uint8Array>;
}

class MeasureExportError extends Error {
  readonly #error: ResultError;
  constructor(error: ResultError) {
    super(error.kind);
    this.#error = error;
  }
  toResultError(): ResultError {
    return this.#error;
  }
}

/** 選んだパスの拡張子が違えば足す。 */
export function withExtension(picked: string, format: MeasureExportFormat): string {
  return extname(picked).toLowerCase() === `.${format}` ? picked : `${picked}.${format}`;
}

async function pickPath(deps: MeasureExportDeps, name: string, format: MeasureExportFormat): Promise<string | null> {
  const picked = await deps.pickSave(name, format);
  return picked === null || picked === '' ? null : withExtension(picked, format);
}

async function writeOrFail(deps: MeasureExportDeps, path: string, bytes: Uint8Array): Promise<string> {
  try {
    await deps.write(path, bytes);
  } catch {
    throw new MeasureExportError({ kind: 'storage' });
  }
  return basename(path);
}

/** CSV・DXF を保存する。保存したファイルの名前を返す(やめたら null)。 */
export async function saveMeasureFile(deps: MeasureExportDeps, request: MeasureFileSave): Promise<string | null> {
  const path = await pickPath(deps, request.name, request.extension);
  if (path === null) return null;
  return writeOrFail(deps, path, request.bytes);
}

const ESCAPES: Readonly<Record<string, string>> = { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' };

/** HTML の文字のエスケープ。 */
export const escapeHtml = (s: string): string => s.replace(/[&<>"']/g, (c) => ESCAPES[c]!);

/** 欄の改行は <br> にする(点の座標を 1 行ずつ並べる)。 */
const cell = (s: string): string => escapeHtml(s).replace(/\r?\n/g, '<br>');

/** PDF の HTML(詳細設計 §13.14.3)。image は JPEG のバイト列(無ければ図を載せない)。色の見本は形を確かめた色だけを名前の欄の前に置く。 */
export function measurePdfHtml(request: MeasurePdfSave, image: Uint8Array | null): string {
  const img = image === null ? '' : `<img class="view" alt="" src="data:image/jpeg;base64,${Buffer.from(image).toString('base64')}">`;
  const head = request.columns.map((c) => `<th>${cell(c)}</th>`).join('');
  const swatch = (i: number): string => {
    const c = request.swatches[i];
    return isMeasureColor(c) ? `<span class="sw" style="background:${c}"></span>` : '';
  };
  const body = request.rows.map((r, i) => `<tr>${r.map((c, j) => `<td>${j === 0 ? swatch(i) : ''}${cell(c)}</td>`).join('')}</tr>`).join('');
  return [
    '<!doctype html>',
    `<html lang="${escapeHtml(request.lang)}"><head><meta charset="utf-8">`,
    `<meta http-equiv="Content-Security-Policy" content="default-src 'none'; img-src data:; style-src 'unsafe-inline'">`,
    `<title>${cell(request.title)}</title>`,
    '<style>',
    '@page { size: A4 portrait; margin: 12mm; }',
    'body { margin: 0; font-family: "Noto Sans CJK JP", "Yu Gothic UI", "Meiryo", sans-serif; font-size: 9pt; color: #111; }',
    'h1 { margin: 0 0 2mm; font-size: 14pt; }',
    '.sub { margin: 0 0 4mm; color: #555; }',
    '.view { display: block; max-width: 100%; max-height: 120mm; margin: 0 auto 4mm; border: 1px solid #ccc; }',
    'table { width: 100%; border-collapse: collapse; }',
    'th, td { padding: 1mm 1.5mm; border: 1px solid #bbb; text-align: left; vertical-align: top; overflow-wrap: anywhere; }',
    'th { background: #eee; }',
    'tr { break-inside: avoid; }',
    'td:nth-child(3) { white-space: nowrap; }',
    '.sw { display: inline-block; width: 3mm; height: 3mm; margin-right: 1.5mm; border: 1px solid #555; vertical-align: -0.4mm; }',
    '</style></head><body>',
    `<h1>${cell(request.title)}</h1>`,
    `<p class="sub">${cell(request.subtitle)}</p>`,
    img,
    `<table><thead><tr>${head}</tr></thead><tbody>${body}</tbody></table>`,
    '</body></html>',
  ].join('\n');
}

/** PDF を保存する。先に 3D 表示を写し(保存の画面で隠れる前の絵)、保存の画面の後で PDF を作って書く。 */
export async function saveMeasurePdf(deps: MeasureExportDeps, request: MeasurePdfSave): Promise<string | null> {
  let image: Uint8Array | null = null;
  if (request.capture !== null) {
    try {
      image = await deps.capture(request.capture);
    } catch {
      image = null;
    }
  }
  const path = await pickPath(deps, request.name, 'pdf');
  if (path === null) return null;
  let pdf: Uint8Array;
  try {
    pdf = await deps.renderPdf(measurePdfHtml(request, image));
  } catch {
    throw new MeasureExportError({ kind: 'storage' });
  }
  return writeOrFail(deps, path, pdf);
}

export function registerMeasureExportIpc(ipcMain: Pick<IpcMain, 'handle'>, getApp: () => WebContents | null, deps: MeasureExportDeps, record?: (entry: IpcRecord) => void): void {
  const handle = createRegistrar(ipcMain, getApp, record);
  handle(MEASURE_EXPORT_CHANNELS.saveFile, (v) => {
    const request = parseMeasureFileSave(v);
    if (request === null) throw new MeasureExportError({ kind: 'invalidArgument' });
    return saveMeasureFile(deps, request);
  });
  handle(MEASURE_EXPORT_CHANNELS.savePdf, (v) => {
    const request = parseMeasurePdfSave(v);
    if (request === null) throw new MeasureExportError({ kind: 'invalidArgument' });
    return saveMeasurePdf(deps, request);
  });
}
