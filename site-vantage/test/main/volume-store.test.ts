// 体積の計測の記録の置き場(詳細設計 §11.9)。mkdtemp の userData で試す。fs は実物を包んだスパイで、呼び出しの順と失敗を差し込む。
import { createHash } from 'node:crypto';
import * as realFs from 'node:fs';
import { join, relative } from 'node:path';
import { afterEach, describe, expect, it, vi } from 'vitest';

vi.mock('node:fs', async (importOriginal) => {
  const actual = await importOriginal<typeof import('node:fs')>();
  return { ...actual, writeFileSync: vi.fn(actual.writeFileSync), renameSync: vi.fn(actual.renameSync), rmSync: vi.fn(actual.rmSync) };
});

const { VolumeStore, siteKey } = await import('../../src/main/volume-store.ts');
import type { VolumeCeiling, VolumeSaveRequest } from '../../src/shared/bridge-api.ts';
import { validVolumeSave, volumeRecordInput } from '../shared/volume-fixtures.ts';
import { useTmp } from './helpers.ts';

const tmp = useTmp();
const fs = realFs as unknown as { writeFileSync: ReturnType<typeof vi.fn>; renameSync: ReturnType<typeof vi.fn>; rmSync: ReturnType<typeof vi.fn> };
afterEach(() => {
  fs.writeFileSync.mockClear();
  fs.renameSync.mockClear();
  fs.rmSync.mockClear();
});

const INSTANCE = '1b4e28ba-2fa1-11d2-883f-0016d3cca427';

function list(dir: string): string[] {
  const out: string[] = [];
  const walk = (d: string): void => {
    for (const e of realFs.readdirSync(d, { withFileTypes: true })) {
      const p = join(d, e.name);
      if (e.isDirectory()) walk(p);
      else out.push(relative(dir, p));
    }
  };
  if (realFs.existsSync(dir)) walk(dir);
  return out.sort();
}

function store(dir: string, ids: string[] = [], start = Date.parse('2026-11-03T00:00:00Z')) {
  let n = 0;
  let t = start;
  return new VolumeStore(dir, { newId: () => ids[n++] ?? `id-${n}`, now: () => new Date((t += 60_000)) });
}

const save = (s: InstanceType<typeof VolumeStore>, req: Partial<VolumeSaveRequest> = {}, site: number | string = 7) => s.save(INSTANCE, site as number, validVolumeSave(req));
const indexPath = (dir: string, site: number | string = 7): string => join(dir, 'volumes', INSTANCE, `${siteKey(INSTANCE, site as number)}.json`);
const readIndex = (dir: string, site: number | string = 7): { version: number; records: Record<string, unknown>[] } => JSON.parse(realFs.readFileSync(indexPath(dir, site), 'utf8'));
const writeIndex = (dir: string, value: unknown, site: number | string = 7): void => realFs.writeFileSync(indexPath(dir, site), typeof value === 'string' ? value : JSON.stringify(value));

describe('UT-950 記録の置き場はインスタンス ID のフォルダで、ファイル名はサイトの鍵の SHA-256', () => {
  it('ファイルが 2 つだけで、パスにサイト ID の文字列が無い', () => {
    const dir = tmp();
    const site = '../x/..\\y';
    const key = createHash('sha256').update(`${INSTANCE}\n${site}`).digest('hex');
    expect(save(store(dir, ['rec-1']), {}, site)).toEqual({ saved: 'rec-1' });
    const files = list(join(dir, 'volumes'));
    expect(files).toEqual([join(INSTANCE, `${key}.json`), join(INSTANCE, key, 'rec-1.grid')].sort());
    for (const f of files) expect(f).not.toContain('x/..');
  });
});

