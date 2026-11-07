// パノラマの画質調整のパネル・ポップオーバー・帯の副ボタンの原文と辞書(詳細設計 §68.9・§68.10。単体試験仕様 test-unit/pano-adjust.yml の UT-7326〜UT-7330)。
// 画面の部品は TestBed で描かず(test-unit.yml の framework 6)、原文の testid・属性・辞書の鍵を見る。文言は mmview2 の pano-adjust/i18n/{ja,en}.json の値と同じ。
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { PRESET_KINDS, SLIDERS } from '../../../src/shared/pano-adjust.ts';

const ROOT = join(process.cwd(), 'src', 'renderer');
const read = (p: string): string => readFileSync(join(ROOT, p), 'utf8');
type Dict = Record<string, unknown>;
const dict = (lang: string): Dict => JSON.parse(read(`i18n/${lang}.json`)) as Dict;
const at = (d: Dict, key: string): unknown => key.split('.').reduce<unknown>((o, k) => (o !== null && typeof o === 'object' ? (o as Dict)[k] : undefined), d);

describe('UT-7326 パネルの中身は上から、モードの切替・プリセット 4 つ(2 × 2)・つまみ 8 本・「調整前を見る」「リセット」', () => {
  it('並びと testid', () => {
    const p = read('app/pano-adjust-panel.ts');
    const order = ['data-testid="pano-adjust-mode"', 'data-testid="pano-adjust-message"', "'pano-adjust-preset-' + kind", "'pano-adjust-slider-' + s.key", 'data-testid="pano-adjust-compare"', 'data-testid="pano-adjust-reset"'];
    const idx = order.map((s) => p.indexOf(s));
    for (const [i, s] of order.entries()) expect(idx[i], s).toBeGreaterThan(-1);
    expect([...idx].sort((a, b) => a - b)).toEqual(idx);
    expect(p).toContain('@for (kind of presets; track kind)');
    expect(p).toContain('@for (s of sliders; track s.key)');
    expect(p).toContain('grid-template-columns: 1fr 1fr');
    // 値は小数 2 桁
    expect(p).toContain('{{ value(s).toFixed(2) }}');
    expect(PRESET_KINDS).toHaveLength(4);
    expect(SLIDERS).toHaveLength(8);
  });
});

describe('UT-7327 モードの切替は role="switch" で aria-checked、切りの間はプリセット・ボタンが aria-disabled・つまみが disabled、リセットは既定値でも押せない', () => {
  it('原文', () => {
    const p = read('app/pano-adjust-panel.ts');
    for (const s of ['role="switch"', '[attr.aria-checked]="svc.modeOn()"', '(click)="toggleMode()"', '[attr.aria-disabled]="!svc.modeOn() || null"', '[disabled]="!svc.modeOn()"', '[attr.aria-pressed]="svc.activePreset() === kind"', '[attr.aria-disabled]="resetDisabled() || null"']) expect(p, s).toContain(s);
    expect(p).toContain('resetDisabled = computed(() => !this.svc.modeOn() || this.svc.isNeutral())');
    expect(p).toContain('if (!this.svc.modeOn()) return;\n    this.svc.applyPreset(kind);');
    expect(p).toContain('this.svc.setValue(s.key, sliderValue(s, raw));');
  });
});

describe('UT-7328 「調整前を見る」は押している間だけ(ポインタ・キーボード)で、パネルが消えるときは離した状態へ戻す', () => {
  it('原文', () => {
    const p = read('app/pano-adjust-panel.ts');
    for (const s of ['(pointerdown)="holdStart($event)"', '(pointerup)="holdEnd()"', '(pointercancel)="holdEnd()"', '(lostpointercapture)="holdEnd()"', '(pointerleave)="holdEnd()"', '(keydown)="onHoldKeyDown($event)"', '(keyup)="onHoldKeyUp($event)"', '(blur)="holdEnd()"', "(event.key === ' ' || event.key === 'Enter') && !event.repeat", 'setPointerCapture', 'ngOnDestroy(): void {\n    this.svc.setPreviewNeutral(false);']) expect(p, s).toContain(s);
  });
});

describe('UT-7329 ポップオーバーは外のクリック(パノラマの副ボタンを除く)と Escape で閉じ、辞書は ja / en に同じ鍵と移植元の文言を持つ', () => {
  it('ポップオーバー', () => {
    const p = read('app/pano-adjust-popover.ts');
    for (const s of ["'(document:pointerdown)': 'outside($event)'", "'(document:keydown.escape)': 'closed.emit()'", "t.closest('[data-pano-adjust-toggle]') !== null", "prefix() + 'pano-adjust-panel'", 'role="dialog"', '<sv-pano-adjust-panel [prefix]="prefix()" />', 'width: 280px']) expect(p, s).toContain(s);
  });
  it('辞書', () => {
    const keys = ['panelTitle', 'mode.label', 'mode.hintOn', 'mode.hintOff', 'mode.tooltipOn', 'mode.tooltipOff', 'mode.on', 'mode.off', 'preset.heading', ...PRESET_KINDS.map((k) => `preset.${k}`), 'slidersHeading', ...SLIDERS.flatMap((s) => [`slider.${s.key}.label`, `slider.${s.key}.hint`]), 'compare.hold', 'compare.showing', 'compare.tooltip', 'reset', 'message.analysisFailed'];
    for (const lang of ['ja', 'en']) {
      const d = dict(lang);
      for (const k of keys) expect(typeof at(d, `panoAdjust.${k}`), `${lang} panoAdjust.${k}`).toBe('string');
    }
    const ja = dict('ja');
    const en = dict('en');
    expect(at(ja, 'panoAdjust.panelTitle')).toBe('パノラマの明るさ調整');
    expect(at(ja, 'panoAdjust.message.analysisFailed')).toBe('解析できませんでした。手で調整してください。');
    expect(at(ja, 'panoAdjust.preset.overexposed')).toBe('屋外・明るすぎ');
    expect(at(en, 'panoAdjust.compare.hold')).toBe('Hold to compare');
    expect(at(en, 'panoAdjust.slider.gamma.label')).toBe('Brightness (lift dark areas only)');
    // パネルが引く鍵は辞書に在る(動的な鍵の接頭辞を含む)
    const p = read('app/pano-adjust-panel.ts');
    for (const m of p.matchAll(/'(panoAdjust\.[\w.]+)'/g)) {
      const k = m[1]!;
      if (k.endsWith('.')) expect(at(ja, k.slice(0, -1)), k).toBeTypeOf('object');
      else expect(typeof at(ja, k), k).toBe('string');
    }
  });
});

