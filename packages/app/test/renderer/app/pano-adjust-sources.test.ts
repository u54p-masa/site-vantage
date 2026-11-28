// パノラマの画質調整のパネル・ポップオーバー・帯の副ボタンの原文と辞書(詳細設計 §68.9・§68.10。単体試験仕様 test-unit/pano-adjust.yml の UT-7326〜UT-7330・UT-7332)。
// 画面の部品は TestBed で描かず(test-unit.yml の framework 6)、原文の testid・属性・辞書の鍵を見る。つまみの文言は mmview2 の pano-adjust/i18n/{ja,en}.json の値と同じ。
// 題・プリセットの文字・詳細設定は 2026-11-07 のユーザー指示で改めた(「画像の調整」・アイコン + 文字のタイル・「調整前を見る」の削除)。
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { PRESET_KINDS, SLIDERS } from '../../../src/shared/pano-adjust.ts';

const ROOT = join(process.cwd(), 'src', 'renderer');
const read = (p: string): string => readFileSync(join(ROOT, p), 'utf8');
type Dict = Record<string, unknown>;
const dict = (lang: string): Dict => JSON.parse(read(`i18n/${lang}.json`)) as Dict;
const at = (d: Dict, key: string): unknown => key.split('.').reduce<unknown>((o, k) => (o !== null && typeof o === 'object' ? (o as Dict)[k] : undefined), d);
/** テンプレート(styles より前)。 */
const template = (p: string): string => p.slice(p.indexOf('template: `'), p.indexOf('styles: `'));

describe('UT-7326 パネルの中身は上から、題とスイッチ・(ON のとき)プリセット 4 つの横 1 列のタイル・「詳細設定」・(開いているとき)つまみ 8 本と「リセット」', () => {
  it('並びと testid', () => {
    const p = read('app/pano-adjust-panel.ts');
    const order = ["i18n.t('panoAdjust.mode.label')", 'data-testid="pano-adjust-mode"', 'data-testid="pano-adjust-message"', '@if (svc.modeOn()) {', 'data-testid="pano-adjust-presets"', "'pano-adjust-preset-' + kind", 'data-testid="pano-adjust-advanced"', '@if (svc.advancedOpen()) {', "'pano-adjust-slider-' + s.key", 'data-testid="pano-adjust-reset"'];
    const idx = order.map((s) => p.indexOf(s));
    for (const [i, s] of order.entries()) expect(idx[i], s).toBeGreaterThan(-1);
    expect([...idx].sort((a, b) => a - b)).toEqual(idx);
    expect(p).toContain('@for (kind of presets; track kind)');
    expect(p).toContain('@for (s of sliders; track s.key)');
    // 値は小数 2 桁
    expect(p).toContain('{{ value(s).toFixed(2) }}');
    expect(PRESET_KINDS).toHaveLength(4);
    expect(SLIDERS).toHaveLength(8);
  });
  it('プリセットは横 1 列のアイコン + 文字のタイル(3D モデルの操作パネルのショートカットと同じ意匠)で、「プリセット」の見出しは出さない', () => {
    const p = read('app/pano-adjust-panel.ts');
    for (const s of ['.pa-preset-grid { display: grid; grid-template-columns: repeat(4, minmax(0, 1fr)); grid-auto-rows: 44px; gap: 4px; }', '.pa-preset svg { width: 18px; height: 18px;', 'font-size: 10px', '.pa-preset.active { border-color: var(--accent); background: color-mix(in srgb, var(--accent) 18%, var(--surface)); }', '<span svFitText>{{ i18n.t(\'panoAdjust.preset.\' + kind) }}</span>', "@case ('brightness')", "@case ('text')", "@case ('overexposed')", "@case ('clean')"]) expect(p, s).toContain(s);
    // 囲い・説明・見出しを持たない
    for (const s of ['preset.heading', 'slidersHeading', 'mode.hintOn', 'mode.hintOff', 'pa-section', 'pa-mode-hint']) expect(p, s).not.toContain(s);
    expect(p).not.toMatch(/\.pa-mode \{[^}]*border:/);
  });
});

