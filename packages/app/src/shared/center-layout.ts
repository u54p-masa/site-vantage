// 中央パネルの分割レイアウトとペインの選択の純関数(詳細設計 §58.3)。既定・寛容な読み・厳しい検証・操作・表示の大きさ。
// main(settings-store.ts)と renderer(viewport.ts)の両方が使う。bridge-api.ts がここの値を import するので、ここは bridge-api.ts から型だけを import する(値を import すると読み込みの順で循環する)。
import type { CenterLayout, ElevationFacing, PaneCrop, PaneKind, PaneSetting, PaneView3dSetting, RowLayout } from './bridge-api.ts';
import { DEFAULT_PANE_DISPLAY, isPaneDisplay, lowerPointBudget, mergePaneDisplay, readPaneDisplay, samePaneDisplay } from './pane-display.ts';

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

// bridge-api.ts の PANE_KINDS・ELEVATION_FACINGS・PANE_CROPS・PANE_SOURCES・PANE_NAVS・PANE_VIEW_LOCKS・DEFAULT_PANE_VIEW と cloud-display.ts の CLOUD_PROJECTIONS と同じ値(循環を避けて写しを持つ)。
const KINDS: readonly PaneKind[] = ['view3d', 'map'];
const FACINGS: readonly ElevationFacing[] = ['north', 'east', 'south', 'west'];
const CROPS: readonly PaneCrop[] = ['linked', 'own', 'off'];
const SOURCES: readonly PaneView3dSetting['source'][] = ['cloud', 'pano'];
const PROJECTIONS: readonly PaneView3dSetting['projection'][] = ['perspective', 'ortho'];
const NAVS: readonly PaneView3dSetting['nav'][] = ['firstPerson', 'orbit'];
const VIEW_LOCKS: readonly PaneView3dSetting['viewLock'][] = ['none', 'top', 'bottom', 'side', 'bird'];
/** 既定の 3D 表示(bridge-api.ts の DEFAULT_PANE_VIEW と同じ値。§58.16)。 */
const DEFAULT_VIEW: PaneView3dSetting = { source: 'cloud', projection: 'ortho', nav: 'orbit', dollhouse: false, viewLock: 'side', markers: true, display: DEFAULT_PANE_DISPLAY };
const VIEW_KEYS = ['source', 'projection', 'nav', 'dollhouse', 'viewLock', 'markers', 'display'] as const;
const among = <T>(list: readonly T[]) => (v: unknown): v is T => (list as readonly unknown[]).includes(v);
const isCrop = among(CROPS);
const isKind = among(KINDS);
const isFacing = among(FACINGS);
const isBool = (v: unknown): v is boolean => typeof v === 'boolean';
/** view の項目ごとの検査。 */
const VIEW_CHECK: { readonly [K in keyof PaneView3dSetting]: (v: unknown) => v is PaneView3dSetting[K] } = {
  source: among(SOURCES),
  projection: among(PROJECTIONS),
  nav: among(NAVS),
  dollhouse: isBool,
  viewLock: among(VIEW_LOCKS),
  markers: isBool,
  display: isPaneDisplay,
};
const sameView = (a: PaneView3dSetting, b: PaneView3dSetting): boolean => a === b || VIEW_KEYS.every((k) => (k === 'display' ? samePaneDisplay(a.display, b.display) : a[k] === b[k]));
const isRecord = (v: unknown): v is Record<string, unknown> => typeof v === 'object' && v !== null && !Array.isArray(v);
const finite = (v: unknown): v is number => typeof v === 'number' && Number.isFinite(v);
const clampRatio = (r: number): number => Math.min(CENTER_RATIO.max, Math.max(CENTER_RATIO.min, r));
const inRatio = (v: unknown): v is number => finite(v) && v >= CENTER_RATIO.min && v <= CENTER_RATIO.max;

const pane = (kind: PaneKind, facing: ElevationFacing, crop: PaneCrop = 'linked', view: PaneView3dSetting = DEFAULT_VIEW): PaneSetting => ({ kind, facing, crop, view: { ...view } });

