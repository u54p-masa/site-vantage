// ビューの固定の選択肢・副ペイン・飛ぶ口の原文と辞書(詳細設計 §60.3〜§60.6。単体試験仕様 test-unit/view-lock.yml)。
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

describe('UT-6711 固定の選択肢の原文と辞書: 4 つの選択肢を視点の操作のパネルの向きの段の後に置いて setViewLock へ配線し、向き・ドールハウス・オービットを固定の間に無効にし、アイコンと辞書がバードを持つ', () => {
  it('原文', () => {
    const vp = read('app/viewport.ts');
    for (const s of [
      'lockOps(lock, noBox || plan || pano)',
      "const pano = this.panoView.kind() !== 'cloud';",
      "else if (op.kind === 'lock') this.toggleViewLock(op.lock);",
      "setViewLock(this.viewLock() === lock ? 'none' : lock)",
      'viewLockChanged: (lock) => this.viewLock.set(lock)',
    ])
      expect(vp, s).toContain(s);
    // 段は向きの段の後。スペースクリアの編集の間も押せる。
    expect(vp.indexOf('lockOps(lock')).toBeGreaterThan(vp.indexOf('orientOps(ORIENT_BUTTONS'));
    expect(vp).not.toMatch(/lockOps\([^)]*hide\.editing/);
    // 固定の間はオービット・向き・ドールハウス(表示設定のパネルの行)を押せない。平行投影は押せる。
    expect(vp).toMatch(/id: 'view-orbit'[^}]*disabled: [^}]*lock !== 'none'/);
    expect(vp).toContain("orientOps(ORIENT_BUTTONS, noBox || plan || lock !== 'none' || pano)");
    expect(vp).toMatch(/dollhouseRow = computed\(\(\) => \(\{ on: this\.dollhouse\.isDollhouse\(\), disabled: [^}]*this\.viewLock\(\) !== 'none' \}\)\)/);
    expect(vp).not.toMatch(/id: 'view-projection'[^}]*lock/);
    const menu = read('app/view-ops-menu.ts');
    for (const s of [
      "VIEW_LOCK_OPS: readonly ViewLockOn[] = ['top', 'bottom', 'side', 'bird']",
      "id: 'view-lock-' + b",
      'on: lock === b',
      "top: { title: 'view.lockTop', label: 'view.ops.lockTop' }",
      "bottom: { title: 'view.lockBottom', label: 'view.ops.lockBottom' }",
      "side: { title: 'view.lockSide', label: 'view.ops.lockSide' }",
      "bird: { title: 'view.lockBird', label: 'view.ops.lockBird' }",
      'title: VIEW_OPS_TITLES.lock',
      "lock: 'view.lockLabel'",
    ])
      expect(menu, s).toContain(s);
    const icon = read('app/view-lock-icon.ts');
    for (const s of ["selector: 'sv-view-lock-icon'", "export type LockIconName = 'top' | 'bottom' | 'side' | 'bird';", 'ORIENT_ICONS[this.name()]', "@if (name() === 'side' || name() === 'bird') {", '[attr.d]="arc"']) expect(icon, s).toContain(s);
  });
  it('辞書', () => {
    for (const lang of ['ja', 'en']) {
      const view = (JSON.parse(read(`i18n/${lang}.json`)) as { view: Record<string, unknown> & { ops: Record<string, unknown> } }).view;
      for (const k of ['lockLabel', 'lockTop', 'lockBottom', 'lockSide', 'lockBird']) expect(typeof view[k], `${lang} view.${k}`).toBe('string');
      for (const k of ['lockTop', 'lockBottom', 'lockSide', 'lockBird']) expect(typeof view.ops[k], `${lang} view.ops.${k}`).toBe('string');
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
