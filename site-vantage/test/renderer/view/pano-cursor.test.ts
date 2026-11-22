// pano-cursor.ts の純関数と定数、PanoViewController・Viewport の配線の原文(詳細設計 §21.4.18、機能設計 §20.3.8・§20.3.9。単体試験仕様 test-unit/pano-marks.yml)。
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { PANO_CURSOR_COLOR, PANO_CURSOR_HEIGHT_M, PANO_CURSOR_MAX_PX, PANO_CURSOR_OPACITY, PANO_CURSOR_RADIUS_M, PANO_CURSOR_SEGMENTS, PANO_CURSOR_SIDE_ROWS, panoCursorScale, panoCursorSidePixels } from '../../../src/renderer/view/pano-cursor.ts';

const read = (p: string): string => readFileSync(join(process.cwd(), 'src/renderer', p), 'utf8');

describe('UT-4348 円盤は IVION の PickedPoint と同じ寸法・色・側面の模様で、画面の直径が 50 px を超えるときだけ縮める', () => {
  it('a 定数 b 拡大率 c 側面の画素の並び d 作りの原文', () => {
    expect([PANO_CURSOR_RADIUS_M, PANO_CURSOR_SEGMENTS, PANO_CURSOR_HEIGHT_M, PANO_CURSOR_OPACITY, PANO_CURSOR_COLOR, PANO_CURSOR_MAX_PX]).toEqual([0.15, 24, 0.05, 0.5, 0xffffff, 50]);
    // b. 半径 25 px までは 1、超えたら直径 50 px に縮める。無効な値は 1。
    expect(panoCursorScale(10)).toBe(1);
    expect(panoCursorScale(25)).toBe(1);
    expect(panoCursorScale(50)).toBe(0.5);
    expect(panoCursorScale(100, 20)).toBe(0.1);
    for (const v of [0, -1, Number.NaN, Number.POSITIVE_INFINITY]) expect(panoCursorScale(v)).toBe(1);
    // c. 上から: 灰・透明・透明・白・透明・灰・透明・透明。テクスチャは行 0 が下なので逆順に詰める。
    expect(PANO_CURSOR_SIDE_ROWS).toEqual([
      [155, 155, 155, 230],
      [0, 0, 0, 0],
      [0, 0, 0, 0],
      [255, 255, 255, 255],
      [0, 0, 0, 0],
      [156, 156, 156, 231],
      [0, 0, 0, 0],
      [0, 0, 0, 0],
    ]);
    const px = panoCursorSidePixels();
    expect(px.length).toBe(32);
    expect([...px.slice(28, 32)]).toEqual([155, 155, 155, 230]);
    expect([...px.slice(16, 20)]).toEqual([255, 255, 255, 255]);
    expect([...px.slice(8, 12)]).toEqual([156, 156, 156, 231]);
    expect([...px.slice(0, 4)]).toEqual([0, 0, 0, 0]);
    // d. 円は深度を比べず常に手前、側面は開いた筒を z 軸へ回し、円の法線を面の法線へ向ける(lookAt。up は +z)。
    const src = read('view/pano-cursor.ts');
    expect(src).toContain('new CircleGeometry(PANO_CURSOR_RADIUS_M, PANO_CURSOR_SEGMENTS)');
    expect(src).toContain('new CylinderGeometry(PANO_CURSOR_RADIUS_M, PANO_CURSOR_RADIUS_M, PANO_CURSOR_HEIGHT_M, PANO_CURSOR_SEGMENTS, 1, true)');
    expect(src).toContain('sideGeometry.rotateX(Math.PI / 2)');
    expect(src.split('depthTest: false, depthWrite: false').length - 1).toBe(2);
    expect(src).toContain('this.group.up.set(0, 0, 1)');
    expect(src).toContain('this.group.lookAt(this.#target)');
    expect(src).toContain("this.group.name = 'pano-cursor'");
  });
});

