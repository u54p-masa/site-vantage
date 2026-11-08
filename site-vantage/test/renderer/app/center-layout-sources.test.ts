// 中央パネルの分割レイアウトの部品の原文と辞書(詳細設計 §58.5・§58.6・§58.11・§58.16。単体試験仕様 test-unit/center-layout.yml)。
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';

const ROOT = join(process.cwd(), 'src', 'renderer');
const read = (p: string): string => readFileSync(join(ROOT, p), 'utf8');

describe('UT-6519 ペインのメニュー・3D 表示のペイン・Viewport の原文が testid と辞書の鍵を持ち、地図の閉じる・開くのボタンを持たない', () => {
  it('原文', () => {
    const menu = read('app/pane-menu.ts');
    for (const s of ["'pane-menu-' + slot()", "'pane-menu-kind-' + k", 'pane-menu-split-row']) expect(menu, s).toContain(s);
    // 分割の解除は閉じるボタン、下の段の非表示はトップバー(2026-11-06)。立面の向きは帯の向きのボタン、クロップの当て方は帯の 3 つのボタン(2026-11-07)。
    for (const s of ['pane-menu-unsplit-row', 'pane-menu-unsplit-center', 'pane-menu-split-center', 'pane-menu-facing-', 'pane-menu-crop-']) expect(menu, s).not.toContain(s);
    const vp = read('app/viewport.ts');
    for (const s of ['layout-splitter-center', 'layout-splitter-top', 'layout-splitter-bottom', "'layout-pane-' + slot", 'data-testid="layout-pane-top-left"', 'data-testid="view-canvas"', "'pane-close-' + slot", '<sv-pane-3d']) expect(vp, s).toContain(s);
    expect(read('app/pane-3d.ts')).toContain('data-testid="pane-3d-canvas"');
    const map = read('app/floor-map.ts');
    expect(map).not.toContain('floor-map-close');
    expect(map).not.toContain('floor-map-open');
    const top = read('app/top-bar.ts');
    for (const s of ['data-testid="panel-toggles"', 'data-testid="toggle-left-panel"', 'data-testid="toggle-bottom-pane"', 'data-testid="toggle-right-panel"', 'setBottomVisible(']) expect(top, s).toContain(s);
  });
  it('辞書', () => {
    for (const lang of ['ja', 'en']) {
      const dict = JSON.parse(read(`i18n/${lang}.json`)) as { layout: Record<string, unknown>; top: Record<string, unknown> };
      const l = dict.layout;
      for (const k of ['menu', 'primary', 'splitRow', 'splitCenter', 'splitter', 'noSite', 'closePane']) expect(typeof l[k], `${lang} ${k}`).toBe('string');
      for (const [group, keys] of [['kind', ['view3d', 'map', 'primary']], ['facing', ['north', 'east', 'south', 'west']], ['crop', ['linked', 'own', 'off']]] as const) {
        const g = l[group] as Record<string, unknown>;
        for (const k of keys) expect(typeof g[k], `${lang} ${group}.${k}`).toBe('string');
      }
      for (const k of ['panelToggles', 'toggleLeftPanel', 'toggleBottomPane', 'toggleRightPanel']) expect(typeof dict.top[k], `${lang} top.${k}`).toBe('string');
    }
  });
});

/** 帯のボタンの testid の並び(原文の出てくる順)。 */
function bandOrder(src: string, pattern: RegExp): string[] {
  return [...src.matchAll(pattern)].map((m) => m[1]!);
}

