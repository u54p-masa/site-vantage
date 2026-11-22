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
    const ids = ['model-physics', 'model-physics-toggle', 'model-physics-status', 'model-physics-rebuild', 'model-physics-cancel', 'model-physics-settings', 'model-physics-voxel', 'model-physics-occupancy', 'model-physics-clearance', 'model-physics-step', 'model-physics-grid', 'model-physics-support', 'model-physics-fallback', 'model-physics-slide', 'model-physics-stack', 'model-physics-target-cloud', 'model-physics-target-models', 'model-physics-collapse', 'model-physics-drop-down', 'model-physics-outside', 'model-physics-judgement'];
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
    expect(at(dict('ja'), 'failed.tooLarge')).toContain('1 GiB');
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

describe('UT-7097 区画の状態行は progress に tile があれば段階を stage.tile で包み、% を (tile.done + 今のタイルの割合) / tile.total で出し、辞書の stage.tile が ja / en にある', () => {
  const src = read('src/renderer/app/model3d/model-physics-panel.ts');
  it('a. 状態行が stage.tile を {stage}・{i}・{n} で引き、i は tile.done + 1 と tile.total の小さいほう', () => {
    expect(src).toContain("this.i18n.t('modelPhysics.stage.tile', { stage: stageText, i: Math.min(p.tile.done + 1, p.tile.total), n: p.tile.total })");
  });
  it('a. % は tile のあるとき (tile.done + 今のタイルの割合) / tile.total、hierarchy の段は割合 0、tile の無い進み具合は今の式のまま', async () => {
    const { physicsBuildPercent } = await import('../../../../src/renderer/app/model3d/model-physics-panel.ts');
    const tile = (done: number, total: number) => ({ done, total });
    expect(physicsBuildPercent(null)).toBe(0);
    expect(physicsBuildPercent({ stage: 'points', done: 50, total: 100, tile: tile(1, 4) })).toBe(37);
    expect(physicsBuildPercent({ stage: 'hierarchy', done: 3, total: 4, tile: tile(2, 4) })).toBe(50);
    expect(physicsBuildPercent({ stage: 'points', done: 200, total: 100, tile: tile(3, 4) })).toBe(99);
    expect(physicsBuildPercent({ stage: 'points', done: 0, total: 0, tile: tile(0, 3) })).toBe(0);
    expect(physicsBuildPercent({ stage: 'points', done: 1, total: 4, tile: tile(0, 0) })).toBe(25);
    expect(physicsBuildPercent({ stage: 'points', done: 1, total: 4 })).toBe(25);
    expect(physicsBuildPercent({ stage: 'hierarchy', done: 0, total: 0 })).toBe(0);
    expect(physicsBuildPercent({ stage: 'voxel', done: 0, total: 1 })).toBe(99);
    expect(physicsBuildPercent({ stage: 'voxel', done: 1, total: 1 })).toBe(100);
  });
  it('b. modelPhysics.stage.tile が ja と en にあって {stage}・{i}・{n} を持ち、ja は「{stage}・タイル {i} / {n}」', () => {
    for (const lang of ['ja', 'en'] as const) {
      const v = at(dict(lang), 'stage.tile') as string;
      for (const name of ['{stage}', '{i}', '{n}']) expect(v, `${lang} ${name}`).toContain(name);
    }
    expect(at(dict('ja'), 'stage.tile')).toBe('{stage}・タイル {i} / {n}');
  });
  it('補. failed.tooLarge の文言は上限 1 GiB', () => {
    expect(at(dict('ja'), 'failed.tooLarge')).toContain('1 GiB');
    expect(at(dict('en'), 'failed.tooLarge')).toContain('1 GiB');
  });
});

describe('UT-7098 試験の口 physicsTuning({tile?, chunk?}) は Model3dRendererProbe にあり、viewport.ts が ModelPhysicsService.setTuning へそのまま渡す', () => {
  it('a. Model3dRendererProbe が physicsTuning を持ち、引数が tile と chunk を任意で持つ', () => {
    const src = read('src/shared/test-probe.ts');
    const probe = /export interface Model3dRendererProbe \{([\s\S]*?)\n\}/.exec(src)?.[1] ?? '';
    expect(probe).toContain('physicsTuning(tuning: PhysicsTuningProbe): void;');
    const t = /export interface PhysicsTuningProbe \{([\s\S]*?)\n\}/.exec(src)?.[1] ?? '';
    expect(t).toContain('readonly tile?: number;');
    expect(t).toContain('readonly chunk?: number;');
  });
  it('b. viewport.ts の試験の口が引数をサービスの setTuning へ渡し、test-hooks のビルドの口の中にある', () => {
    const src = read('src/renderer/app/viewport.ts');
    const at = src.indexOf('physicsTuning: (t) => this.#physics?.setTuning(t),');
    expect(at).toBeGreaterThan(0);
    const hooks = src.lastIndexOf('if (__SV_TEST_HOOKS__)', at);
    expect(hooks).toBeGreaterThan(0);
    expect(src.slice(hooks, at)).toContain('physics: () => this.#probePhysics(),');
  });
});

