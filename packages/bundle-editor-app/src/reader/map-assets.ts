// 地図の素材(詳細設計 §2.9)。<フォルダ>/maps/map.2cm.png と map.2cm.yaml。yaml は依存を足さず resolution と origin の行だけを読む。
import type { Bundle, DatasetInfo, ZipEntry } from '@bundle-editor/core';
import type { MapAssets } from '../shared/protocol.ts';
import type { Vec3 } from '../shared/pano-geometry.ts';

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

/** yaml を読む(エントリが無ければ 'absent'、読めなければ 'unreadable')。 */
export async function readMapYaml(bundle: Bundle, dataset: DatasetInfo): Promise<MapYaml | 'absent' | 'unreadable'> {
  const entries = mapEntries(bundle, dataset);
  if (entries === null) return 'absent';
  const parsed = parseMapYaml((await bundle.reader.readBuffer(entries.yaml)).toString('utf8'));
  return parsed ?? 'unreadable';
}

/** png のバイト列と yaml の値(地図が無ければ null)。 */
export async function readMapAssets(bundle: Bundle, dataset: DatasetInfo): Promise<MapAssets | null> {
  const entries = mapEntries(bundle, dataset);
  if (entries === null) return null;
  const yaml = parseMapYaml((await bundle.reader.readBuffer(entries.yaml)).toString('utf8'));
  if (yaml === null) return null;
  const png = await bundle.reader.readBuffer(entries.png);
  return { png: new Uint8Array(png.buffer.slice(png.byteOffset, png.byteOffset + png.byteLength)), resolution: yaml.resolution, origin: yaml.origin };
}
