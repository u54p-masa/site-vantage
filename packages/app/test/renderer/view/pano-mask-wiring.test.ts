// パノラマのマスクの持ち手と層の配線(詳細設計 §73.23.1・§73.23.3。単体試験仕様 test-unit/mask-8.yml の UT-9696)。
// PanoViewController と Viewport の配線は原文で見る(pano-overlay.test.ts と同じ流儀)。
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';

const read = (p: string): string => readFileSync(join(process.cwd(), 'src/renderer', p), 'utf8');
const PANO = read('view/pano-view-controller.ts');
const VIEWPORT = read('app/viewport.ts');

describe('UT-9696 パノラマの表示の配線: 層の置き場・拡大鏡・クリックとキーの振り分け・Viewport の載せ方', () => {
  it('a. PanoViewController は層を持ち、描くたびに写真の球と同じ置き方で置き、捨てるときに捨てる', () => {
    expect(PANO).toContain('this.#maskLayer = new PanoMaskLayer(deps.engine.scene, { camera: () => deps.engine.camera, size: () => ({ width: deps.engine.width, height: deps.engine.height }) });');
    expect(PANO).toContain('this.#maskLayer.place([p.x, p.y, p.z], (camera.near + camera.far) / 2);');
    expect(PANO).toContain('this.#maskLayer.dispose();');
    expect(PANO).toMatch(/get maskLayer\(\): PanoMaskLayer \{\n\s+return this\.#maskLayer;/);
  });
  it('b. 拡大鏡は、計測の道具か、パノラマのマスクを置いている間', () => {
    expect(PANO).toMatch(/#toolCursor\(\): boolean \{\n\s+return this\.#measuring\(\) \|\| this\.#deps\.site\.panoMask\?\.active\(\) === true;/);
    expect(PANO).toContain("if (at === null || canvas === null || !this.#toolCursor() || this.#deps.magnifierOn?.() === false) {");
    expect(PANO).not.toMatch(/this\.#measuring\(\) \|\| this\.#magnifier\.shown/);
    expect(PANO.match(/this\.#toolCursor\(\) \|\| this\.#magnifier\.shown !== null/g)).toHaveLength(2);
  });
  it('c. 置いている間の 3 px 以内のクリックは計測・印・面より先にパノラマのマスクへ渡す。ダブルクリックは持ち手が受けたら POI へ移らない', () => {
    const up = PANO.slice(PANO.indexOf('const up = (e: PointerEvent): void => {'), PANO.indexOf('const cancel = (e: Event): void => {'));
    const at = up.indexOf('if (panoMask !== null && panoMask.active()) {');
    expect(at).toBeGreaterThan(up.indexOf('if (p.moved > CLICK_MOVE_PX) return;'));
    expect(at).toBeLessThan(up.indexOf('if (measure !== null && measure.active) {'));
    expect(up).toContain('if (isPlainLeft(how)) panoMask.click(x, y, performance.now(), how);');
    const dbl = PANO.slice(PANO.indexOf('const dbl = (e: MouseEvent): void => {'), PANO.indexOf('const key = (e: KeyboardEvent): void => {'));
    const own = dbl.indexOf('if (this.#deps.site.panoMask?.dblclick?.(px, py) === true) return;');
    expect(own).toBeGreaterThan(dbl.indexOf('if (this.#measuring()) return;'));
    expect(own).toBeLessThan(dbl.indexOf('this.#deps.site.panoClaim?.dblclick?.(px, py);'));
  });
  it('d. Escape(取った押下が無いとき、ドラッグの取り消し・メニュー・計測より先)と Enter はパノラマのマスクへ先に問う', () => {
    const key = PANO.slice(PANO.indexOf('const key = (e: KeyboardEvent): void => {'), PANO.indexOf('const opts = { capture: true } as const;'));
    const esc = key.indexOf("if (claimed === null && this.#deps.site.panoMask?.key('Escape') === true) return;");
    expect(esc).toBeGreaterThan(key.indexOf("if (e.key === 'Escape') {"));
    expect(esc).toBeLessThan(key.indexOf('if (claimed !== null && claimed.dragging === true) {'));
    expect(key).toContain("} else if (e.code === 'Enter' && this.#deps.site.panoMask?.key('Enter') === true) {");
  });
  it('e. Viewport は持ち手を計測のギズモの後に載せ(列の先頭)、描くたびに frame と層の更新を行い、塗りは panoMaskFill に従う', () => {
    expect(VIEWPORT.indexOf('this.#startPanoMask(engine, controller);')).toBeGreaterThan(VIEWPORT.indexOf('this.#startMeasureGizmo(engine, controller);'));
    expect(VIEWPORT).toContain('controller.usePanoMask(input)');
    const body = VIEWPORT.slice(VIEWPORT.indexOf('#startPanoMask(engine: ViewEngine, controller: SiteViewController): void {'));
    expect(body).toContain('input.frame();');
    expect(body).toMatch(/pano\.maskLayer\.update\(\s*input\.layerState\(\{ masks: this\.mask\.effectiveMasks2d\(\), outlined: this\.mask\.outlined\(\), hoverId: this\.mask\.hoverId\(\), fill: this\.#maskPreview\.panoMaskFill\(\) \}\)/);
  });
});