describe('UT-8794 節は見出しの帯(畳む矢印と題・入切)と既定で畳む本文からなり、本文に「下に落とす」の押せない ON のスイッチと「詳細設定」を持ち、詳細設定の入切 4 つを左にラベル・右にスイッチの行にし、判定の行の当たりをダークでも読める組で示す', () => {
  const src = read('src/renderer/app/model3d/model-physics-panel.ts');
  const tpl = src.slice(src.indexOf('template:'), src.indexOf('styles:'));
  const css = src.slice(src.indexOf('styles:'), src.indexOf('export class'));
  it('a. 節の本文は expanded(既定 false)の @if の中で、畳む矢印の aria-expanded と入切・クロップの案内は本文の外', () => {
    expect(src).toContain('protected readonly expanded = signal(false);');
    const body = tpl.indexOf('@if (expanded()) {');
    expect(body).toBeGreaterThan(0);
    expect(tpl).toContain('data-testid="model-physics-collapse" [attr.aria-expanded]="expanded()" (click)="expanded.set(!expanded())"');
    for (const id of ['model-physics-collapse', 'model-physics-toggle', 'model-physics-need-crop']) expect(tpl.indexOf(`data-testid="${id}"`), id).toBeLessThan(body);
    for (const id of ['model-physics-status', 'model-physics-rebuild', 'model-physics-drop-down', 'model-physics-settings']) expect(tpl.indexOf(`data-testid="${id}"`), id).toBeGreaterThan(body);
  });
  it('b. 「下に落とす」は作り直すの下・詳細設定の上の role="switch" で、常に checked・disabled・aria-disabled、落とす向きの選択欄は無い', () => {
    const drop = tpl.indexOf('data-testid="model-physics-drop-down"');
    expect(drop).toBeGreaterThan(tpl.indexOf('data-testid="model-physics-rebuild"'));
    expect(drop).toBeLessThan(tpl.indexOf('data-testid="model-physics-settings"'));
    const input = tpl.slice(tpl.lastIndexOf('<input', drop), tpl.indexOf('/>', drop));
    for (const a of ['type="checkbox"', 'role="switch"', ' checked', ' disabled', 'aria-disabled="true"', 'aria-labelledby="model-physics-drop-down-label"']) expect(input, a).toContain(a);
    expect(tpl).toContain(`id="model-physics-drop-down-label">{{ i18n.t('modelPhysics.direction.down') }}`);
    expect(tpl).not.toContain('model-physics-direction');
  });
  it('c. 詳細設定の 4 つの入切は .row の中で、ラベル(.name)の後に .switch の role="switch" の入力と .track を置く', () => {
    for (const [id, key] of [['model-physics-slide', 'slide'], ['model-physics-stack', 'stack'], ['model-physics-target-cloud', 'targetCloud'], ['model-physics-target-models', 'targetModels']] as const) {
      const at = tpl.indexOf(`data-testid="${id}"`);
      const row = tpl.slice(tpl.lastIndexOf('<label class="row">', at), tpl.indexOf('</label>', at));
      expect(row, id).toContain(`<span class="name">{{ i18n.t('modelPhysics.${key}') }}</span><span class="switch"><input type="checkbox" role="switch" data-testid="${id}"`);
      expect(row, id).toContain('<span class="track" aria-hidden="true"></span>');
    }
    expect(tpl).not.toContain('class="check"');
  });
  it('d. 判定の行の hit は本文の色・太字、地は危険の文字色 16 % とパネルの地の混ぜ、左に危険の文字色の帯', () => {
    expect(tpl).toContain(`[class.hit]="j.kind === 'hit'" data-testid="model-physics-judgement"`);
    expect(css).toContain('.judgement.hit { color: var(--app-fg); font-weight: 600; background: color-mix(in srgb, var(--state-danger-text) 16%, var(--panel-bg)); box-shadow: inset 3px 0 0 var(--state-danger-text); }');
  });
  it('e. 辞書の settings は ja「詳細設定」・en「Advanced settings」、direction.down は ja「下に落とす」・en「Drop down」', () => {
    expect([at(dict('ja'), 'settings'), at(dict('en'), 'settings')]).toEqual(['詳細設定', 'Advanced settings']);
    expect([at(dict('ja'), 'direction.down'), at(dict('en'), 'direction.down')]).toEqual(['下に落とす', 'Drop down']);
  });
});
