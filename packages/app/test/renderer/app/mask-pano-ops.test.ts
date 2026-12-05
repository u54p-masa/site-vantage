// パノラマの 2D マスクの操作パネルの中身(詳細設計 §73.22。単体試験仕様 test-unit/mask-7.yml の UT-9677〜UT-9682)。
// 部品のテンプレートは起こさず、出す条件・押下の口は本物の MaskPanoSession と作り物の MaskService・I18nService で見て、見た目の値は原文で見る(hide-volume-sources.test.ts と同じ流儀)。
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { Injector, runInInjectionContext, signal } from '@angular/core';
import { describe, expect, it, vi } from 'vitest';
import { HIDE_OPS_PANEL_CSS, HIDE_MODE_ICONS, HIDE_MODE_LABEL_KEYS, HIDE_MODE_SHORTCUTS } from '../../../src/renderer/app/hide-volume-ops-panel.ts';
import {
  MASK_PANO_NOTICE_KEYS,
  MASK_PANO_SAVE_BLOCK_KEYS,
  MASK_PANO_UNUSABLE_MODES,
  MaskPanoOps,
  maskPanoGuideKey,
  maskPanoModeReasonKey,
} from '../../../src/renderer/app/mask-pano-ops.ts';
import { I18nService } from '../../../src/renderer/services/i18n.service.ts';
import { MaskService } from '../../../src/renderer/services/mask.service.ts';
import { MaskPanoSession, type MaskPanoStart } from '../../../src/renderer/services/mask-pano-session.ts';
import type { Mask2dShape } from '../../../src/shared/be-core.ts';

const read = (p: string): string => readFileSync(join(process.cwd(), 'src', 'renderer', p), 'utf8');
const SRC = read('app/mask-pano-ops.ts');
const TPL = /template: `([\s\S]*?)`,\n  styles:/.exec(SRC)![1]!;
const ja = JSON.parse(read('i18n/ja.json')) as { mask: { pano: Record<string, unknown> } };
const en = JSON.parse(read('i18n/en.json')) as { mask: { pano: Record<string, unknown> } };

const RECT: Mask2dShape = { type: 'rect', latMin: -10, latMax: 10, lonMin: 0, lonMax: 20 };
const POLY: Mask2dShape = { type: 'polygon', points: [[0, 30], [0, 40], [10, 35], [10, 30]] };
const PANORAMA = { method: 'gaussian' as const };

interface PanelView {
  shortcuts(): readonly { id: string; icon: string; labelKey: string; disabled: boolean; tip: string | null }[];
  modeReason(mode: string): string | null;
  pickMode(mode: string): void;
  convertShown(): boolean;
  deleteShown(): boolean;
  deleteReason(): string | null;
  deletePoint(): void;
  convert(): void;
  saveReason(): string | null;
  save(): void;
  goBack(): void;
  guideKey(): string;
  noticeText(): string | null;
  methods: readonly string[];
  nameError(): string | null;
}

function make(start: Partial<MaskPanoStart> = {}, current: number | null = 7) {
  const cur = signal<number | null>(current);
  const open = vi.fn();
  const save = vi.fn(async () => true);
  const full: MaskPanoStart = { kind: 'create', id: null, tool: 'rect', name: 'パノラマのマスク 1', shape: null, panorama: PANORAMA, imageId: null, ...start };
  const session = new MaskPanoSession(
    full,
    { title: signal('題'), body: null, currentImageId: () => cur(), open, save, end: () => undefined },
    (c, p) => ({ ...c, ...p }) as typeof c,
  );
  const holder = signal<MaskPanoSession | null>(session);
  const injector = Injector.create({
    providers: [
      { provide: MaskService, useValue: { panoSession: holder } },
      { provide: I18nService, useValue: { t: (k: string) => k } satisfies Pick<I18nService, 't'> },
    ],
  });
  const view = runInInjectionContext(injector, () => new MaskPanoOps()) as unknown as PanelView;
  return { view, session, cur, open, save, holder };
}

