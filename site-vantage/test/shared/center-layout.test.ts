// shared/center-layout.ts(詳細設計 §58.3)。中央パネルの分割レイアウトの既定・読み・検証・操作・表示の大きさ。
import { describe, expect, it } from 'vitest';
import type { CenterLayout } from '../../src/shared/bridge-api.ts';
import {
  CENTER_RATIO,
  DEFAULT_CENTER_LAYOUT,
  DEFAULT_CENTER_RATIO,
  DEFAULT_ROW_RATIO,
  LAYOUT_SPLITTER_PX,
  LEGACY_CENTER_LAYOUT,
  MIN_PANE_PX,
  PANE_SLOTS,
  elevationSlots,
  fixCenterLayout,
  isPrimary,
  mapShown,
  paneAt,
  paneChoices,
  parseCenterLayout,
  ratioFromPx,
  readCenterLayout,
  resetRatio,
  setCenterSplit,
  setPaneCrop,
  setPaneFacing,
  setPaneKind,
  setRatio,
  setRowSplit,
  splitPx,
  visibleSlots,
} from '../../src/shared/center-layout.ts';

const D = DEFAULT_CENTER_LAYOUT;
const kinds = (l: CenterLayout) => visibleSlots(l).map((s) => [s, paneAt(l, s).kind, paneAt(l, s).facing]);

describe('UT-6500 DEFAULT_CENTER_LAYOUT と LEGACY_CENTER_LAYOUT の並びと比', () => {
  it('UT-6500 既定は top-left(view3d)・bottom-left(map)・bottom-right(elevation・north)、旧来は top-left・bottom-left だけ。比は 0.6 と 0.66', () => {
    expect(kinds(D)).toEqual([['top-left', 'view3d', 'north'], ['bottom-left', 'map', 'north'], ['bottom-right', 'elevation', 'north']]);
    expect(kinds(LEGACY_CENTER_LAYOUT)).toEqual([['top-left', 'view3d', 'north'], ['bottom-left', 'map', 'north']]);
    expect(D.ratio).toBe(0.6);
    expect(LEGACY_CENTER_LAYOUT.ratio).toBe(0.66);
    expect(D.top.right).toEqual({ kind: 'elevation', facing: 'east', crop: 'linked' });
    expect(LEGACY_CENTER_LAYOUT.top).toEqual(D.top);
    expect([CENTER_RATIO, DEFAULT_CENTER_RATIO, DEFAULT_ROW_RATIO, MIN_PANE_PX, LAYOUT_SPLITTER_PX]).toEqual([{ min: 0.1, max: 0.9 }, 0.6, 0.5, 120, 5]);
    expect(PANE_SLOTS).toEqual(['top-left', 'top-right', 'bottom-left', 'bottom-right']);
    expect(PANE_SLOTS.map(isPrimary)).toEqual([true, false, false, false]);
    // 上下を分けなければ上の段だけ、上を分ければ top-right も出る。
    expect(visibleSlots(setCenterSplit(D, false))).toEqual(['top-left']);
    expect(visibleSlots(setRowSplit(D, 'top', true))).toEqual(['top-left', 'top-right', 'bottom-left', 'bottom-right']);
  });
});

