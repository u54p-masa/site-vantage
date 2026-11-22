// ビューの固定の鍵と組・副ペイン・飛ぶ口の原文と辞書(詳細設計 §60.3〜§60.6・§58.17。単体試験仕様 test-unit/view-lock.yml)。
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';

const ROOT = join(process.cwd(), 'src', 'renderer');
const read = (p: string): string => readFileSync(join(ROOT, p), 'utf8');

/** 原文から `name(` で始まるメソッド(か関数)の本体を、括弧の対応で切り出す。 */
function body(src: string, head: string): string {
  const at = src.indexOf(head);
  expect(at, head).toBeGreaterThanOrEqual(0);
  const open = src.indexOf('{', src.indexOf(')', at));
  let depth = 0;
  for (let i = open; i < src.length; i++) {
    if (src[i] === '{') depth++;
    else if (src[i] === '}' && --depth === 0) return src.slice(open + 1, i);
  }
  return src.slice(open + 1);
}

describe('UT-6711 固定の鍵の原文と辞書: 4 つの鍵を向きのボタンと組にして setViewLock へ配線し、向き・ドールハウス・オービットを固定の間に無効にし、鍵は固定の間も押せ、アイコンと辞書がバードを持つ', () => {
  it('原文', () => {
    const vp = read('app/viewport.ts');
    for (const s of [
      "pairs: viewOpsPairs(lock, noBox || plan || lock !== 'none' || pano, noBox || plan || pano)",
      "const pano = this.panoView.kind() !== 'cloud';",
      "else if (op.kind === 'lock') this.toggleViewLock(op.lock);",
      "setViewLock(this.viewLock() === lock ? 'none' : lock)",
      'viewLockChanged: (lock) => this.viewLock.set(lock)',
    ])
      expect(vp, s).toContain(s);
    // 鍵の条件(3 つ目の引数)に固定とスペースクリアの編集が無い(固定の間も、スペースクリアのセッションの間も押せる)。
    const lockArg = /viewOpsPairs\(lock, [^,]+, ([^)]*)\)/.exec(vp)?.[1] ?? '';
    expect(lockArg).toBe('noBox || plan || pano');
    expect(vp).not.toMatch(/viewOpsPairs\([^)]*hide\.editing/);
    // 固定の間はオービット・向き・ドールハウス(表示設定のパネルの行)を押せない。平行投影は押せる。
    expect(vp).toMatch(/id: 'view-orbit'[^}]*disabled: [^}]*lock !== 'none'/);
    expect(vp).toMatch(/dollhouseRow = computed\(\(\) => \(\{ on: this\.dollhouse\.isDollhouse\(\), disabled: [^}]*this\.viewLock\(\) !== 'none' \}\)\)/);
    expect(vp).not.toMatch(/id: 'view-projection'[^}]*lock/);
    const menu = read('app/view-ops-menu.ts');
    for (const s of [
      "VIEW_LOCK_OPS: readonly (ViewLockOn & OrientButton)[] = ['top', 'bottom', 'side', 'bird']",
      "lock: { id: 'view-lock-' + b, label: null, title: LOCK_TITLES[b], icon: 'lock', on: lock === b, disabled: lockDisabled }",
      'active: lock === b',
      "top: 'view.lockTop'",
      "bottom: 'view.lockBottom'",
      "side: 'view.lockSide'",
      "bird: 'view.lockBird'",
    ])
      expect(menu, s).toContain(s);
    const icon = read('app/view-lock-icon.ts');
    for (const s of ["selector: 'sv-view-lock-icon'", "export type LockIconName = 'top' | 'bottom' | 'side' | 'bird';", 'ORIENT_ICONS[this.name()]', "@if (name() === 'side' || name() === 'bird') {", '[attr.d]="arc"']) expect(icon, s).toContain(s);
  });
  it('辞書', () => {
    for (const lang of ['ja', 'en']) {
      const view = (JSON.parse(read(`i18n/${lang}.json`)) as { view: Record<string, unknown> }).view;
      for (const k of ['lockTop', 'lockBottom', 'lockSide', 'lockBird']) expect(typeof view[k], `${lang} view.${k}`).toBe('string');
    }
  });
});