/** 既定: 上下に分け 0.6。上は分けない(左 view3d・右 view3d 東)、下は分ける(左 map、右 view3d 北)。プライマリ以外の view3d は DEFAULT_PANE_VIEW(§58.16)。上の段の左の view は使わない。 */
export const DEFAULT_CENTER_LAYOUT: CenterLayout = {
  split: true,
  bottomVisible: true,
  ratio: DEFAULT_CENTER_RATIO,
  top: { split: false, ratio: DEFAULT_ROW_RATIO, left: pane('view3d', 'north'), right: pane('view3d', 'east') },
  bottom: { split: true, ratio: DEFAULT_ROW_RATIO, left: pane('map', 'north'), right: pane('view3d', 'north') },
};

/** 旧来の並び(上に 3D・下に地図だけ、比 0.66)。E2E の既定の種(詳細設計 §58.12)。 */
export const LEGACY_CENTER_LAYOUT: CenterLayout = {
  split: true,
  bottomVisible: true,
  ratio: 0.66,
  top: DEFAULT_CENTER_LAYOUT.top,
  bottom: { split: false, ratio: DEFAULT_ROW_RATIO, left: pane('map', 'north'), right: pane('view3d', 'north') },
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
  if (cur.kind === p.kind && cur.facing === p.facing && cur.crop === p.crop && sameView(cur.view, p.view)) return l;
  const row = ROW_OF[slot];
  return { ...l, [row]: { ...l[row], [SIDE_OF[slot]]: p } };
}

/** 上の段の左を view3d にし、PANE_SLOTS の順で 2 つ目以降の map を view3d(DEFAULT_PANE_VIEW)にする。プライマリ以外の view3d はそのまま(§58.16)。 */
export function fixCenterLayout(l: CenterLayout): CenterLayout {
  // 上下の分割は常にある(2026-11-06)。前の版の「上下の分割を解除」は下の段の非表示へ写す。
  let out = l.split ? l : { ...l, split: true, bottomVisible: false };
  let mapSeen = false;
  for (const slot of PANE_SLOTS) {
    const p = paneAt(out, slot);
    if (slot === 'top-left') {
      if (p.kind !== 'view3d') out = withPane(out, slot, pane('view3d', p.facing, p.crop));
      continue;
    }
    if (p.kind === 'map') {
      if (mapSeen) out = withPane(out, slot, pane('view3d', p.facing, p.crop));
      mapSeen = true;
    }
  }
  return out;
}

/** view の寛容な読み。欠けた・不正な項目は fb の値(§58.16)。 */
function readView(v: unknown, fb: PaneView3dSetting): PaneView3dSetting {
  const o = isRecord(v) ? v : {};
  const out = { ...fb } as Record<keyof PaneView3dSetting, unknown>;
  for (const k of VIEW_KEYS) if (k !== 'display' && VIEW_CHECK[k](o[k])) out[k] = o[k];
  // 表示設定は項目ごとに寛容に読む(前の版の view には無いので既定で埋まる。§58.16)
  out.display = readPaneDisplay(o['display'], fb.display ?? DEFAULT_PANE_DISPLAY);
  const view = out as unknown as PaneView3dSetting;
  return sameView(view, fb) ? fb : view;
}

function readPane(v: unknown, fb: PaneSetting): PaneSetting {
  const o = isRecord(v) ? v : {};
  // 前の版の立面(elevation)は既定の 3D 表示へ写す(向きとクロップの当て方は保つ。§58.16)
  const legacyElevation = o['kind'] === 'elevation';
  const kind = legacyElevation ? 'view3d' : isKind(o['kind']) ? o['kind'] : fb.kind;
  const facing = isFacing(o['facing']) ? o['facing'] : fb.facing;
  // crop が欠けた・知らない値なら fallback の値(既定は linked。§58.15)
  const crop = isCrop(o['crop']) ? o['crop'] : fb.crop;
  const view = legacyElevation ? DEFAULT_VIEW : readView(o['view'], fb.view ?? DEFAULT_VIEW);
  return kind === fb.kind && facing === fb.facing && crop === fb.crop && fb.view !== undefined && sameView(view, fb.view) ? fb : { kind, facing, crop, view: view === DEFAULT_VIEW ? { ...DEFAULT_VIEW } : view };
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
  return fixCenterLayout({ split: readSplit(v['split'], fallback.split), bottomVisible: readSplit(v['bottomVisible'], fallback.bottomVisible ?? true), ratio: readRatio(v['ratio'], fallback.ratio), top: readRow(v['top'], fallback.top), bottom: readRow(v['bottom'], fallback.bottom) });
}

