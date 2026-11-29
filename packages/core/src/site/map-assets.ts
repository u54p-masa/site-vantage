// 地図の素材(bundle-editor の詳細設計 §1.37・§2.9)。<フォルダ>/maps/map.2cm.png と map.2cm.yaml。yaml は依存を足さず resolution と origin の行だけを読む。
// 素材のバイト列を読んで返す口(readMapYaml・readMapAssets)はアプリの型に依るので、アプリに残す。
import type { Bundle, DatasetInfo } from '../bundle/bundle.ts';
import type { Vec3 } from '../bundle/transform.ts';
import type { ZipEntry } from '../zip/reader.ts';

export interface MapYaml {
  readonly resolution: number;
  /** [x, y, 回転(ラジアン)]。 */
  readonly origin: Vec3;
}

/** yaml の resolution と origin を読む。読めなければ null。 */
export function parseMapYaml(text: string): MapYaml | null {
  let resolution: number | null = null;
  let origin: Vec3 | null = null;
  for (const line of text.split(/\r?\n/)) {
    const r = /^resolution:\s*([^#\s]+)/.exec(line);
    if (r !== null) {
      const v = Number(r[1]);
      if (Number.isFinite(v) && v > 0) resolution = v;
    }
    const o = /^origin:\s*\[([^\]]*)\]/.exec(line);
    if (o !== null) {
      const parts = (o[1] as string).split(',').map((s) => s.trim());
      const values = parts.map(Number);
      if (parts.length === 3 && parts.every((s) => s !== '') && values.every(Number.isFinite)) origin = values as unknown as Vec3;
    }
  }
  return resolution === null || origin === null ? null : { resolution, origin };
}

export interface MapEntries {
  readonly png: ZipEntry;
  readonly yaml: ZipEntry;
}

/** 地図の 2 エントリ(片方でも無ければ null)。 */
export function mapEntries(bundle: Bundle, dataset: DatasetInfo): MapEntries | null {
  const png = bundle.reader.entries.find((e) => e.name === `${dataset.folder}/maps/map.2cm.png`);
  const yaml = bundle.reader.entries.find((e) => e.name === `${dataset.folder}/maps/map.2cm.yaml`);
  return png === undefined || yaml === undefined ? null : { png, yaml };
}