describe('UT-9677 モードの欄: 5 つ(スペースクリアと同じ並び・アイコン・文言)。置く前は 5 つとも「形を置くと選べます」で押せず、置いた後は回転・再配置だけが「パノラマのマスクでは使えません」', () => {
  it('押せない理由と押下', () => {
    const { view, session } = make();
    for (const m of HIDE_MODE_SHORTCUTS) expect(view.modeReason(m)).toBe('hideVolume.editor.reason.notPlaced');
    view.pickMode('attributes');
    expect(session.mode()).toBe('shape');
    session.shape.set(RECT);
    expect(HIDE_MODE_SHORTCUTS.map((m) => view.modeReason(m))).toEqual([null, 'mask.pano.modeUnusable', 'mask.pano.modeUnusable', null, null]);
    expect([...MASK_PANO_UNUSABLE_MODES]).toEqual(['rotate', 'relocate']);
    expect(maskPanoModeReasonKey('move', false)).toBe('hideVolume.editor.reason.notPlaced');
    view.pickMode('rotate');
    expect(session.mode()).toBe('shape');
    view.pickMode('attributes');
    expect(session.mode()).toBe('attributes');
    view.pickMode('move');
    expect(session.mode()).toBe('move');
    // 並び・アイコン・文言はスペースクリアの定数をそのまま使い、共有のモードの欄へ渡す(押せない理由は各ボタンのツールチップ)。
    expect(view.shortcuts().map((m) => m.id)).toEqual([...HIDE_MODE_SHORTCUTS]);
    expect(view.shortcuts().map((m) => m.icon)).toEqual(HIDE_MODE_SHORTCUTS.map((m) => HIDE_MODE_ICONS[m]));
    expect(view.shortcuts().map((m) => m.labelKey)).toEqual(HIDE_MODE_SHORTCUTS.map((m) => HIDE_MODE_LABEL_KEYS[m]));
    expect(view.shortcuts().map((m) => [m.disabled, m.tip])).toEqual([[false, null], [true, 'mask.pano.modeUnusable'], [true, 'mask.pano.modeUnusable'], [false, null], [false, null]]);
    view.pickMode('unknown');
    expect(session.mode()).toBe('move');
    expect(HIDE_MODE_ICONS.shape).toBe('shapeEdit');
    expect(HIDE_MODE_LABEL_KEYS.attributes).toBe('hideVolume.editor.attributesMode');
    // ボタン・▲▼・すべて表示は共有の部品が mask-pano-mode-* の testid で描く(UT-9998)。
    expect(TPL).toContain('<sv-mode-shortcuts testIdPrefix="mask-pano-mode" [items]="shortcuts()" [active]="mode" [panel]="hostEl" [memory]="shortcutMemory" (pick)="pickMode($event)" />');
    // 宿へは app.config から MaskService の panoBody として渡す。
    expect(read('app.config.ts')).toContain('panoBody: MaskPanoOps,');
    expect(SRC).toContain("selector: 'sv-mask-pano-ops'");
  });
});