describe('UT-7327 調整の切替は role="switch" で aria-checked、OFF の間はプリセットと詳細設定を出さず、リセットは既定値なら押せない', () => {
  it('原文', () => {
    const p = read('app/pano-adjust-panel.ts');
    for (const s of ['role="switch"', '[attr.aria-checked]="svc.modeOn()"', '(click)="toggleMode()"', '[attr.aria-pressed]="svc.activePreset() === kind"', '[attr.aria-disabled]="resetDisabled() || null"']) expect(p, s).toContain(s);
    expect(p).toContain('resetDisabled = computed(() => !this.svc.modeOn() || this.svc.isNeutral())');
    expect(p).toContain('if (!this.svc.modeOn()) return;\n    this.svc.applyPreset(kind);');
    expect(p).toContain('this.svc.setValue(s.key, sliderValue(s, raw));');
    // プリセット・詳細設定・つまみ・リセットは @if (svc.modeOn()) の中だけ(OFF の間は描かない)
    const t = template(p);
    const on = t.indexOf('@if (svc.modeOn()) {');
    for (const s of ['pano-adjust-presets', 'pano-adjust-advanced', 'pano-adjust-slider-', 'pano-adjust-reset']) expect(t.indexOf(s), s).toBeGreaterThan(on);
    // 出さないので切りの間の無効の属性は要らない
    expect(t).not.toContain('[disabled]="!svc.modeOn()"');
  });
});

describe('UT-7328 「詳細設定」は aria-expanded の開閉でつまみとリセットを出し入れし、開閉は PanoAdjustService に覚え、「調整前を見る」は持たない', () => {
  it('原文', () => {
    const p = read('app/pano-adjust-panel.ts');
    for (const s of ['[attr.aria-expanded]="svc.advancedOpen()"', "[attr.aria-controls]=\"prefix() + 'pa-advanced'\"", "{{ svc.advancedOpen() ? '▾' : '▸' }}", "i18n.t('panoAdjust.advanced')", '(click)="toggleAdvanced()"', 'this.svc.advancedOpen.set(!this.svc.advancedOpen());']) expect(p, s).toContain(s);
    // リセットは詳細設定の中(つまみの後)
    const t = template(p);
    expect(t.indexOf('data-testid="pano-adjust-reset"')).toBeGreaterThan(t.indexOf('@if (svc.advancedOpen()) {'));
    for (const s of ['pano-adjust-compare', 'holdStart', 'setPreviewNeutral', 'previewNeutral', 'ngOnDestroy']) expect(p, s).not.toContain(s);
    const svc = readFileSync(join(process.cwd(), 'src', 'renderer', 'services', 'pano-adjust.service.ts'), 'utf8');
    expect(svc).toContain('readonly advancedOpen = signal(false);');
    expect(svc).not.toContain('previewNeutral = signal');
  });
});

