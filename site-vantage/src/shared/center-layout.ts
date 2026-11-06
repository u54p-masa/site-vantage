// 中央パネルの分割レイアウトとペインの選択の純関数(詳細設計 §58.3)。既定・寛容な読み・厳しい検証・操作・表示の大きさ。
// main(settings-store.ts)と renderer(viewport.ts)の両方が使う。bridge-api.ts がここの値を import するので、ここは bridge-api.ts から型だけを import する(値を import すると読み込みの順で循環する)。
import type { CenterLayout, ElevationFacing, PaneCrop, PaneKind, PaneSetting, RowLayout } from './bridge-api.ts';

/** 比の範囲(上下・左右とも)。 */
export const CENTER_RATIO = { min: 0.1, max: 0.9 } as const;
/** 上下の比の既定(上の割合)。 */
export const DEFAULT_CENTER_RATIO = 0.6;
/** 段の左右の比の既定(左の割合)。 */
export const DEFAULT_ROW_RATIO = 0.5;
/** ペインの最小の長さ(CSS の px)。 */
export const MIN_PANE_PX = 120;
/** 境目の太さ(CSS の px)。 */
export const LAYOUT_SPLITTER_PX = 5;

/** 位置(並びは map の重なりを直す順でもある)。 */
export const PANE_SLOTS = ['top-left', 'top-right', 'bottom-left', 'bottom-right'] as const;
export type PaneSlot = (typeof PANE_SLOTS)[number];

// bridge-api.ts の PANE_KINDS・ELEVATION_FACINGS・PANE_CROPS と同じ値(循環を避けて写しを持つ)。
const KINDS: readonly PaneKind[] = ['view3d', 'map', 'elevation'];
const FACINGS: readonly ElevationFacing[] = ['north', 'east', 'south', 'west'];
const CROPS: readonly PaneCrop[] = ['linked', 'own', 'off'];
const isCrop = (v: unknown): v is PaneCrop => (CROPS as readonly unknown[]).includes(v);
const isKind = (v: unknown): v is PaneKind => (KINDS as readonly unknown[]).includes(v);
const isFacing = (v: unknown): v is ElevationFacing => (FACINGS as readonly unknown[]).includes(v);
const isRecord = (v: unknown): v is Record<string, unknown> => typeof v === 'object' && v !== null && !Array.isArray(v);
const finite = (v: unknown): v is number => typeof v === 'number' && Number.isFinite(v);
const clampRatio = (r: number): number => Math.min(CENTER_RATIO.max, Math.max(CENTER_RATIO.min, r));
const inRatio = (v: unknown): v is number => finite(v) && v >= CENTER_RATIO.min && v <= CENTER_RATIO.max;

const pane = (kind: PaneKind, facing: ElevationFacing, crop: PaneCrop = 'linked'): PaneSetting => ({ kind, facing, crop });

/** 既定: 上下に分け 0.6。上は分けない(左 view3d・右 elevation 東)、下は分ける(左 map、右 elevation 北)。 */
export const DEFAULT_CENTER_LAYOUT: CenterLayout = {
  split: true,
  ratio: DEFAULT_CENTER_RATIO,
  top: { split: false, ratio: DEFAULT_ROW_RATIO, left: pane('view3d', 'north'), right: pane('elevation', 'east') },
  bottom: { split: true, ratio: DEFAULT_ROW_RATIO, left: pane('map', 'north'), right: pane('elevation', 'north') },
};

/** 旧来の並び(上に 3D・下に地図だけ、比 0.66)。E2E の既定の種(詳細設計 §58.12)。 */
export const LEGACY_CENTER_LAYOUT: CenterLayout = {
  split: true,
  ratio: 0.66,
  top: DEFAULT_CENTER_LAYOUT.top,
  bottom: { split: false, ratio: DEFAULT_ROW_RATIO, left: pane('map', 'north'), right: pane('elevation', 'north') },
};

const ROW_OF: Readonly<Record<PaneSlot, 'top' | 'bottom'>> = { 'top-left': 'top', 'top-right': 'top', 'bottom-left': 'bottom', 'bottom-right': 'bottom' };
const SIDE_OF: Readonly<Record<PaneSlot, 'left' | 'right'>> = { 'top-left': 'left', 'top-right': 'right', 'bottom-left': 'left', 'bottom-right': 'right' };

/** その位置の PaneSetting。 */
export function paneAt(l: CenterLayout, slot: PaneSlot): PaneSetting {
  return l[ROW_OF[slot]][SIDE_OF[slot]];
}

/** 1 つの位置のペインを替えた新しいレイアウト(同じ値なら l をそのまま返す)。 */
function withPane(l: CenterLayout, slot: PaneSlot, p: PaneSetting): CenterLayout {
  const cur = paneAt(l, slot);
  if (cur.kind === p.kind && cur.facing === p.facing && cur.crop === p.crop) return l;
  const row = ROW_OF[slot];
  return { ...l, [row]: { ...l[row], [SIDE_OF[slot]]: p } };
}