describe('UT-9678 案内文は 置く前の矩形・置く前の多角形・置いた後 の 3 つ。知らせは MaskPanoNotice の 8 つぶんの文言を持つ', () => {
  it('鍵と文言', () => {
    expect(maskPanoGuideKey(false, 'rect')).toBe('mask.pano.guide.rect');
    expect(maskPanoGuideKey(false, 'polygon')).toBe('mask.pano.guide.polygon');
    expect(maskPanoGuideKey(true, 'rect')).toBe('mask.pano.guide.placed');
    expect(Object.keys(MASK_PANO_NOTICE_KEYS).sort()).toEqual(['limit', 'lonSpan', 'panoChanged', 'pole', 'saveFailed', 'selfIntersect', 'tooFew', 'tooSmall']);
    const text = ja.mask.pano as { guide: Record<string, string>; notice: Record<string, string>; modeUnusable: string; away: Record<string, string> };
    expect(text.guide.rect).toBe('パノラマの上で、矩形の 1 つ目の隅をクリックし、続けて対角の隅をクリックします。Esc でやめます。');
    expect(text.guide.polygon).toBe('パノラマの上で、頂点を順にクリックします。最初の点のクリック・ダブルクリック・Enter で閉じます。Backspace で最後の点を消します。');
    expect(text.guide.placed).toBe('ハンドルで形を整えます。移動のモードでは形の中をドラッグして動かします。');
    expect(text.notice).toEqual({
      selfIntersect: '辺が交わる形にはできません',
      pole: '極を囲む形にはできません',
      limit: '頂点は 64 個までです',
      tooFew: '頂点は 3 個より少なくできません',
      tooSmall: '幅が狭すぎます(0.2° 以上)',
      lonSpan: '辺が長すぎます(経度の差を 180° 未満にしてください)',
      panoChanged: 'パノラマを移ったので、置いた点を捨てました',
      saveFailed: '保存できませんでした',
    });
    expect(text.modeUnusable).toBe('パノラマのマスクでは使えません');
    expect(text.away).toEqual({ message: 'このマスクは別のパノラマにあります', back: 'そのパノラマへ戻る' });
    // 英語も同じ鍵を持つ。
    const keys = (o: unknown, p = ''): string[] => Object.entries(o as Record<string, unknown>).flatMap(([k, v]) => (typeof v === 'object' && v !== null ? keys(v, `${p}${k}.`) : [`${p}${k}`]));
    expect(keys(en.mask.pano).sort()).toEqual(keys(ja.mask.pano).sort());
    for (const v of Object.values(MASK_PANO_NOTICE_KEYS)) expect(v.startsWith('mask.pano.notice.')).toBe(true);
  });

  it('知らせの行は session.notice を文言にし、案内文は置いた形で替わる', () => {
    const { view, session } = make({ tool: 'polygon' });
    expect(view.noticeText()).toBeNull();
    expect(view.guideKey()).toBe('mask.pano.guide.polygon');
    session.notice.set('pole');
    expect(view.noticeText()).toBe('mask.pano.notice.pole');
    session.shape.set(RECT);
    expect(view.guideKey()).toBe('mask.pano.guide.placed');
  });
});

describe('UT-9679 形の欄: 矩形で形状編集のとき「領域をポリゴンにする」(押すと 4 点の多角形)、多角形で形状編集のとき「選んだ点を削除」(理由は点を選ぶ・3 点)', () => {
  it('出す条件と押下', () => {
    const { view, session } = make({ shape: RECT, imageId: 7 });
    expect([view.convertShown(), view.deleteShown()]).toEqual([true, false]);
    session.setMode('move');
    expect(view.convertShown()).toBe(false);
    session.setMode('shape');
    view.convert();
    expect(session.shape()).toMatchObject({ type: 'polygon' });
    expect((session.shape() as Extract<Mask2dShape, { type: 'polygon' }>).points).toHaveLength(4);
    expect([view.convertShown(), view.deleteShown()]).toEqual([false, true]);
    // 点を選ぶまでは押せない。選ぶと 4 点から 1 つ消せる。3 点になると押せない。
    expect(view.deleteReason()).toBe('hideVolume.editor.reason.selectPoint');
    view.deletePoint();
    expect((session.shape() as Extract<Mask2dShape, { type: 'polygon' }>).points).toHaveLength(4);
    session.selectVertex(0);
    expect(view.deleteReason()).toBeNull();
    view.deletePoint();
    expect((session.shape() as Extract<Mask2dShape, { type: 'polygon' }>).points).toHaveLength(3);
    session.selectVertex(0);
    expect(view.deleteReason()).toBe('hideVolume.editor.reason.minVertices');
    expect(TPL).toContain("'hideVolume.editor.convertPolygon'");
    expect(TPL).toContain("'hideVolume.editor.deleteSelected'");
    expect(SRC).toContain('deletePointReasonKey(');
  });
});

