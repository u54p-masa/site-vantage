// キーの文字列とファイル名(詳細設計 §8.2.1)。キーは要素の配列で、文字列は | でつなぐ。ファイル名は要素の JSON の配列の SHA-256 で、IVION から届く値でパスを組まない。
// 記録の種類(先頭の要素)を足すときは、要素の組み立てと parseKey の読みをここへ足す。
import { createHash } from 'node:crypto';
import { join } from 'node:path';
import type { Layer } from '../../shared/bridge-api.ts';

export type CloudFileKind = 'hierarchy' | 'octree';

export interface CloudKeyParts {
  readonly instanceId: string;
  readonly siteId: number;
  readonly datasetId: number;
  readonly version: string;
  readonly layer: Layer;
  readonly file: CloudFileKind;
  readonly offset: number;
  readonly size: number;
}

export interface PanoKeyParts {
  readonly instanceId: string;
  readonly siteId: number;
  readonly datasetId: number;
  /** storage_file_path。 */
  readonly path: string;
  readonly etag: string | null;
  readonly size: number;
}

/** キーの文字列(索引の見出し)とファイル名のハッシュ。 */
export interface CacheKey {
  readonly text: string;
  readonly hash: string;
}

type Element = string | number;

function makeKey(elements: readonly Element[]): CacheKey {
  return { text: elements.join('|'), hash: createHash('sha256').update(JSON.stringify(elements)).digest('hex') };
}

export function cloudKey(p: CloudKeyParts): CacheKey {
  return makeKey(['cloud', p.instanceId, p.siteId, p.datasetId, p.version, p.layer, p.file, p.offset, p.size]);
}

export function panoKey(p: PanoKeyParts): CacheKey {
  return makeKey(['pano', p.instanceId, p.siteId, p.datasetId, p.path, p.etag ?? '-', p.size]);
}

/** 2D マップの画像(点群の側。詳細設計 §8.2.1)。path はデータセットの接頭辞の下のパス。 */
export function mapKey(p: { readonly instanceId: string; readonly siteId: number; readonly datasetId: number; readonly path: string; readonly etag: string | null; readonly size: number }): CacheKey {
  return makeKey(['map', p.instanceId, p.siteId, p.datasetId, p.path, p.etag ?? '-', p.size]);
}

/** 範囲の要素(段の記録。詳細設計 §43.4.4)。 */
export interface PartRange {
  readonly offset: number;
  readonly length: number;
}

/** 普段の表示で読んだパノラマ写真の範囲(末尾の目次・段)。ファイルの要素を「パス#開始+長さ」にした panoKey。 */
export function panoPartKey(p: PanoKeyParts & PartRange): CacheKey {
  return panoKey({ ...p, path: `${p.path}#${p.offset}+${p.length}` });
}

/** 普段の表示で読んだ 2D マップの範囲(カラーの地図の目次・エントリ、グリッドマップの全体)。ファイルの要素を「パス#開始+長さ」にした mapKey。 */
export function mapPartKey(p: { readonly instanceId: string; readonly siteId: number; readonly datasetId: number; readonly path: string; readonly etag: string | null; readonly size: number } & PartRange): CacheKey {
  return mapKey({ ...p, path: `${p.path}#${p.offset}+${p.length}` });
}

/** API の応答(点群の側)。datasetId はサイトの応答なら null。 */
export function apiKey(p: { readonly instanceId: string; readonly siteId: number; readonly datasetId: number | null; readonly kind: string; readonly sha256: string }): CacheKey {
  return makeKey(['api', p.instanceId, p.siteId, p.datasetId ?? '-', p.kind, p.sha256]);
}

/** POI のアイコン(点群の側)。 */
export function iconKey(p: { readonly instanceId: string; readonly siteId: number; readonly ref: string; readonly etag: string | null; readonly size: number }): CacheKey {
  return makeKey(['icon', p.instanceId, p.siteId, p.ref, p.etag ?? '-', p.size]);
}

/** キーの文字列の読み(インスタンスの削除・版の掃除・差分の取り直しに使う)。 */
export type RecordKind = 'cloud' | 'pano' | 'map' | 'api' | 'icon';

export interface ParsedKey {
  readonly kind: RecordKind;
  readonly instanceId: string;
  readonly siteId: number;
  /** api のサイトの応答と icon は null。 */
  readonly datasetId: number | null;
  /** 点群の版。 */
  readonly version?: string;
  readonly file?: CloudFileKind;
  /** パノラマ写真の storage_file_path。 */
  readonly path?: string;
  readonly elements: readonly Element[];
}

/** 読めない文字列は null。パノラマ写真の ETag は | を含みうるので、前後の要素から切り出す。 */
export function parseKey(text: string): ParsedKey | null {
  const parts = text.split('|');
  const kind = parts[0];
  const num = (s: string | undefined): number | null => (s !== undefined && /^\d+$/.test(s) && Number.isSafeInteger(Number(s)) ? Number(s) : null);
  const siteId = num(parts[2]);
  const instanceId = parts[1];
  if (instanceId === undefined || instanceId === '' || siteId === null) return null;
  if (kind === 'icon') {
    // 参照は | を含まない形だけを取る(isSafePath)。ETag は | を含みうる。
    const size = num(parts[parts.length - 1]);
    if (parts.length < 6 || size === null) return null;
    const ref = parts[3]!;
    return { kind, instanceId, siteId, datasetId: null, path: ref, elements: ['icon', instanceId, siteId, ref, parts.slice(4, -1).join('|'), size] };
  }
  if (kind === 'api') {
    if (parts.length !== 6) return null;
    const ds = parts[3] === '-' ? null : num(parts[3]);
    if (ds === null && parts[3] !== '-') return null;
    return { kind, instanceId, siteId, datasetId: ds, elements: ['api', instanceId, siteId, ds ?? '-', parts[4]!, parts[5]!] };
  }
  const datasetId = num(parts[3]);
  if (datasetId === null) return null;
  if (kind === 'cloud') {
    const [, , , , version, layer, file, offset, size] = parts;
    const o = num(offset);
    const z = num(size);
    if (parts.length !== 9 || version === undefined || (layer !== 'cloud' && layer !== 'visibility') || (file !== 'hierarchy' && file !== 'octree') || o === null || z === null) return null;
    return { kind, instanceId, siteId, datasetId, version, file, elements: ['cloud', instanceId, siteId, datasetId, version, layer, file, o, z] };
  }
  if (kind === 'pano' || kind === 'map') {
    if (parts.length < 7) return null;
    const path = parts[4]!;
    const size = num(parts[parts.length - 1]);
    const etag = parts.slice(5, -1).join('|');
    if (size === null) return null;
    return { kind, instanceId, siteId, datasetId, path, elements: [kind, instanceId, siteId, datasetId, path, etag, size] };
  }
  return null;
}

/** キーの文字列からファイル名のハッシュを求め直す(起動時の突き合わせ)。読めなければ null。 */
export function hashOfText(text: string): string | null {
  const parsed = parseKey(text);
  return parsed === null ? null : makeKey(parsed.elements).hash;
}

/** 記録のファイルの置き場(種類のフォルダからの相対)。 */
export function objectPath(kindDir: string, hash: string): string {
  return join(kindDir, 'objects', hash.slice(0, 2), hash);
}
