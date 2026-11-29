// 地図の素材(詳細設計 §2.9)。<フォルダ>/maps/map.2cm.png と map.2cm.yaml。yaml の読み方とエントリの探し方の本体は core の
// site/map-assets.ts(§1.37)で、ここはバイト列を読んでアプリの型(MapAssets)で返す口だけを持つ。
import { mapEntries, parseMapYaml, type Bundle, type DatasetInfo, type MapYaml } from '@bundle-editor/core/read';
import type { MapAssets } from '../shared/protocol.ts';

export { mapEntries, parseMapYaml } from '@bundle-editor/core/read';
export type { MapEntries, MapYaml } from '@bundle-editor/core/read';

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
