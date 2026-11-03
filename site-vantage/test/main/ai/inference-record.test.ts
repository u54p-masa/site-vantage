// inference-record.ts(詳細設計 §15.5.1・§15.3.3)。
import { mkdirSync, readFileSync, readdirSync, statSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it, vi } from 'vitest';
import { judge } from '../../../src/main/ai/ai-judge.ts';
import {
  type InstallRecord,
  parseInstallRecord,
  parseJobRecord,
  parseRuntimeRecord,
  readInstallRecord,
  readJobRecord,
  readRuntimeRecord,
  removeInstallRecord,
  removeJobRecord,
  removeRuntimeRecord,
  writeInstallRecord,
  writeJobRecord,
  writeRuntimeRecord,
} from '../../../src/main/ai/inference-record.ts';
import { writeJsonAtomic } from '../../../src/main/json-file.ts';
import { useTmp } from '../helpers.ts';
import { manifestValue, probeValue, recordValue } from './install-fixtures.ts';

const tmp = useTmp();
const put = (root: string, name: string, text: string): string => {
  mkdirSync(root, { recursive: true });
  writeFileSync(join(root, name), text);
  return join(root, name);
};

describe('install.json', () => {
  it('UT-1661 install.json の正しい形を読む', () => {
    const a = recordValue();
    const b: InstallRecord = {
      ...recordValue(),
      previous: { version: '1.2.2', form: 'wsl', apiVersion: 1, variant: 'gpu' },
      distro: 'SiteVantage-Inference',
      verification: { '1.2.3': { at: '2026-11-03T00:00:00.000Z', tiers: { '1': { precision: 'bf16', secondsPerFace: 2, peakGpuMiB: 3000, peakRamMiB: 8000 } } } },
    };
    for (const r of [a, b]) {
      const root = tmp();
      put(root, 'install.json', JSON.stringify(r));
      expect(readInstallRecord(root)).toEqual({ state: 'ok', record: r });
    }
    expect(readInstallRecord(tmp())).toEqual({ state: 'missing' });
  });

  it('UT-1662 読めない・形が違う・新しい版の記録は recordBroken にして、ファイルに触れない', () => {
    const good = recordValue() as unknown as Record<string, unknown>;
    const texts = [
      'not json',
      JSON.stringify({ ...good, version: 2 }),
      JSON.stringify({ ...good, current: undefined }),
      JSON.stringify({ ...good, current: { version: '1.2.3', form: 'docker', apiVersion: 1, variant: 'gpu' } }),
      JSON.stringify({ ...good, current: { version: '1.2', form: 'native', apiVersion: 1, variant: 'gpu' } }),
    ];
    for (const text of texts) {
      const root = tmp();
      const path = put(root, 'install.json', text);
      const before = statSync(path).mtimeMs;
      const read = readInstallRecord(root);
      expect(read, text).toEqual({ state: 'broken' });
      expect(judge({ record: read, manifest: manifestValue(), probe: { kind: 'ok', result: probeValue() }, tier: 'auto' })).toMatchObject({ judgement: 'unusable', reasons: ['recordBroken'] });
      expect(readFileSync(path, 'utf8')).toBe(text);
      expect(statSync(path).mtimeMs).toBe(before);
      expect(readdirSync(root)).toEqual(['install.json']);
    }
  });

  it('UT-1663 版の切り替えは install.json の書き換え 1 回', () => {
    const root = tmp();
    put(root, 'install.json', JSON.stringify(recordValue()));
    const write = vi.fn(writeJsonAtomic);
    const next: InstallRecord = { ...recordValue(), current: { version: '1.3.0', form: 'native', apiVersion: 1, variant: 'gpu' }, previous: { version: '1.2.3', form: 'native', apiVersion: 1, variant: 'gpu' } };
    writeInstallRecord(root, next, write);
    expect(write).toHaveBeenCalledTimes(1);
    expect(write.mock.calls[0]![0]).toBe(join(root, 'install.json'));
    // 一時ファイルからの rename で置き換わり、一時ファイルが残らない。
    expect(readdirSync(root)).toEqual(['install.json']);
    const read = readInstallRecord(root);
    expect(read.state === 'ok' && read.record.current.version).toBe('1.3.0');
    expect(read.state === 'ok' && read.record.previous?.version).toBe('1.2.3');
    removeInstallRecord(root);
    expect(readInstallRecord(root).state).toBe('missing');
  });
});

