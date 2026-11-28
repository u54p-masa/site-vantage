// ビュープリセットの区画・パネルの純関数と配線の原文・辞書(詳細設計 §70.9・§70.10)。
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { summaryRows } from '../../../src/renderer/app/view-preset-editor.ts';
import { ZOOM_GAP_PX, zoomPlacement } from '../../../src/renderer/app/view-preset-panel.ts';

const read = (p: string): string => readFileSync(join(process.cwd(), 'src/renderer', p), 'utf8');
const dict = (lang: 'ja' | 'en'): Record<string, unknown> => JSON.parse(read(`i18n/${lang}.json`)) as Record<string, unknown>;
const t = (k: string, p?: Readonly<Record<string, string | number>>): string => (p === undefined ? k : `${k}${JSON.stringify(p)}`);

describe('view-preset の UI', () => {
  it('UT-8779 summaryRows は点群で 表示・位置・方位・FOV・投影・操作・クロップ(あり・なし・保存しない)、パノラマで 表示・位置・方位・FOV を出す', () => {
    const view = { position: [1, 2.345, 3], yaw: 30, pitch: -10.04, fov: 60, projection: 'ortho', nav: 'orbit' } as const;
    const rows = summaryRows({ display: 'cloud', view, crop: { center: [0, 0, 0], size: [4, 5, 6], yaw: 0 } }, true, t);
    expect(rows.map((r) => r.key)).toEqual(['display', 'position', 'direction', 'fov', 'projection', 'nav', 'crop']);
    expect(rows.map((r) => r.value)).toEqual(['viewPreset.summary.cloud', 'viewPreset.summary.camera{"x":"1.00","y":"2.35","z":"3.00"}', 'viewPreset.summary.directionValue{"yaw":"30.0","pitch":"-10.0"}', 'viewPreset.summary.fovValue{"fov":"60.0"}', 'viewPreset.summary.ortho', 'viewPreset.summary.orbit', 'viewPreset.summary.cropOn{"w":"4.00","d":"5.00","h":"6.00"}']);
    expect(summaryRows({ display: 'cloud', view, crop: null }, true, t).at(-1)!.value).toBe('viewPreset.summary.cropOff');
    expect(summaryRows({ display: 'cloud', view, crop: null }, false, t).at(-1)!.value).toBe('viewPreset.summary.cropSkip');
    expect(summaryRows({ display: 'cloud', view }, true, t).at(-1)!.value).toBe('viewPreset.summary.cropSkip');
    const pano = summaryRows({ display: 'pano', pano: { imageId: 1, position: [1, 2, 3], yaw: 10, pitch: 5, fov: 70 } }, true, t);
    expect(pano.map((r) => r.key)).toEqual(['display', 'position', 'direction', 'fov']);
    expect(pano[1]!.value).toBe('viewPreset.summary.image{"x":"1.00","y":"2.00","z":"3.00"}');
  });

  it('UT-8780 zoomPlacement は拡大表示をアイコンの左(8 px 空け)に置き、収まらなければ右、どちらもだめなら画面の右端から 8 px、上下は画面に収める', () => {
    const vp = { width: 1200, height: 800 };
    expect(zoomPlacement({ left: 900, right: 932, top: 100 }, 256, vp)).toEqual({ left: 900 - ZOOM_GAP_PX - 256, top: 100 });
    expect(zoomPlacement({ left: 100, right: 132, top: 100 }, 256, vp)).toEqual({ left: 132 + ZOOM_GAP_PX, top: 100 });
    expect(zoomPlacement({ left: 200, right: 232, top: 100 }, 256, { width: 400, height: 800 })).toEqual({ left: 400 - 8 - 256, top: 100 });
    expect(zoomPlacement({ left: 900, right: 932, top: 700 }, 256, vp).top).toBe(800 - 8 - 256);
    expect(zoomPlacement({ left: 900, right: 932, top: -20 }, 256, vp).top).toBe(8);
  });

  it('UT-8781 右パネルの区画・外枠の浮いた窓・3D 表示のメニューの「現在のビューを保存」・向きと固定での打ち切りを配線し、辞書は ja / en に同じキーを持つ', () => {
    expect(read('app/right-panel.ts')).toContain(`<div class="section fill" data-testid="right-section-viewPreset" [hidden]="shown() !== 'viewPreset'"><sv-view-preset-panel class="grow" /></div>`);
    expect(read('app/app-shell.ts')).toContain('<sv-view-preset-floating />');
    const menu = read('app/model3d/view-menu.ts');
    expect(menu.indexOf('@if (savePreset())')).toBeGreaterThan(menu.indexOf('@if (clearSpace())'));
    const vp = read('app/viewport.ts');
    expect(vp).toContain('[savePreset]="true"');
    expect(vp).toMatch(/if \(item === 'savePreset'\) \{[\s\S]*?this\.#presets\.openCreate\(\) && this\.#settings\.settings\(\)\.panels\.viewPreset\.dock === 'embed'\) void this\.#settings\.patch\(\{ panels: \{ right: \{ open: true, section: 'viewPreset' \} \} \}\);/);
    expect(vp).toMatch(/protected orientAt\(b: OrientButton\): void \{\s*this\.#presets\.interrupt\(\);/);
    expect(vp).toMatch(/protected toggleViewLock\(lock: Exclude<ViewLock, 'none'>\): void \{\s*this\.#presets\.interrupt\(\);/);
    const keys = (o: unknown, prefix = ''): string[] => (typeof o === 'object' && o !== null ? Object.entries(o).flatMap(([k, v]) => keys(v, `${prefix}${k}.`)) : [prefix.slice(0, -1)]);
    const ja = dict('ja');
    const en = dict('en');
    expect(keys(ja['viewPreset']).sort()).toEqual(keys(en['viewPreset']).sort());
    expect((ja['viewPreset'] as Record<string, unknown>)['title']).toBe('ビュープリセット');
    expect((en['viewPreset'] as Record<string, unknown>)['title']).toBe('View Presets');
    for (const d of [ja, en]) {
      const notice = d['notice'] as Record<string, unknown>;
      for (const k of ['viewPresetLoadFailed', 'viewPresetPanoMissing', 'viewPresetRestoreFailed']) expect(typeof notice[k]).toBe('string');
      expect(typeof ((d['rightToolbar'] as Record<string, Record<string, unknown>>)['section']!['viewPreset'])).toBe('string');
      expect(typeof ((d['project'] as Record<string, Record<string, unknown>>)['kind']!['viewPreset'])).toBe('string');
    }
    expect((ja['notice'] as Record<string, unknown>)['viewPresetPanoMissing']).toBe('保存したパノラマ画像が見つからないため、再現できません。');
  });
});
