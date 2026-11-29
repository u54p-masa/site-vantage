// mask-ui.ts(詳細設計 §73.5・§73.6。単体試験仕様 test-unit/mask.yml の UT-9421・UT-9422・UT-9434・UT-9435)。
// 行の処理の要約の鍵・強さの欄の値・輪郭の層へ渡す状態・メニューの項目の条件の純関数。
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import type { CloudProcess, VolumePanoramaMethod } from '../../../src/shared/be-core.ts';
import { MASK_CLOUD_METHODS, MASK_FILL_SECRET, MASK_PANORAMA_METHODS, MASK_SWATCHES, MASK_SWATCH_NAMES, clampStrengthCm, clampStrengthDeg, maskMenuShown, maskOutlineState, maskRowSummary, maskSwatches } from '../../../src/renderer/app/mask-ui.ts';
import type { MaskRow } from '../../../src/renderer/services/mask.service.ts';
import type { MaskShape } from '../../../src/shared/mask-volume.ts';
import { startCreateSession, startEditSession } from '../../../src/renderer/view/hide-volume-session.ts';
import { maskEditTarget } from '../../../src/shared/mask-volume.ts';

const dict = (lang: string): unknown => JSON.parse(readFileSync(join(process.cwd(), `src/renderer/i18n/${lang}.json`), 'utf8')) as unknown;
const src = (p: string): string => readFileSync(join(process.cwd(), 'src/renderer', p), 'utf8');
const lookup = (d: unknown, key: string): unknown => key.split('.').reduce<unknown>((o, k) => (typeof o === 'object' && o !== null ? (o as Record<string, unknown>)[k] : undefined), d);

const SHAPE: MaskShape = { kind: 'rect', origin: [1, 2, 3], orientationDeg: [0, 0, 30], vertices: [[-1, -1], [1, -1], [1, 1], [-1, 1]], bottom: 0, top: 2 };
const row = (id: string, shape: MaskShape | null): MaskRow => ({ id, name: id, shape, panorama: 'gaussian', pointCloud: 'cut' });

describe('UT-9421 maskRowSummary は (パノラマ, 点群) の方式の鍵を返し、16 の組の鍵がどれも ja・en にある', () => {
  it('組と辞書', () => {
    expect(maskRowSummary({ panorama: 'gaussian', pointCloud: 'cut' })).toEqual(['mask.method.gaussian', 'mask.cloud.cut']);
    const panoramas: VolumePanoramaMethod[] = ['gaussian', 'mosaic', 'fill', 'none'];
    const clouds: CloudProcess[] = ['cut', 'blur', 'mosaic', 'fill'];
    expect(MASK_PANORAMA_METHODS).toEqual(panoramas);
    expect(MASK_CLOUD_METHODS).toEqual(clouds);
    for (const panorama of panoramas) {
      for (const pointCloud of clouds) {
        const [a, b] = maskRowSummary({ panorama, pointCloud });
        expect([a, b]).toEqual([`mask.method.${panorama}`, `mask.cloud.${pointCloud}`]);
        for (const lang of ['ja', 'en']) {
          expect(typeof lookup(dict(lang), a), `${lang} ${a}`).toBe('string');
          expect(typeof lookup(dict(lang), b), `${lang} ${b}`).toBe('string');
        }
      }
    }
    expect(lookup(dict('ja'), 'mask.method.none')).toBe('なし');
  });
});

describe('UT-9422 clampStrengthDeg は 0.1〜5.0 の 0.1 刻みへ、clampStrengthCm は 1〜30 の整数へ寄せ、数でなければ既定', () => {
  it('寄せ方と既定', () => {
    expect([0, 5.04, 1.26, Number.NaN, 99, -3, 0.14].map(clampStrengthDeg)).toEqual([0.1, 5, 1.3, 1, 5, 0.1, 0.1]);
    expect([0, 31, 5.6, Number.NaN, 1, 30, 1.4].map(clampStrengthCm)).toEqual([1, 30, 6, 5, 1, 30, 1]);
    expect(clampStrengthDeg(Number.POSITIVE_INFINITY)).toBe(1);
  });

  it('色の見本は 11 色で、点群には ㊙ の模様を出さない。見本の名前の鍵が ja・en にある', () => {
    expect(MASK_SWATCHES).toHaveLength(11);
    expect(MASK_SWATCHES.at(-1)).toBe(MASK_FILL_SECRET);
    expect(MASK_SWATCHES).toContain('average');
    expect(maskSwatches('panorama')).toEqual(MASK_SWATCHES);
    expect(maskSwatches('pointCloud')).toEqual(MASK_SWATCHES.slice(0, 10));
    for (const c of MASK_SWATCHES) for (const lang of ['ja', 'en']) expect(typeof lookup(dict(lang), `mask.fill.swatch.${MASK_SWATCH_NAMES[c]}`), `${lang} ${c}`).toBe('string');
  });
});