/** 上の段の左を view3d にし、他の位置の view3d を elevation に、PANE_SLOTS の順で 2 つ目以降の map を elevation にする。 */
export function fixCenterLayout(l: CenterLayout): CenterLayout {
  let out = l;
  let mapSeen = false;
  for (const slot of PANE_SLOTS) {
    const p = paneAt(out, slot);
    if (slot === 'top-left') {
      if (p.kind !== 'view3d') out = withPane(out, slot, pane('view3d', p.facing, p.crop));
      continue;
    }
    if (p.kind === 'view3d') out = withPane(out, slot, pane('elevation', p.facing, p.crop));
    else if (p.kind === 'map') {
      if (mapSeen) out = withPane(out, slot, pane('elevation', p.facing, p.crop));
      mapSeen = true;
    }
  }
  return out;
}

function readPane(v: unknown, fb: PaneSetting): PaneSetting {
  const o = isRecord(v) ? v : {};
  const kind = isKind(o['kind']) ? o['kind'] : fb.kind;
  const facing = isFacing(o['facing']) ? o['facing'] : fb.facing;
  // crop が欠けた・知らない値なら fallback の値(既定は linked。§58.15)
  const crop = isCrop(o['crop']) ? o['crop'] : fb.crop;
  return kind === fb.kind && facing === fb.facing && crop === fb.crop ? fb : { kind, facing, crop };
}

const readSplit = (v: unknown, fb: boolean): boolean => (typeof v === 'boolean' ? v : fb);
const readRatio = (v: unknown, fb: number): number => (finite(v) ? clampRatio(v) : fb);

function readRow(v: unknown, fb: RowLayout): RowLayout {
  const o = isRecord(v) ? v : {};
  return { split: readSplit(o['split'], fb.split), ratio: readRatio(o['ratio'], fb.ratio), left: readPane(o['left'], fb.left), right: readPane(o['right'], fb.right) };
}

/** 寛容な読み(設定のファイル)。壊れた項目だけを fallback の値で埋め、比は挟み、最後に fixCenterLayout を通す。 */
export function readCenterLayout(v: unknown, fallback: CenterLayout): CenterLayout {
  if (!isRecord(v)) return fixCenterLayout(fallback);
  return fixCenterLayout({ split: readSplit(v['split'], fallback.split), ratio: readRatio(v['ratio'], fallback.ratio), top: readRow(v['top'], fallback.top), bottom: readRow(v['bottom'], fallback.bottom) });
}

const hasOnlyKeys = (o: Record<string, unknown>, keys: readonly string[]): boolean => Object.keys(o).length === keys.length && keys.every((k) => k in o);

function parsePane(v: unknown): PaneSetting | null {
  if (!isRecord(v) || !hasOnlyKeys(v, ['kind', 'facing', 'crop'])) return null;
  if (!isKind(v['kind']) || !isFacing(v['facing']) || !isCrop(v['crop'])) return null;
  return { kind: v['kind'], facing: v['facing'], crop: v['crop'] };
}

function parseRow(v: unknown): RowLayout | null {
  if (!isRecord(v) || !hasOnlyKeys(v, ['split', 'ratio', 'left', 'right'])) return null;
  if (typeof v['split'] !== 'boolean' || !inRatio(v['ratio'])) return null;
  const left = parsePane(v['left']);
  const right = parsePane(v['right']);
  if (left === null || right === null) return null;
  return { split: v['split'], ratio: v['ratio'], left, right };
}

/** 厳しい検証(settings:update の引数)。知らないキー・型の違い・比の範囲外・上の段の左が view3d でない・view3d が他の位置・map が 2 つ以上なら null。 */
export function parseCenterLayout(v: unknown): CenterLayout | null {
  if (!isRecord(v) || !hasOnlyKeys(v, ['split', 'ratio', 'top', 'bottom'])) return null;
  if (typeof v['split'] !== 'boolean' || !inRatio(v['ratio'])) return null;
  const top = parseRow(v['top']);
  const bottom = parseRow(v['bottom']);
  if (top === null || bottom === null) return null;
  const l: CenterLayout = { split: v['split'], ratio: v['ratio'], top, bottom };
  let maps = 0;
  for (const slot of PANE_SLOTS) {
    const kind = paneAt(l, slot).kind;
    if ((slot === 'top-left') !== (kind === 'view3d')) return null;
    if (kind === 'map') maps++;
  }
  return maps > 1 ? null : l;
}

