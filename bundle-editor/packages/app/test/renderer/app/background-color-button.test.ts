// 背景色の見本のボタンと画面の配線(詳細設計 §4.69・§5.52。test-unit/app-view-background.yml の UT-1768〜UT-1771)。
import '@angular/compiler';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { signal } from '@angular/core';
import { describe, expect, it } from 'vitest';
import { BackgroundColorButton } from '../../../src/renderer/app/background-color-button.ts';
import { closeColorPicker, colorPickerOpen } from '../../../src/renderer/app/color-swatch-picker.ts';
import { v0 } from '../edit/fixtures.ts';
import { source, tagWith, world } from './component-world.ts';

interface Exposed {
  changed: { emit(v: string | null): void };
  open: () => boolean;
  swatches: () => readonly { value: string; label: string }[];
  toggle(): void;
  close(): void;
  choose(c: string | null): void;
}

function make() {
  const w = world(v0());
  const c = w.create(() => new BackgroundColorButton()) as unknown as Exposed;
  const emitted: (string | null)[] = [];
  c.changed = { emit: (v) => void emitted.push(v) };
  (c as unknown as { defaultColor: () => string }).defaultColor = signal('#202124');
  return { c, emitted, owner: c as unknown as object };
}

describe('UT-1768 BackgroundColorButton は押すと枠を開閉し、選んだ色を出して閉じる', () => {
  it('UT-1768 1. 開閉', () => {
    const { c, owner } = make();
    expect(c.open()).toBe(false);
    c.toggle();
    expect([c.open(), colorPickerOpen(owner)]).toEqual([true, true]);
    c.toggle();
    expect(c.open()).toBe(false);
    c.toggle();
    c.close();
    expect(c.open()).toBe(false);
  });

  it('UT-1768 2. 見本・既定に戻す', () => {
    const { c, emitted, owner } = make();
    c.toggle();
    c.choose('#ffffff');
    expect([emitted, colorPickerOpen(owner)]).toEqual([['#ffffff'], false]);
    c.toggle();
    c.choose(null);
    expect([emitted, colorPickerOpen(owner)]).toEqual([['#ffffff', null], false]);
  });

  it('UT-1768 3. 見本は既定の色から始まる 5 色で、文言は辞書から', () => {
    const { c, owner } = make();
    expect(c.swatches()).toEqual([
      { value: '#202124', label: '既定の色' },
      { value: '#000000', label: '黒' },
      { value: '#404040', label: '濃い灰' },
      { value: '#808080', label: '灰' },
      { value: '#ffffff', label: '白' },
    ]);
    closeColorPicker(owner);
  });

  it('UT-1768 4. テンプレートの配線', () => {
    const src = source('background-color-button.ts');
    const picker = tagWith(src, '<be-color-swatch-picker');
    for (const piece of ['[testId]="testId()"', 'direction="up"', '[anchor]="anchor"', '[swatches]="swatches()"', '[current]="color()"', '[otherValue]="color()"', `[otherLabel]="i18n.t('background.other')"`, `[resetLabel]="i18n.t('background.reset')"`, '(picked)="choose($event)"', '(reset)="choose(null)"', '(closed)="close()"'])
      expect(picker).toContain(piece);
    const button = tagWith(src, 'class="chip"');
    for (const piece of ['[attr.data-testid]="testId()"', '[style.background]="color()"', '(click)="toggle()"']) expect(button).toContain(piece);
  });
});

const read = (p: string): string => readFileSync(join(process.cwd(), 'packages/app/src/renderer', p), 'utf8');

describe('UT-1769 点群の欄と地図の隅に見本のボタンを置き、地図のボタンは回転のボタンと重ならない', () => {
  it('UT-1769 1. 点群の欄(点群表示の右下の欄の中)', () => {
    const src = read('app/viewport.ts');
    const tag = tagWith(src, 'testId="cloud-background"');
    for (const piece of ['[color]="background.cloud()"', '[defaultColor]="cloudBackgroundDefault"', '(changed)="background.setCloud($event)"']) expect(tag).toContain(piece);
    const corner = src.slice(src.indexOf('data-testid="view-corner"'));
    expect(corner.indexOf("@if (nav.mode() === 'pano')")).toBeLessThan(corner.indexOf('} @else {'));
    expect(corner.indexOf('} @else {')).toBeLessThan(corner.indexOf('testId="cloud-background"'));
  });

  it('UT-1769 2. 地図の隅(回転のボタンは右上、背景色は左下)', () => {
    const src = read('app/map-panel.ts');
    const tag = tagWith(src, 'testId="map-background"');
    for (const piece of ['class="background"', '[color]="background.map()"', '[defaultColor]="mapBackgroundDefault"', '(changed)="background.setMap($event)"']) expect(tag).toContain(piece);
    expect(src).toContain('.rotate { position: absolute; top: 4px; right: 4px;');
    expect(src).toContain('.background { position: absolute; left: 4px; bottom: 4px; }');
  });

  it('UT-1769 3. 辞書の文言', () => {
    const ja = JSON.parse(read('i18n/ja.json')) as { background: Record<string, string> };
    expect(ja.background).toEqual({ label: '背景色', default: '既定の色', black: '黒', darkGray: '濃い灰', gray: '灰', white: '白', other: 'その他の色…', reset: '既定に戻す' });
  });
});

describe('UT-1770 背景色はプロジェクト・取り消し・書き出しに入らない', () => {
  it.each(['services/project-store.service.ts', 'services/edit-store.service.ts', 'services/export-session.service.ts', 'edit/mask-ops.ts'])('UT-1770 1. %s は背景色を知らない', (p) => {
    expect(read(p)).not.toMatch(/ViewBackground|view-background/);
  });

  it('UT-1770 2. app.config はレンダラの localStorage を渡す', () => {
    expect(read('app.config.ts')).toContain('new ViewBackgroundService({ storage: window.localStorage })');
  });
});

describe('UT-1771 MapPanel は背景色を描く値へ渡し、変わると描き直す', () => {
  it('UT-1771 1. 原文', () => {
    const src = read('app/map-panel.ts');
    expect(src).toContain('background: this.background.map(),');
    expect(src).toMatch(/effect\(\(\) => \{\s*this\.background\.map\(\);\s*untracked\(\(\) => this\.#redraw\(\)\);\s*\}\);/);
  });
});
