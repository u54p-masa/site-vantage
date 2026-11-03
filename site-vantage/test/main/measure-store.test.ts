// measure-store.ts(詳細設計 §13.3.1)。
import { existsSync, mkdirSync, readFileSync, readdirSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { Measurement } from '../../src/shared/measure.ts';
import { useTmp } from './helpers.ts';

/** 書き込みを失敗させる切り替え(UT-1160)。 */
const failing = vi.hoisted(() => ({ on: false }));
vi.mock('../../src/main/json-file.ts', async (importOriginal) => {
  const real = await importOriginal<typeof import('../../src/main/json-file.ts')>();
  return {
    writeJsonAtomic: (path: string, value: unknown) => {
      if (failing.on) throw new Error('EACCES');
      real.writeJsonAtomic(path, value);
    },
  };
});

const { MEASURE_DIR, MeasureStore } = await import('../../src/main/measure-store.ts');

const tmp = useTmp();
beforeEach(() => void vi.spyOn(console, 'error').mockImplementation(() => undefined));
afterEach(() => {
  failing.on = false;
  vi.restoreAllMocks();
});

const m = (id: string, name = id): Measurement => ({ id, kind: 'distance', name, visible: true, points: [[0, 0, 0], [1, 2, 3]], createdAt: 1 });
const I = '11111111-2222-3333-4444-555555555555';
const J = '99999999-2222-3333-4444-555555555555';
const fileOf = (d: string, inst: string, site: number) => join(d, MEASURE_DIR, inst, `${site}.json`);
const readFile = (p: string) => JSON.parse(readFileSync(p, 'utf8')) as { version: number; measurements: Measurement[] };

describe('MeasureStore', () => {
  it('UT-1156 計測はサイトごとのファイルに書き、作り直した store で読める', () => {
    const d = tmp();
    const s = new MeasureStore(d);
    expect(s.put(I, 7, m('a'))).toEqual({ measurement: m('a'), saved: true });
    s.put(I, 7, m('b'));
    s.put(I, 8, m('c'));
    const eight = readFileSync(fileOf(d, I, 8), 'utf8');
    s.put(I, 7, m('d'));
    expect(readFileSync(fileOf(d, I, 8), 'utf8')).toBe(eight);
    expect(readFile(fileOf(d, I, 7))).toEqual({ version: 1, measurements: [m('a'), m('b'), m('d')] });
    const again = new MeasureStore(d);
    expect(again.list(I, 7)).toEqual({ measurements: [m('a'), m('b'), m('d')], loadFailed: false });
    expect(again.list(I, 8)).toEqual({ measurements: [m('c')], loadFailed: false });
    expect(readdirSync(join(d, MEASURE_DIR, I)).sort()).toEqual(['7.json', '8.json']);
  });

  it('UT-1157 ファイルが無ければ空の列で、知らせない', () => {
    const d = tmp();
    expect(new MeasureStore(d).list(I, 7)).toEqual({ measurements: [], loadFailed: false });
    expect(existsSync(join(d, MEASURE_DIR))).toBe(false);
  });

  it('UT-1158 読めないファイルは .broken へ退避して空から始め、知らせる', () => {
    const d = tmp();
    mkdirSync(join(d, MEASURE_DIR, I), { recursive: true });
    const p = fileOf(d, I, 7);
    const big = 32 * 1024 * 1024;
    const valid = JSON.stringify({ version: 1, measurements: [m('a')] });
    for (const content of ['{broken', JSON.stringify({ version: 2, measurements: [] }), ' '.repeat(big + 1 - valid.length) + valid, JSON.stringify({ version: 1, measurements: {} })]) {
      writeFileSync(p, content);
      const s = new MeasureStore(d);
      expect(s.list(I, 7)).toEqual({ measurements: [], loadFailed: true });
      // 知らせるのは読んだ後の最初の 1 回だけ。
      expect(s.list(I, 7).loadFailed).toBe(false);
      expect(readFileSync(`${p}.broken`, 'utf8')).toBe(content);
      expect(existsSync(p)).toBe(false);
    }
    writeFileSync(p, '{broken-2');
    new MeasureStore(d).list(I, 7);
    expect(readFileSync(`${p}.broken`, 'utf8')).toBe('{broken-2');
    expect(readdirSync(join(d, MEASURE_DIR, I)).filter((f) => f.includes('broken'))).toEqual(['7.json.broken']);
    // ちょうど 32 MiB の正しい JSON は読める。
    writeFileSync(p, ' '.repeat(big - valid.length) + valid);
    expect(new MeasureStore(d).list(I, 7)).toEqual({ measurements: [m('a')], loadFailed: false });
  });

  it('UT-1159 形の合わない行・重なる id の後ろ・1,000 件を超える分は捨てて知らせない', () => {
    const d = tmp();
    mkdirSync(join(d, MEASURE_DIR, I), { recursive: true });
    const p = fileOf(d, I, 7);
    const bad = { ...m('bad'), points: [[0, 0, 0]] };
    writeFileSync(p, JSON.stringify({ version: 1, measurements: [m('a'), bad, null, m('b')] }));
    expect(new MeasureStore(d).list(I, 7)).toEqual({ measurements: [m('a'), m('b')], loadFailed: false });
    writeFileSync(p, JSON.stringify({ version: 1, measurements: [m('x', 'first'), m('x', 'second')] }));
    expect(new MeasureStore(d).list(I, 7)).toEqual({ measurements: [m('x', 'first')], loadFailed: false });
    const many = Array.from({ length: 1001 }, (_, i) => m(`m${i}`));
    writeFileSync(p, JSON.stringify({ version: 1, measurements: many }));
    expect(new MeasureStore(d).list(I, 7)).toEqual({ measurements: many.slice(0, 1000), loadFailed: false });
    expect(existsSync(`${p}.broken`)).toBe(false);
  });

  it('UT-1160 書けなくてもメモリの値は新しくし saved を偽で返し、次の書きで全体を書き直す', () => {
    const d = tmp();
    const s = new MeasureStore(d);
    s.put(I, 7, m('x'));
    failing.on = true;
    expect(s.put(I, 7, m('y'))).toEqual({ measurement: m('y'), saved: false });
    expect(s.remove(I, 7, 'x')).toEqual({ saved: false });
    expect(s.list(I, 7).measurements).toEqual([m('y')]);
    expect(readFile(fileOf(d, I, 7)).measurements).toEqual([m('x')]);
    failing.on = false;
    expect(s.put(I, 7, m('z'))).toEqual({ measurement: m('z'), saved: true });
    expect(readFile(fileOf(d, I, 7)).measurements).toEqual([m('y'), m('z')]);
  });

  it('UT-1161 インスタンスの削除でその計測のフォルダと写しを捨て、他のインスタンスは残す', () => {
    const d = tmp();
    const s = new MeasureStore(d);
    s.put(I, 7, m('a'));
    s.put(J, 7, m('b'));
    s.list(I, 7);
    s.removeInstance(I);
    expect(existsSync(join(d, MEASURE_DIR, I))).toBe(false);
    expect(s.list(I, 7)).toEqual({ measurements: [], loadFailed: false });
    expect(s.list(J, 7).measurements).toEqual([m('b')]);
    expect(() => s.removeInstance('77777777-2222-3333-4444-555555555555')).not.toThrow();
  });

  it('上限・無い id は null で、パスに入れられない ID は例外', () => {
    const d = tmp();
    mkdirSync(join(d, MEASURE_DIR, I), { recursive: true });
    writeFileSync(fileOf(d, I, 1), JSON.stringify({ version: 1, measurements: Array.from({ length: 1000 }, (_, i) => m(`m${i}`)) }));
    const s = new MeasureStore(d);
    expect(s.put(I, 1, m('over'))).toBeNull();
    expect(s.remove(I, 1, 'none')).toBeNull();
    expect(() => s.list('../x', 1)).toThrow();
    expect(() => s.list(I, -1)).toThrow();
  });
});