describe('UT-951 保存と読み出しの往復で記録・上面・補いの印が戻り、一覧は保存の新しい順', () => {
  it('3 件を保存して作り直した VolumeStore で読む', () => {
    const dir = tmp();
    const s = store(dir, ['a', 'b', 'c']);
    const ceilings: VolumeCeiling[] = [null, { ref: 'base', height: 6 }, { ref: 'site', z: 12.5 }];
    const records = ceilings.map((c, i) => volumeRecordInput({ name: `記録 ${i}` }, c));
    const top = Float32Array.of(0.5, Number.NaN, -1.25, 2, 3, 4);
    const filled = Uint8Array.of(0, 0, 1, 0, 1, 0);
    for (const record of records) save(s, { record, top, filled });
    const again = new VolumeStore(dir);
    const l = again.list(INSTANCE, 7);
    expect(l.reset).toBe(false);
    expect(l.items.map((i) => i.name)).toEqual(['記録 2', '記録 1', '記録 0']);
    for (const item of l.items) expect(Object.keys(item).sort()).toEqual(['fill', 'id', 'name', 'readable', 'savedAt']);
    expect(l.items.every((i) => i.readable)).toBe(true);
    records.forEach((record, i) => {
      const loaded = again.load(INSTANCE, 7, ['a', 'b', 'c'][i]!);
      const { id, savedAt, ...rest } = loaded.record;
      expect(id).toBe(['a', 'b', 'c'][i]);
      expect(new Date(savedAt).toISOString()).toBe(savedAt);
      expect(rest).toEqual(record);
      expect([...loaded.top].map((v) => (Number.isNaN(v) ? 'NaN' : v))).toEqual([0.5, 'NaN', -1.25, 2, 3, 4]);
      expect([...loaded.filled]).toEqual([0, 0, 1, 0, 1, 0]);
    });
  });
});

describe('UT-952 上面の格子のファイルは SVVG・版 1・列・行の 16 バイトの後に単精度と 1 バイトの印', () => {
  it('46 バイト', () => {
    const dir = tmp();
    save(store(dir, ['g']), { top: Float32Array.of(0.5, Number.NaN, -1.25, 2, 3, 4), filled: Uint8Array.of(0, 0, 1, 0, 1, 0) });
    const b = realFs.readFileSync(join(dir, 'volumes', INSTANCE, siteKey(INSTANCE, 7), 'g.grid'));
    expect(b.byteLength).toBe(46);
    expect(b.toString('ascii', 0, 4)).toBe('SVVG');
    expect([b.readUInt32LE(4), b.readUInt32LE(8), b.readUInt32LE(12)]).toEqual([1, 3, 2]);
    const tops = [0, 1, 2, 3, 4, 5].map((i) => b.readFloatLE(16 + i * 4));
    expect(tops.map((v) => (Number.isNaN(v) ? 'NaN' : v))).toEqual([0.5, 'NaN', -1.25, 2, 3, 4]);
    expect([...b.subarray(40)]).toEqual([0, 0, 1, 0, 1, 0]);
  });
});