describe('UT-6537 ViewToolbar とペインの部品の原文が pane-<位置>- の testid とプライマリと同じアイコンの部品を持ち、帯の並びがプライマリと同じ', () => {
  it('部品と並び', () => {
    const tb = read('app/view-toolbar.ts');
    for (const s of ['view-kind-cloud', 'view-kind-pano', "id('view-kind-cloud-settings')", "id('view-kind-pano-settings')", '<sv-display-popover [prefix]="prefix()"', '<sv-pano-adjust-popover [prefix]="prefix()"', 'pano-markers-toggle', "id('pano-markers-occlusion')", '<sv-view-ops-menu [prefix]="prefix()" [lock]="s().viewLock"', "id: 'view-orbit'", "id: 'view-projection'", "id('view-crop')", "id('view-crop-settings')", '<sv-crop-popover [prefix]="prefix()"', 'orientOps(ORIENT_BUTTONS', 'lockOps(lock', 'view-fit', '[dollhouse]="dollhouseRow()"']) expect(tb, s).toContain(s);
    // 視点の操作・ドールハウスは帯のボタンとして置かない(2026-11-07。パネルと表示設定へ移した)。
    for (const s of ["id('view-dollhouse-toggle')", "'view-orient-' + b", "'view-lock-' + b", 'class="modes orient"', 'class="modes view-lock"', "'view-crop-' + c"]) expect(tb, s).not.toContain(s);
    // 表示設定の「⋯」は点群の副ボタン(▾)に置き換えた(2026-11-07。機能設計 §68.2)。
    expect(tb).not.toContain('view-display-menu');
    const pane = read('app/pane-3d.ts');
    expect(pane).toContain('<sv-view-toolbar');
    expect(pane).toContain("'pane-' + slot() + '-'");
    // プライマリの帯(viewport.ts)と同じ並び(両方を同時に直す。詳細設計 §58.16)。
    // 副ボタンの testid は主ボタンの testid で始まるので、長い方を先に並べて照合する。
    const names = ['view-kind-cloud-settings', 'view-kind-pano-settings', 'view-kind-cloud', 'view-kind-pano', 'pano-markers-toggle', 'pano-markers-occlusion', 'view-cloud-tools', 'view-crop-settings', 'view-crop', 'sv-view-ops-menu', 'view-fit'];
    const re = new RegExp(`(${names.map((n) => n.replace(/[-]/g, '\\-')).join('|')})`, 'g');
    const vp = read('app/viewport.ts');
    const band = vp.slice(vp.indexOf('<div class="tools">'), vp.indexOf('data-testid="view-fit"') + 40);
    const primary = bandOrder(band, re).filter((n, i, a) => a.indexOf(n) === i);
    const tbBand = tb.slice(tb.indexOf('<div class="tools">'), tb.indexOf("id('view-fit')") + 40);
    const mine = bandOrder(tbBand, re).filter((n, i, a) => a.indexOf(n) === i);
    // クロップの塊は視点の操作のすぐ左(2026-11-07。機能設計 §9.14.1)。
    expect(primary).toEqual(['view-kind-pano', 'view-kind-pano-settings', 'view-kind-cloud', 'view-kind-cloud-settings', 'view-cloud-tools', 'pano-markers-toggle', 'pano-markers-occlusion', 'view-crop', 'view-crop-settings', 'sv-view-ops-menu', 'view-fit']);
    expect(mine).toEqual(primary);
    expect(vp).not.toContain('view-display-menu');
    for (const s of ['data-testid="view-dollhouse-toggle"', "'view-orient-' + b", "'view-lock-' + b"]) expect(band, s).not.toContain(s);
  });
});

describe('UT-6544 副ペインのクロップは帯の主ボタンで入切し(入れるときはプライマリがクロップ中なら linked、でなければ own)、▾ のパネルの当て方の 2 つのタイルで own・linked を選ぶ(off のタイルは置かない)', () => {
  it('原文', () => {
    const tb = read('app/view-toolbar.ts');
    expect(tb).toContain("this.emit({ kind: 'crop', crop: paneCropToggled(this.s().crop, this.s().primaryCrop) });");
    expect(tb).toContain("(apply)=\"emit({ kind: 'crop', crop: $event })\"");
    expect(tb).not.toContain("'view-crop-off'");
    const pop = read('app/crop-popover.ts');
    expect(pop).toContain("protected readonly applies = ['own', 'linked'] as const;");
    expect(pop).toContain("own: { label: 'cropMode.applyOwn', title: 'layout.crop.own' }");
    expect(pop).toContain("linked: { label: 'cropMode.applyLinked', title: 'layout.crop.linked' }");
    expect(pop).not.toContain("'crop-apply-off'");
    for (const lang of ['ja', 'en']) {
      const d = JSON.parse(readFileSync(join(ROOT, 'i18n', `${lang}.json`), 'utf8')) as { layout: { crop: Record<string, unknown> }; view: { ops: Record<string, unknown> }; cropMode: Record<string, unknown> };
      for (const k of ['own', 'linked']) expect(typeof d.layout.crop[k], `${lang} layout.crop.${k}`).toBe('string');
      for (const k of ['applyOwn', 'applyLinked', 'apply']) expect(typeof d.cropMode[k], `${lang} cropMode.${k}`).toBe('string');
      expect(d.view.ops['crop'], `${lang} view.ops.crop`).toBeUndefined();
    }
  });
});

