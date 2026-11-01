// reader/project-ops.ts(詳細設計 §3.10。test-unit/app-reader.yml の UT-468〜UT-470)。
import { promises as fsp } from 'node:fs';
import { join } from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { defaultProjectPath } from '@bundle-editor/core';
import { makeTempDir } from '../../../core/test/synth/util.ts';
import type { ProjectState } from '../../src/shared/protocol.ts';
import { connectReader } from '../synth/viewer.ts';
import { errorOf, openViewer, valueOf, type Opened } from './helpers.ts';

let opened: Opened | null = null;
afterEach(async () => {
  await opened?.dispose();
  opened = null;
});

function project(source: { fileName: string; size: number; serial: string }, extra: Record<string, unknown> = {}): Record<string, unknown> {
  return { version: 3, source, volumes: [], masks2d: [], export: {}, ...extra };
}

describe('UT-468 projectProbe は隣のパスを添えて none・opened・mismatch(食い違った項目)・invalid のどれかを返し、識別は 3 つとも一致を要する', () => {
  it('UT-468 a〜h', async () => {
    opened = await openViewer();
    const { path, summary } = opened;
    const right = { fileName: 'site.bundle', size: summary.bundle.size, serial: '123' };
    const neighbor = defaultProjectPath(path);
    const probe = () => valueOf<ProjectState>(opened!.reader.request('projectProbe', {}).response);
    const cases: [string, string | null][] = [
      ['a', null],
      ['b', JSON.stringify(project(right))],
      ['c', JSON.stringify(project({ ...right, fileName: 'other.bundle' }))],
      ['d', JSON.stringify(project({ ...right, size: right.size + 1 }))],
      ['e', JSON.stringify(project({ ...right, serial: '999' }))],
      ['f', JSON.stringify(project({ fileName: 'x', size: 1, serial: '999' }))],
      ['g', '{'],
      ['h', JSON.stringify({ ...project(right), version: 4 })],
    ];
    const states: Record<string, ProjectState> = {};
    for (const [label, text] of cases) {
      await fsp.rm(neighbor, { force: true });
      if (text !== null) await fsp.writeFile(neighbor, text);
      states[label] = await probe();
    }
    for (const s of Object.values(states)) expect(s.defaultPath).toBe(neighbor);
    expect(states['a']!.kind).toBe('none');
    expect(states['b']).toMatchObject({ kind: 'opened', path: neighbor, value: project(right) });
    const fields = (s: ProjectState) => (s.kind === 'mismatch' ? new Set(s.fields) : null);
    expect(fields(states['c']!)).toEqual(new Set(['fileName']));
    expect(fields(states['d']!)).toEqual(new Set(['size']));
    expect(fields(states['e']!)).toEqual(new Set(['serial']));
    expect(fields(states['f']!)).toEqual(new Set(['fileName', 'size', 'serial']));
    expect(states['g']).toMatchObject({ kind: 'invalid', error: { code: 'PROJECT_INVALID' } });
    expect(states['h']).toMatchObject({ kind: 'invalid', error: { code: 'PROJECT_VERSION' } });
  });
});

describe('UT-469 projectOpen は渡したパスのプロジェクトを projectProbe と同じ規則で判定する', () => {
  it('UT-469 a〜c', async () => {
    opened = await openViewer();
    const right = { fileName: 'site.bundle', size: opened.summary.bundle.size, serial: '123' };
    const other = await makeTempDir('be-app-proj-');
    try {
      const a = await other.write('a.json', JSON.stringify(project(right)));
      const b = await other.write('b.json', JSON.stringify(project({ ...right, serial: '9' })));
      const c = await other.write('c.json', '{');
      const open = (p: string) => valueOf<ProjectState>(opened!.reader.request('projectOpen', { path: p }).response);
      expect(await open(a)).toMatchObject({ kind: 'opened', path: a, value: project(right) });
      const sb = await open(b);
      expect(sb.kind === 'mismatch' ? sb.fields : null).toEqual(['serial']);
      expect(await open(c)).toMatchObject({ kind: 'invalid', error: { code: 'PROJECT_INVALID' } });
    } finally {
      await other.dispose();
    }
  });
});

