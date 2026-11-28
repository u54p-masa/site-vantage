// ビュープリセットの型・上限・検証と口(詳細設計 §70.2)。main と renderer が同じ関数を使う。
// 移植元は mmview2 の view-preset(1 件 = IVION の POI 1 つ)。SiteVantage はインスタンス・サイトごとのローカルの JSON 1 つに持つ(機能設計 §70.9)。
import { type CropBox, parseCropBox } from './crop.ts';
import type { Vec3 } from './node-box.ts';
import { type SavedView, isProjectId, parseSavedView } from './project-api.ts';
import type { Result } from './result.ts';

export const VIEW_PRESET_CHANNELS = { list: 'viewPreset:list', put: 'viewPreset:put', remove: 'viewPreset:remove' } as const;

/** 上限(詳細設計 §70.2)。 */
export const VIEW_PRESET_LIMITS = {
  presets: 500,
  nameLength: 100,
  memoLength: 1000,
  /** サムネイルの data URL の字数。 */
  thumbLength: 200_000,
  removeIds: 500,
  fileBytes: 128 * 1024 * 1024,
  coordinate: 1e8,
} as const;

/** サムネイルの data URL の頭(JPEG だけを持つ)。 */
export const VIEW_PRESET_THUMB_PREFIX = 'data:image/jpeg;base64,';

/** パノラマの表示で控えた状態(撮影の画像と、その場の向き・画角)。 */
export interface PanoPresetState {
  readonly imageId: number;
  /** 撮影位置(サイト座標 m。内訳に出すだけで、再現は画像 ID で行う)。 */
  readonly position: Vec3;
  readonly yaw: number;
  readonly pitch: number;
  readonly fov: number;
}

/**
 * 保存する状態(機能設計 §70.5.2)。点群の表示は視点とクロップ、パノラマの表示は画像と向き。
 * crop: 項目が無い = 保存しない(再現で今のクロップに触らない)、null = クロップなし(再現で切る)、箱 = その箱で入れる。
 */
export type ViewPresetState =
  | { readonly display: 'cloud'; readonly view: SavedView; readonly crop?: CropBox | null }
  | { readonly display: 'pano'; readonly pano: PanoPresetState };

export interface ViewPreset {
  readonly id: string;
  readonly name: string;
  readonly memo: string;
  readonly createdAt: number;
  readonly updatedAt: number;
  readonly state: ViewPresetState;
  /** ビューのキャプチャ(JPEG の data URL。登録しないなら null)。 */
  readonly thumb: string | null;
}

/** viewPreset:list の値。loadFailed は読めずに退避して空で始めた(最初の 1 回だけ真)。 */
export interface ViewPresetList {
  readonly presets: readonly ViewPreset[];
  readonly loadFailed: boolean;
}
export interface ViewPresetSaved {
  readonly saved: boolean;
}

export interface ViewPresetBridge {
  viewPresetList(handle: number): Promise<Result<ViewPresetList>>;
  viewPresetPut(handle: number, preset: ViewPreset): Promise<Result<ViewPresetSaved>>;
  viewPresetRemove(handle: number, ids: readonly string[]): Promise<Result<ViewPresetSaved>>;
}

// ---- 検証 ----

const isRecord = (v: unknown): v is Record<string, unknown> => typeof v === 'object' && v !== null && !Array.isArray(v);
const isTime = (v: unknown): v is number => typeof v === 'number' && Number.isSafeInteger(v) && v >= 0;
const isCoord = (v: unknown): v is number => typeof v === 'number' && Number.isFinite(v) && Math.abs(v) <= VIEW_PRESET_LIMITS.coordinate;
const codePoints = (s: string): number => Array.from(s).length;
const BASE64 = /^[A-Za-z0-9+/]*={0,2}$/;

/** 名前を整える(前後の空白を除く)。空と上限超えは null。 */
export function normalizePresetName(v: unknown): string | null {
  if (typeof v !== 'string') return null;
  const name = v.trim();
  return name === '' || codePoints(name) > VIEW_PRESET_LIMITS.nameLength ? null : name;
}

