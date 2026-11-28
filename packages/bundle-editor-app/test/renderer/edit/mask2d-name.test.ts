// Panoマスクの名前(詳細設計 §4.74.4。test-unit/app-mask-thumbnails.yml の UT-1925〜UT-1928)。
import '@angular/compiler';
import { describe, expect, it } from 'vitest';
import { MaskAttributes } from '../../../src/renderer/app/mask-attributes.ts';
import { mask2dDisplayName, maskListItems } from '../../../src/renderer/edit/mask-list.ts';
import { nextMask2dName, setMask2dName, type ProjectValue } from '../../../src/renderer/edit/mask-ops.ts';
import { HitCountService } from '../../../src/renderer/services/hit-count.service.ts';
import { BundleSession } from '../../../src/renderer/services/bundle-session.service.ts';
import { inputOf, source, tagWith, world } from '../app/component-world.ts';
import { M, t, v0 } from './fixtures.ts';
import { signal } from '@angular/core';

const L = 'Panoマスク';

describe('UT-1925 新しいマスクの既定の名前は既存の最大番号 + 1 で、名前の無いマスクは並びの番号で数える', () => {
  it('UT-1925 nextMask2dName', () => {
    expect(nextMask2dName([], L)).toBe('Panoマスク 1');
    expect(nextMask2dName([{}, {}], L)).toBe('Panoマスク 3');
    expect(nextMask2dName([{ name: 'Panoマスク 7' }, {}], L)).toBe('Panoマスク 8');
    expect(nextMask2dName([{ name: '入口' }], L)).toBe('Panoマスク 1');
    expect(nextMask2dName([{ name: 'Panoマスク x' }, { name: 'Panoマスク 2 ' }], L)).toBe('Panoマスク 1');
  });

  it('UT-1925 EditStore.addMask2d は名前を値に持ち、既存のマスクは変えない', () => {
    const w = world(v0());
    const added = w.edit.addMask2d({ dataset: 'ds-a', index: 0 }, { type: 'rect', latMin: 1, latMax: 2, lonMin: 3, lonMax: 4 })!;
    expect(added.name).toBe('Panoマスク 2');
    expect(w.value().masks2d.map((m) => m.name)).toEqual([undefined, 'Panoマスク 2']);
  });
});

describe('UT-1926 一覧は名前があれば名前を、無ければ並びの番号の名前を出す', () => {
  it('UT-1926 表示名', () => {
    expect(mask2dDisplayName({}, 2, (k, p) => `${k}:${String(p?.['n'])}`)).toBe('maskList.mask2dName:3');
    expect(mask2dDisplayName({ name: '入口' }, 2, () => 'x')).toBe('入口');
    const value: ProjectValue = { ...v0(), volumes: [], masks2d: [M, { ...M, id: 'N', name: '入口' }] };
    const items = maskListItems(value, new Map(), { datasets: [], panoramas: [] }, 'available', t);
    expect(items.map((i) => i.name)).toEqual([t('maskList.mask2dName', { n: 1 }), '入口']);
  });
});

describe('UT-1927 名前の変更は 1 操作で履歴に入り未保存の印が立ち、空と同じ名前は拒む', () => {
  it('UT-1927 setMask2dName', () => {
    const value = v0();
    expect(setMask2dName(value, 'none', 'x')).toBe(value);
    const named = setMask2dName(value, 'M', '入口');
    expect(Object.keys(named.masks2d[0]!)).toContain('name');
    expect(setMask2dName(named, 'M', '入口')).toBe(named);
    const w = world(v0());
    expect(w.project.dirty()).toBe(false);
    expect(w.edit.setMask2dName('M', '   ')).toBe(false);
    expect(w.edit.setMask2dName('M', '')).toBe(false);
    expect(w.project.dirty()).toBe(false);
    expect(w.edit.setMask2dName('M', '入口')).toBe(true);
    expect(w.value().masks2d[0]!.name).toBe('入口');
    expect(w.project.dirty()).toBe(true);
    expect(w.edit.setMask2dName('M', '入口')).toBe(false);
    w.edit.undo();
    expect(w.value().masks2d[0]!.name).toBeUndefined();
    expect(w.project.dirty()).toBe(false);
  });
});

describe('UT-1928 属性の欄に attr-name を出し、表示名と同じなら何も書かず、空は元へ戻す', () => {
  it('UT-1928 原文と確定', () => {
    const src = source('mask-attributes.ts');
    const inputs = src.match(/data-testid="attr-name"/g);
    expect(inputs).toHaveLength(2);
    expect(tagWith(src.slice(src.indexOf('} @else {\n        <label>')), 'data-testid="attr-name"')).toContain('(blur)="commitMask2dName($event, s.mask)"');
    const w = world(v0());
    const c = w.create(() => new MaskAttributes(), [
      { provide: BundleSession, useValue: { summary: signal(null) } },
      { provide: HitCountService, useValue: { availability: signal('available'), results: signal(new Map()) } },
    ]) as unknown as { commitMask2dName(e: Event, m: typeof M): void; mask2dName(): string };
    w.edit.select('M');
    const shown = c.mask2dName();
    expect(shown).toBe(t('maskList.mask2dName', { n: 1 }));
    const commit = (text: string): HTMLInputElement => {
      const input = inputOf(text);
      c.commitMask2dName({ target: input } as unknown as Event, w.value().masks2d[0]!);
      return input;
    };
    commit(shown);
    expect(w.project.dirty()).toBe(false);
    expect(commit('  ').value).toBe(shown);
    expect(w.project.dirty()).toBe(false);
    commit('入口');
    expect(w.value().masks2d[0]!.name).toBe('入口');
    expect(c.mask2dName()).toBe('入口');
  });
});
