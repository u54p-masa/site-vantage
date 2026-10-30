// preload の口の引数の検査 shared/bridge-api.ts(詳細設計 §3.14。test-unit/app-edit-process.yml の UT-W158)。
import { describe, expect, it } from 'vitest';
import { isExportEvent, parseExportStartArgs, parseOverwriteTargets } from '../../src/shared/bridge-api.ts';

describe('UT-W158 上書きの確認と書き出しの開始の引数は物だけを受け、知らない欄・どちらも無い・文字列でない値を拒み、片方だけなら片方だけを返す', () => {
  it('UT-W158 1. parseOverwriteTargets', () => {
    for (const bad of [null, 'x', 1, ['/o/a'], {}, { bundle: '/o/a', other: 1 }, { report: 2 }, { bundle: undefined, report: undefined }]) {
      expect(parseOverwriteTargets(bad), JSON.stringify(bad)).toBeNull();
    }
    expect(parseOverwriteTargets({ bundle: '/o/a.bundle' })).toEqual({ bundle: '/o/a.bundle' });
    expect(parseOverwriteTargets({ report: '/o/a.report.json' })).toEqual({ report: '/o/a.report.json' });
    expect(parseOverwriteTargets({ bundle: '/o/a.bundle', report: '/o/a.report.json' })).toEqual({ bundle: '/o/a.bundle', report: '/o/a.report.json' });
    expect(Object.keys(parseOverwriteTargets({ report: '/o/r' }) as object)).toEqual(['report']);
  });

  it('UT-W158 2. parseExportStartArgs と isExportEvent', () => {
    const ok = { input: '/i/s.bundle', project: 'C:\\p\\s.mask.json', output: '\\\\srv\\o.bundle', force: false };
    for (const bad of [null, 'x', [ok]]) expect(parseExportStartArgs(bad)).toBeNull();
    expect(parseExportStartArgs({ ...ok, input: 'rel.bundle' })).toBeNull();
    expect(parseExportStartArgs({ ...ok, force: 'no' })).toBeNull();
    expect(parseExportStartArgs({ ...ok, extra: 1 })).toEqual(ok);
    expect([null, 1, { kind: 'started' }, { kind: 'done' }].map(isExportEvent)).toEqual([false, false, false, true]);
  });
});