describe('UT-9434 マスクの輪郭の層へ渡す状態は、shape が null の行を含まず、session は客が mask のときだけ置いた後の形', () => {
  it('行と客', () => {
    const rows = [row('a', SHAPE), row('u', null), row('b', { ...SHAPE, origin: [5, 5, 5] })];
    const outlined = new Set(['a']);
    const edit = startEditSession(maskEditTarget('a', 'a', SHAPE));
    const s = maskOutlineState(rows, outlined, 'b', edit, 'mask', 'all');
    expect(s.volumes.map((v) => v.id)).toEqual(['a', 'b']);
    expect(s.volumes[0]).toEqual({ id: 'a', origin: SHAPE.origin, orientationDeg: SHAPE.orientationDeg, vertices: SHAPE.vertices, bottom: 0, top: 2 });
    expect(s.outlined).toBe(outlined);
    expect(s.hoverId).toBe('b');
    expect(s.fill).toBe('all');
    expect(s.session).toEqual({ id: 'a', origin: SHAPE.origin, orientationDeg: SHAPE.orientationDeg, vertices: SHAPE.vertices, bottom: 0, top: 2 });
    // 客がいない(スペースクリアのセッション)・別の客なら形を渡さない。
    expect(maskOutlineState(rows, outlined, null, edit, null, 'bottom').session).toBeNull();
    expect(maskOutlineState(rows, outlined, null, edit, 'other', 'bottom').session).toBeNull();
    // 置く前の追加のセッション・セッション無しも null。
    expect(maskOutlineState(rows, outlined, null, startCreateSession('マスク 1', null, null), 'mask', 'bottom').session).toBeNull();
    expect(maskOutlineState(rows, outlined, null, null, 'mask', 'bottom').session).toBeNull();
  });
});

describe('UT-9435 メニューの「マスクを追加」は、当たりがあり canEdit が真のときだけ出る', () => {
  it('当たりと canEdit の組', () => {
    const hit = { point: [0, 0, 0] };
    expect(maskMenuShown(hit, true)).toBe(true);
    expect(maskMenuShown(hit, false)).toBe(false);
    expect(maskMenuShown(null, true)).toBe(false);
    expect(maskMenuShown(null, false)).toBe(false);
    for (const lang of ['ja', 'en']) expect(typeof lookup(dict(lang), 'mask.menu.add')).toBe('string');
    expect(lookup(dict('ja'), 'mask.menu.add')).toBe('マスクを追加');
  });

  it('配線: メニューは「スペースクリアを追加」の下に出し、viewport は同じ当たりと canEdit で出し、選ぶと startCreate(点, 法線) と区画 mask を開く', () => {
    const menu = src('app/model3d/view-menu.ts');
    expect(menu).toContain('readonly addMask = input(false);');
    expect(menu.indexOf('@if (addMask())')).toBeGreaterThan(menu.indexOf('data-testid="view-menu-hide-volume"'));
    expect(menu.indexOf('@if (addMask())')).toBeLessThan(menu.indexOf('@if (savePreset())'));
    expect(menu).toContain(`(click)="chosen.emit('mask')"`);
    const vp = src('app/viewport.ts');
    expect(vp).toContain('[addMask]="maskMenuShown(m.clear, mask.canEdit())"');
    expect(vp).toMatch(/item === 'mask'\) \{[\s\S]*?if \(m\.clear === null \|\| !maskMenuShown\(m\.clear, this\.mask\.canEdit\(\)\)\) return;\s*this\.mask\.startCreate\(m\.clear\.point, m\.clear\.normal \?\? null\);\s*if \(this\.mask\.editing\(\) && this\.#settings\.settings\(\)\.panels\.hideVolume\.dock === 'embed'\) void this\.#settings\.patch\(\{ panels: \{ right: \{ open: true, section: 'mask' \} \} \}\);/);
  });
});

describe('UT-9434 の配線: viewport はマスクの輪郭の層を名前と色を替えて持ち、スペースクリアの層と同じ契機で描き、サブの 3D ペインでも描く', () => {
  it('viewport と pane-3d の原文', () => {
    const vp = src('app/viewport.ts');
    expect(vp).toContain("export const MASK_OUTLINE_GROUP_NAME = 'sv-mask-outline';");
    expect(vp).toContain("export const MASK_FILL_GROUP_NAME = 'sv-mask-fill';");
    expect(vp).toContain('new HideVolumeLayer(undefined, { groupName: MASK_OUTLINE_GROUP_NAME, fillGroupName: MASK_FILL_GROUP_NAME, color: MASK_OUTLINE_COLOR })');
    expect(vp).toMatch(/const rows = this\.mask\.rows\(\);[\s\S]*?const guestKey = this\.hide\.guest\(\)\?\.key \?\? null;\s*const fill = this\.#hideFill\(\);\s*untracked\(\(\) => \{\s*this\.#maskOutline\.update\(c === null \? null : maskOutlineState\(rows, outlined, hoverId, session, guestKey, fill\)\);/);
    expect(vp).toContain('engine.scene.add(this.#maskOutline.group);');
    expect(vp).toMatch(/this\.#maskOutline\.setView\(hideClipPlanes\(controller\.view\.crop, controller\.view\.depth\), engine\.width, engine\.height\);\s*this\.#maskOutline\.setTopFill\(this\.#hideInput\?\.topFill \?\? false\);/);
    expect(vp).toContain('maskOutline: () => (this.#engine === null ? null : this.#maskOutline),');
    expect(vp).toContain('this.#maskOutline.dispose();');
    const pane = src('app/pane-3d.ts');
    expect(pane).toContain('if (maskOutline !== null) only.push(maskOutline.group);');
    expect(pane).toContain('maskOutline?.pushView(hideClipPlanes(c.view.crop, slab), w * scale, h * scale);');
    expect(pane).toContain('maskOutline?.popView();');
  });
});
