// cad-record.ts(詳細設計 §67.2.2・§67.2.3)。install.json の読み書きと壊れの判定、job.json。
import { mkdirSync, readFileSync, readdirSync, statSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { cadPaths, cadVersionPaths } from '../../../src/main/cad/cad-paths.ts';
import { type CadInstallRecord, readCadJob, readCadRecord, writeCadJob, writeCadRecord } from '../../../src/main/cad/cad-record.ts';
import { useTmp } from '../helpers.ts';

const writes = vi.hoisted(() => [] as { path: string; tmp: boolean }[]);
vi.mock('node:fs', async (importOriginal) => {
  const fs = await importOriginal<typeof import('node:fs')>();
  return {
    ...fs,
    renameSync: (from: string, to: string) => {
      writes.push({ path: to, tmp: from.startsWith(`${to}.tmp-`) });
      return fs.renameSync(from, to);
    },
  };
});

const tmp = useTmp();
afterEach(() => void writes.splice(0));

const RECORD: CadInstallRecord = {
  version: 1,
  current: { version: '0.1.0', pythonVersion: '3.12.8', ocpVersion: '8.0.1.1.0', installedAt: '2026-11-07T00:00:00.000Z' },
  verification: { at: '2026-11-07T00:00:00.000Z', triangles: 12, ms: 900 },
};

/** 版の環境の python を置く。 */
function placeEnv(root: string, version = '0.1.0'): void {
  const v = cadVersionPaths(root, version, 'linux')!;
  mkdirSync(join(v.venv, 'bin'), { recursive: true });
  writeFileSync(v.python, '');
}

describe('UT-7127 install.json の正しい形を読み、書き込みは一時ファイルからの rename 1 回', () => {
  it('a・b・c', () => {
    const root = tmp();
    const p = cadPaths(root);
    expect(readCadRecord(p.install, root, 'linux')).toEqual({ kind: 'none' });
    placeEnv(root);
    writeCadRecord(p.install, RECORD);
    expect(writes).toEqual([{ path: p.install, tmp: true }]);
    expect(readCadRecord(p.install, root, 'linux')).toEqual({ kind: 'ok', record: RECORD });
    expect(readdirSync(root).sort()).toEqual(['install.json', 'versions']);
  });
});

describe('UT-7128 読めない・形が違う・新しい版の記録と、環境の無い記録は recordBroken にして記録に触れない', () => {
  it('a〜e', () => {
    const variants: [string, string][] = [
      ['a', 'not json'],
      ['b', JSON.stringify({ ...RECORD, version: 2 })],
      ['c', JSON.stringify({ version: 1, verification: RECORD.verification })],
      ['d', JSON.stringify({ ...RECORD, current: { ...RECORD.current, version: '1.2' } })],
    ];
    for (const [name, text] of variants) {
      const root = tmp();
      placeEnv(root);
      const path = cadPaths(root).install;
      writeFileSync(path, text);
      const before = statSync(path).mtimeMs;
      expect(readCadRecord(path, root, 'linux'), name).toEqual({ kind: 'broken' });
      expect(readFileSync(path, 'utf8')).toBe(text);
      expect(statSync(path).mtimeMs).toBe(before);
      expect(readdirSync(root).sort()).toEqual(['install.json', 'versions']);
    }
    // e. 形は正しいが current の版の .venv の Python が無い。
    const root = tmp();
    const path = cadPaths(root).install;
    writeFileSync(path, JSON.stringify(RECORD));
    expect(readCadRecord(path, root, 'linux')).toEqual({ kind: 'broken' });
    expect(readdirSync(root)).toEqual(['install.json']);
  });
});

describe('UT-W3026 導入先と記録の分岐', () => {
  it('記録の各キーの型違い・verification の無い記録・job.json の読み書き', () => {
    const root = tmp();
    placeEnv(root);
    const path = cadPaths(root).install;
    const bad: unknown[] = [
      null,
      [],
      { ...RECORD, current: null },
      { ...RECORD, current: { ...RECORD.current, pythonVersion: 3 } },
      { ...RECORD, current: { ...RECORD.current, ocpVersion: '' } },
      { ...RECORD, current: { ...RECORD.current, installedAt: 1 } },
      { ...RECORD, verification: 'x' },
      { ...RECORD, verification: { ...RECORD.verification, triangles: -1 } },
      { ...RECORD, verification: { ...RECORD.verification, ms: 'x' } },
      { ...RECORD, verification: { ...RECORD.verification, at: 1 } },
    ];
    for (const v of bad) {
      writeFileSync(path, JSON.stringify(v));
      expect(readCadRecord(path, root, 'linux'), JSON.stringify(v)).toEqual({ kind: 'broken' });
    }
    const { verification: _v, ...noVerification } = RECORD;
    writeFileSync(path, JSON.stringify(noVerification));
    expect(readCadRecord(path, root, 'linux')).toEqual({ kind: 'ok', record: { ...RECORD, verification: null } });
    // job.json
    const job = cadPaths(root).job;
    expect(readCadJob(job)).toBeNull();
    writeCadJob(job, { op: 'install', version: '0.1.0', startedAt: 't', created: ['0.1.0', '0.1.0.new'] });
    expect(readCadJob(job)).toEqual({ op: 'install', version: '0.1.0', startedAt: 't', created: ['0.1.0', '0.1.0.new'] });
    writeCadJob(job, { op: 'remove', version: null, startedAt: 't', created: [] });
    expect(readCadJob(job)?.op).toBe('remove');
    for (const v of [[], { op: 'rollback', version: null, startedAt: 't', created: [] }, { op: 'install', version: '1.2', startedAt: 't', created: [] }, { op: 'install', version: null, startedAt: '', created: [] }, { op: 'install', version: null, startedAt: 't', created: ['../x'] }, { op: 'install', version: null, startedAt: 't', created: 'x' }]) {
      writeFileSync(job, JSON.stringify(v));
      expect(readCadJob(job), JSON.stringify(v)).toBeNull();
    }
  });
});