describe('UT-8671 ViewOpsPanel の組の原文: 組は role=group・向きの題の読み上げ名・クラス pair-<向き> と active を持ち、鍵は aria-pressed・題が固定の題・13 px の錠前だけで、組は残りの幅と 20 px の 2 列、段の題を描かない', () => {
  it('原文', () => {
    const panel = read('app/view-ops-panel.ts');
    for (const s of [
      'readonly ops = input.required<ViewOpsContent>();',
      '@for (it of ops().camera; track it.id)',
      '@for (p of ops().pairs; track p.id)',
      '<div class="pair" [class]="\'pair-\' + p.id" [class.active]="p.active" role="group" [attr.aria-label]="i18n.t(p.orient.title)">',
      '<button type="button" class="shortcut" [attr.data-testid]="prefix() + p.orient.id" [disabled]="p.orient.disabled"',
      '<sv-orient-icon [name]="p.id" />',
      '.pair { min-width: 0; display: grid; grid-template-columns: minmax(0, 1fr) 20px;',
      'border: 1px solid var(--border); border-radius: 4px;',
      'border-left: 1px solid var(--border);',
      '.lock-icon { flex: none; width: 13px; height: 13px;',
      '.pair.active { border-color: var(--accent);',
      '.pair.active .shortcut:disabled { opacity: 1; color: var(--accent); }',
    ])
      expect(panel, s).toContain(s);
    // 鍵: aria-pressed に入切、title と aria-label に鍵の題、20 × 20 の錠前。字と aria-describedby を持たず、種類ごとの固定のアイコンを使わない。
    const at = panel.indexOf('class="lock"');
    const lock = panel.slice(panel.lastIndexOf('<button', at), panel.indexOf('</button>', at));
    for (const s of ['[attr.data-testid]="prefix() + p.lock.id"', '[attr.aria-pressed]="p.lock.on"', '[disabled]="p.lock.disabled"', '[title]="i18n.t(p.lock.title)"', '[attr.aria-label]="i18n.t(p.lock.title)"', '<svg class="lock-icon" viewBox="0 0 20 20"']) expect(lock, s).toContain(s);
    for (const s of ['<span', 'p.lock.label', 'aria-describedby']) expect(lock, s).not.toContain(s);
    expect(panel).not.toContain('sv-view-lock-icon');
    expect(panel).not.toContain('ViewLockIcon');
    // 段の題を描かない。
    for (const s of ['group-title', 'g.title', 'groups()']) expect(panel, s).not.toContain(s);
  });
});

describe('UT-8672 除いた辞書キーと型: 段の題のキー 3 つと固定の短い名前のキー 4 つが ja / en の辞書と視点の操作の部品の原文に無く、旧い段の型と組み立ての名前が原文に無い', () => {
  /** 除いたキー(詳細設計 §60.6 の辞書の項)。 */
  const REMOVED = [['view', 'ops', 'camera'], ['view', 'orientLabel'], ['view', 'lockLabel'], ['view', 'ops', 'lockTop'], ['view', 'ops', 'lockBottom'], ['view', 'ops', 'lockSide'], ['view', 'ops', 'lockBird']];
  const SOURCES = ['app/view-ops-menu.ts', 'app/view-ops-panel.ts', 'app/view-ops-floating.ts', 'app/viewport.ts', 'app/view-toolbar.ts'];
  it('辞書', () => {
    for (const lang of ['ja', 'en']) {
      const dict = JSON.parse(read(`i18n/${lang}.json`)) as Record<string, unknown>;
      for (const path of REMOVED) {
        const v = path.reduce<unknown>((o, k) => (o !== null && typeof o === 'object' ? (o as Record<string, unknown>)[k] : undefined), dict);
        expect(v, `${lang} ${path.join('.')}`).toBeUndefined();
      }
      const view = dict['view'] as Record<string, unknown>;
      for (const k of ['lockTop', 'lockBottom', 'lockSide', 'lockBird', 'orientTop', 'orientBottom', 'orientSide', 'orientBird']) expect(typeof view[k], `${lang} view.${k}`).toBe('string');
    }
  });
  it('原文', () => {
    for (const f of SOURCES) {
      const src = read(f);
      for (const path of REMOVED) expect(src, `${f} ${path.join('.')}`).not.toContain(`'${path.join('.')}'`);
      for (const s of ['ViewOpsGroup', 'VIEW_OPS_TITLES', 'orientOps', 'lockOps']) expect(src, `${f} ${s}`).not.toContain(s);
    }
  });
});

