// renderer/app/mask-attributes.ts のボリュームの処理の方式・強さ・色(詳細設計 §4.49.3。test-unit/app-blur-settings.yml の UT-913、app-vertical-volume.yml の UT-1209・UT-1210、mask2d-process.yml の UT-1661)。
import '@angular/compiler';
import { signal } from '@angular/core';
import { describe, expect, it, vi } from 'vitest';
import { MaskAttributes } from '../../../src/renderer/app/mask-attributes.ts';
import { BundleSession } from '../../../src/renderer/services/bundle-session.service.ts';
import { HitCountService } from '../../../src/renderer/services/hit-count.service.ts';
import type { Mask2d, Volume } from '@bundle-editor/core/geometry';
import { v0 } from '../edit/fixtures.ts';
import { V1, withoutOrientation } from '../edit/vertical-fixtures.ts';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { source, tagWith, world } from './component-world.ts';

interface Exposed {
  processes: readonly string[];
  panoramaChoices(): readonly string[];
  pano(): { method: string; strengthDeg: number; fillColor: string } | null;
  ro(): boolean;
  setPanorama(volume: Volume | Mask2d, patch: Record<string, unknown>): void;
  setPointCloud(volume: Volume, patch: Record<string, unknown>): void;
  pickPanorama(volume: Volume | Mask2d, color: string | null): void;
  pickPointCloud(volume: Volume, color: string | null): void;
}

const make = () => {
  const w = world(v0());
  const session: Pick<BundleSession, 'summary'> = { summary: signal(null) };
  const hits: Pick<HitCountService, 'availability' | 'results'> = { availability: signal('unavailable'), results: signal(new Map()) };
  const c = w.create(() => new MaskAttributes(), [
    { provide: BundleSession, useValue: session },
    { provide: HitCountService, useValue: hits },
  ]) as unknown as Exposed;
  w.edit.select('A');
  return { w, c };
};

const volumeA = (w: ReturnType<typeof make>['w']): Volume => w.value().volumes.find((v) => v.id === 'A')!;

describe('UT-913 属性の欄はパノラマへの処理 4 つと点群への処理 4 つの方式と、強さ(スライダーと数値)か色の見本を並べ、変更はそのボリュームの値として履歴に入る', () => {
  const src = source('mask-attributes.ts');

  it('UT-913 1・2. 選択肢と配線: 方式は setPanorama・setPointCloud、強さは be-strength-input、べた塗りは色の見本で、方式ごとに出し分ける', () => {
    const { c } = make();
    expect(c.panoramaChoices()).toEqual(['gaussian', 'mosaic', 'fill', 'none']);
    expect(c.processes).toEqual(['cut', 'blur', 'mosaic', 'fill']);
    expect(tagWith(src, 'data-testid="attr-panorama"')).toContain('(change)="setPanorama(mask, { method: $any($event.target).value })"');
    expect(tagWith(src, 'data-testid="attr-point-cloud"')).toContain('(change)="setPointCloud(s.mask, { method: $any($event.target).value })"');
    const branch = (open: string, fill: string, strength: string, color: string): void => {
      const a = src.indexOf(open);
      const b = src.indexOf(fill);
      expect(a).toBeGreaterThan(0);
      expect(b).toBeGreaterThan(a);
      expect(src.slice(a, b)).toContain(`testId="${strength}"`);
      expect(src.slice(a, b)).not.toContain(color);
      expect(src.slice(b, b + 400)).toContain(`data-testid="${color}"`);
    };
    branch("@if (p.method === 'gaussian' || p.method === 'mosaic') {", "} @else if (p.method === 'fill') {", 'attr-pano-strength', 'attr-pano-fill-color');
    branch("@if (c.method === 'blur' || c.method === 'mosaic') {", "} @else if (c.method === 'fill') {", 'attr-cloud-strength', 'attr-cloud-fill-color');
    expect(tagWith(src, 'testId="attr-pano-strength"')).toContain('(committed)="setPanorama(mask, { strengthDeg: $event })"');
    expect(tagWith(src, 'testId="attr-cloud-strength"')).toContain('(committed)="setPointCloud(s.mask, { strengthCm: $event })"');
    expect(tagWith(src, 'testId="attr-pano-strength"')).toContain('[parse]="parseDeg"');
    expect(tagWith(src, 'testId="attr-cloud-strength"')).toContain('[parse]="parseCm"');
  });

  it('UT-913 3・4. 方式・強さ・色の変更は A の値だけを変え、1 回ずつ履歴に入り、書き出し設定は変えない。既定に戻すは #808080', () => {
    const { w, c } = make();
    const exportBefore = w.value().export;
    c.setPanorama(volumeA(w), { method: 'mosaic' });
    c.setPanorama(volumeA(w), { strengthDeg: 2.5 });
    c.setPointCloud(volumeA(w), { method: 'fill' });
    c.pickPointCloud(volumeA(w), '#000000');
    c.setPanorama(volumeA(w), { method: 'fill' });
    c.pickPanorama(volumeA(w), 'average');
    expect(volumeA(w).panorama).toEqual({ method: 'fill', strengthDeg: 2.5, fillColor: 'average' });
    expect(volumeA(w).pointCloud).toEqual({ method: 'fill', strengthCm: 5, fillColor: '#000000' });
    c.pickPanorama(volumeA(w), null);
    expect(volumeA(w).panorama.fillColor).toBe('#808080');
    expect(w.value().export).toBe(exportBefore);
    expect(w.value().volumes.find((v) => v.id === 'B')).toEqual(v0().volumes[1]);
    expect(w.setValues).toHaveLength(7);
    // 同じ値は書かない(履歴に入らない)。
    c.setPointCloud(volumeA(w), { method: 'fill' });
    expect(w.setValues).toHaveLength(7);
    for (let i = 0; i < 7; i++) expect(w.edit.undo()).toBe(true);
    expect(volumeA(w)).toEqual(v0().volumes[0]);
  });

  it('UT-913 5. 書き出し中は処理・強さ・色が disabled で、変更しても書かない', () => {
    const { w, c } = make();
    w.edit.readOnly.set(true);
    expect(c.ro()).toBe(true);
    for (const attr of ['data-testid="attr-panorama"', 'data-testid="attr-point-cloud"', 'data-testid="attr-pano-fill-color"', 'data-testid="attr-cloud-fill-color"']) {
      expect(tagWith(src, attr)).toContain('[disabled]="ro()"');
    }
    for (const attr of ['testId="attr-pano-strength"', 'testId="attr-cloud-strength"']) expect(tagWith(src, attr)).toContain('[disabled]="ro()"');
    c.setPanorama(volumeA(w), { method: 'mosaic' });
    c.pickPointCloud(volumeA(w), '#000000');
    expect(w.setValues).toHaveLength(0);
  });
});

