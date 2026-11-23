// 計測の書き出しの流れ(詳細設計 §13.14.6)。表示を入れている計測を、選んだ形式で作ってメインへ渡し、結果を節の 1 行に出す。
import { signal } from '@angular/core';
import type { MeasureFormat, Measurement } from '../../shared/measure.ts';
import type { MeasureCaptureRect, MeasureExportBridge, MeasureExportFormat } from '../../shared/measure-export-api.ts';
import type { Result } from '../../shared/result.ts';
import type { Translate } from '../view/measure-format.ts';
import { lengthUnit } from '../view/measure-format.ts';
import { dxfLabel, exportFileName, exportTargets, measureCsv, measureDxf, measurePdfRows, measurePdfSwatches } from '../view/measure-export.ts';

export interface MeasureExportDeps {
  readonly bridge: MeasureExportBridge;
  measurements(): readonly Measurement[];
  /** 桁と単位系(詳細設計 §13.19.3)。 */
  digits(): MeasureFormat;
  readonly t: Translate;
  lang(): string;
  siteName(): string;
  /** 3D 表示の範囲(アプリの窓の中の CSS の px)。描く面が無ければ null。 */
  captureRect(): MeasureCaptureRect | null;
  now(): Date;
}

/** 節に出す結果の 1 行。 */
export type MeasureExportStatus = { readonly kind: 'done'; readonly file: string } | { readonly kind: 'failed' } | null;

/** 端末の現地時刻の `YYYY-MM-DD HH:mm`。 */
export function localStamp(d: Date): string {
  const p = (n: number): string => String(n).padStart(2, '0');
  return `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())} ${p(d.getHours())}:${p(d.getMinutes())}`;
}

export class MeasureExportService {
  readonly #deps: MeasureExportDeps;
  /** 書き出している間は真(ボタンを押せなくする)。 */
  readonly busy = signal(false);
  readonly status = signal<MeasureExportStatus>(null);

  constructor(deps: MeasureExportDeps) {
    this.#deps = deps;
  }

  /** 書き出せる計測がある。 */
  canExport(): boolean {
    return exportTargets(this.#deps.measurements()).length > 0;
  }

  /** サイトを替えた・閉じた: 結果の行を消す。 */
  reset(): void {
    this.status.set(null);
  }

  async run(format: MeasureExportFormat): Promise<void> {
    if (this.busy()) return;
    const list = exportTargets(this.#deps.measurements());
    if (list.length === 0) return;
    const d = this.#deps.digits();
    const t = this.#deps.t;
    const now = this.#deps.now();
    const name = exportFileName(now, format);
    this.busy.set(true);
    this.status.set(null);
    let result: Result<string | null>;
    try {
      if (format === 'pdf') {
        result = await this.#deps.bridge.measureExportPdf({
          name,
          lang: this.#deps.lang(),
          title: t('measure.export.pdfTitle', { site: this.#deps.siteName() }),
          subtitle: t(d.geo === undefined ? 'measure.export.pdfSubtitle' : 'measure.export.pdfSubtitleGeo', { date: localStamp(now), count: list.length, unit: lengthUnit(d.units) }),
          columns: [t('measure.export.column.name'), t('measure.export.column.kind'), t('measure.export.column.value'), t('measure.export.column.points'), t('measure.export.column.folder'), t('measure.export.column.note')],
          rows: measurePdfRows(list, d, t),
          swatches: measurePdfSwatches(list),
          capture: this.#deps.captureRect(),
        });
      } else {
        // DXF は図形も文字もサイト座標のまま(地理座標の選択は CSV と PDF にだけ効く。詳細設計 §13.22.6)。
        const { geo, ...site } = d;
        const bytes = format === 'csv' ? measureCsv(list, d.units, geo) : measureDxf(list, (m) => dxfLabel(m, site, t));
        result = await this.#deps.bridge.measureExportFile({ name, extension: format, bytes });
      }
    } catch {
      result = { ok: false, error: { kind: 'storage' } };
    } finally {
      this.busy.set(false);
    }
    if (!result.ok) this.status.set({ kind: 'failed' });
    else if (result.value !== null) this.status.set({ kind: 'done', file: result.value });
  }
}
