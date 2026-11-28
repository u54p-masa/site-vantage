// 自由のボリュームの置き方の入口(詳細設計 §5.54。単体試験仕様 test-unit/app-free-volume.yml の UT-1825〜UT-1829)。
// ViewController は view-harness.ts の偽物(CloudView は実物)で直接作る。押した点の取り方は harness の pick を差し替える。
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { Texture } from 'three';
import { afterEach, describe, expect, it, vi } from 'vitest';
import type { Vec3, Volume } from '@bundle-editor/core/geometry';
import type { ProjectValue } from '../../../src/renderer/edit/mask-ops.ts';
import { toolFitsMode, type EditTool } from '../../../src/renderer/services/edit-store.service.ts';
import { controllerHarness } from './view-harness.ts';

vi.mock('../../../src/renderer/view/edit-icons.ts', () => ({ iconTexture: () => new Texture() }));

const harnesses: ReturnType<typeof controllerHarness>[] = [];
afterEach(() => {
  for (const h of harnesses.splice(0)) h.dispose();
});

function open(volumes: readonly Volume[] = []): ReturnType<typeof controllerHarness> {
  const h = controllerHarness();
  harnesses.push(h);
  const value: ProjectValue = { version: 3, source: { fileName: 's.bundle', size: 1, serial: '1' }, volumes, masks2d: [], export: {} };
  h.project.value.set(value);
  h.enterCloud({ position: FRONT });
  h.edit.setTool('volumeFree');
  return h;
}

const Q1: Vec3 = [0, 1.6, 2.7];
const Q2: Vec3 = [2, 2.4, 3.3];
const Q3: Vec3 = [1.5, 3.6, 4.2];
const FRONT: Vec3 = [1, -1, 7];

function click(h: ReturnType<typeof controllerHarness>, p: Vec3 | null, x = 100, y = 100): void {
  h.setPick(p);
  h.pointer('pointerdown', x, y);
  h.pointer('pointerup', x, y);
}

describe('UT-1825 ViewController は自由の道具で 3 回のクリックの点とカメラの位置で置き、「選ぶ」へ戻る', () => {
  it('UT-1825 1', () => {
    const h = open();
    click(h, Q1);
    expect(h.edit.placing()).toMatchObject({ kind: 'free', points: [Q1] });
    click(h, Q2, 200);
    expect(h.edit.placing()).toMatchObject({ kind: 'free', points: [Q1, Q2] });
    expect(h.edit.value()!.volumes).toHaveLength(0);
    click(h, Q3, 150, 200);
    const [v] = h.edit.value()!.volumes;
    expect(v?.orientation).toBe('free');
    expect(v?.plane?.origin).toEqual([1, 2, 3]);
    expect([h.edit.placing(), h.edit.tool(), h.edit.selection()?.id]).toEqual([null, 'select', v?.id]);
  });
});

describe('UT-1826 点が無い所と受け付けない形は知らせの行に出して同じ段階に留まり、次の受け付けで消す', () => {
  it('UT-1826 1〜3', () => {
    const h = open();
    click(h, null);
    expect([h.edit.notice(), h.edit.placing()]).toEqual(['noPoint', null]);
    click(h, Q1);
    expect(h.edit.notice()).toBeNull();
    click(h, Q2);
    click(h, [1, 2, 3]);
    expect(h.edit.notice()).toBe('freeCollinear');
    expect(h.edit.placing()).toMatchObject({ points: [Q1, Q2] });
    click(h, null);
    expect(h.edit.notice()).toBe('noPoint');
    expect(h.edit.value()!.volumes).toHaveLength(0);
  });
});

describe('UT-1827 Esc で置いている途中を取り消す', () => {
  it('UT-1827 1', () => {
    const h = open();
    click(h, Q1);
    click(h, Q2);
    expect(h.edit.handleKey({ key: 'Escape' })).toBe(true);
    expect([h.edit.placing(), h.edit.tool()]).toEqual([null, 'volumeFree']);
    expect(h.edit.value()!.volumes).toHaveLength(0);
  });
});

describe('UT-1828 カーソルを動かすと下書きが点を追い、1 回の置く操作で取り消せる', () => {
  it('UT-1828 1・2', () => {
    const h = open();
    click(h, Q1);
    h.setPick(Q2);
    h.pointer('pointermove', 150, 150);
    expect(h.edit.placing()).toMatchObject({ current: Q2 });
    h.setPick(null);
    h.pointer('pointermove', 151, 150);
    expect(h.edit.placing()).toMatchObject({ current: null });
    click(h, Q2);
    click(h, Q3);
    expect(h.edit.value()!.volumes).toHaveLength(1);
    h.edit.undo();
    expect(h.edit.value()!.volumes).toHaveLength(0);
  });
});

describe('UT-1829 道具は点群表示だけで、行のラベルとツールチップと文言は集合で固定する', () => {
  it('UT-1829 1. 道具の列と toolFitsMode', () => {
    const tools: EditTool[] = ['select', 'volumeRect', 'volumePolygon', 'volumeVertical', 'volumeFree', 'maskRect', 'maskPolygon'];
    expect(tools.filter((t) => toolFitsMode(t, 'cloud'))).toEqual(['select', 'volumeRect', 'volumePolygon', 'volumeVertical', 'volumeFree']);
    expect(tools.filter((t) => toolFitsMode(t, 'pano'))).toEqual(['select', 'maskRect', 'maskPolygon']);
    const toolbar = readFileSync(join(process.cwd(), 'packages/bundle-editor-app/src/renderer/app/edit-toolbar.ts'), 'utf8');
    const cloud = toolbar.slice(toolbar.indexOf('cloud: ['), toolbar.indexOf('pano: ['));
    expect([...cloud.matchAll(/\{ tool: '(\w+)', key: '([\w.]+)'(?:, hint: '([\w.]+)')? \}/g)].map((m) => m.slice(1))).toEqual([
      ['select', 'edit.toolSelect', undefined],
      ['volumeRect', 'edit.toolVolumeRect', 'edit.toolVolumeRectHint'],
      ['volumeVertical', 'edit.toolVolumeVertical', 'edit.toolVolumeVerticalHint'],
      ['volumeFree', 'edit.toolVolumeFree', 'edit.toolVolumeFreeHint'],
    ]);
  });
  it('UT-1829 2. 辞書の文言', () => {
    const dict = JSON.parse(readFileSync(join(process.cwd(), 'packages/bundle-editor-app/src/renderer/i18n/ja.json'), 'utf8')) as Record<string, Record<string, string>>;
    const e = dict['edit'] as Record<string, string>;
    expect([e['toolVolumeRect'], e['toolVolumeVertical'], e['toolVolumeFree']]).toEqual(['水平', '垂直', '自由']);
    for (const k of ['toolVolumeRectHint', 'toolVolumeVerticalHint', 'toolVolumeFreeHint', 'rejectFreeCollinear', 'rejectFreeSmall']) expect(e[k]).toEqual(expect.any(String));
    expect(dict['maskAttr']?.['orientationFree']).toBe('自由');
    expect([dict['maskList']?.['kindVolumeFree'], dict['maskList']?.['kindVolumeFreeHint']]).toEqual(['自由', '自由の点群マスク']);
  });
});