describe('UT-4349 パノラマの表示は右ボタンを 3 px 以内で離すと奥行きの面を当たりにメニューを開き、押下・Escape・ホイールはメニューを閉じるだけにし、Viewport は 3D モデルを置けるときだけ開く', () => {
  it('PanoViewController と Viewport の原文', () => {
    const c = read('view/pano-view-controller.ts');
    // 右ボタンの押下は menuPress に取り、離したときに 3 px 以内なら events.menu(奥行きの面の当たり)。
    expect(c).toContain('if (e.button === 2) {');
    expect(c).toContain('if (m.moved <= CLICK_MOVE_PX) this.#deps.events.menu?.(m.x, m.y, this.#hitAt(m.x, m.y));');
    expect(c).toContain("return s === null ? null : { point: s.point, depth: s.distance, source: 'pano', normal: s.normal };");
    // メニューが開いている間は、押下・Escape・ホイールで閉じるだけ(Escape で点群の表示へ戻らない)。
    expect(c.split('if (this.#deps.menuOpen?.() === true)').length - 1).toBe(3);
    expect(c).toContain("if (this.#deps.menuOpen?.() === true) this.#deps.events.closeMenu?.();\n        // 計測(点のドラッグの取りやめ・置いている計測をやめる・道具を外す)を先に受ける(詳細設計 §13.15.2)。\n        else if (this.#deps.site.measure?.key('Escape') === true) return;\n        else if (this.#deps.events.escape?.() !== true) this.#deps.events.back();");
    // カーソルの円盤は canvas の上で面へ置き、外れたら消し、パノラマの表示を出るときも消す。描き直しは印の重ねだけ。
    expect(c).toContain('this.#updateCursor(onCanvas(e) ? local(e) : null);');
    expect(c).toContain('if (this.#cursor.set(at === null ? null : this.surfaceAt(at[0], at[1]))) this.#overlay.requestRender();');
    expect(c).toContain('exit(): void {\n    this.#cursor.set(null);');
    expect(c).toContain('this.#cursor.update(deps.engine.activeCamera, deps.engine.height);');
    // 面は今のパノラマの奥行きの画像と視点の光線から(別のパノラマの奥行きは使わない)。
    expect(c).toContain('if (pano === null || depth === null || depth.imageId !== pano.imageId || cam === null) return null;');
    expect(c).toContain('return panoSurfaceAlong(depth.depth, pano.quaternion, pano.position, dir);');
    const v = read('app/viewport.ts');
    // スペースクリアの項目(clear)を足した後も、3D モデルを置けるとき(place)か点群の当たりで追加を始められるときだけ開く(hide-volume 詳細設計 §62.22)。
    expect(v).toContain('if (place || clear !== null) this.menu.set({ x, y, hit, place, clear });');
    expect(v).toContain('closeMenu: () => this.closeMenu(),');
    expect(v).toContain('menuOpen: () => this.menu() !== null,');
    // 配置の手がかりの法線は、点群の当たりだけ fitPlaneAt で、メッシュとパノラマの面は持っている法線。
    expect(v).toContain("const normal = hit.source === 'cloud' ? fitPlaneAt(controller.view.drawnNodes(), query, hit.point).normal : (hit.normal ?? null);");
  });
});

describe('UT-1537 パノラマの表示は canvas の押下を見回し・メニューより先に site.panoClaim へ問い、取った押下の移動・離す・取り消し・Escape を渡し、押していない移動をホバーとして渡す(詳細設計 §21.4.3、機能設計 §20.3.5)', () => {
  it('PanoViewController と SiteViewController の原文', () => {
    const c = read('view/pano-view-controller.ts');
    const down = c.slice(c.indexOf('const down = (e: PointerEvent): void => {'), c.indexOf('const move = (e: PointerEvent): void => {'));
    // メニューを閉じる分岐の後、右ボタンの menuPress より先に持ち手へ問う。
    const ask = down.indexOf('if (claim.down(cx, cy, performance.now(), { button: e.button, shift: e.shiftKey, ctrl: e.ctrlKey || e.metaKey, alt: e.altKey, pointerId: e.pointerId })) {');
    expect(ask).toBeGreaterThan(down.indexOf('this.#deps.events.closeMenu?.();'));
    expect(ask).toBeLessThan(down.indexOf('if (e.button === 2) {'));
    expect(down).toContain('const claim = this.#deps.site.panoClaim ?? null;');
    expect(down).toContain('claimed = claim;\n          return;');
    // 取った押下は移動・離す・取り消しを先に渡す(見回し・印・POI のクリックにしない)。
    expect(c).toContain('if (claimed !== null) {\n        stop(e);\n        const [x, y] = local(e);\n        claimed.move(x, y);\n        return;\n      }');
    expect(c).toContain('c.up(x, y, performance.now());\n        return;');
    expect(c).toContain('c.cancel();\n        if (onCanvas(e)) stop(e);\n        return;');
    // Escape はドラッグ中なら取り消しだけ(back しない)。
    expect(c).toContain('if (claimed !== null && claimed.dragging === true) {\n          const c = claimed;\n          claimed = null;\n          c.cancel();\n        } else if (this.#deps.menuOpen?.() === true)');
    // 押していない間の移動はホバー(canvas の外は null)。
    expect(c).toContain('if (onCanvas(e)) this.#deps.site.panoClaim?.hover(hx, hy);\n        else this.#deps.site.panoClaim?.hover(null, null);');
    // SiteViewController は 3D モデルのギズモの持ち手をカーソルを当て直す包みでパノラマの表示の持ち手の列へ入れる(スペースクリアのセッションは UT-7494)。
    const s = read('view/site-view-controller.ts');
    expect(s).toContain('const gizmo = model3d.gizmoClaim === undefined ? null : this.#cursorAfter(model3d.gizmoClaim);\n    if (gizmo !== null) this.#panoClaims.push(gizmo);');
  });
});