describe('UT-6549 視点の操作のボタンとパネルの原文と辞書: プライマリが 3 つの段(カメラ・向き・固定。カメラはオービット・平行投影の 2 つで、クロップは 2026-11-07 に帯の独立したボタンへ移した)を今までのボタンと同じ条件で組み、パネルは選択肢をアイコン + 下に文字で並べ、ボタンは固定の間その固定のアイコン', () => {
  it('原文', () => {
    const vp = read('app/viewport.ts');
    for (const s of [
      '<sv-view-ops-menu [lock]="viewLock()" [groups]="viewOps()" (chosen)="viewOp($event)" />',
      "{ id: 'view-orbit', label: 'view.orbit', title: 'view.orbit', icon: 'orbit', on: this.dollhouse.isOrbit(), disabled: noBox || lock !== 'none' }",
      "{ id: 'view-projection', label: 'view.ops.ortho', title: 'view.projectionTitle', icon: 'projection', on: this.ortho(), disabled: noBox || plan }",
      "orientOps(ORIENT_BUTTONS, noBox || plan || lock !== 'none')",
      'lockOps(lock, noBox || plan)',
      "this.dollhouse.setCamera(this.dollhouse.isOrbit() ? 'firstPerson' : 'orbit')",
    ])
      expect(vp, s).toContain(s);
    expect(vp).not.toContain("id: 'view-crop'");
    // スペースクリアのセッションの間も向き・固定を押せる(hide-volume 機能設計 §62.4.8)。
    expect(vp).not.toMatch(/(orientOps|lockOps)\([^)]*hide\.editing/);
    expect(read('app/view-ops-menu.ts')).not.toMatch(/'crop(-own|-linked)?'/);
    // 視点の操作は点群の表示の間だけ出す。
    expect(vp).toMatch(/@if \(panoView\.kind\(\) === 'cloud'\) \{\s*<sv-view-ops-menu /);
    const menu = read('app/view-ops-menu.ts');
    for (const s of [
      "[attr.data-testid]=\"prefix() + 'view-ops'\"",
      "[attr.data-testid]=\"prefix() + 'view-ops-panel'\"",
      '[attr.data-testid]="prefix() + it.id"',
      "[class.on]=\"lock() !== 'none'\"",
      '<sv-view-lock-icon [name]="l" />',
      '<sv-orient-icon [name]="orientOf(it.icon)" />',
      '<span>{{ i18n.t(it.label) }}</span>',
      '[attr.aria-pressed]="it.on"',
      '[disabled]="it.disabled"',
      "'(pointerenter)': 'menu.enter()'",
      "'(pointerleave)': 'menu.leave()'",
      "'(document:keydown.escape)': 'menu.close()'",
      'grid-auto-rows: 44px',
    ])
      expect(menu, s).toContain(s);
  });
  it('辞書', () => {
    for (const lang of ['ja', 'en']) {
      const view = (JSON.parse(read(`i18n/${lang}.json`)) as { view: Record<string, unknown> & { ops: Record<string, unknown> } }).view;
      for (const k of ['menu', 'camera', 'ortho', 'top', 'bottom', 'side', 'bird', 'lockTop', 'lockBottom', 'lockSide']) expect(typeof view.ops[k], `${lang} view.ops.${k}`).toBe('string');
      expect(typeof view['dollhouseDisplay'], `${lang} view.dollhouseDisplay`).toBe('string');
    }
  });
});

describe('UT-6545 副ペインのロケーションマーカーはプライマリと同じ印を 3D 表示に描かせ、遮蔽はペインの表示設定で合成する(2D の円盤を描かない)', () => {
  it('原文', () => {
    const pane = read('app/pane-3d.ts');
    expect(pane).toContain("const marks = s.view.markers ? this.host().marks() : null;");
    expect(pane).toContain('const occlude = d.markerOcclusion && !view.panoOn;');
    expect(pane).toContain('marks.before(camera, heightPx, occlude)');
    expect(pane).toContain('marks.screenGroups(camera, w, h)');
    expect(pane).not.toContain('ctx.ellipse(');
    const engine = readFileSync(join(ROOT, 'view', 'view-engine.ts'), 'utf8');
    expect(engine).toContain('readonly marks?: SubViewMarks;');
    expect(engine).toContain('composite.target(dw, dh)');
    expect(engine).toContain("composite.compose(renderer, { scene: marks.scene, before: () => marks.before(vh) }, f.camera);");
    const pvc = readFileSync(join(ROOT, 'view', 'pano-view-controller.ts'), 'utf8');
    expect(pvc).toContain('subViewMarks(): SubViewMarks');
    expect(pvc).toContain('this.#markers.setGroups(visible, this.#show && (current !== null || this.#drawCloud));');
    expect(pvc).toContain("if (!this.#show) return null;");
    // 遮蔽はペインごとの表示設定で、入切は帯のアイコンボタン(表示設定のパネルには置かない。全ペイン共通の項目は無い)。
    const panel = read('app/display-panel.ts');
    expect(panel).not.toContain('marker-occlusion');
    expect(panel).not.toContain('SharedDisplay');
    expect(read('app/view-toolbar.ts')).toContain("emit({ kind: 'occlusion' })");
    expect(pane).toContain("case 'occlusion':");
    expect(read('app/viewport.ts')).toContain('data-testid="pano-markers-occlusion"');
  });
});
