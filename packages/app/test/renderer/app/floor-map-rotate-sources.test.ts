// 2D フロアマップの回転の配線の原文と辞書(詳細設計 §21.4.7。単体試験仕様 test-unit/floor-map-rotate.yml)。
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';

const ROOT = join(process.cwd(), 'src', 'renderer');
const read = (p: string): string => readFileSync(join(ROOT, p), 'utf8');

describe('UT-7813 <sv-floor-map> は写像・当たり・収め方・扇・クロップの箱のすべてに回転を通し、右ドラッグと Shift + 左ドラッグで回し、方位の 2 つのボタンを置く', () => {
  const src = read('app/floor-map.ts');
  it('1. 写像と当たりと収め方に FloorMapService.rotation を通し、回転 0 の写像の残りが無い', () => {
    expect(src).toContain('const toScreen = siteToScreenAffine(view, w, h, rotation);');
    expect(src).toContain('screenToSite(view, x, y, w, h, rotation)');
    expect(src).toContain('return screenToSite(view, x, y, w, h, this.map.rotation());');
    expect(src).toContain('const [sx, sy] = screenToSite(view, x, y, w, h, this.map.rotation());');
    expect(src).toContain('panMap(view, x - p.lastX, y - p.lastY, this.size()[1], this.map.rotation())');
    expect(src).toContain('zoomMap(view, x, y, e.deltaY, w, h, this.map.rotation())');
    expect(src).toContain('applyAffine(siteToScreenAffine(view, w, h, this.map.rotation()), x, y)');
    expect(src).toContain('this.#view.set(fitMapRect(rect, w / h, rotation));');
    expect(src).toContain('const [a0, a1] = fanScreenAngles(fan.heading, fan.spread, rotation);');
    expect(src).toContain('layoutMapCrop(cropBox, (x, y) => applyAffine(toScreen, x, y), rotation)');
    for (const s of ['screenToPlan(', 'panPlan(', 'fitPlanRect(', 'siteToScreenAffine(view, w, h)']) expect(src, s).not.toContain(s);
    // 描き直しは回転を追う。
    expect(src).toMatch(/this\.#view\(\);\s*this\.map\.rotation\(\);/);
  });
  it('2. 右ドラッグと Shift + 左ドラッグは他の操作より先に回すドラッグにし、離した時だけ保存し、Escape と取り消しで押した時の角度へ戻す', () => {
    const down = src.slice(src.indexOf('protected down(e: PointerEvent)'), src.indexOf('/** クロップの箱のドラッグの移動'));
    expect(down.indexOf('e.button === 2 || (e.button === 0 && e.shiftKey)')).toBeLessThan(down.indexOf('this.#cropHit(x, y)'));
    expect(src).toContain('const next = rotateMapDrag(d.start, [w / 2, h / 2], d.from, [x, y]);');
    expect(src).toContain('if (next !== null) this.map.setRotation(next, false);');
    expect(src).toContain('if (this.map.rotation() !== rd.start) this.map.setRotation(this.map.rotation(), true);');
    expect(src).toContain('this.map.setRotation(d.start, false);');
    expect(src).toContain('this.#rotateDrag === null)) return;');
  });
  it('3. 方位の 2 つのボタン: map-north は北を上、map-site-up は 0 へ短く動かし、一致している間は押した見た目', () => {
    const north = /<button[^>]*data-testid="map-north"[^>]*>/.exec(src)![0];
    expect(north).toContain('[class.on]="northOn()"');
    expect(north).toContain('[attr.aria-pressed]="northOn()"');
    expect(north).toContain("i18n.t('floorMap.northUp')");
    expect(north).toContain('(click)="turnTo(map.northUp())"');
    const site = /<button[^>]*data-testid="map-site-up"[^>]*>/.exec(src)![0];
    expect(site).toContain('[class.on]="siteUpOn()"');
    expect(site).toContain("i18n.t('floorMap.siteUp')");
    expect(site).toContain('(click)="turnTo(0)"');
    expect(src).toContain('protected readonly northOn = computed(() => this.map.rotation() === this.map.northUp());');
    expect(src).toContain('protected readonly siteUpOn = computed(() => this.map.rotation() === 0);');
    expect(src).toContain('this.map.setRotation(rotationTween(from, target, t), done);');
    expect(src).toContain('.dir.on {');
  });
  it('4. 設定の当て直しと保存の配線・試験の口', () => {
    const config = read('app.config.ts');
    expect(config).toContain('saveRotation: (rotation) => void settings.patch({ panels: { map: { rotation } } }),');
    expect(config).toMatch(/const savedRotation = computed\(\(\) => settings\.settings\(\)\.panels\.map\.rotation\);\s*effect\(\(\) => \{\s*const rotation = savedRotation\(\);\s*untracked\(\(\) => service\.syncRotation\(rotation\)\);/);
    expect(read('app/viewport.ts')).toContain('rotation: map.rotation(), northUp: map.northUp(), drawn };');
    const probe = readFileSync(join(process.cwd(), 'src', 'shared', 'test-probe.ts'), 'utf8');
    expect(probe).toMatch(/readonly rotation: number;\s*readonly northUp: number;/);
  });
});

describe('UT-7814 辞書は ja / en に方位の 2 つのボタンの文言を持つ', () => {
  it('ja と en', () => {
    const want = { ja: { northUp: '北を上', siteUp: 'サイト座標を上' }, en: { northUp: 'North up', siteUp: 'Site Y up' } } as const;
    for (const lang of ['ja', 'en'] as const) {
      const dict = JSON.parse(read(`i18n/${lang}.json`)) as { floorMap: Record<string, unknown> };
      expect(dict.floorMap['northUp'], lang).toBe(want[lang].northUp);
      expect(dict.floorMap['siteUp'], lang).toBe(want[lang].siteUp);
    }
  });
});
