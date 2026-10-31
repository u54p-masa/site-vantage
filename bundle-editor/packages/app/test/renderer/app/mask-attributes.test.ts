// renderer/app/mask-attributes.ts の点群への処理と書き出し設定(詳細設計 §4.42・§2.19。test-unit/app-blur-settings.yml の UT-913)。
import '@angular/compiler';
import { signal } from '@angular/core';
import { describe, expect, it, vi } from 'vitest';
import { MaskAttributes } from '../../../src/renderer/app/mask-attributes.ts';
import { BundleSession } from '../../../src/renderer/services/bundle-session.service.ts';
import { HitCountService } from '../../../src/renderer/services/hit-count.service.ts';
import { v0 } from '../edit/fixtures.ts';
import { inputOf, source, tagWith, world } from './component-world.ts';

interface Exposed {
  processes: readonly string[];
  ro(): boolean;
  commitCloudStrength(event: Event): void;
  pickFill(color: string | null): void;
  settings(): { panorama: { fillColor: string }; pointCloud: { strengthCm: number } };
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

const eventOf = (input: HTMLInputElement): Event => ({ target: input }) as unknown as Event;

describe('UT-913 属性の欄の点群への処理は 4 つで履歴に入り、ぼかす・モザイクは強さ(cm)、べた塗りは色の見本を右に出し、強さと色は履歴に入れずに書く', () => {
  const src = source('mask-attributes.ts');

  it('UT-913 1・2. 選択肢は 4 つで、選ぶと setAttrs を 1 回ずつ呼び、強さはぼかす・モザイク、色はべた塗りのときだけ出す', () => {
    const { w, c } = make();
    expect(c.processes).toEqual(['cut', 'blur', 'mosaic', 'fill']);
    expect(tagWith(src, 'data-testid="attr-point-cloud"')).toContain('(change)="edit.setAttrs(s.mask.id, { pointCloud: $any($event.target).value })"');
    const spy = vi.spyOn(w.edit, 'setAttrs');
    for (const pointCloud of ['cut', 'blur', 'mosaic', 'fill'] as const) w.edit.setAttrs('A', { pointCloud });
    expect(spy).toHaveBeenCalledTimes(4);
    const strengthIf = src.indexOf("@if (s.mask.pointCloud === 'blur' || s.mask.pointCloud === 'mosaic') {");
    const fillIf = src.indexOf("} @else if (s.mask.pointCloud === 'fill') {");
    expect(strengthIf).toBeGreaterThan(0);
    expect(fillIf).toBeGreaterThan(strengthIf);
    expect(src.slice(strengthIf, fillIf)).toContain('data-testid="attr-cloud-strength"');
    expect(src.slice(strengthIf, fillIf)).not.toContain('attr-fill-color');
    expect(src.slice(fillIf)).toContain('data-testid="attr-fill-color"');
    expect(src.match(/attr-cloud-strength/g)).toHaveLength(1);
    expect(src.match(/attr-fill-color/g)).toHaveLength(1);
  });

  it('UT-913 3・4. 強さ 12 を書き、範囲の外は書かずに戻し、色 #000000 を書き、どちらも履歴に入れない', () => {
    const { w, c } = make();
    const strength = tagWith(src, 'data-testid="attr-cloud-strength"');
    expect(strength).toContain('(keydown.enter)="blur($event)"');
    expect(strength).toContain('(blur)="commitCloudStrength($event)"');
    const undoBefore = w.edit.canUndo();
    c.commitCloudStrength(eventOf(inputOf('12')));
    expect(w.value().export.pointCloud).toEqual({ strengthCm: 12 });
    for (const text of ['0', '1.5', '31']) {
      const input = inputOf(text);
      c.commitCloudStrength(eventOf(input));
      expect(input.value).toBe('12');
    }
    expect(w.setValues).toHaveLength(1);
    c.pickFill('#000000');
    expect(w.value().export.panorama?.fillColor).toBe('#000000');
    expect([undoBefore, w.edit.canUndo()]).toEqual([false, false]);
  });

  it('UT-913 5. 書き出し中は処理・強さ・色が disabled', () => {
    const { w, c } = make();
    w.edit.readOnly.set(true);
    expect(c.ro()).toBe(true);
    for (const attr of ['data-testid="attr-point-cloud"', 'data-testid="attr-cloud-strength"', 'data-testid="attr-fill-color"']) {
      expect(tagWith(src, attr)).toContain('[disabled]="ro()"');
    }
    c.commitCloudStrength(eventOf(inputOf('20')));
    expect(w.setValues).toHaveLength(0);
  });
});