const hasOnlyKeys = (o: Record<string, unknown>, keys: readonly string[]): boolean => Object.keys(o).length === keys.length && keys.every((k) => k in o);

function parseView(v: unknown): PaneView3dSetting | null {
  if (!isRecord(v) || !hasOnlyKeys(v, VIEW_KEYS)) return null;
  if (!VIEW_KEYS.every((k) => VIEW_CHECK[k](v[k]))) return null;
  return v as unknown as PaneView3dSetting;
}

function parsePane(v: unknown): PaneSetting | null {
  if (!isRecord(v) || !hasOnlyKeys(v, ['kind', 'facing', 'crop', 'view'])) return null;
  if (!isKind(v['kind']) || !isFacing(v['facing']) || !isCrop(v['crop'])) return null;
  const view = parseView(v['view']);
  if (view === null) return null;
  return { kind: v['kind'], facing: v['facing'], crop: v['crop'], view: { ...view } };
}

function parseRow(v: unknown): RowLayout | null {
  if (!isRecord(v) || !hasOnlyKeys(v, ['split', 'ratio', 'left', 'right'])) return null;
  if (typeof v['split'] !== 'boolean' || !inRatio(v['ratio'])) return null;
  const left = parsePane(v['left']);
  const right = parsePane(v['right']);
  if (left === null || right === null) return null;
  return { split: v['split'], ratio: v['ratio'], left, right };
}

/** 厳しい検証(settings:update の引数)。知らないキー・型の違い・view の欠けや不正(elevation も拒む)・比の範囲外・上の段の左が view3d でない・map が 2 つ以上なら null(§58.16)。 */
export function parseCenterLayout(v: unknown): CenterLayout | null {
  if (!isRecord(v) || !hasOnlyKeys(v, ['split', 'bottomVisible', 'ratio', 'top', 'bottom'])) return null;
  if (v['split'] !== true || typeof v['bottomVisible'] !== 'boolean' || !inRatio(v['ratio'])) return null;
  const top = parseRow(v['top']);
  const bottom = parseRow(v['bottom']);
  if (top === null || bottom === null) return null;
  const l: CenterLayout = { split: true, bottomVisible: v['bottomVisible'], ratio: v['ratio'], top, bottom };
  let maps = 0;
  for (const slot of PANE_SLOTS) {
    const kind = paneAt(l, slot).kind;
    if (slot === 'top-left' && kind !== 'view3d') return null;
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
      case 'bottom-left': return l.split && l.bottomVisible;
      case 'bottom-right': return l.split && l.bottomVisible && l.bottom.split;
    }
  });
}

/** プライマリビュー(上の段の左)か。 */
export const isPrimary = (slot: PaneSlot): boolean => slot === 'top-left';

/** その位置で選べる種類。 */
export function paneChoices(slot: PaneSlot): readonly PaneKind[] {
  return isPrimary(slot) ? ['view3d'] : ['map', 'view3d'];
}

/** 種類を替える。選べない種類(プライマリの位置を含む)なら l をそのまま返す。map を選ぶと他の位置の map を view3d(DEFAULT_PANE_VIEW)にする(向きとクロップは保つ)。map から view3d へ替えると view は DEFAULT_PANE_VIEW(§58.16)。 */
export function setPaneKind(l: CenterLayout, slot: PaneSlot, kind: PaneKind): CenterLayout {
  if (isPrimary(slot) || !paneChoices(slot).includes(kind)) return l;
  const cur = paneAt(l, slot);
  if (cur.kind === kind) return l;
  let out = withPane(l, slot, pane(kind, cur.facing, cur.crop, kind === 'view3d' ? DEFAULT_VIEW : cur.view));
  if (kind === 'map') {
    for (const other of PANE_SLOTS) {
      if (other === slot) continue;
      const p = paneAt(out, other);
      if (p.kind === 'map') out = withPane(out, other, pane('view3d', p.facing, p.crop));
    }
  }
  return out;
}