describe('検証の分岐', () => {
  it('UT-W920 install.json・job.json・runtime.json の各キーを欠く・型を違える', () => {
    const good = JSON.parse(JSON.stringify({ ...recordValue(), previous: { version: '1.2.2', form: 'native', apiVersion: 1, variant: 'gpu' }, verification: { '1.2.3': { at: '2026-11-03T00:00:00.000Z', tiers: { '1': { precision: 'fp16', secondsPerFace: 1, peakGpuMiB: 1, peakRamMiB: 1 } } } } })) as Record<string, unknown>;
    expect(parseInstallRecord(good)).not.toBeNull();
    const m = (good['models'] as Record<string, Record<string, unknown>>)['sam3.1']!;
    const v = (good['verification'] as Record<string, { at: string; tiers: Record<string, Record<string, unknown>> }>)['1.2.3']!;
    const bad: unknown[] = [
      null,
      [],
      ...['version', 'current', 'previous', 'distro', 'models', 'verification'].map((k) => ({ ...good, [k]: undefined })),
      { ...good, current: 'x' },
      { ...good, current: { version: '1.2.3', form: 'native', apiVersion: 0, variant: 'gpu' } },
      { ...good, current: { version: '1.2.3', form: 'native', apiVersion: '1' } },
      { ...good, previous: { version: 'x' } },
      { ...good, distro: 'Other' },
      { ...good, models: [] },
      { ...good, models: { '../x': m } },
      { ...good, models: { a: 'x' } },
      ...['revision', 'licenseName', 'licenseUrl'].map((k) => ({ ...good, models: { a: { ...m, [k]: 5 } } })),
      { ...good, models: { a: { ...m, consentAt: 'yesterday' } } },
      { ...good, verification: 'x' },
      { ...good, verification: { '1.2': v } },
      { ...good, verification: { '1.2.3': { ...v, at: 1 } } },
      { ...good, verification: { '1.2.3': { ...v, tiers: [] } } },
      { ...good, verification: { '1.2.3': { ...v, tiers: { '5': v.tiers['1'] } } } },
      { ...good, verification: { '1.2.3': { ...v, tiers: { '1': 'x' } } } },
      ...['precision', 'secondsPerFace', 'peakGpuMiB', 'peakRamMiB'].map((k) => ({ ...good, verification: { '1.2.3': { ...v, tiers: { '1': { ...v.tiers['1'], [k]: k === 'precision' ? '' : -1 } } } } })),
    ];
    for (const b of bad) expect(() => parseInstallRecord(b)).not.toThrow();
    for (const b of bad) expect(parseInstallRecord(b), JSON.stringify(b)).toBeNull();

    const job = { op: 'install', version: '1.2.3', form: 'native', startedAt: '2026-11-03T00:00:00.000Z', created: [{ kind: 'version', version: '1.2.3' }, { kind: 'distro' }, { kind: 'model', id: 'a', repo: 'o/a' }] };
    expect(parseJobRecord(job)).toEqual(job);
    expect(parseJobRecord({ ...job, version: null, form: null, op: 'remove' })).not.toBeNull();
    const badJobs: unknown[] = [
      null,
      ...['op', 'version', 'form', 'startedAt', 'created'].map((k) => ({ ...job, [k]: undefined })),
      { ...job, op: 'x' },
      { ...job, version: '1.2' },
      { ...job, form: 'docker' },
      { ...job, startedAt: 'never' },
      { ...job, created: 'x' },
      { ...job, created: [null] },
      { ...job, created: [{ kind: 'version', version: '..' }] },
      { ...job, created: [{ kind: 'model', id: 'a', repo: '../x' }] },
      { ...job, created: [{ kind: 'model', id: '../a', repo: 'o/a' }] },
      { ...job, created: [{ kind: 'other' }] },
    ];
    for (const b of badJobs) expect(parseJobRecord(b), JSON.stringify(b)).toBeNull();

    const rt = { pid: 42, form: 'wsl', version: '1.2.3', startedAt: '2026-11-03T00:00:00.000Z' };
    expect(parseRuntimeRecord(rt)).toEqual(rt);
    for (const b of [null, { ...rt, pid: 0 }, { ...rt, pid: 1.5 }, { ...rt, form: 'x' }, { ...rt, version: 'x' }, { ...rt, startedAt: 'x' }]) expect(parseRuntimeRecord(b)).toBeNull();
  });

  it('UT-W920 job.json・runtime.json の読み書き', () => {
    const root = tmp();
    expect(readJobRecord(root)).toEqual({ state: 'missing' });
    expect(readRuntimeRecord(root)).toBeNull();
    const job = { op: 'install' as const, version: '1.2.3', form: 'native' as const, startedAt: '2026-11-03T00:00:00.000Z', created: [] };
    mkdirSync(root, { recursive: true });
    writeJobRecord(root, job);
    expect(readJobRecord(root)).toEqual({ state: 'ok', job });
    put(root, 'job.json', '{');
    expect(readJobRecord(root)).toEqual({ state: 'broken' });
    removeJobRecord(root);
    expect(readJobRecord(root).state).toBe('missing');
    const rt = { pid: 7, form: 'native' as const, version: '1.2.3', startedAt: '2026-11-03T00:00:00.000Z' };
    writeRuntimeRecord(root, rt);
    expect(readRuntimeRecord(root)).toEqual(rt);
    put(root, 'runtime.json', 'x');
    expect(readRuntimeRecord(root)).toBeNull();
    removeRuntimeRecord(root);
    expect(readdirSync(root)).toEqual([]);
  });
});