describe('UT-953 形の合わない記録は readable: false で一覧に出し、読み出しは invalid、削除は受ける', () => {
  const breakRow: [string, (r: Record<string, unknown>) => void][] = [
    ['a. name 101 字', (r) => void (r['name'] = 'x'.repeat(101))],
    ['b. fill が文字列', (r) => void ((r['result'] as Record<string, unknown>)['fill'] = '1')],
    ['c. ceiling の height が 0', (r) => void ((r['conditions'] as Record<string, unknown>)['ceiling'] = { ref: 'base', height: 0 })],
    ['d. filledRatio が 1.0001', (r) => void ((r['result'] as Record<string, unknown>)['filledRatio'] = 1.0001)],
    ['e. vertices が 2 個', (r) => void (r['vertices'] = (r['vertices'] as unknown[]).slice(0, 2))],
  ];
  const gridPath = (dir: string, id: string): string => join(dir, 'volumes', INSTANCE, siteKey(INSTANCE, 7), `${id}.grid`);
  const breakGrid: [string, (dir: string) => void][] = [
    ['f. .grid を消す', (dir) => realFs.rmSync(gridPath(dir, 'bad'))],
    ['g. .grid を 1 バイト短くする', (dir) => realFs.writeFileSync(gridPath(dir, 'bad'), realFs.readFileSync(gridPath(dir, 'bad')).subarray(1))],
    [
      'h. .grid の列を違う値にする',
      (dir) => {
        const b = realFs.readFileSync(gridPath(dir, 'bad'));
        b.writeUInt32LE(2, 8);
        realFs.writeFileSync(gridPath(dir, 'bad'), b);
      },
    ],
  ];
  const cases: [string, (dir: string) => void][] = [
    ...breakRow.map(([n, f]): [string, (dir: string) => void] => [
      n,
      (dir) => {
        const idx = readIndex(dir);
        f(idx.records.find((r) => r['id'] === 'bad')!);
        writeIndex(dir, idx);
      },
    ]),
    ...breakGrid,
  ];
  it.each(cases)('%s', (_n, damage) => {
    const dir = tmp();
    const s = store(dir, ['good', 'bad']);
    save(s, { record: volumeRecordInput({ name: 'good' }) });
    save(s, { record: volumeRecordInput({ name: 'bad' }) });
    damage(dir);
    const items = s.list(INSTANCE, 7).items;
    expect(items.find((i) => i.id === 'good')?.readable).toBe(true);
    expect(items.find((i) => i.id === 'bad')?.readable).toBe(false);
    expect(() => s.load(INSTANCE, 7, 'bad')).toThrow(expect.objectContaining({ kind: 'invalid' }));
    s.delete(INSTANCE, 7, 'bad');
    expect(s.list(INSTANCE, 7).items.map((i) => i.id)).toEqual(['good']);
    expect(realFs.existsSync(gridPath(dir, 'bad'))).toBe(false);
  });
});

describe('UT-954 読めない索引と新しい版は .json.broken へ退避し、空の一覧と reset: true を返す', () => {
  it.each([
    ['a. JSON でない', 'not json'],
    ['b. 版 2', JSON.stringify({ version: 2, records: [] })],
    ['c. 配列', '[]'],
  ])('%s', (_n, body) => {
    const dir = tmp();
    const s = store(dir);
    save(s);
    writeIndex(dir, body);
    expect(s.list(INSTANCE, 7)).toEqual({ items: [], reset: true });
    expect(realFs.readFileSync(`${indexPath(dir)}.broken`, 'utf8')).toBe(body);
    expect(realFs.existsSync(indexPath(dir))).toBe(false);
    // もう一度壊すと 1 世代だけ残る。
    realFs.writeFileSync(indexPath(dir), 'second');
    expect(s.list(INSTANCE, 7).reset).toBe(true);
    expect(realFs.readFileSync(`${indexPath(dir)}.broken`, 'utf8')).toBe('second');
    expect(s.list(INSTANCE, 7).reset).toBe(false);
  });
});

describe('UT-955 同じ名前は overwrite が偽なら exists で書かず、真なら ID を保って置き換える', () => {
  it('a・b・c', () => {
    const dir = tmp();
    const s = store(dir, ['first', 'second']);
    save(s, { record: volumeRecordInput({ name: 'A' }), top: new Float32Array(6).fill(1) });
    const before = list(dir).map((f) => [f, realFs.readFileSync(join(dir, f)).toString('base64')]);
    expect(save(s, { record: volumeRecordInput({ name: 'A' }), top: new Float32Array(6).fill(2) })).toEqual({ exists: true });
    expect(list(dir).map((f) => [f, realFs.readFileSync(join(dir, f)).toString('base64')])).toEqual(before);
    expect(save(s, { record: volumeRecordInput({ name: 'A' }), top: new Float32Array(6).fill(2), overwrite: true })).toEqual({ saved: 'first' });
    expect([...s.load(INSTANCE, 7, 'first').top]).toEqual([2, 2, 2, 2, 2, 2]);
    expect(list(join(dir, 'volumes')).filter((f) => f.includes('.grid'))).toEqual([join(INSTANCE, siteKey(INSTANCE, 7), 'first.grid')]);
    expect(save(s, { record: volumeRecordInput({ name: 'B' }) })).toEqual({ saved: 'second' });
    expect(s.list(INSTANCE, 7).items).toHaveLength(2);
  });
});