/** プライマリ以外のペインの 3D 表示の項目を替える(§58.16)。プライマリの位置・同じ値なら l をそのまま返す。不正な項目は無視する。 */
export function setPaneView(l: CenterLayout, slot: PaneSlot, patch: Partial<PaneView3dSetting>): CenterLayout {
  if (isPrimary(slot) || !isRecord(patch)) return l;
  const cur = paneAt(l, slot);
  const view = readView(patch, cur.view);
  return view === cur.view ? l : withPane(l, slot, { ...cur, view });
}

/** 向きを替える。 */
export function setPaneFacing(l: CenterLayout, slot: PaneSlot, facing: ElevationFacing): CenterLayout {
  const cur = paneAt(l, slot);
  return isFacing(facing) ? withPane(l, slot, { ...cur, facing }) : l;
}

/** プライマリ以外の 3D 表示のペインのクロップを替える(§58.15)。プライマリビューの位置は替えない(l をそのまま返す)。 */
export function setPaneCrop(l: CenterLayout, slot: PaneSlot, crop: PaneCrop): CenterLayout {
  if (isPrimary(slot) || !isCrop(crop)) return l;
  const cur = paneAt(l, slot);
  return withPane(l, slot, { ...cur, crop });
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

/**
 * GPU のメモリ不足の段下げ: 3D 表示の副ペイン(隠れている段のものも)の上限をそれぞれ 1 段下げ、表示クオリティをカスタムにする(詳細設計 §47.3。2026-11-07)。
 * どれも下げられなければ同じ参照。
 */
export function lowerPaneBudgets(l: CenterLayout): CenterLayout {
  let out = l;
  for (const slot of PANE_SLOTS) {
    if (isPrimary(slot)) continue;
    const pane = paneAt(out, slot);
    if (pane.kind !== 'view3d') continue;
    const lower = lowerPointBudget(pane.view.display.pointBudget);
    if (lower === null) continue;
    out = setPaneView(out, slot, { display: mergePaneDisplay(pane.view.display, { pointBudget: lower, cloudQuality: { preset: 'custom' } }) });
  }
  return out;
}

/** 出ているプライマリ以外の 3D 表示の位置(§58.16)。 */
export function view3dSlots(l: CenterLayout): readonly PaneSlot[] {
  return visibleSlots(l).filter((slot) => !isPrimary(slot) && paneAt(l, slot).kind === 'view3d');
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

/** 下の段を出すか(トップバーの入切。下の段のレイアウトはそのまま残す。§58.16)。 */
export function setBottomVisible(l: CenterLayout, visible: boolean): CenterLayout {
  return l.bottomVisible === visible ? l : { ...l, bottomVisible: visible };
}

/** そのペインに閉じるボタンを出すか: プライマリ以外で、左右に分けた段のペインだけ(§58.16。2026-11-06)。 */
export function closable(l: CenterLayout, slot: PaneSlot): boolean {
  return slot !== 'top-left' && l[ROW_OF[slot]].split;
}

/**
 * ペインの閉じるボタン(詳細設計 §58.16)。左右に分けた段だけ: 右 → その段の分割を解除(左が全幅)。下の段の左 → 右の設定を左へ移して分割を解除。
 * 上の段の左(プライマリ)と、分けていない段のペインは閉じない(同じ参照。下の段の非表示はトップバーの入切)。
 */
export function closePane(l: CenterLayout, slot: PaneSlot): CenterLayout {
  if (!closable(l, slot)) return l;
  switch (slot) {
    case 'top-left':
      return l;
    case 'top-right':
      return setRowSplit(l, 'top', false);
    case 'bottom-right':
      return setRowSplit(l, 'bottom', false);
    case 'bottom-left':
      return { ...l, bottom: { ...l.bottom, split: false, left: l.bottom.right } };
  }
}
