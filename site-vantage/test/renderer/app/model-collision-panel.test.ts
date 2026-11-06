// 干渉チェックの枠の原文と辞書、要約の行(詳細設計 §61.8。単体試験仕様 test-unit/model-collision.yml)。
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { collisionSummaryLines } from '../../../src/renderer/model-collision/collision-summary.ts';
import type { CollisionResult } from '../../../src/renderer/model-collision/collision-run.ts';

const ROOT = join(process.cwd(), 'src', 'renderer');
const read = (p: string): string => readFileSync(join(ROOT, p), 'utf8');

const KEYS = ['title', 'run', 'cancel', 'clear', 'groundMargin', 'boxMargin', 'excludeBottom', 'showPoints', 'hideModel', 'hit', 'clearResult', 'boxSize', 'readStats', 'elapsed', 'unreadable', 'sampled', 'stageHierarchy', 'stagePoints', 'blocked.hidden', 'blocked.loading', 'blocked.noShape', 'blocked.preparing', 'failed.hierarchy', 'failed.invalid'];

describe('UT-6814 干渉チェックの枠の原文・辞書・要約', () => {
  it('a 原文', () => {
    const src = read('app/model3d/model-collision-panel.ts');
    for (const id of ['model-collision', 'model-collision-run', 'model-collision-cancel', 'model-collision-clear', 'model-collision-ground', 'model-collision-margin', 'model-collision-exclude-bottom', 'model-collision-show-points', 'model-collision-hide-model', 'model-collision-blocked', 'model-collision-progress', 'model-collision-result', 'model-collision-summary', 'model-collision-failure'])
      expect(src, id).toContain(`data-testid="${id}"`);
    expect(src).toContain('[attr.data-hits]="r.hits"');
    expect(src).toContain('[attr.data-drawn]="svc.drawn()"');
    // 枠は宿の中身で操作パネルの後に置く(区画と浮いた窓の両方。詳細設計 §62.4)。
    const host = read('app/model3d/model3d-ops-host.ts');
    const ops = host.indexOf('<sv-model3d-ops-panel [row]="s" [floating]="floating()" />');
    expect(ops).toBeGreaterThan(0);
    expect(host.indexOf('<sv-model-collision-panel />')).toBeGreaterThan(ops);
    expect(read('app/model3d/model3d-panel.ts')).toContain('<sv-model3d-ops-host [floating]="false" />');
  });
  it('b 辞書', () => {
    for (const lang of ['ja', 'en']) {
      const c = (JSON.parse(read(`i18n/${lang}.json`)) as { model3d: { collision: Record<string, unknown> } }).model3d.collision;
      for (const k of KEYS) {
        const v = k.split('.').reduce<unknown>((o, p) => (o as Record<string, unknown>)?.[p], c);
        expect(typeof v, `${lang} ${k}`).toBe('string');
      }
    }
  });
  it('c 要約の行', () => {
    const t = (k: string, p?: Record<string, unknown>): string => `${k}${p ? JSON.stringify(p) : ''}`;
    const base: CollisionResult = { hits: 1, shown: new Float32Array(6), origin: [0, 0, 0], sampled: false, size: [4, 4, 4], nodes: 9, points: 9000, unreadable: 0, elapsedMs: 420 };
    const plain = collisionSummaryLines(base, t);
    expect(plain).toEqual([
      'model3d.collision.boxSize{"x":"4.00","y":"4.00","z":"4.00"}',
      'model3d.collision.readStats{"nodes":"9","points":"9,000"}',
      'model3d.collision.elapsed{"seconds":"0.4"}',
    ]);
    const more = collisionSummaryLines({ ...base, unreadable: 2, sampled: true }, t);
    expect(more).toHaveLength(5);
    expect(more[3]).toBe('model3d.collision.unreadable{"count":"2"}');
    expect(more[4]).toBe('model3d.collision.sampled{"shown":"2"}');
  });
});
