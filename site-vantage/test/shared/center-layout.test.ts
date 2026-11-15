// shared/center-layout.ts(詳細設計 §58.3)。中央パネルの分割レイアウトの既定・読み・検証・操作・表示の大きさ。
import { describe, expect, it } from 'vitest';
import { type CenterLayout, DEFAULT_PANE_DISPLAY, DEFAULT_PANE_VIEW, PANE_VIEW_LOCKS } from '../../src/shared/bridge-api.ts';
import {
  CENTER_RATIO,
  DEFAULT_CENTER_LAYOUT,
  lowerPaneBudgets,
  DEFAULT_CENTER_RATIO,
  DEFAULT_ROW_RATIO,
  LAYOUT_SPLITTER_PX,
  LEGACY_CENTER_LAYOUT,
  MIN_PANE_PX,
  PANE_SLOTS,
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
  setPaneView,
  setRatio,
  setRowSplit,
  splitPx,
  view3dSlots,
  visibleSlots,
  closePane,
  closable,
  setBottomVisible,
} from '../../src/shared/center-layout.ts';
import { lowerPointBudget } from '../../src/shared/pane-display.ts';

const D = DEFAULT_CENTER_LAYOUT;
const V = DEFAULT_PANE_VIEW;
const kinds = (l: CenterLayout) => visibleSlots(l).map((s) => [s, paneAt(l, s).kind, paneAt(l, s).facing]);