describe('UT-8622 副ペインの部品の原文: 解けた固定と、パノラマへ入るときの固定の解除を viewLock: none として保存し、点群の表示のロケーションマーカーの押下はナビゲータの flyTo だけでカメラの種類と投影を変えない', () => {
  it('原文', () => {
    const pane = read('app/pane-3d.ts');
    // パノラマへ入る分岐は、固定していれば同じ viewChange に viewLock: 'none' を入れる。
    expect(pane).toContain("this.viewChange.emit(a.source === 'pano' && v.viewLock !== 'none' ? { source: a.source, viewLock: 'none' } : { source: a.source })");
    // 解けた固定を保存する。
    expect(pane).toContain("lockChanged: () => this.viewChange.emit({ viewLock: 'none' })");
    // 点群の表示のマーカーの押下は flyTo だけで、nav・projection を出さない。
    const up = body(pane, '#up(e: PointerEvent)');
    expect(up).toContain('view.navigator.flyTo(');
    expect(up).not.toMatch(/viewChange\.emit\([^)]*(nav|projection)/);
    expect(up).not.toContain('view.navigator.set(');
    // サイトの替わりで固定を解く処理を持たない。
    expect(pane).not.toMatch(/viewLock: 'none', nav/);
    const pv = read('view/pane-view.ts');
    expect(pv).toMatch(/lockReleased: \(\) => \{\s*this\.#matchCameraKind\(\);\s*deps\.lockChanged\?\.\('none'\);/);
  });
});

describe('UT-8627 飛ぶ口の原文: プライマリの飛ぶ口はどれもナビゲータの flyTo か #lookAt を通り、#lookAt と flyTo は lockTransit を先に通し、固定へ入り直す処理を持たない', () => {
  it('原文', () => {
    const svc = read('view/site-view-controller.ts');
    for (const m of ['fitPoints(points: readonly MeasurePoint[])', 'fitSphere(center: Vec3, radius: number)', 'placeViewAt(camera: CloudCamera, target: Vec3)']) expect(body(svc, m), m).toContain('this.#lookAt(');
    expect(body(svc, '#lookAt(next: CloudCamera, center: Vec3)')).toContain('this.navigator.lockTransit(next)');
    for (const m of ['focusPoi(id: number)', 'flyToPlate(target: FlyTarget)']) expect(body(svc, m), m).toContain('this.navigator.flyTo(');
    expect(svc).not.toContain('#relock');
    const nav = read('view/cloud-navigator.ts');
    // flyTo の本体の最初の処理が lockTransit(コメントを除く)。
    const fly = body(nav, 'flyTo(target: CloudCamera)').replace(/^\s*\/\/.*$/gm, '').trim();
    expect(fly.startsWith('const next = this.lockTransit(target);')).toBe(true);
    const vp = read('app/viewport.ts');
    const floor = vp.slice(vp.indexOf('protected readonly floorHost'), vp.indexOf('protected readonly floorHost') + 600);
    expect(floor).toContain('c.navigator.flyTo(');
    expect(body(read('view/pano-view-controller.ts'), 'visit(position: Vec3Tuple)')).toContain('nav.flyTo(');
  });
});
