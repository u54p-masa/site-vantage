// 左右の列の幅と枠の高さ(詳細設計 §4.70。test-unit/app-panel-layout.yml の UT-1780〜UT-1785・UT-1791・UT-1796)。
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { bottomPaneRatio, dragColumnWidth, fitColumns, readWidth, trackSplitDrag } from '../../../src/renderer/app/split-ratio.ts';

const LIMITS = { minLeft: 200, minRight: 300, minCenter: 320, splitters: 12 };
const read = (p: string) => readFileSync(join(process.cwd(), 'packages/bundle-editor-app/src/renderer/app', p), 'utf8');

afterEach(() => vi.unstubAllGlobals());

describe('panel layout', () => {
  it('UT-1780 fitColumns は収まれば変えず、足りなければ左 → 右の順に最小まで縮め、最小を割らない', () => {
    expect(fitColumns(1600, 260, 360, LIMITS)).toEqual({ left: 260, right: 360 });
    expect(fitColumns(1600, 100, 100, LIMITS)).toEqual({ left: 200, right: 300 });
    expect(fitColumns(960, 500, 400, LIMITS)).toEqual({ left: 228, right: 400 });
    expect(fitColumns(960, 500, 900, LIMITS)).toEqual({ left: 200, right: 428 });
    expect(fitColumns(500, 500, 900, LIMITS)).toEqual({ left: 200, right: 300 });
  });

  it('UT-1781 dragColumnWidth は最小と中央の列の残りの間に挟む', () => {
    expect([100, 200, 400, 967, 968, 2000].map((w) => dragColumnWidth(w, 200, 1600, 300, LIMITS))).toEqual([200, 200, 400, 967, 968, 968]);
    expect(dragColumnWidth(500, 200, 700, 300, LIMITS)).toBe(200);
  });

  it('UT-1782 bottomPaneRatio は上下の最小を残し、足りなければ null', () => {
    // 高さ 606・境目 6 で使える高さ 600。上は 166 以上、下は 100 以上。
    const want = [1 - 166 / 600, 1 - 166 / 600, 0.5, 100 / 600, 100 / 600];
    [0, 166, 300, 500, 600].forEach((y, i) => expect(bottomPaneRatio(y, 0, 606, 6, 166, 100, 0)).toBeCloseTo(want[i] as number));
    expect(bottomPaneRatio(320, 100, 606, 6, 166, 100, 20)).toBeCloseTo(1 - 200 / 600);
    expect(bottomPaneRatio(100, 0, 272, 6, 166, 100, 0)).toBeNull();
  });

  it('UT-1783 readWidth は正の数だけ受け、それ以外と例外は既定', () => {
    const answer = (v: string | null) => vi.stubGlobal('localStorage', { getItem: () => v });
    const results = ['320', '0', '-1', 'abc', null].map((v) => {
      answer(v);
      return readWidth('k', 260);
    });
    expect(results).toEqual([320, 260, 260, 260, 260]);
    vi.stubGlobal('localStorage', {
      getItem: () => {
        throw new Error('x');
      },
    });
    expect(readWidth('k', 260)).toBe(260);
  });

  it('UT-1784 trackSplitDrag は左ボタンだけ追い、離すと done を 1 回呼んで聞くのをやめる', () => {
    const handlers = new Map<string, (e: unknown) => void>();
    const target = {
      setPointerCapture: vi.fn(),
      addEventListener: (n: string, f: (e: unknown) => void) => handlers.set(n, f),
      removeEventListener: (n: string) => handlers.delete(n),
    };
    const event = (button: number) => ({ button, pointerId: 7, target, preventDefault: vi.fn() }) as unknown as PointerEvent;
    const move = vi.fn();
    const done = vi.fn();
    trackSplitDrag(event(2), move, done);
    expect(handlers.size).toBe(0);
    trackSplitDrag(event(0), move, done);
    expect(target.setPointerCapture).toHaveBeenCalledWith(7);
    expect([...handlers.keys()].sort()).toEqual(['pointercancel', 'pointermove', 'pointerup']);
    handlers.get('pointermove')!({});
    handlers.get('pointerup')!({});
    expect([move.mock.calls.length, done.mock.calls.length, handlers.size]).toEqual([1, 1, 0]);
  });

  it('UT-1785 列と枠の境目は決めた最小と既定で組まれ、左の枠は一覧・全周の順', () => {
    const shell = read('app-shell.ts');
    expect(shell).toContain('minLeft: 200, minRight: 300, minCenter: 320');
    expect(shell).toContain('LEFT_WIDTH_DEFAULT = 260');
    expect(shell).toContain('RIGHT_WIDTH_DEFAULT = 360');
    for (const id of ['left-width-splitter', 'right-width-splitter', 'thumb-splitter', 'left-splitter']) expect(shell).toContain(`data-testid="${id}"`);
    expect(shell.indexOf('class="upper"')).toBeLessThan(shell.indexOf('<be-pano-thumb'));
    const mask = read('mask-panel.ts');
    expect(mask).toContain('data-testid="mask-splitter"');
    expect(mask.indexOf('<be-mask-list-panel')).toBeLessThan(mask.indexOf('mask-splitter'));
    expect(mask.indexOf('mask-splitter')).toBeLessThan(mask.indexOf('<be-mask-attributes'));
  });

  it('UT-1793 点群の表示設定は上端の行の一番右の歯車で開き、項目を縦に並べ、点数は画面に出さない', () => {
    const view = read('viewport.ts');
    const bar = read('view-bar.ts');
    expect(bar.indexOf('cloud-orient-')).toBeLessThan(bar.indexOf('select="[beViewEnd]"'));
    expect(bar.indexOf('select="[beViewEnd]"')).toBeLessThan(bar.indexOf('<!-- 札と読み値'));
    const end = view.slice(view.indexOf('beViewEnd'), view.indexOf('beViewBelow'));
    expect(end).toContain('<span hidden data-testid="cloud-counts">');
    expect(end).toMatch(/data-testid="cloud-display-toggle"[^\n]*<be-bar-icon name="settings" \/>/);
    const open = end.indexOf('@if (displaySettingsOpen())');
    expect(end.indexOf('data-testid="cloud-display-toggle"')).toBeLessThan(open);
    expect(open).toBeLessThan(end.indexOf('data-testid="cloud-display-panel"'));
    for (const id of ['cloud-color-mode', 'cloud-edl', 'cloud-overlap-winner', 'cloud-point-size-mode', 'cloud-marker-occlusion', 'cloud-background', 'cloud-quality-preset', 'cloud-budget', 'cloud-quality-more']) {
      expect(end.indexOf(id)).toBeGreaterThan(end.indexOf('data-testid="cloud-display-panel"'));
    }
    expect(view).toContain('displaySettingsOpen = signal(false)');
    expect(/\.display-panel \{[^}]*flex-direction: column;/.exec(view)).not.toBeNull();
    const corner = view.slice(view.indexOf('data-testid="view-corner"'), view.indexOf('</div>', view.indexOf('data-testid="view-corner"')));
    expect(corner).toContain('data-testid="view-level"');
    expect(corner).not.toContain('cloud-');
  });

  it('UT-1794 視点の欄は 3 グループで向きを右へ寄せ、視点と道具のボタンはアイコンで名前をツールチップに出す', () => {
    const bar = read('view-bar.ts');
    expect(bar.match(/<span class="group/g)).toHaveLength(3);
    expect(bar.indexOf('cloud-crop')).toBeLessThan(bar.indexOf('cloud-perspective'));
    expect(bar.indexOf('cloud-ortho')).toBeLessThan(bar.indexOf('group orient'));
    expect(bar).toContain('.orient { margin-left: auto; }');
    expect(bar.match(/<be-bar-icon /g)).toHaveLength(4);
    const tools = read('edit-toolbar.ts');
    expect(tools).toContain('[attr.title]="i18n.t(t.hint ?? t.key)"');
    expect(tools).toContain('<be-bar-icon [name]="iconOf(t.tool)" />');
    expect(tools).not.toContain('{{ i18n.t(t.key) }}');
  });

  it('UT-1796 表示の切り替えとフロアセレクタはビューの上端の行にあり、切り替えが一番左、セレクタが中央で、上のバーから消えている', () => {
    const top = read('top-bar.ts');
    for (const id of ['mode-pano', 'mode-cloud', 'floor-select']) expect(top).not.toContain(id);
    const bar = read('view-bar.ts');
    expect(bar).toContain('grid-template-columns: minmax(min-content, 1fr) minmax(0, auto) minmax(min-content, 1fr)');
    // 左の枠: 切り替え → 射影の口 → クロップ、中央の枠: セレクタ、右の枠: 向き。
    const order = ['<div class="side">', 'data-testid="mode-pano"', 'data-testid="mode-cloud"', '<ng-content />', 'data-testid="cloud-crop"', '<div class="center">', 'data-testid="floor-select"', 'group orient'].map((s) => bar.indexOf(s));
    expect(order.every((at) => at >= 0)).toBe(true);
    expect(order).toEqual([...order].sort((a, b) => a - b));
    for (const mode of ['pano', 'cloud']) expect(bar).toContain(`data-testid="mode-${mode}" [class.active]="nav.mode() === '${mode}'" [disabled]="!hasBundle()" (click)="nav.setMode('${mode}')"`);
    // 回り込みの行を覆いの上へ出すため、host と .bar は重なりの順を持たない。
    const rule = (name: string) => new RegExp(`\\n\\s*${name} \\{([^}]*)\\}`).exec(bar)?.[1] ?? '';
    for (const name of [':host', '\\.bar']) {
      expect(rule(name)).not.toBe('');
      expect(rule(name)).not.toContain('z-index');
    }
    const view = read('viewport.ts');
    const open = view.indexOf('<be-view-bar>');
    const close = view.indexOf('</be-view-bar>');
    // 条件で囲まない(bundle を開く前も切り替えを押せない形で出す)。
    expect(view.slice(view.lastIndexOf('\n', open - 6), open)).not.toContain('@if');
    for (const id of ['data-testid="pano-view-switch"', 'data-testid="preview-busy"', 'data-testid="cloud-preview-busy"', 'data-testid="plane-readout"']) {
      expect(view.indexOf(id)).toBeGreaterThan(open);
      expect(view.indexOf(id)).toBeLessThan(close);
    }
  });

  it('UT-1795 属性の欄の方式はボタンを並べて選び、厚みはスライダと数値で変え、手前 + 奥が 0.01 m 未満は拒否する', () => {
    const attrs = read('mask-attributes.ts');
    expect(attrs).not.toContain('<select');
    expect(attrs.match(/class="choices"/g)).toHaveLength(2);
    for (const side of ['front', 'back']) expect(attrs).toContain(`testId="attr-thickness-${side}"`);
    expect(attrs).toContain('v + other >= 0.01');
    expect(attrs).toContain('thicknessStep = 0.01');
    expect(attrs).toContain('Math.round(Number(text) * 100) / 100');
    expect(JSON.parse(readFileSync(join(process.cwd(), 'packages/bundle-editor-app/src/renderer/i18n/ja.json'), 'utf8')).maskAttr.panorama).toBe('パノラマのマスク');
    expect(JSON.parse(readFileSync(join(process.cwd(), 'packages/bundle-editor-app/src/renderer/i18n/ja.json'), 'utf8')).maskAttr.pointCloud).toBe('点群マスク');
  });

  it('UT-1791 状態の欄は bundle と表示の行を画面に出さず、読み込みは途中だけ、出すものが無ければ欄ごと隠す', () => {
    const status = read('status-panel.ts');
    expect(status).not.toContain("i18n.t('status.bundle')");
    expect(status).not.toContain("i18n.t('status.view')");
    expect(status).toContain(`<div hidden>`);
    expect(status).toContain(`[hidden]="loadingText() === ''"`);
    expect(status).toContain(':host(.empty) { display: none; }');
  });
});