/** メモを整える(前後の空白を除く。空を許す)。上限超え・文字列でなければ null。 */
export function normalizePresetMemo(v: unknown): string | null {
  if (typeof v !== 'string') return null;
  const memo = v.trim();
  return codePoints(memo) > VIEW_PRESET_LIMITS.memoLength ? null : memo;
}

/** サムネイルの data URL の形か(JPEG・base64・上限の字数まで)。 */
export function isPresetThumb(v: unknown): v is string {
  return typeof v === 'string' && v.length <= VIEW_PRESET_LIMITS.thumbLength && v.startsWith(VIEW_PRESET_THUMB_PREFIX) && v.length > VIEW_PRESET_THUMB_PREFIX.length && BASE64.test(v.slice(VIEW_PRESET_THUMB_PREFIX.length));
}

function parsePano(v: unknown): PanoPresetState | null {
  if (!isRecord(v)) return null;
  const { imageId, position, yaw, pitch, fov } = v;
  if (typeof imageId !== 'number' || !Number.isSafeInteger(imageId) || imageId < 0) return null;
  if (!Array.isArray(position) || position.length !== 3 || !position.every(isCoord)) return null;
  if (!isCoord(yaw) || !isCoord(pitch) || !isCoord(fov) || fov <= 0) return null;
  return { imageId, position: [position[0] as number, position[1] as number, position[2] as number], yaw, pitch, fov };
}

/** 状態の形を確かめる。合わなければ null。 */
export function parsePresetState(v: unknown): ViewPresetState | null {
  if (!isRecord(v)) return null;
  if (v['display'] === 'pano') {
    const pano = parsePano(v['pano']);
    return pano === null ? null : { display: 'pano', pano };
  }
  if (v['display'] !== 'cloud') return null;
  const view = parseSavedView(v['view']);
  if (view === null) return null;
  if (!('crop' in v) || v['crop'] === undefined) return { display: 'cloud', view };
  if (v['crop'] === null) return { display: 'cloud', view, crop: null };
  const crop = parseCropBox(v['crop']);
  return crop === null ? null : { display: 'cloud', view, crop };
}

/** 1 件を確かめる(名前とメモは整えた値にする)。合わなければ null。 */
export function parseViewPreset(v: unknown): ViewPreset | null {
  if (!isRecord(v) || !isProjectId(v['id']) || !isTime(v['createdAt']) || !isTime(v['updatedAt'])) return null;
  const name = normalizePresetName(v['name']);
  const memo = normalizePresetMemo(v['memo']);
  const state = parsePresetState(v['state']);
  const thumb = v['thumb'] === null || v['thumb'] === undefined ? null : isPresetThumb(v['thumb']) ? v['thumb'] : undefined;
  if (name === null || memo === null || state === null || thumb === undefined) return null;
  return { id: v['id'], name, memo, createdAt: v['createdAt'], updatedAt: v['updatedAt'], state, thumb };
}

/** 保存のファイルの列を確かめる。読めない行は捨て、同じ ID の 2 件目以降と上限を超えた分も捨てる。 */
export function sanitizePresets(v: unknown): ViewPreset[] {
  if (!Array.isArray(v)) return [];
  const out: ViewPreset[] = [];
  const ids = new Set<string>();
  for (const raw of v) {
    if (out.length >= VIEW_PRESET_LIMITS.presets) break;
    const p = parseViewPreset(raw);
    if (p === null || ids.has(p.id)) continue;
    ids.add(p.id);
    out.push(p);
  }
  return out;
}

/** 1 件を入れるか置き換える(同じ ID なら同じ位置で置き換え、新しい ID は末尾)。新しい ID で上限を超えるなら null。 */
export function putPreset(list: readonly ViewPreset[], preset: ViewPreset): ViewPreset[] | null {
  const i = list.findIndex((p) => p.id === preset.id);
  if (i >= 0) return list.map((p, j) => (j === i ? preset : p));
  if (list.length >= VIEW_PRESET_LIMITS.presets) return null;
  return [...list, preset];
}

/** 消す ID の列を確かめる(ID の形・上限)。合わなければ null。 */
export function parsePresetIds(v: unknown): string[] | null {
  if (!Array.isArray(v) || v.length > VIEW_PRESET_LIMITS.removeIds || !v.every(isProjectId)) return null;
  return [...new Set(v as string[])];
}