describe('UT-7330 帯の点群・パノラマの主ボタンの右隣に副ボタン(▾)を置き、点群は表示設定、パノラマは画質調整のパネルを開く(プライマリと副ペイン)', () => {
  it('プライマリ', () => {
    const vp = read('app/viewport.ts');
    for (const s of ['data-testid="view-kind-cloud-settings" data-display-toggle aria-haspopup="dialog"', '[attr.aria-expanded]="displayOpen() && panoView.kind() === \'cloud\'"', '[disabled]="panoView.kind() !== \'cloud\'"', 'data-testid="view-kind-pano-settings" data-pano-adjust-toggle aria-haspopup="dialog"', '[attr.aria-expanded]="panoAdjustOpen() && panoView.kind() === \'pano\'"', '[disabled]="panoView.kind() !== \'pano\'"', '@if (panoAdjustOpen() && panoView.kind() === \'pano\') {', '<sv-pano-adjust-popover (closed)="panoAdjustOpen.set(false)" />', "panoKindDisabled = computed(() => this.panoView.kind() !== 'pano' && !this.panoView.canEnter())", 'this.#panoController?.setPanoAdjust(state)', 'this.#panoAdjust.setAnalyzer(']) expect(vp, s).toContain(s);
    // 主ボタンの押した見た目(.on)は主ボタンだけ。副ボタンは開いている間だけ .open
    expect(vp).toContain('[class.open]="panoAdjustOpen() && panoView.kind() === \'pano\'"');
    // 副ボタンの色は主ボタンと同じ(.on)。ON のときだけ開ける(2026-11-07 ユーザー指示)。
    for (const s of ['[class.on]="panoView.kind() === \'cloud\'" [class.open]=', '[class.on]="panoView.kind() === \'pano\'" [class.open]=', '.caret.on { color: var(--on-emphasis); background: var(--accent); border-color: var(--accent); }', '.caret:not(.on) { opacity: 0.75; }']) expect(vp).toContain(s);
    expect(vp).toContain('.tools .caret { display: inline-flex; align-items: center; justify-content: center; min-width: 16px; width: 16px; padding: 0; }');
    expect(vp).toContain('.split .caret { margin-left: -1px; border-top-left-radius: 0; border-bottom-left-radius: 0; }');
    // パノラマが先で、2 つの塊は 1 つのグループボタン(隙間なし。2026-11-07 ユーザー指示)。
    expect(vp.indexOf('data-testid="view-kind-pano"')).toBeLessThan(vp.indexOf('data-testid="view-kind-cloud"'));
    for (const s of ['.kind { gap: 0; }', '.kind .split + .split { margin-left: -1px; }', '.kind .split:first-child .caret { border-top-right-radius: 0; border-bottom-right-radius: 0; }', '.kind .split:last-child .icon-toggle { border-top-left-radius: 0; border-bottom-left-radius: 0; }']) expect(vp).toContain(s);
    const tb0 = read('app/view-toolbar.ts');
    expect(tb0.indexOf("id('view-kind-pano')")).toBeLessThan(tb0.indexOf("id('view-kind-cloud')"));
    expect(tb0).toContain('.kind { gap: 0; }');
  });
  it('副ペイン', () => {
    const tb = read('app/view-toolbar.ts');
    for (const s of ["[attr.data-testid]=\"id('view-kind-cloud-settings')\" data-display-toggle aria-haspopup=\"dialog\"", "[disabled]=\"s().source !== 'cloud'\"", "[attr.data-testid]=\"id('view-kind-pano-settings')\" data-pano-adjust-toggle aria-haspopup=\"dialog\"", '[disabled]="s().source !== \'pano\'"', '[class.on]="s().source === \'pano\'" [class.open]=', '[class.on]="s().source === \'cloud\'" [class.open]=', '.caret.on { color: var(--on-emphasis); background: var(--accent); border-color: var(--accent); }', "panoDisabled = computed(() => this.s().source !== 'pano' && !this.s().canPano)", '<sv-pano-adjust-popover [prefix]="prefix()" (closed)="panoAdjustOpen.set(false)" />']) expect(tb, s).toContain(s);
    const pane = read('app/pane-3d.ts');
    expect(pane).toContain('this.#sphere?.setAdjust(state);');
    expect(pane).toContain('this.#sphere.setAdjust(this.#panoAdjust.state());');
    expect(read('app.config.ts')).toContain('{ provide: PanoAdjustService, useFactory: () => new PanoAdjustService({ settings: inject(SettingsService) }) }');
  });
});