/** 出ている位置(上の段の左は常に、上の右は上の段を分けているとき、下の左は上下に分けているとき、下の右は上下に分けて下の段も分けているとき)。 */
export function visibleSlots(l: CenterLayout): readonly PaneSlot[] {
  return PANE_SLOTS.filter((slot) => {
    switch (slot) {
      case 'top-left': return true;
      case 'top-right': return l.top.split;
      case 'bottom-left': return l.split;
      case 'bottom-right': return l.split && l.bottom.split;
    }
  });
}

/** プライマリビュー(上の段の左)か。 */
export const isPrimary = (slot: PaneSlot): boolean => slot === 'top-left';

/** その位置で選べる種類。 */
export function paneChoices(slot: PaneSlot): readonly PaneKind[] {
  return isPrimary(slot) ? ['view3d'] : ['map', 'elevation'];
}

/** 種類を替える。選べない種類なら l をそのまま返す。map を選ぶと他の位置の map を elevation にする(向きは保つ)。 */
export function setPaneKind(l: CenterLayout, slot: PaneSlot, kind: PaneKind): CenterLayout {
  if (!paneChoices(slot).includes(kind)) return l;
  const cur = paneAt(l, slot);
  let out = withPane(l, slot, pane(kind, cur.facing, cur.crop));
  if (kind === 'map') {
    for (const other of PANE_SLOTS) {
      if (other === slot) continue;
      const p = paneAt(out, other);
      if (p.kind === 'map') out = withPane(out, other, pane('elevation', p.facing, p.crop));
    }
  }
  return out;
}

/** 向きを替える。 */
export function setPaneFacing(l: CenterLayout, slot: PaneSlot, facing: ElevationFacing): CenterLayout {
  const cur = paneAt(l, slot);
  return withPane(l, slot, pane(cur.kind, facing, cur.crop));
}

/** 立面のペインのクロップを替える(§58.15)。プライマリビューの位置は替えない(l をそのまま返す)。 */
export function setPaneCrop(l: CenterLayout, slot: PaneSlot, crop: PaneCrop): CenterLayout {
  if (isPrimary(slot) || !isCrop(crop)) return l;
  const cur = paneAt(l, slot);
  return withPane(l, slot, pane(cur.kind, cur.facing, crop));
}

/** 段を左右に分けるか。 */
export function setRowSplit(l: CenterLayout, row: 'top' | 'bottom', split: boolean): CenterLayout {
  return l[row].split === split ? l : { ...l, [row]: { ...l[row], split } };
}

/** 上下に分けるか。 */
export function setCenterSplit(l: CenterLayout, split: boolean): CenterLayout {
  return l.split === split ? l : { ...l, split };
}

/** 比を替える(CENTER_RATIO に挟む)。center は上下、top・bottom は段の左右。 */
export function setRatio(l: CenterLayout, which: 'center' | 'top' | 'bottom', ratio: number): CenterLayout {
  if (!finite(ratio)) return l;
  const r = clampRatio(ratio);
  if (which === 'center') return l.ratio === r ? l : { ...l, ratio: r };
  return l[which].ratio === r ? l : { ...l, [which]: { ...l[which], ratio: r } };
}

/** 比を既定に戻す(上下は DEFAULT_CENTER_RATIO、段は DEFAULT_ROW_RATIO)。 */
export function resetRatio(l: CenterLayout, which: 'center' | 'top' | 'bottom'): CenterLayout {
  return setRatio(l, which, which === 'center' ? DEFAULT_CENTER_RATIO : DEFAULT_ROW_RATIO);
}

/** 出ている位置に map があるか。 */
export function mapShown(l: CenterLayout): boolean {
  return visibleSlots(l).some((slot) => paneAt(l, slot).kind === 'map');
}

/** 出ている立面の位置。 */
export function elevationSlots(l: CenterLayout): readonly PaneSlot[] {
  return visibleSlots(l).filter((slot) => paneAt(l, slot).kind === 'elevation');
}

/** 境目を除いた長さを比で分けた前の長さ(整数の px)。足りなければ半分、そうでなければ両側 MIN_PANE_PX を割らないよう挟む。 */
export function splitPx(total: number, ratio: number): number {
  const avail = Math.max(0, total - LAYOUT_SPLITTER_PX);
  if (avail < 2 * MIN_PANE_PX) return Math.round(avail / 2);
  return Math.min(avail - MIN_PANE_PX, Math.max(MIN_PANE_PX, Math.round(avail * ratio)));
}

/** ドラッグの比(px ÷ 境目を除いた長さを CENTER_RATIO に挟む)。長さが無い・px が数でないときは下限。 */
export function ratioFromPx(px: number, total: number): number {
  const avail = Math.max(0, total - LAYOUT_SPLITTER_PX);
  if (avail <= 0 || !Number.isFinite(px)) return CENTER_RATIO.min;
  return clampRatio(px / avail);
}
