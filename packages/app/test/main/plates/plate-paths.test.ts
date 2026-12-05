// plate-paths.ts と plate-db-core.ts の open(詳細設計 §16.8.1)。読むだけの口はファイルを作らない。
import { existsSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { instanceDbDir, instanceIdOfMark, isPlateInstanceId, isPlateUuid, removedMarkPath, runWorkDir, siteDbPath, workRoot } from '../../../src/main/plates/plate-paths.ts';
import { ALL_FILTER } from '../../../src/main/plates/plate-query.ts';
import { Core, INSTANCE_ID, useTmp } from './plate-fixture.ts';

const tmp = useTmp();

describe('UT-1890 置き場はインスタンスの UUID とサイト ID の整数だけからパスを作り、読むだけの口はファイルを作らない', () => {
  it('UUID と 0・42 だけがパスになり、他は invalidArgument', () => {
    const u = '/u';
    expect(siteDbPath(u, INSTANCE_ID, 0)).toEqual({ ok: true, value: join(u, 'plates', 'db', INSTANCE_ID, '0.sqlite') });
    expect(siteDbPath(u, INSTANCE_ID, 42)).toEqual({ ok: true, value: join(u, 'plates', 'db', INSTANCE_ID, '42.sqlite') });
    for (const id of ['../x', '', 'ABCDEF01-2222-4333-8444-555555555555', 42]) expect(siteDbPath(u, id, 42), String(id)).toEqual({ ok: false, error: { kind: 'invalidArgument' } });
    for (const site of [-1, 1.5, 2 ** 53, '42', Number.NaN]) expect(siteDbPath(u, INSTANCE_ID, site), String(site)).toEqual({ ok: false, error: { kind: 'invalidArgument' } });
  });

  it('ファイルの無いサイトで query は空、get は notFound、stats は null で、ファイルとフォルダを作らない', () => {
    const d = tmp();
    const core = new Core();
    expect(core.open(d).reply).toMatchObject({ ok: true, value: { exists: false } });
    expect(core.ok('query', { filter: ALL_FILTER, sort: 'updated', offset: 0, limit: 500 })).toEqual({ rows: [], total: 0, groups: [] });
    expect(core.ok('query', { filter: ALL_FILTER, sort: 'updated', offset: 500, limit: 500 })).toEqual({ rows: [], total: 0 });
    expect(core.fail('get', { id: '00000000-0000-4000-8000-000000000000' })).toEqual({ kind: 'notFound' });
    expect(core.ok('stats')).toBeNull();
    expect(core.fail('image', { readingId: 'x', kind: 'crop' })).toEqual({ kind: 'notFound' });
    expect(core.ok('exportRows', { target: 'all', sort: 'updated' })).toEqual({ rows: 0 });
    expect(core.ok('delete', 'all')).toEqual({ deleted: 0 });
    expect(core.fail('update', { id: 'x', expectedUpdatedAt: 'x', change: { op: 'confirm' } })).toEqual({ kind: 'notFound' });
    expect(existsSync(join(d, 'plates'))).toBe(false);
  });

  it('open はインスタンスの ID とサイト ID の形が違えば invalidArgument', () => {
    const d = tmp();
    const core = new Core();
    expect(core.open(d, { instanceId: '../x' }).reply).toMatchObject({ ok: false, kind: 'invalidArgument' });
    expect(core.open(d, { siteId: '42' }).reply).toMatchObject({ ok: false, kind: 'invalidArgument' });
    expect(core.fail('open', null)).toEqual({ kind: 'invalidArgument' });
    expect(existsSync(join(d, 'plates'))).toBe(false);
  });
});

describe('UT-W1048 plate-paths.ts の分岐', () => {
  it('フォルダ・印・作業の置き場', () => {
    expect(instanceDbDir('/u', INSTANCE_ID)).toEqual({ ok: true, value: join('/u', 'plates', 'db', INSTANCE_ID) });
    expect(instanceDbDir('/u', 'x').ok).toBe(false);
    expect(removedMarkPath('/u', INSTANCE_ID)).toEqual({ ok: true, value: join('/u', 'plates', 'db', `${INSTANCE_ID}.removed`) });
    expect(removedMarkPath('/u', 'x').ok).toBe(false);
    expect(instanceIdOfMark(`${INSTANCE_ID}.removed`)).toBe(INSTANCE_ID);
    expect(instanceIdOfMark(INSTANCE_ID)).toBeNull();
    expect(instanceIdOfMark('x.removed')).toBeNull();
    expect(runWorkDir('/u', INSTANCE_ID)).toEqual({ ok: true, value: join(workRoot('/u'), INSTANCE_ID) });
    expect(runWorkDir('/u', '../x').ok).toBe(false);
    expect(isPlateUuid(1)).toBe(false);
  });
});

const KEY = `bundle-${'0'.repeat(32)}`;
const BAD_KEYS = [`bundle-${'A'.repeat(32)}`, `bundle-${'0'.repeat(31)}`, 'bundle-../x', `../${KEY}`, `${KEY}/x`, `bundle-${'0'.repeat(33)}`];

describe('UT-9890 siteDbPath は bundle の記録の鍵を受ける', () => {
  it('記録の鍵がパスになる', () => {
    expect(siteDbPath('/u', KEY, 1)).toEqual({ ok: true, value: join('/u', 'plates', 'db', KEY, '1.sqlite') });
    expect(isPlateInstanceId(KEY)).toBe(true);
  });
});

describe('UT-9891 instanceDbDir・removedMarkPath・instanceIdOfMark も記録の鍵を受ける', () => {
  it('鍵を受け、印から鍵を読み戻す', () => {
    expect(instanceDbDir('/u', KEY)).toEqual({ ok: true, value: join('/u', 'plates', 'db', KEY) });
    expect(removedMarkPath('/u', KEY)).toEqual({ ok: true, value: join('/u', 'plates', 'db', `${KEY}.removed`) });
    expect(instanceIdOfMark(`${KEY}.removed`)).toBe(KEY);
  });
});

describe('UT-9892 記録の鍵に似た他の形は拒む', () => {
  it('大文字・短い・長い・相対パスは invalidArgument(印は null)', () => {
    for (const id of BAD_KEYS) {
      const bad = { ok: false, error: { kind: 'invalidArgument' } };
      expect(siteDbPath('/u', id, 1), id).toEqual(bad);
      expect(instanceDbDir('/u', id), id).toEqual(bad);
      expect(removedMarkPath('/u', id), id).toEqual(bad);
      expect(instanceIdOfMark(`${id}.removed`), id).toBeNull();
      expect(isPlateInstanceId(id), id).toBe(false);
    }
    expect(runWorkDir('/u', KEY).ok).toBe(false);
  });
});