describe('UT-470 projectSave は fromValue で検査し、create は既にあれば exists、bundle と同じパスは OUTPUT_SAME_AS_INPUT で、open の前でも動く', () => {
  it('UT-470 a〜f', async () => {
    const tmp = await makeTempDir('be-app-save-');
    const reader = connectReader();
    try {
      const B = await tmp.write('site.bundle', 'bundle-bytes');
      const V = project({ fileName: 'site.bundle', size: 12, serial: '1' });
      const save = (path: string, mode: 'create' | 'overwrite', value: unknown = V) => reader.request('projectSave', { path, bundlePath: B, value, mode }).response;
      const text = JSON.stringify(V, null, 2) + '\n';
      const a = join(tmp.path, 'a.mask.json');
      expect(await valueOf(save(a, 'create'))).toBe('saved');
      expect(await fsp.readFile(a, 'utf8')).toBe(text);
      const b = await tmp.write('b.mask.json', 'old');
      expect(await valueOf(save(b, 'create'))).toBe('exists');
      expect(await fsp.readFile(b, 'utf8')).toBe('old');
      const c = await tmp.write('c.mask.json', 'old');
      expect(await valueOf(save(c, 'overwrite'))).toBe('saved');
      expect(await fsp.readFile(c, 'utf8')).toBe(text);
      expect((await errorOf(save(B, 'overwrite'))).code).toBe('OUTPUT_SAME_AS_INPUT');
      expect(await fsp.readFile(B, 'utf8')).toBe('bundle-bytes');
      const e = join(tmp.path, 'e.mask.json');
      expect((await errorOf(save(e, 'create', { ...V, volumes: {} }))).code).toBe('PROJECT_INVALID');
      await expect(fsp.stat(e)).rejects.toThrow();
      expect((await errorOf(save(join(tmp.path, 'none', 'f.mask.json'), 'create'))).code).toBe('OUTPUT_DIR_NOT_FOUND');
    } finally {
      reader.close();
      await tmp.dispose();
    }
  });
});

describe('UT-915 読み取りプロセスの projectProbe・projectOpen は版 1 を読み替えた値と、読み替えの結果(読み替えたボリュームの数。版 2 なら null)を opened で返す', () => {
  it('UT-915 1〜3', async () => {
    opened = await openViewer();
    const { path, summary } = opened;
    const right = { fileName: 'site.bundle', size: summary.bundle.size, serial: '123' };
    const neighbor = defaultProjectPath(path);
    const vol = (id: string, pointCloud: unknown, panorama: unknown = 'none') => ({
      id,
      name: id,
      shape: { type: 'rect', center: [0, 0], width: 1, depth: 1, rotationDeg: 0 },
      zBottom: 0,
      zTop: 1,
      pointCloud,
      panorama,
    });
    const texts = {
      a: JSON.stringify(
        project(right, { version: 1, volumes: [vol('v1', 'blurColor'), vol('v2', 'blurColor')], export: { panorama: { method: 'fill' }, pointCloud: { color: 'average' } } }),
      ),
      b: JSON.stringify(project(right, { version: 1, volumes: [vol('v1', 'blurColor')], export: { pointCloud: { color: 'gray' } } })),
      c: JSON.stringify(project(right, { volumes: [vol('v1', { method: 'fill' }, { method: 'none' })] })),
    };
    const want = { a: { volumes: 2, masks2d: 0 }, b: { volumes: 1, masks2d: 0 }, c: null };
    for (const [label, text] of Object.entries(texts) as [keyof typeof texts, string][]) {
      await fsp.writeFile(neighbor, text);
      const probed = await valueOf<ProjectState>(opened.reader.request('projectProbe', {}).response);
      const openedState = await valueOf<ProjectState>(opened.reader.request('projectOpen', { path: neighbor }).response);
      for (const state of [probed, openedState]) {
        expect(state.kind, label).toBe('opened');
        if (state.kind !== 'opened') continue;
        const json = JSON.stringify(state.value);
        expect(json.includes('blurColor'), label).toBe(false);
        expect((state.value as { version: number }).version, label).toBe(3);
        expect((state.value as { export: { pointCloud?: { color?: string } } }).export.pointCloud?.color, label).toBeUndefined();
        expect(state.migration, label).toEqual(want[label]);
      }
      expect(await fsp.readFile(neighbor, 'utf8'), label).toBe(text);
    }
  });
});