describe('UT-7496 パノラマの表示の dblclick は POI への移動の前に site.panoClaim の dblclick へ渡し、入力の欄でない Delete・Backspace は panoClaim の key が受けたら既定の動作を止め、Viewport はスペースクリアの持ち手へ地の源 groundPickable を渡す(詳細設計 §21.4.3・§62.18、機能設計 §20.3.5)', () => {
  it('PanoViewController と Viewport の原文', () => {
    const c = read('view/pano-view-controller.ts');
    const dbl = c.slice(c.indexOf('const dbl = (e: MouseEvent): void => {'), c.indexOf('const key = (e: KeyboardEvent): void => {'));
    // パノラマの表示の間だけ(止めた後)、持ち手の dblclick の後に今までどおり POI への移動を呼ぶ(点群の表示も両方行う)。
    const ask = dbl.indexOf('this.#deps.site.panoClaim?.dblclick?.(px, py);');
    expect(ask).toBeGreaterThan(dbl.indexOf('stop(e);\n        const [px, py] = local(e);'));
    expect(ask).toBeLessThan(dbl.indexOf('this.#deps.events.poiDouble?.(px, py);'));
    const key = c.slice(c.indexOf('const key = (e: KeyboardEvent): void => {'), c.indexOf('const opts = { capture: true } as const;'));
    // 入力の欄の上のキーは見ない(ownsKey)。Escape の分岐の後で、Delete・Backspace だけを持ち手へ問う。
    expect(key).toContain('if (this.#current === null || !ownsKey(e.target)) return;');
    expect(key).toContain("} else if ((e.code === 'Delete' || e.code === 'Backspace') && this.#deps.site.panoClaim?.key(e.code) === true) {");
    expect(key.indexOf("e.code === 'Delete'")).toBeGreaterThan(key.indexOf("if (e.key === 'Escape') {"));
    expect(key).toContain('e.preventDefault();\n      }');
    // スペースクリアの持ち手は呼ぶたびに SiteViewController.groundPickable を読む(パノラマの表示の間は奥行きの画像の面)。
    const v = read('app/viewport.ts');
    expect(v).toContain('groundPickable: () => controller.groundPickable,');
    expect(v).not.toContain('cloudPickable: controller.cloudPickable,');
  });
});

describe('UT-1540 パノラマの表示の印に当たらない左クリックは、面のクリック・POI のクリックより先に site.panoClick へ渡し、その後も面のクリック・POI のクリックを今までどおり渡し、再配置のモードの間は印を当たりにしない(詳細設計 §21.4.3、機能設計 §20.3.5)', () => {
  it('PanoViewController と Viewport の原文', () => {
    const c = read('view/pano-view-controller.ts');
    const up = c.slice(c.indexOf('const up = (e: PointerEvent): void => {'), c.indexOf('const cancel = (e: Event): void => {'));
    // 3 px を超えたドラッグ(見回し)は先に返し、印の当たり(再配置のモードの間は無し)の後で印に当たらないときだけ渡す。
    const click = up.indexOf('this.#deps.site.panoClick(x, y, performance.now());');
    expect(click).toBeGreaterThan(up.indexOf('if (p.moved > CLICK_MOVE_PX) return;'));
    expect(click).toBeGreaterThan(up.indexOf('const id = this.#deps.relocating() ? null : this.markerAt(x, y);'));
    expect(up).toContain("else if (id === null) {\n        this.#deps.site.panoClick(x, y, performance.now());\n        // 道具を選んでいないクリックはラベルでの計測の選び・選びの解除(点群の表示と同じ。詳細設計 §13.15.2)。\n        measure?.click(x, y, performance.now(), how);\n        if (this.#deps.events.surfaceClick?.(x, y, this.#hitAt(x, y)) !== true) this.#deps.events.poiPointer?.({ kind: 'click', x, y });\n      }");
    // パノラマの表示の印のホバーも再配置のモードの間は当てない。
    expect(c).toContain('(this.#current !== null ? !this.#deps.relocating() && !this.#measuring() : !this.#deps.blocked()) ? this.#targetAt(x, y) : null;');
    // site の口は SiteViewController の実物の panoClick から取る(任意の口にしない)。
    expect(c).toContain("'cameraKind' | 'panoClick'>");
    // Viewport は再配置のモードと、奥行きの画像の面を渡す。
    const v = read('app/viewport.ts');
    expect(v).toContain("relocating: () => this.#scene.mode() === 'relocate',");
    expect(v).toContain('controller.setPanoSurface((x, y) => pano.surfaceAt(x, y));');
  });
});