describe('UT-6500 DEFAULT_CENTER_LAYOUT と LEGACY_CENTER_LAYOUT の並びと比', () => {
  it('UT-6500 既定は top-left(view3d)・bottom-left(map)・bottom-right(view3d・north)、旧来は top-left・bottom-left だけ。比は 0.6 と 0.66', () => {
    expect(kinds(D)).toEqual([['top-left', 'view3d', 'north'], ['bottom-left', 'map', 'north'], ['bottom-right', 'view3d', 'north']]);
    expect(kinds(LEGACY_CENTER_LAYOUT)).toEqual([['top-left', 'view3d', 'north'], ['bottom-left', 'map', 'north']]);
    expect(D.ratio).toBe(0.6);
    expect(LEGACY_CENTER_LAYOUT.ratio).toBe(0.66);
    expect(D.top.right).toEqual({ kind: 'view3d', facing: 'east', crop: 'linked', view: V });
    expect(PANE_SLOTS.every((s) => JSON.stringify(paneAt(D, s).view) === JSON.stringify(V))).toBe(true);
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
  it('UT-6501 top.left の map は view3d、知らない種類・向きは fallback の値、2 つ目の map は view3d', () => {
    const l = readCenterLayout({ ...D, top: { ...D.top, left: { kind: 'map', facing: 'south' } } }, D);
    expect(l.top.left).toEqual({ kind: 'view3d', facing: 'south', crop: 'linked', view: V });
    expect(l.bottom.left.kind).toBe('map');
    const u = readCenterLayout({ ...D, bottom: { ...D.bottom, right: { kind: 'bogus', facing: 'up' } } }, D);
    expect(u.bottom.right).toEqual(D.bottom.right);
    // top-right と bottom-left の 2 つの map は、PANE_SLOTS の順で後の bottom-left が view3d(DEFAULT_PANE_VIEW)になる。
    const two = readCenterLayout({ ...D, top: { ...D.top, right: { kind: 'map', facing: 'west' } } }, D);
    expect(two.top.right).toEqual({ kind: 'map', facing: 'west', crop: 'linked', view: V });
    expect(two.bottom.left).toEqual({ kind: 'view3d', facing: 'north', crop: 'linked', view: V });
    // 他の位置の view3d はそのまま(§58.16)。
    const other = { ...D, bottom: { ...D.bottom, left: { kind: 'view3d', facing: 'east', crop: 'linked', view: V } } } as const;
    expect(fixCenterLayout(other)).toBe(other);
    expect(fixCenterLayout(D)).toBe(D);
  });
});

describe('UT-6502 parseCenterLayout は正しい形だけを受ける', () => {
  it('UT-6502 既定は同じ値を返し、1 か所ずつ壊した 6 通り(view の欠けを含む)はどれも null', () => {
    expect(parseCenterLayout(D)).toEqual(D);
    expect(parseCenterLayout(LEGACY_CENTER_LAYOUT)).toEqual(LEGACY_CENTER_LAYOUT);
    const broken: unknown[] = [
      { ...D, extra: 1 },
      { ...D, ratio: 0.95 },
      { ...D, top: { ...D.top, left: { kind: 'map', facing: 'north', crop: 'linked', view: V } } },
      { ...D, bottom: { ...D.bottom, right: { kind: 'view3d', facing: 'north', crop: 'linked' } } },
      { ...D, top: { ...D.top, right: { kind: 'map', facing: 'north', crop: 'linked', view: V } } },
      { ...D, bottom: { ...D.bottom, split: 1 } },
    ];
    for (const b of broken) expect(parseCenterLayout(b), JSON.stringify(b)).toBeNull();
    for (const b of [null, [], 'x', { ...D, top: { ...D.top, left: { kind: 'view3d', facing: 'up' } } }, { ...D, top: { ...D.top, left: { kind: 'view3d' } } }]) expect(parseCenterLayout(b), JSON.stringify(b)).toBeNull();
  });
});

describe('UT-6503 setPaneKind は選べない種類を無視し、map を選ぶと他の位置の map を view3d にする', () => {
  it('UT-6503 bottom-right を map・top-left を map・bottom-left を view3d', () => {
    const l = setPaneKind(D, 'bottom-right', 'map');
    expect(l.bottom.right).toEqual({ kind: 'map', facing: 'north', crop: 'linked', view: V });
    expect(l.bottom.left).toEqual({ kind: 'view3d', facing: 'north', crop: 'linked', view: V });
    expect(setPaneKind(D, 'top-left', 'map')).toBe(D);
    expect(setPaneKind(D, 'top-left', 'view3d')).toBe(D);
    expect(setPaneKind(D, 'bottom-right', 'view3d')).toBe(D);
    expect(setPaneKind(D, 'bottom-left', 'map')).toBe(D);
    expect(setPaneKind(D, 'bottom-left', 'view3d').bottom.left).toEqual({ kind: 'view3d', facing: 'north', crop: 'linked', view: V });
    expect(paneChoices('top-left')).toEqual(['view3d']);
    for (const s of ['top-right', 'bottom-left', 'bottom-right'] as const) expect(paneChoices(s)).toEqual(['map', 'view3d']);
  });
});

describe('UT-6504 setRowSplit・setCenterSplit・setPaneFacing・setRatio・resetRatio は該当の項目だけを替え、比を挟む', () => {
  it('UT-6504 分割の解除と設定', () => {
    const noBottom = setRowSplit(D, 'bottom', false);
    expect(visibleSlots(noBottom)).not.toContain('bottom-right');
    expect(mapShown(noBottom)).toBe(true);
    expect(view3dSlots(noBottom)).toEqual([]);
    expect(view3dSlots(D)).toEqual(['bottom-right']);
    const single = setCenterSplit(D, false);
    expect(mapShown(single)).toBe(false);
    expect(view3dSlots(single)).toEqual([]);
    expect(visibleSlots(setRowSplit(D, 'top', true))).toContain('top-right');
    expect(setRowSplit(D, 'bottom', true)).toBe(D);
    expect(setCenterSplit(D, true)).toBe(D);
  });
  it('UT-6504 向き・比', () => {
    const f = setPaneFacing(D, 'bottom-right', 'east');
    expect(f.bottom.right).toEqual({ kind: 'view3d', facing: 'east', crop: 'linked', view: V });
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
    const missing = readCenterLayout({ ...D, bottom: { ...D.bottom, right: { kind: 'view3d', facing: 'west' } } }, D);
    expect(missing.bottom.right).toEqual({ kind: 'view3d', facing: 'west', crop: 'linked', view: V });
    const unknown = readCenterLayout({ ...D, bottom: { ...D.bottom, right: { kind: 'view3d', facing: 'north', crop: 'other' } } }, D);
    expect(unknown.bottom.right).toBe(D.bottom.right);
    const own = readCenterLayout({ ...D, top: { ...D.top, right: { kind: 'view3d', facing: 'east', crop: 'own' } } }, D);
    expect(own.top.right.crop).toBe('own');
    // fallback の crop が使われる
    const fb = setPaneCrop(D, 'bottom-right', 'off');
    expect(readCenterLayout({ ...D, bottom: { ...D.bottom, right: { kind: 'view3d', facing: 'north' } } }, fb).bottom.right.crop).toBe('off');
    expect(parseCenterLayout({ ...D, bottom: { ...D.bottom, right: { kind: 'view3d', facing: 'north', view: V } } })).toBeNull();
    expect(parseCenterLayout({ ...D, bottom: { ...D.bottom, right: { kind: 'view3d', facing: 'north', crop: 'other', view: V } } })).toBeNull();
    const ownL = setPaneCrop(D, 'bottom-right', 'own');
    expect(parseCenterLayout(ownL)).toEqual(ownL);
    expect(ownL.bottom.right).toEqual({ kind: 'view3d', facing: 'north', crop: 'own', view: V });
    expect(ownL.bottom.left).toBe(D.bottom.left);
    expect(ownL.top).toBe(D.top);
    expect(setPaneCrop(D, 'top-left', 'off')).toBe(D);
    expect(setPaneCrop(D, 'bottom-right', 'linked')).toBe(D);
    // 種類・向きを替えても crop は保つ
    expect(setPaneFacing(ownL, 'bottom-right', 'east').bottom.right.crop).toBe('own');
    expect(setPaneKind(ownL, 'bottom-right', 'map').bottom.right.crop).toBe('own');
  });
});

describe('UT-6529 readCenterLayout は前の版の elevation を既定の 3D 表示へ写し、view の欠けた・不正な項目を既定にする(§58.16)', () => {
  it('UT-6529 elevation・east・own は view3d・DEFAULT_PANE_VIEW・east・own、不正な projection は ortho', () => {
    expect(V).toEqual({ source: 'cloud', projection: 'ortho', nav: 'orbit', dollhouse: false, viewLock: 'side', markers: true, display: DEFAULT_PANE_DISPLAY });
    const old = readCenterLayout({ ...D, bottom: { ...D.bottom, right: { kind: 'elevation', facing: 'east', crop: 'own', view: { ...V, source: 'pano' } } } }, D);
    expect(old.bottom.right).toEqual({ kind: 'view3d', facing: 'east', crop: 'own', view: V });
    // view を持たない前の版の並び(top-right も elevation)
    const prev = readCenterLayout({ split: true, ratio: 0.6, top: { split: true, ratio: 0.5, left: { kind: 'view3d', facing: 'north', crop: 'linked' }, right: { kind: 'elevation', facing: 'west', crop: 'off' } }, bottom: { split: true, ratio: 0.5, left: { kind: 'map', facing: 'north', crop: 'linked' }, right: { kind: 'elevation', facing: 'north', crop: 'linked' } } }, D);
    expect(prev.top.right).toEqual({ kind: 'view3d', facing: 'west', crop: 'off', view: V });
    expect(prev.bottom.right).toEqual({ kind: 'view3d', facing: 'north', crop: 'linked', view: V });
    expect(parseCenterLayout(prev)).toEqual(prev);
    // 不正な項目だけを fallback の値に、正しい項目は保つ
    const bad = readCenterLayout({ ...D, bottom: { ...D.bottom, right: { ...D.bottom.right, view: { ...V, projection: 'other', nav: 'firstPerson', markers: 'yes' } } } }, D);
    expect(bad.bottom.right.view).toEqual({ ...V, nav: 'firstPerson' });
    // fallback の view が使われる
    const fb = setPaneView(D, 'bottom-right', { source: 'pano', dollhouse: true });
    expect(readCenterLayout({ ...D, bottom: { ...D.bottom, right: { kind: 'view3d', facing: 'north', crop: 'linked', view: { source: 'x' } } } }, fb).bottom.right.view).toEqual({ ...V, source: 'pano', dollhouse: true });
    expect(readCenterLayout({ ...D, bottom: { ...D.bottom, right: { kind: 'view3d', facing: 'north', crop: 'linked', view: 'x' } } }, D).bottom.right).toBe(D.bottom.right);
  });
});

describe('UT-6530 parseCenterLayout は view を厳しく確かめ elevation を拒む。setPaneKind で map を選ぶと前の map が DEFAULT_PANE_VIEW の view3d になる(§58.16)', () => {
  it('UT-6530 既定は受け、elevation・view の欠け・view の不正・view の知らないキーは null', () => {
    expect(parseCenterLayout(D)).toEqual(D);
    const r = D.bottom.right;
    const broken: unknown[] = [
      { ...D, bottom: { ...D.bottom, right: { ...r, kind: 'elevation' } } },
      { ...D, bottom: { ...D.bottom, right: { kind: r.kind, facing: r.facing, crop: r.crop } } },
      { ...D, bottom: { ...D.bottom, right: { ...r, view: { ...V, projection: 'other' } } } },
      { ...D, bottom: { ...D.bottom, right: { ...r, view: { ...V, extra: 1 } } } },
      { ...D, bottom: { ...D.bottom, right: { ...r, view: { source: 'cloud' } } } },
      { ...D, bottom: { ...D.bottom, right: { ...r, view: { ...V, dollhouse: 1 } } } },
    ];
    for (const b of broken) expect(parseCenterLayout(b), JSON.stringify(b)).toBeNull();
    // プライマリ以外の view3d は受ける
    const many = setPaneKind(setRowSplit(D, 'top', true), 'bottom-left', 'view3d');
    expect(parseCenterLayout(many)).toEqual(many);
  });
  it('UT-6530 bottom-right を map にすると bottom-left が DEFAULT_PANE_VIEW の view3d(向きとクロップは保つ)', () => {
    const pre = setPaneCrop(setPaneFacing(D, 'bottom-left', 'south'), 'bottom-left', 'own');
    const l = setPaneKind(setPaneView(pre, 'bottom-right', { source: 'pano' }), 'bottom-right', 'map');
    expect(l.bottom.right.kind).toBe('map');
    expect(l.bottom.left).toEqual({ kind: 'view3d', facing: 'south', crop: 'own', view: V });
    // view3d へ戻すと view は DEFAULT_PANE_VIEW
    expect(setPaneKind(l, 'bottom-right', 'view3d').bottom.right.view).toEqual(V);
    // fixCenterLayout の 2 つ目以降の map も同じ
    const two = { ...D, top: { ...D.top, right: { ...D.top.right, kind: 'map' } } } as const;
    expect(fixCenterLayout(two).bottom.left).toEqual({ kind: 'view3d', facing: 'north', crop: 'linked', view: V });
  });
});

describe('UT-6531 setPaneView はプライマリ以外のペインの view の項目だけを替え、プライマリと同じ値では同じ参照を返す(§58.16)', () => {
  it('UT-6531 bottom-right の source だけが pano、top-left と同じ値は同じ参照、view3dSlots は既定で [bottom-right]', () => {
    const l = setPaneView(D, 'bottom-right', { source: 'pano' });
    expect(l.bottom.right).toEqual({ kind: 'view3d', facing: 'north', crop: 'linked', view: { ...V, source: 'pano' } });
    expect(l.bottom.left).toBe(D.bottom.left);
    expect(l.top).toBe(D.top);
    expect(parseCenterLayout(l)).toEqual(l);
    expect(setPaneView(D, 'top-left', { projection: 'perspective' })).toBe(D);
    expect(setPaneView(D, 'bottom-right', { ...V })).toBe(D);
    expect(setPaneView(l, 'bottom-right', { source: 'pano' })).toBe(l);
    // 不正な値は無視する
    expect(setPaneView(D, 'bottom-right', { viewLock: 'diagonal' } as never)).toBe(D);
    // 向き・クロップを替えても view は保つ
    expect(setPaneFacing(l, 'bottom-right', 'west').bottom.right.view.source).toBe('pano');
    expect(setPaneCrop(l, 'bottom-right', 'off').bottom.right.view.source).toBe('pano');
    expect(view3dSlots(D)).toEqual(['bottom-right']);
    expect(view3dSlots(setRowSplit(D, 'top', true))).toEqual(['top-right', 'bottom-right']);
    expect(view3dSlots(setPaneKind(D, 'bottom-right', 'map'))).toEqual(['bottom-left']);
  });
});

describe('UT-6539 closePane は段の右で段の分割を、下の段の左で右を左へ移して、分けていない下のペインで上下の分割を解除する', () => {
  it('4 つの場合', () => {
    const r = closePane(DEFAULT_CENTER_LAYOUT, 'bottom-right');
    expect(r.bottom.split).toBe(false);
    expect(r.bottom.left.kind).toBe('map');
    const l = closePane(DEFAULT_CENTER_LAYOUT, 'bottom-left');
    expect(l.bottom.split).toBe(false);
    expect(l.bottom.left).toEqual(DEFAULT_CENTER_LAYOUT.bottom.right);
    expect(closePane(LEGACY_CENTER_LAYOUT, 'bottom-left')).toBe(LEGACY_CENTER_LAYOUT);
    expect(closePane(DEFAULT_CENTER_LAYOUT, 'top-left')).toBe(DEFAULT_CENTER_LAYOUT);
  });
});

describe('UT-6540 下の段の非表示: 前の版の上下の分割の解除は bottomVisible 偽へ写し、setBottomVisible は下の段のレイアウトを残し、閉じるボタンは左右に分けた段のペインだけ', () => {
  it('読み・入切・閉じる', () => {
    const old = readCenterLayout({ ...DEFAULT_CENTER_LAYOUT, split: false, bottomVisible: undefined }, DEFAULT_CENTER_LAYOUT);
    expect(old.split).toBe(true);
    expect(old.bottomVisible).toBe(false);
    const hidden = setBottomVisible(DEFAULT_CENTER_LAYOUT, false);
    expect(visibleSlots(hidden)).toEqual(['top-left']);
    expect(hidden.bottom).toBe(DEFAULT_CENTER_LAYOUT.bottom);
    expect(visibleSlots(setBottomVisible(hidden, true))).toEqual(['top-left', 'bottom-left', 'bottom-right']);
    expect(setBottomVisible(DEFAULT_CENTER_LAYOUT, true)).toBe(DEFAULT_CENTER_LAYOUT);
    expect(['top-left', 'top-right', 'bottom-left', 'bottom-right'].map((s) => closable(DEFAULT_CENTER_LAYOUT, s as never))).toEqual([false, false, true, true]);
    expect(closable(LEGACY_CENTER_LAYOUT, 'bottom-left')).toBe(false);
    expect(parseCenterLayout({ ...DEFAULT_CENTER_LAYOUT, split: false })).toBeNull();
  });
});

describe('UT-6547 lowerPaneBudgets は 3D 表示の副ペインの上限をそれぞれ 1 段下げて表示クオリティをカスタムにし、下げられる副ペインが無ければ同じ参照(GPU のメモリ不足の段下げ)', () => {
  it('段下げ', () => {
    expect(lowerPointBudget(8_000_000)).toBe(4_000_000);
    expect(lowerPointBudget(100_000_000)).toBe(60_000_000);
    expect(lowerPointBudget(2_000_000)).toBeNull();
    // 既定(top-right・bottom-right が 3D 表示で 800 万、bottom-left は地図): 2 つが 400 万のカスタムになり、プライマリと地図は変わらない。
    const lowered = lowerPaneBudgets(DEFAULT_CENTER_LAYOUT);
    expect(lowered).not.toBe(DEFAULT_CENTER_LAYOUT);
    for (const slot of ['top-right', 'bottom-right'] as const) {
      const pane = paneAt(lowered, slot);
      expect(pane.kind).toBe('view3d');
      expect(pane.kind === 'view3d' && pane.view.display.pointBudget).toBe(4_000_000);
      expect(pane.kind === 'view3d' && pane.view.display.cloudQuality.preset).toBe('custom');
    }
    expect(paneAt(lowered, 'bottom-left')).toBe(paneAt(DEFAULT_CENTER_LAYOUT, 'bottom-left'));
    expect(paneAt(lowered, 'top-left')).toBe(paneAt(DEFAULT_CENTER_LAYOUT, 'top-left'));
    // 片方が最小(200 万)なら、もう片方だけ下がる。両方とも最小なら同じ参照。
    const oneMin = setPaneView(DEFAULT_CENTER_LAYOUT, 'top-right', { display: { ...DEFAULT_PANE_DISPLAY, pointBudget: 2_000_000 } });
    const again = lowerPaneBudgets(oneMin);
    expect(paneAt(again, 'top-right').kind === 'view3d' && paneAt(again, 'top-right').view.display.pointBudget).toBe(2_000_000);
    expect(paneAt(again, 'bottom-right').kind === 'view3d' && paneAt(again, 'bottom-right').view.display.pointBudget).toBe(4_000_000);
    const bothMin = setPaneView(oneMin, 'bottom-right', { display: { ...DEFAULT_PANE_DISPLAY, pointBudget: 2_000_000 } });
    expect(lowerPaneBudgets(bothMin)).toBe(bothMin);
  });
});

describe('UT-8621 副ペインの設定の固定の値に bird があり、center の読み直しと検証が bird を受け、知らない値は読みで既定 side・検証で拒む', () => {
  it('a〜c', () => {
    expect(PANE_VIEW_LOCKS).toEqual(['none', 'top', 'bottom', 'side', 'bird']);
    const withLock = (viewLock: unknown): unknown => ({ ...D, bottom: { ...D.bottom, right: { ...D.bottom.right, view: { ...D.bottom.right.view, viewLock } } } });
    expect(['bird', 'Bird', 'free'].map((v) => readCenterLayout(withLock(v), D).bottom.right.view.viewLock)).toEqual(['bird', 'side', 'side']);
    const read = readCenterLayout(withLock('free'), D).bottom.right.view;
    expect({ ...read, viewLock: D.bottom.right.view.viewLock }).toEqual(D.bottom.right.view);
    expect(parseCenterLayout(withLock('bird'))?.bottom.right.view.viewLock).toBe('bird');
    expect(parseCenterLayout(withLock('Bird'))).toBeNull();
    expect(parseCenterLayout(withLock('free'))).toBeNull();
  });
});