describe('UT-9680 属性編集: 名前と、パノラマの処理(方式は ぼかす / モザイク / べた塗り の 3 つ)。共有の部品に値と方式を渡し、変えた項目を session.setPanorama へ渡す', () => {
  it('原文と押下', () => {
    const { view, session } = make({ shape: RECT, imageId: 7 });
    expect(view.methods).toEqual(['gaussian', 'mosaic', 'fill']);
    expect(TPL).toContain('<sv-mask-panorama-process [value]="s.panorama()" [methods]="methods" (patch)="setPanorama($event)" />');
    expect(TPL).toContain('data-testid="mask-pano-name-input"');
    expect(TPL).toContain('(input)="s.setName(value($event))"');
    session.setMode('attributes');
    session.setName('');
    expect(view.nameError()).toBe('hideVolume.editor.name.empty');
    session.setName('a');
    expect(view.nameError()).toBeNull();
    // 点群の処理の欄・「写るパノラマ」の一覧は持たない。
    expect(TPL).not.toContain('mask-attr-cloud');
    expect(TPL).not.toContain('mask-attr-panos');
  });
});

describe('UT-9681 away のとき「このマスクは別のパノラマにあります」と[そのパノラマへ戻る]を出し、押すと描く先のパノラマを開く', () => {
  it('原文と押下', () => {
    const { view, session, cur, open } = make({ shape: RECT, imageId: 7 });
    expect(session.away()).toBe(false);
    cur.set(8);
    expect(session.away()).toBe(true);
    expect(TPL).toMatch(/@if \(s\.away\(\)\) \{[\s\S]*?mask\.pano\.away\.message[\s\S]*?data-testid="mask-pano-away-back"[^>]*\(click\)="goBack\(\)"[\s\S]*?mask\.pano\.away\.back/);
    view.goBack();
    expect(open).toHaveBeenCalledTimes(1);
    expect(open.mock.calls[0]![0]).toBe(7);
  });
});

describe('UT-9682 [保存]の押せない理由は 置く前 → 形 → 名前 の順。[キャンセル][保存]の行はスペースクリアと同じ見た目', () => {
  it('理由の順と押下', async () => {
    const { view, session, save } = make();
    expect(view.saveReason()).toBe('hideVolume.editor.reason.notPlaced');
    session.shape.set({ type: 'rect', latMin: 0, latMax: 0.05, lonMin: 0, lonMax: 20 });
    session.setName('');
    expect(view.saveReason()).toBe('hideVolume.editor.reason.invalidShape');
    session.shape.set(RECT);
    expect(view.saveReason()).toBe('hideVolume.editor.name.empty');
    view.save();
    expect(save).not.toHaveBeenCalled();
    session.setName('名前');
    expect(view.saveReason()).toBeNull();
    view.save();
    await Promise.resolve();
    expect(save).toHaveBeenCalledTimes(1);
    expect(Object.keys(MASK_PANO_SAVE_BLOCK_KEYS).sort()).toEqual(['invalid', 'nameEmpty', 'nameTooLong', 'notPlaced']);
    // 行は [キャンセル][保存]。理由はツールチップと aria-describedby。
    expect(TPL).toMatch(/<div class="save-row">\s*<button[^>]*class="save-btn cancel-btn"[^>]*\(click\)="s\.cancel\(\)"[\s\S]*?<button[^>]*class="save-btn"[^>]*\[attr\.aria-disabled\]="saveReason\(\) !== null \|\| null" \[svTooltip\]="saveReason\(\)"/);
  });

  it('見た目はスペースクリアの操作パネルの CSS(HIDE_OPS_PANEL_CSS)をそのまま共有し、新しい色・大きさを足さない', () => {
    expect(SRC).toContain('styles: HIDE_OPS_PANEL_CSS,');
    expect(read('app/hide-volume-ops-panel.ts')).toContain('styles: HIDE_OPS_PANEL_CSS,');
    expect(HIDE_OPS_PANEL_CSS).toContain('.save-row {');
    expect(read('app/mode-shortcuts.ts')).toContain('.mode-shortcut-grid {');
  });
});
