// renderer/services/project-store.service.ts(詳細設計 §4.22・§5.17。test-unit/app-renderer.yml の UT-500〜UT-502)。
import { describe, expect, it } from 'vitest';
import { ProjectStore } from '../../../src/renderer/services/project-store.service.ts';
import { ReaderRequestError } from '../../../src/renderer/services/reader-client.service.ts';
import type { ProjectState } from '../../../src/shared/protocol.ts';
import { fakeProjectDeps } from './fakes.ts';

const SOURCE = { fileName: 's.bundle', size: 10, serial: '1' };
const P = '/d/s.mask.json';
const V = { version: 1, source: SOURCE, volumes: [{ id: 'v' }], masks2d: [], export: {} };
const VOLUME = { id: 'v1', name: 'x', shape: { type: 'rect', center: [0, 0], width: 1, depth: 1, rotationDeg: 0 }, zBottom: 0, zTop: 1, pointCloud: 'cut', panorama: 'blur' };

describe('UT-500 開いた直後の projectProbe の結果で、opened は開いている状態、none は新規、mismatch・invalid は新規にして理由を出し次の保存を別名で保存に回す', () => {
  it('UT-500 a〜d', async () => {
    const states: ProjectState[] = [
      { kind: 'opened', defaultPath: P, path: P, value: V },
      { kind: 'none', defaultPath: P },
      { kind: 'mismatch', defaultPath: P, path: P, fields: ['serial'] },
      { kind: 'invalid', defaultPath: P, path: P, error: { code: 'PROJECT_VERSION', params: {} } },
    ];
    const results = [];
    for (const state of states) {
      const { deps, calls } = fakeProjectDeps();
      const store = new ProjectStore(deps);
      store.applyProbe(state, '/d/s.bundle', SOURCE);
      const snapshot = { kind: store.kind(), path: store.path(), value: store.value(), dirty: store.dirty(), notice: store.notice() };
      await store.save();
      results.push({ snapshot, calls: calls.filter((c) => c.name !== 'setDirty') });
    }
    expect(results.map((r) => r.snapshot.kind)).toEqual(['opened', 'new', 'new', 'new']);
    expect(results[0]!.snapshot.path).toBe(P);
    expect(results[0]!.snapshot.value).toEqual(V);
    expect(results.every((r) => r.snapshot.dirty === false)).toBe(true);
    expect(results.map((r) => r.snapshot.notice?.kind ?? null)).toEqual([null, null, 'mismatch', 'invalid']);
    expect(results[0]!.calls[0]).toMatchObject({ name: 'projectSave', args: [{ path: P, mode: 'overwrite' }] });
    expect(results[1]!.calls[0]).toMatchObject({ name: 'projectSave', args: [{ path: P, mode: 'create' }] });
    for (const r of results.slice(2)) {
      expect(r.calls.map((c) => c.name)).toEqual(['saveProjectDialog']);
    }
  });
});

describe('UT-501 未保存の印は「2 字下げの JSON の文字列 ≠ 保存した時点の文字列」で、新規で中身が空なら偽、変わったときだけ setDirty を送る', () => {
  it('UT-501 a〜e', () => {
    const fresh = () => {
      const f = fakeProjectDeps();
      const s = new ProjectStore(f.deps);
      s.applyProbe({ kind: 'none', defaultPath: P }, '/d/s.bundle', SOURCE);
      return s;
    };
    const a = fresh();
    expect(a.dirty()).toBe(false);
    const b = fresh();
    b.setValue({ ...(b.value() as object), export: { strengthDeg: 1 } });
    expect(b.dirty()).toBe(true);
    const c = fresh();
    c.setValue({ ...(c.value() as object), volumes: [VOLUME] });
    expect(c.dirty()).toBe(true);
    const { deps, calls } = fakeProjectDeps();
    const d = new ProjectStore(deps);
    d.applyProbe({ kind: 'opened', defaultPath: P, path: P, value: V }, '/d/s.bundle', SOURCE);
    const mark = calls.length;
    d.setValue({ ...V, volumes: [...V.volumes, VOLUME] });
    expect(d.dirty()).toBe(true);
    d.setValue({ ...V, volumes: [...V.volumes, VOLUME] });
    d.setValue(JSON.parse(JSON.stringify(V)));
    expect(d.dirty()).toBe(false);
    expect(calls.slice(mark).filter((x) => x.name === 'setDirty').map((x) => x.args[0])).toEqual([true, false]);
  });
});

describe('UT-502 保存は新規なら隣へ create し exists なら別名で保存へ回し、別名で保存の後はそのパスを開いている状態にし、失敗なら印を残す', () => {
  const start = (deps: ReturnType<typeof fakeProjectDeps>['deps']) => {
    const s = new ProjectStore(deps);
    s.applyProbe({ kind: 'none', defaultPath: P }, '/d/s.bundle', SOURCE);
    s.setValue({ ...(s.value() as object), export: { strengthDeg: 2 } });
    return s;
  };

  it('UT-502 a exists から別名で保存', async () => {
    const Q = '/e/q.mask.json';
    const { deps, calls } = fakeProjectDeps({
      projectSave: async (args) => (args.mode === 'create' ? 'exists' : 'saved'),
      saveProjectDialog: async () => Q,
    });
    const s = start(deps);
    expect(await s.save()).toBe(true);
    expect(calls.filter((c) => c.name === 'projectSave').map((c) => c.args[0])).toMatchObject([
      { path: P, mode: 'create' },
      { path: Q, mode: 'overwrite' },
    ]);
    expect([s.kind(), s.path(), s.dirty()]).toEqual(['opened', Q, false]);
  });

  it('UT-502 b・c 失敗なら印を残す', async () => {
    const b = start(fakeProjectDeps({ projectSave: async () => 'exists', saveProjectDialog: async () => null }).deps);
    expect(await b.save()).toBe(false);
    expect(b.dirty()).toBe(true);
    const c = start(
      fakeProjectDeps({ projectSave: async () => Promise.reject(new ReaderRequestError({ code: 'OUTPUT_DIR_NOT_FOUND', params: { path: P } })) }).deps,
    );
    expect(await c.save()).toBe(false);
    expect(c.dirty()).toBe(true);
    expect(c.notice()).toMatchObject({ kind: 'saveFailed', error: { code: 'OUTPUT_DIR_NOT_FOUND' } });
  });
});
