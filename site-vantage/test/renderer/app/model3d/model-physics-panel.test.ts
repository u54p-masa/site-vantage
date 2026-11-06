// 区画の「簡易物理」の節(詳細設計 §65.14。単体試験仕様 test-unit/model-physics-2.yml)。テンプレートの原文と辞書の照合。見た目と一連の流れは E2E で見る。
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';

const read = (path: string): string => readFileSync(join(process.cwd(), path), 'utf8');
const dict = (lang: 'ja' | 'en'): Record<string, unknown> => (JSON.parse(read(`src/renderer/i18n/${lang}.json`)) as Record<string, Record<string, unknown>>)['modelPhysics']!;
const at = (o: Record<string, unknown>, key: string): unknown => key.split('.').reduce<unknown>((v, k) => (v as Record<string, unknown> | undefined)?.[k], o);

const KEYS = [
  'title', 'toggle', 'needCrop', 'status.off', 'status.building', 'stage.hierarchy', 'stage.points', 'stage.voxel', 'status.ready', 'unreadable', 'status.stale', 'status.noCrop',
  'rebuild', 'cancel', 'settings', 'voxel', 'occupancy', 'clearance', 'step', 'grid', 'support', 'fallback.boxBottom', 'fallback.floorZ', 'slide', 'stack', 'targetCloud', 'targetModels',
  'direction.down', 'outside.stop', 'outside.free', 'judgement.hit', 'judgement.edge', 'judgement.outside', 'failed.hierarchy', 'failed.invalid', 'failed.tooMany', 'failed.memory',
];

describe('UT-7046 区画のテンプレートが §65.14 のテスト ID を持ち、辞書に modelPhysics のキーがそろい、区画の最下部に置かれる', () => {
  it('a. テスト ID と data 属性', () => {
    const src = read('src/renderer/app/model3d/model-physics-panel.ts');
    const ids = ['model-physics', 'model-physics-toggle', 'model-physics-status', 'model-physics-rebuild', 'model-physics-cancel', 'model-physics-settings', 'model-physics-voxel', 'model-physics-occupancy', 'model-physics-clearance', 'model-physics-step', 'model-physics-grid', 'model-physics-support', 'model-physics-fallback', 'model-physics-slide', 'model-physics-stack', 'model-physics-target-cloud', 'model-physics-target-models', 'model-physics-direction', 'model-physics-outside', 'model-physics-judgement'];
    for (const id of ids) expect(src, id).toContain(`data-testid="${id}"`);
    for (const attr of ['data-state', 'data-points', 'data-kind', 'data-contacts']) expect(src, attr).toContain(`[attr.${attr}]`);
  });
  it('b. 区画の最後に sv-model-physics-panel', () => {
    const src = read('src/renderer/app/model3d/model3d-panel.ts');
    const tpl = src.slice(src.indexOf('template:'), src.indexOf('styles:'));
    const at = tpl.indexOf('<sv-model-physics-panel />');
    expect(at).toBeGreaterThan(tpl.indexOf('<sv-model3d-ops-host'));
    // 後ろにあるのはダイアログ(重ねて出すもの)だけ
    expect(tpl.slice(at).replace(/<sv-(load-error|place)-dialog[^>]*\/>/g, '')).not.toMatch(/<sv-(?!model-physics-panel)/);
  });
  it('c. ja と en に §65.14 のキーがあり、差し込みの名前を持つ', () => {
    for (const lang of ['ja', 'en'] as const) {
      const d = dict(lang);
      for (const k of KEYS) expect(typeof at(d, k), `${lang} ${k}`).toBe('string');
      expect(at(d, 'status.building')).toContain('{percent}');
      expect(at(d, 'status.ready')).toContain('{count}');
      expect(at(d, 'status.ready')).toContain('{v}');
      expect(at(d, 'unreadable')).toContain('{n}');
    }
  });
});