describe('UT-956 書き込みは格子が先・索引が後で、どちらも一時ファイルと rename。失敗は storage', () => {
  const calls = (): string[] => {
    const out: [number, string][] = [];
    for (const [i, c] of fs.writeFileSync.mock.calls.entries()) out.push([fs.writeFileSync.mock.invocationCallOrder[i]!, `write ${String(c[0]).split('/').pop()}`]);
    for (const [i, c] of fs.renameSync.mock.calls.entries()) out.push([fs.renameSync.mock.invocationCallOrder[i]!, `rename ${String(c[0]).split('/').pop()} -> ${String(c[1]).split('/').pop()}`]);
    return out.sort((a, b) => a[0] - b[0]).map((x) => x[1].replace(/tmp-\d+/g, 'tmp'));
  };
  it('1. 順が .grid の一時ファイル → rename → 索引の一時ファイル → rename', () => {
    const dir = tmp();
    const s = store(dir, ['r']);
    fs.writeFileSync.mockClear();
    fs.renameSync.mockClear();
    save(s);
    const key = siteKey(INSTANCE, 7);
    expect(calls()).toEqual([`write r.grid.tmp`, `rename r.grid.tmp -> r.grid`, `write ${key}.json.tmp`, `rename ${key}.json.tmp -> ${key}.json`]);
  });
  it.each([
    ['a. .grid の書き込み', () => fs.writeFileSync.mockImplementationOnce(() => { throw new Error('EACCES'); })],
    [
      'b. 索引の rename',
      () => {
        const real = fs.renameSync.getMockImplementation() as (a: string, b: string) => void;
        fs.renameSync.mockImplementationOnce((a: string, b: string) => real(a, b)).mockImplementationOnce(() => { throw new Error('EACCES'); });
      },
    ],
  ])('2. %s が失敗すると storage で、索引が前のまま読める', (_n, inject) => {
    const dir = tmp();
    const s = store(dir, ['old', 'new']);
    save(s, { record: volumeRecordInput({ name: 'old' }) });
    const before = realFs.readFileSync(indexPath(dir), 'utf8');
    inject();
    expect(() => save(s, { record: volumeRecordInput({ name: 'new' }) })).toThrow(expect.objectContaining({ kind: 'storage' }));
    expect(realFs.readFileSync(indexPath(dir), 'utf8')).toBe(before);
    expect(s.list(INSTANCE, 7).items.map((i) => i.id)).toEqual(['old']);
    expect(list(join(dir, 'volumes')).filter((f) => f.includes('new'))).toEqual([]);
  });
  it('3. 上書きで古い .grid の置き換えが索引の rename の後', () => {
    const dir = tmp();
    const s = store(dir, ['r']);
    save(s);
    fs.writeFileSync.mockClear();
    fs.renameSync.mockClear();
    save(s, { overwrite: true });
    const key = siteKey(INSTANCE, 7);
    expect(calls()).toEqual([`write r.grid.tmp`, `rename r.grid.tmp -> r.grid.next`, `write ${key}.json.tmp`, `rename ${key}.json.tmp -> ${key}.json`, `rename r.grid.next -> r.grid`]);
  });
});