describe('UT-6501 readCenterLayout は壊れた項目だけを fallback の値で埋め、比を挟み、プライマリビューを view3d に直す', () => {
  it('UT-6501 undefined は fallback と等しい', () => {
    expect(readCenterLayout(undefined, D)).toEqual(D);
    expect(readCenterLayout(null, LEGACY_CENTER_LAYOUT)).toEqual(LEGACY_CENTER_LAYOUT);
    expect(readCenterLayout('x', D)).toEqual(D);
  });
  it('UT-6501 比 2・-1・文字列は 0.9・0.1・fallback の値', () => {
    expect(readCenterLayout({ ...D, ratio: 2 }, D).ratio).toBe(0.9);
    expect(readCenterLayout({ ...D, ratio: -1 }, D).ratio).toBe(0.1);
    expect(readCenterLayout({ ...D, ratio: 'a' }, D).ratio).toBe(0.6);
    expect(readCenterLayout({ ...D, top: { ...D.top, ratio: 5 } }, D).top.ratio).toBe(0.9);
    expect(readCenterLayout({ ...D, bottom: { ...D.bottom, ratio: Number.NaN } }, D).bottom.ratio).toBe(0.5);
    expect(readCenterLayout({ ...D, split: 'yes' }, D).split).toBe(true);
  });
  it('UT-6501 top.left の map は view3d、知らない種類・向きは fallback の値、2 つ目の map は elevation', () => {
    const l = readCenterLayout({ ...D, top: { ...D.top, left: { kind: 'map', facing: 'south' } } }, D);
    expect(l.top.left).toEqual({ kind: 'view3d', facing: 'south', crop: 'linked' });
    expect(l.bottom.left.kind).toBe('map');
    const u = readCenterLayout({ ...D, bottom: { ...D.bottom, right: { kind: 'bogus', facing: 'up' } } }, D);
    expect(u.bottom.right).toEqual(D.bottom.right);
    // top-right と bottom-left の 2 つの map は、PANE_SLOTS の順で後の bottom-left が elevation になる。
    const two = readCenterLayout({ ...D, top: { ...D.top, right: { kind: 'map', facing: 'west' } } }, D);
    expect(two.top.right).toEqual({ kind: 'map', facing: 'west', crop: 'linked' });
    expect(two.bottom.left).toEqual({ kind: 'elevation', facing: 'north', crop: 'linked' });
    // 他の位置の view3d は elevation。
    expect(fixCenterLayout({ ...D, bottom: { ...D.bottom, right: { kind: 'view3d', facing: 'east', crop: 'linked' } } }).bottom.right).toEqual({ kind: 'elevation', facing: 'east', crop: 'linked' });
    expect(fixCenterLayout(D)).toBe(D);
  });
});

describe('UT-6502 parseCenterLayout は正しい形だけを受ける', () => {
  it('UT-6502 既定は同じ値を返し、1 か所ずつ壊した 6 通りはどれも null', () => {
    expect(parseCenterLayout(D)).toEqual(D);
    expect(parseCenterLayout(LEGACY_CENTER_LAYOUT)).toEqual(LEGACY_CENTER_LAYOUT);
    const broken: unknown[] = [
      { ...D, extra: 1 },
      { ...D, ratio: 0.95 },
      { ...D, top: { ...D.top, left: { kind: 'map', facing: 'north' } } },
      { ...D, bottom: { ...D.bottom, right: { kind: 'view3d', facing: 'north' } } },
      { ...D, top: { ...D.top, right: { kind: 'map', facing: 'north' } } },
      { ...D, bottom: { ...D.bottom, split: 1 } },
    ];
    for (const b of broken) expect(parseCenterLayout(b), JSON.stringify(b)).toBeNull();
    for (const b of [null, [], 'x', { ...D, top: { ...D.top, left: { kind: 'view3d', facing: 'up' } } }, { ...D, top: { ...D.top, left: { kind: 'view3d' } } }]) expect(parseCenterLayout(b), JSON.stringify(b)).toBeNull();
  });
});

describe('UT-6503 setPaneKind は選べない種類を無視し、map を選ぶと他の位置の map を elevation にする', () => {
  it('UT-6503 bottom-right を map・top-left を map・bottom-left を view3d', () => {
    const l = setPaneKind(D, 'bottom-right', 'map');
    expect(l.bottom.right).toEqual({ kind: 'map', facing: 'north', crop: 'linked' });
    expect(l.bottom.left).toEqual({ kind: 'elevation', facing: 'north', crop: 'linked' });
    expect(setPaneKind(D, 'top-left', 'map')).toBe(D);
    expect(setPaneKind(D, 'bottom-left', 'view3d')).toBe(D);
    expect(setPaneKind(D, 'bottom-left', 'map')).toBe(D);
    expect(paneChoices('top-left')).toEqual(['view3d']);
    for (const s of ['top-right', 'bottom-left', 'bottom-right'] as const) expect(paneChoices(s)).toEqual(['map', 'elevation']);
  });
});