// ---- 2D マスクの処理(詳細設計 §4.49.3。単体試験仕様 test-unit/mask2d-process.yml の UT-1661) ----

describe('UT-1661 属性の欄は 2D マスクでも同じ部品でパノラマへの処理を出し、選択肢に無しは無く、変更はそのマスクの値として履歴に入る', () => {
  const src = source('mask-attributes.ts');
  const maskM = (w: ReturnType<typeof make>['w']): Mask2d => w.value().masks2d.find((m) => m.id === 'M')!;

  it('UT-1661 1. 選択肢は 3 つ、ボリュームと同じ ng-template を 2 か所から使い、点群の欄は出さない', () => {
    const { w, c } = make();
    w.edit.select('M');
    expect(c.panoramaChoices()).toEqual(['gaussian', 'mosaic', 'fill']);
    expect(c.pano()).toEqual({ method: 'gaussian', strengthDeg: 1, fillColor: '#808080' });
    expect(src.match(/\[ngTemplateOutlet\]="panoProcess"/g)).toHaveLength(2);
    expect(src.match(/<ng-template #panoProcess let-mask>/g)).toHaveLength(1);
    expect(src).not.toContain('attr-mask2d-process');
  });

  it('UT-1661 2. 方式・強さ・色の変更はマスクの値だけを変え、1 回ずつ履歴に入り、export は同じ参照で、取り消すと戻る', () => {
    const { w, c } = make();
    w.edit.select('M');
    const exportBefore = w.value().export;
    c.setPanorama(maskM(w), { strengthDeg: 2.5 });
    c.setPanorama(maskM(w), { method: 'fill' });
    c.pickPanorama(maskM(w), 'average');
    expect(maskM(w).panorama).toEqual({ method: 'fill', strengthDeg: 2.5, fillColor: 'average' });
    c.pickPanorama(maskM(w), null);
    expect(maskM(w).panorama.fillColor).toBe('#808080');
    expect(w.value().export).toBe(exportBefore);
    expect(w.value().volumes).toEqual(v0().volumes);
    expect(w.setValues).toHaveLength(4);
    c.setPanorama(maskM(w), { method: 'fill' });
    expect(w.setValues).toHaveLength(4);
    for (let i = 0; i < 4; i++) expect(w.edit.undo()).toBe(true);
    expect(maskM(w)).toEqual(v0().masks2d[0]);
  });

  it('UT-1661 3. 書き出し中は変更しても書かない', () => {
    const { w, c } = make();
    w.edit.select('M');
    w.edit.readOnly.set(true);
    c.setPanorama(maskM(w), { method: 'mosaic' });
    expect(w.setValues).toHaveLength(0);
  });
});

// ---- 垂直のボリューム(詳細設計 §3.20・§4.59。単体試験仕様 test-unit/app-vertical-volume.yml の UT-1209・UT-1210) ----

describe('UT-1209 道具の行・属性の欄・一覧の印の原文と、辞書の垂直のボリュームのキー', () => {
  it('UT-1209 1〜4', () => {
    const toolbar = source('edit-toolbar.ts');
    const cloud = toolbar.slice(toolbar.indexOf('cloud: ['), toolbar.indexOf('pano: ['));
    const tools = [...cloud.matchAll(/tool: '(\w+)'/g)].map((m) => m[1]);
    expect(tools).toEqual(['select', 'volumeRect', 'volumeVertical', 'volumeFree']);
    expect(cloud).toContain("{ tool: 'volumeVertical', key: 'edit.toolVolumeVertical', hint: 'edit.toolVolumeVerticalHint' }");
    expect(tagWith(toolbar, "[attr.data-testid]=\"'tool-' + t.tool\"")).toContain('[attr.title]="t.hint === undefined ? null : i18n.t(t.hint)"');
    const attrs = source('mask-attributes.ts');
    for (const id of ['attr-orientation', 'attr-thickness-front', 'attr-thickness-back']) expect(attrs).toContain(`data-testid="${id}"`);
    const elseAt = attrs.indexOf('} @else {', attrs.indexOf('@if (hasThickness(s.mask)) {'));
    expect(elseAt).toBeGreaterThan(0);
    expect(attrs.indexOf('data-testid="attr-thickness-back"')).toBeLessThan(elseAt);
    expect(attrs.indexOf('data-testid="attr-z-bottom"')).toBeGreaterThan(elseAt);
    expect(attrs.indexOf('data-testid="attr-z-top"')).toBeGreaterThan(elseAt);
    const list = source('mask-list-panel.ts');
    for (const key of ['maskList.kindVolumeVertical', 'maskList.kindVolumeHint', 'maskList.kindVolumeVerticalHint']) expect(list).toContain(`'${key}'`);
    const ja = JSON.parse(readFileSync(join(process.cwd(), 'packages/app/src/renderer/i18n/ja.json'), 'utf8')) as Record<string, Record<string, unknown>>;
    const keys = [
      'edit.toolVolumeVertical',
      'edit.toolVolumeVerticalHint',
      'edit.rejectVerticalStacked',
      'edit.rejectVerticalFlat',
      'edit.dragThickness',
      'maskAttr.orientation',
      'maskAttr.orientationHorizontal',
      'maskAttr.orientationVertical',
      'maskAttr.thicknessFront',
      'maskAttr.thicknessBack',
      'maskList.kindVolumeVertical',
      'maskList.kindVolumeHint',
      'maskList.kindVolumeVerticalHint',
    ];
    for (const key of keys) {
      const [ns, name] = key.split('.') as [string, string];
      expect(typeof ja[ns]?.[name], key).toBe('string');
    }
  });
});

describe('UT-1210 属性の欄は垂直で向き「垂直」と手前・奥の厚みを出し、確定で thicknessToAttrs の値を渡し、受け付けなければ元に戻す', () => {
  interface VerticalExposed {
    orientationText(volume: Volume): string;
    hasThickness(volume: Volume): boolean;
    thickness(volume: Volume, which: 'front' | 'back'): number;
    commitThickness(event: Event, volume: Volume, which: 'front' | 'back'): void;
  }
  const blurEvent = (value: string): { event: Event; input: { value: string } } => {
    const input = { value };
    return { event: { target: input } as unknown as Event, input };
  };

  it('UT-1210 1〜4', () => {
    const w = world({ ...v0(), volumes: [V1, withoutOrientation({ ...V1, id: 'H', name: 'H', zBottom: 0, zTop: 1 })] });
    const session: Pick<BundleSession, 'summary'> = { summary: signal(null) };
    const hits: Pick<HitCountService, 'availability' | 'results'> = { availability: signal('unavailable'), results: signal(new Map()) };
    const c = w.create(() => new MaskAttributes(), [
      { provide: BundleSession, useValue: session },
      { provide: HitCountService, useValue: hits },
    ]) as unknown as VerticalExposed;
    const vol = (id: string): Volume => w.value().volumes.find((v) => v.id === id)!;
    w.edit.select('V1');
    expect([c.orientationText(vol('V1')), c.hasThickness(vol('V1')), c.thickness(vol('V1'), 'front'), c.thickness(vol('V1'), 'back')]).toEqual(['垂直', true, 0.125, 0.25]);
    const b = blurEvent('0.3');
    c.commitThickness(b.event, vol('V1'), 'back');
    expect(vol('V1').zBottom).toBe(-0.3);
    const d = blurEvent('-0.3');
    c.commitThickness(d.event, vol('V1'), 'front');
    expect([vol('V1').zTop, d.input.value]).toEqual([0.125, '0.125']);
    w.edit.select('H');
    expect([c.orientationText(vol('H')), c.hasThickness(vol('H'))]).toEqual(['水平', false]);
  });
});