describe('UT-7329 ポップオーバーは外のクリック(パノラマの副ボタンを除く)と Escape で閉じ、辞書は ja / en に同じ鍵を持つ', () => {
  it('ポップオーバー', () => {
    const p = read('app/pano-adjust-popover.ts');
    for (const s of ["'(document:pointerdown)': 'outside($event)'", "'(document:keydown.escape)': 'closed.emit()'", "t.closest('[data-pano-adjust-toggle]') !== null", "prefix() + 'pano-adjust-panel'", 'role="dialog"', '<sv-pano-adjust-panel [prefix]="prefix()" />', 'width: 280px']) expect(p, s).toContain(s);
  });
  it('辞書', () => {
    const keys = ['panelTitle', 'mode.label', 'mode.tooltipOn', 'mode.tooltipOff', 'mode.on', 'mode.off', ...PRESET_KINDS.map((k) => `preset.${k}`), ...SLIDERS.flatMap((s) => [`slider.${s.key}.label`, `slider.${s.key}.hint`]), 'advanced', 'reset', 'message.analysisFailed'];
    for (const lang of ['ja', 'en']) {
      const d = dict(lang);
      for (const k of keys) expect(typeof at(d, `panoAdjust.${k}`), `${lang} panoAdjust.${k}`).toBe('string');
      // 外した鍵(説明・見出し・調整前を見る)
      for (const k of ['mode.hintOn', 'mode.hintOff', 'preset.heading', 'slidersHeading', 'compare']) expect(at(d, `panoAdjust.${k}`), `${lang} panoAdjust.${k}`).toBeUndefined();
    }
    const ja = dict('ja');
    const en = dict('en');
    expect(at(ja, 'panoAdjust.mode.label')).toBe('画像の調整');
    expect(at(en, 'panoAdjust.mode.label')).toBe('Image adjustment');
    expect(PRESET_KINDS.map((k) => at(ja, `panoAdjust.preset.${k}`))).toEqual(['明るくする', '文字読みやすく', '逆光の補正', 'ノイズの補正']);
    expect(at(ja, 'panoAdjust.advanced')).toBe('詳細設定');
    expect(at(ja, 'panoAdjust.message.analysisFailed')).toBe('解析できませんでした。手で調整してください。');
    expect(at(en, 'panoAdjust.slider.gamma.label')).toBe('Brightness (lift dark areas only)');
    // パネルが引く鍵は辞書に在る(動的な鍵の接頭辞を含む)
    const p = read('app/pano-adjust-panel.ts');
    for (const m of p.matchAll(/'(panoAdjust\.[\w.]+)'/g)) {
      const k = m[1]!;
      for (const d of [ja, en]) {
        if (k.endsWith('.')) expect(at(d, k.slice(0, -1)), k).toBeTypeOf('object');
        else expect(typeof at(d, k), k).toBe('string');
      }
    }
  });
});

describe('UT-7332 パノラマの表示の canvas の押下と Escape は止められて外クリックの受けへ届かないので、止める前にポップオーバーを閉じる(プライマリと副ペイン)', () => {
  it('PanoViewController: 押下を止める前に pressed、Escape はメニューの次に escape が真なら戻らない', () => {
    const c = read('view/pano-view-controller.ts');
    expect(c).toContain('pressed?(): void;');
    expect(c).toContain('escape?(): boolean;');
    // 印の押下・パノラマの表示の押下のどちらも、stop(e) の直前に pressed
    expect(c).toContain('if (id !== null) {\n          this.#deps.events.pressed?.();\n          stop(e);');
    expect(c).toMatch(/if \(this\.#current === null \|\| !onCanvas\(e\)\) return;\n(?:\s*\/\/[^\n]*\n)?\s*this\.#deps\.events\.pressed\?\.\(\);\n\s*stop\(e\);/);
    expect(c).toContain("if (this.#deps.menuOpen?.() === true) this.#deps.events.closeMenu?.();\n        // 計測(点のドラッグの取りやめ・置いている計測をやめる・道具を外す)を先に受ける(詳細設計 §13.15.2)。\n        else if (this.#deps.site.measure?.key('Escape') === true) return;\n        else if (this.#deps.events.escape?.() !== true) this.#deps.events.back();");
  });
  it('Viewport: pressed で画質調整と表示設定を閉じ、escape は画質調整が開いていれば閉じて真', () => {
    const vp = read('app/viewport.ts');
    expect(vp).toContain('pressed: () => {\n          this.panoAdjustOpen.set(false);\n          this.displayOpen.set(false);\n        },');
    expect(vp).toContain('escape: () => {\n          if (!this.panoAdjustOpen()) return false;\n          this.panoAdjustOpen.set(false);\n          return true;\n        },');
  });
  it('副ペイン: Pane3d は押下を止める前に帯の closePopovers を呼ぶ', () => {
    const tb = read('app/view-toolbar.ts');
    expect(tb).toContain('closePopovers(): void {\n    this.displayOpen.set(false);\n    this.panoAdjustOpen.set(false);\n  }');
    const pane = read('app/pane-3d.ts');
    expect(pane).toContain('private readonly toolbarRef = viewChild(ViewToolbar);');
    expect(pane).toMatch(/this\.toolbarRef\(\)\?\.closePopovers\(\);\n\s*e\.stopImmediatePropagation\(\);\n\s*e\.preventDefault\(\);/);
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