describe('UT-957 削除は索引の行と格子のファイルを消し、removeInstance はインスタンスの置き場を丸ごと消す', () => {
  it('削除と removeInstance', () => {
    const dir = tmp();
    const s = store(dir, ['i1', 'i2', 'i3', 'j1']);
    const OTHER = '2c4e28ba-2fa1-11d2-883f-0016d3cca428';
    s.save(INSTANCE, 7, validVolumeSave({ record: volumeRecordInput({ name: 'x' }) }));
    s.save(INSTANCE, 7, validVolumeSave({ record: volumeRecordInput({ name: 'y' }) }));
    s.save(INSTANCE, 8, validVolumeSave());
    s.save(OTHER, 7, validVolumeSave());
    s.delete(INSTANCE, 7, 'i1');
    expect(s.list(INSTANCE, 7).items.map((i) => i.id)).toEqual(['i2']);
    expect(realFs.existsSync(join(dir, 'volumes', INSTANCE, siteKey(INSTANCE, 7), 'i1.grid'))).toBe(false);
    expect(s.load(INSTANCE, 7, 'i2').record.name).toBe('y');
    s.removeInstance(INSTANCE);
    expect(realFs.existsSync(join(dir, 'volumes', INSTANCE))).toBe(false);
    expect(s.load(OTHER, 7, 'j1').record.id).toBe('j1');
  });
});

describe('UT-W520 記録の置き場の分岐', () => {
  it('a〜e', () => {
    const dir = tmp();
    const s = store(dir, ['r', 'n']);
    expect(s.list(INSTANCE, 7)).toEqual({ items: [], reset: false });
    expect(() => s.delete(INSTANCE, 7, 'none')).toThrow(expect.objectContaining({ kind: 'notFound' }));
    realFs.mkdirSync(join(dir, 'volumes', INSTANCE), { recursive: true });
    writeIndex(dir, { version: 1, records: [] });
    expect(s.list(INSTANCE, 7)).toEqual({ items: [], reset: false });
    expect(() => s.removeInstance('3c4e28ba-2fa1-11d2-883f-0016d3cca429')).not.toThrow();
    // d. 一時ファイルが残った状態での保存。
    realFs.mkdirSync(join(dir, 'volumes', INSTANCE, siteKey(INSTANCE, 7)), { recursive: true });
    realFs.writeFileSync(join(dir, 'volumes', INSTANCE, siteKey(INSTANCE, 7), `r.grid.tmp-${process.pid}`), 'junk');
    expect(save(s)).toEqual({ saved: 'r' });
    // e. 上書きの対象の .grid が既に無い。
    realFs.rmSync(join(dir, 'volumes', INSTANCE, siteKey(INSTANCE, 7), 'r.grid'));
    expect(save(s, { overwrite: true })).toEqual({ saved: 'r' });
    expect(s.load(INSTANCE, 7, 'r').record.id).toBe('r');
  });
});


describe('UT-996 記録の置き場の失敗は safeLog の事象名だけをログに出す', () => {
  it('索引の退避と書けない失敗', () => {
    const logs = vi.spyOn(console, 'error').mockImplementation(() => undefined);
    try {
      const dir = tmp();
      const s = store(dir, ['r']);
      save(s, { record: volumeRecordInput({ name: '秘密の名前' }) });
      writeIndex(dir, 'not json');
      s.list(INSTANCE, 7);
      fs.writeFileSync.mockImplementationOnce(() => {
        throw new Error(`EACCES ${dir}`);
      });
      expect(() => save(s, { record: volumeRecordInput({ name: '秘密の名前' }) })).toThrow(expect.objectContaining({ kind: 'storage' }));
      const lines = logs.mock.calls.map((c) => c.join(' '));
      expect(lines).toEqual(['[site-vantage] volumeIndexReset', '[site-vantage] volumeWriteFailed']);
      for (const l of lines) {
        expect(l).not.toContain(dir);
        expect(l).not.toContain('秘密の名前');
        expect(l).not.toContain(INSTANCE);
      }
    } finally {
      logs.mockRestore();
    }
  });
});
