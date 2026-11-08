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

describe('UT-7076 区画は v の隣に選択欄 model-physics-mode(points・bitmap)を持って変更で setMode を呼び、状態行の構築済みの文言を出来ている索引の方式で選び、ja / en に方式のキーがそろう', () => {
  const src = read('src/renderer/app/model3d/model-physics-panel.ts');
  it('a. 選択欄・選択肢・setMode・文言の選び分け・data-points', () => {
    const tpl = src.slice(src.indexOf('template:'), src.indexOf('styles:'));
    const mode = tpl.indexOf('data-testid="model-physics-mode"');
    expect(mode).toBeGreaterThan(tpl.indexOf('data-testid="model-physics-voxel"'));
    expect(mode).toBeLessThan(tpl.indexOf('data-testid="model-physics-occupancy"'));
    expect(tpl.slice(tpl.lastIndexOf('<select', mode), mode)).toContain('<select');
    expect(tpl).toContain("i18n.t('modelPhysics.mode.' + m)");
    expect(src).toContain("modes: readonly PhysicsIndexMode[] = ['points', 'bitmap']");
    expect(src).toMatch(/this\.svc\.setMode\(raw\)/);
    expect(src).toContain("'modelPhysics.status.ready'");
    expect(src).toContain("'modelPhysics.status.readyBitmap'");
    // 選び分けは出来ている索引の方式(stats)で、設定の mode を見ない
    const ready = src.slice(src.indexOf("case 'ready'"), src.indexOf("case 'stale'"));
    expect(ready).toContain("this.svc.stats()?.kind === 'bitmap'");
    expect(ready).not.toContain('settings().mode');
    expect(tpl).toContain('[attr.data-points]="svc.indexCount()"');
  });
  it('b. ja と en に mode.points・mode.bitmap・status.readyBitmap・failed.tooLarge', () => {
    for (const lang of ['ja', 'en'] as const) {
      const d = dict(lang);
      for (const k of ['mode.points', 'mode.bitmap', 'status.readyBitmap', 'failed.tooLarge']) expect(typeof at(d, k), `${lang} ${k}`).toBe('string');
      expect(at(d, 'status.readyBitmap')).toContain('{count}');
      expect(at(d, 'status.readyBitmap')).toContain('{v}');
    }
    expect(at(dict('ja'), 'failed.tooLarge')).toContain('128 MiB');
    expect(at(dict('ja'), 'status.readyBitmap')).toBe('索引: 構築済み({count} ボクセル・v {v} cm・ビットマップ)');
  });
});

describe('UT-7077 試験の口 physics() は index に出来ている索引の方式と数を返し、索引が無ければ null', () => {
  it('a. PhysicsProbe が index(kind と count の形か null)を持つ', () => {
    const src = read('src/shared/test-probe.ts');
    const probe = src.slice(src.indexOf('export interface PhysicsProbe'), src.indexOf('}\n', src.indexOf('export interface PhysicsProbe')));
    expect(probe).toMatch(/readonly index: \{ readonly kind: 'points' \| 'bitmap'; readonly count: number \} \| null;/);
  });
  it('b. physics() の口がサービスの索引から index を埋め、索引が無いとき null', () => {
    const src = read('src/renderer/app/viewport.ts');
    const from = src.indexOf('#probePhysics(): PhysicsProbe | null {');
    const body = src.slice(from, src.indexOf('\n  }\n', from));
    expect(body).toContain('index: this.#physics?.index() ?? null');
    const svc = read('src/renderer/services/model-physics.service.ts');
    expect(svc).toContain('return this.#index === null ? null : { kind: this.#index.kind, count: indexCount(this.#index) };');
  });
});