describe('UT-6504 setRowSplit・setCenterSplit・setPaneFacing・setRatio・resetRatio は該当の項目だけを替え、比を挟む', () => {
  it('UT-6504 分割の解除と設定', () => {
    const noBottom = setRowSplit(D, 'bottom', false);
    expect(visibleSlots(noBottom)).not.toContain('bottom-right');
    expect(mapShown(noBottom)).toBe(true);
    expect(elevationSlots(noBottom)).toEqual([]);
    expect(elevationSlots(D)).toEqual(['bottom-right']);
    const single = setCenterSplit(D, false);
    expect(mapShown(single)).toBe(false);
    expect(elevationSlots(single)).toEqual([]);
    expect(visibleSlots(setRowSplit(D, 'top', true))).toContain('top-right');
    expect(setRowSplit(D, 'bottom', true)).toBe(D);
    expect(setCenterSplit(D, true)).toBe(D);
  });
  it('UT-6504 向き・比', () => {
    const f = setPaneFacing(D, 'bottom-right', 'east');
    expect(f.bottom.right).toEqual({ kind: 'elevation', facing: 'east', crop: 'linked' });
    expect(f.bottom.left).toBe(D.bottom.left);
    expect(setPaneFacing(D, 'bottom-right', 'north')).toBe(D);
    expect(setRatio(D, 'center', 0.95).ratio).toBe(0.9);
    expect(setRatio(D, 'top', 0.01).top.ratio).toBe(0.1);
    expect(setRatio(D, 'bottom', 0.3).bottom.ratio).toBe(0.3);
    expect(setRatio(D, 'center', Number.NaN)).toBe(D);
    expect(resetRatio(setRatio(D, 'top', 0.2), 'top').top.ratio).toBe(0.5);
    expect(resetRatio(setRatio(D, 'center', 0.2), 'center').ratio).toBe(0.6);
    expect(resetRatio(D, 'center')).toBe(D);
  });
});

describe('UT-6505 splitPx と ratioFromPx', () => {
  it('UT-6505 (1005, 0.6)・(1005, 0.05)・(1005, 0.95)・(205, 0.6) は 600・120・880・100、ratioFromPx は 0.5・0.1', () => {
    expect(splitPx(1005, 0.6)).toBe(600);
    expect(splitPx(1005, 0.05)).toBe(120);
    expect(splitPx(1005, 0.95)).toBe(880);
    expect(splitPx(205, 0.6)).toBe(100);
    expect(splitPx(0, 0.6)).toBe(0);
    expect(ratioFromPx(500, 1005)).toBe(0.5);
    expect(ratioFromPx(10, 1005)).toBe(0.1);
    expect(ratioFromPx(990, 1005)).toBe(0.9);
    expect(ratioFromPx(10, 0)).toBe(0.1);
  });
});

describe('UT-6520 readCenterLayout・parseCenterLayout・setPaneCrop の crop(§58.15)', () => {
  it('UT-6520 読みは欠けた・知らない crop を fallback の値(既定 linked)、検証は null、setPaneCrop はプライマリビューを替えない', () => {
    expect(PANE_SLOTS.every((s) => paneAt(D, s).crop === 'linked')).toBe(true);
    expect(PANE_SLOTS.every((s) => paneAt(LEGACY_CENTER_LAYOUT, s).crop === 'linked')).toBe(true);
    const missing = readCenterLayout({ ...D, bottom: { ...D.bottom, right: { kind: 'elevation', facing: 'west' } } }, D);
    expect(missing.bottom.right).toEqual({ kind: 'elevation', facing: 'west', crop: 'linked' });
    const unknown = readCenterLayout({ ...D, bottom: { ...D.bottom, right: { kind: 'elevation', facing: 'north', crop: 'other' } } }, D);
    expect(unknown.bottom.right).toBe(D.bottom.right);
    const own = readCenterLayout({ ...D, top: { ...D.top, right: { kind: 'elevation', facing: 'east', crop: 'own' } } }, D);
    expect(own.top.right.crop).toBe('own');
    // fallback の crop が使われる
    const fb = setPaneCrop(D, 'bottom-right', 'off');
    expect(readCenterLayout({ ...D, bottom: { ...D.bottom, right: { kind: 'elevation', facing: 'north' } } }, fb).bottom.right.crop).toBe('off');
    expect(parseCenterLayout({ ...D, bottom: { ...D.bottom, right: { kind: 'elevation', facing: 'north' } } })).toBeNull();
    expect(parseCenterLayout({ ...D, bottom: { ...D.bottom, right: { kind: 'elevation', facing: 'north', crop: 'other' } } })).toBeNull();
    const ownL = setPaneCrop(D, 'bottom-right', 'own');
    expect(parseCenterLayout(ownL)).toEqual(ownL);
    expect(ownL.bottom.right).toEqual({ kind: 'elevation', facing: 'north', crop: 'own' });
    expect(ownL.bottom.left).toBe(D.bottom.left);
    expect(ownL.top).toBe(D.top);
    expect(setPaneCrop(D, 'top-left', 'off')).toBe(D);
    expect(setPaneCrop(D, 'bottom-right', 'linked')).toBe(D);
    // 種類・向きを替えても crop は保つ
    expect(setPaneFacing(ownL, 'bottom-right', 'east').bottom.right.crop).toBe('own');
    expect(setPaneKind(ownL, 'bottom-right', 'map').bottom.right.crop).toBe('own');
  });
});
