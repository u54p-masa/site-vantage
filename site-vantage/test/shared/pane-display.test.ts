// ペインごとの表示設定(詳細設計 §58.16・§47.6。単体試験仕様 test-unit/center-layout.yml)。
import { describe, expect, it } from 'vitest';
import { DEFAULT_PANE_DISPLAY, isPaneDisplay, mergePaneDisplay, paneDisplayOf, readPaneDisplay, samePaneDisplay } from '../../src/shared/pane-display.ts';
import { DEFAULT_SETTINGS } from '../../src/shared/bridge-api.ts';
import { parseCenterLayout, readCenterLayout, DEFAULT_CENTER_LAYOUT, paneAt } from '../../src/shared/center-layout.ts';

describe('UT-6542 ペインごとの表示設定の読み(readPaneDisplay)は欠けた・不正な項目を既定で埋め、厳しい検証(isPaneDisplay)は 9 項目がそろって正しいときだけ真', () => {
  it('a 読み: 欠け・不正・cloudQuality の一部', () => {
    expect(readPaneDisplay(undefined)).toBe(DEFAULT_PANE_DISPLAY);
    expect(readPaneDisplay({ pointSize: 4, edl: 'yes', background: '#FFFFFF', cloudQuality: { maxDepth: 5 } })).toEqual({ ...DEFAULT_PANE_DISPLAY, pointSize: 4, cloudQuality: { ...DEFAULT_PANE_DISPLAY.cloudQuality, maxDepth: 5 } });
    const fb = { ...DEFAULT_PANE_DISPLAY, pointSize: 3 };
    expect(readPaneDisplay({ pointSize: 9 }, fb)).toBe(fb);
  });
  it('b 検証: そろっていれば真、欠け・余分・不正は偽', () => {
    expect(isPaneDisplay(DEFAULT_PANE_DISPLAY)).toBe(true);
    expect(isPaneDisplay({ ...DEFAULT_PANE_DISPLAY, extra: 1 })).toBe(false);
    const { edl: _edl, ...missing } = DEFAULT_PANE_DISPLAY;
    expect(isPaneDisplay(missing)).toBe(false);
    expect(isPaneDisplay({ ...DEFAULT_PANE_DISPLAY, cloudQuality: { ...DEFAULT_PANE_DISPLAY.cloudQuality, range: -1 } })).toBe(false);
    expect(isPaneDisplay({ ...DEFAULT_PANE_DISPLAY, pointSizeMode: 'big' })).toBe(false);
    // ロケーションマーカーの遮蔽はペインごと(9 項目め。既定 false、真偽値だけ)。
    expect(DEFAULT_PANE_DISPLAY.markerOcclusion).toBe(false);
    expect(isPaneDisplay({ ...DEFAULT_PANE_DISPLAY, markerOcclusion: true })).toBe(true);
    expect(isPaneDisplay({ ...DEFAULT_PANE_DISPLAY, markerOcclusion: 'yes' })).toBe(false);
    expect(readPaneDisplay({ markerOcclusion: true })).toEqual({ ...DEFAULT_PANE_DISPLAY, markerOcclusion: true });
    expect(readPaneDisplay({ markerOcclusion: 1 })).toBe(DEFAULT_PANE_DISPLAY);
  });
  it('c 変更の重ね(mergePaneDisplay)と AppSettings からの取り出し(paneDisplayOf)', () => {
    expect(mergePaneDisplay(DEFAULT_PANE_DISPLAY, {})).toBe(DEFAULT_PANE_DISPLAY);
    expect(mergePaneDisplay(DEFAULT_PANE_DISPLAY, { pointSize: DEFAULT_PANE_DISPLAY.pointSize })).toBe(DEFAULT_PANE_DISPLAY);
    const next = mergePaneDisplay(DEFAULT_PANE_DISPLAY, { edl: true, cloudQuality: { preset: 'custom', range: 20 } });
    expect(next).toEqual({ ...DEFAULT_PANE_DISPLAY, edl: true, cloudQuality: { ...DEFAULT_PANE_DISPLAY.cloudQuality, preset: 'custom', range: 20 } });
    expect(samePaneDisplay(next, DEFAULT_PANE_DISPLAY)).toBe(false);
    expect(paneDisplayOf(DEFAULT_SETTINGS)).toEqual(DEFAULT_PANE_DISPLAY);
    expect(paneDisplayOf({ ...DEFAULT_SETTINGS, pointSize: 5, background: '#ffffff' })).toEqual({ ...DEFAULT_PANE_DISPLAY, pointSize: 5, background: '#ffffff' });
    expect(paneDisplayOf({ ...DEFAULT_SETTINGS, markerOcclusion: true }).markerOcclusion).toBe(true);
  });
  it('d レイアウトの読み: 前の版の view(display 無し)は既定で埋まり、parseCenterLayout は display の欠けを拒む', () => {
    const saved = JSON.parse(JSON.stringify(DEFAULT_CENTER_LAYOUT)) as { top: { right: { view: Record<string, unknown> } } };
    delete saved.top.right.view['display'];
    const read = readCenterLayout(saved, DEFAULT_CENTER_LAYOUT);
    expect(paneAt(read, 'top-right').view.display).toEqual(DEFAULT_PANE_DISPLAY);
    expect(parseCenterLayout(saved)).toBeNull();
    expect(parseCenterLayout(JSON.parse(JSON.stringify(DEFAULT_CENTER_LAYOUT)))).not.toBeNull();
    const changed = JSON.parse(JSON.stringify(DEFAULT_CENTER_LAYOUT)) as { top: { right: { view: { display: { pointSize: number } } } } };
    changed.top.right.view.display.pointSize = 5;
    expect(paneAt(parseCenterLayout(changed)!, 'top-right').view.display.pointSize).toBe(5);
  });
});
