// マスクのプロジェクトの IPC の main の側(詳細設計 §73.3。単体試験仕様 test-unit/mask.yml の UT-9397〜UT-9400)。
// 読み取りプロセスの口は作り物(呼ばれた回数と引数を記録する)。誤りは readerFailure で、本物の BundleReaderClient と同じ形にする。
import { describe, expect, it, vi } from 'vitest';
import type { Volume } from '../../../src/shared/be-core.ts';
import { MASK_MAX_VOLUMES } from '../../../src/shared/mask-api.ts';
import { readerFailure } from '../../../src/main/bundle/reader-client.ts';
import type { ReaderProjectState } from '../../../src/main/bundle/reader-protocol.ts';
import { MaskBackend, type MaskBundle } from '../../../src/main/mask/mask-backend.ts';

const PATH = '/data/site.mask.json';
const VOLUME: Volume = { id: 'v1', name: '区画 1', shape: { type: 'rect', center: [0, 0], width: 1, depth: 1, rotationDeg: 0 }, zBottom: 0, zTop: 1, pointCloud: { method: 'cut' }, panorama: { method: 'none' } };

function fakeReader(state: ReaderProjectState = { kind: 'none' }) {
  return {
    projectLoad: vi.fn(async () => ({ path: PATH, state })),
    projectSave: vi.fn(async (_v: unknown) => undefined),
    projectReset: vi.fn(async () => undefined),
    checkOutput: vi.fn(async () => ({ output: '', report: '', existing: [] as const })),
  };
}

function backend(bundle: { current: MaskBundle | null }) {
  return new MaskBackend({ current: () => bundle.current });
}

const kindOf = async (p: Promise<unknown>): Promise<string | null> =>
  p.then(
    () => null,
    (e: unknown) => (e as { kind?: string }).kind ?? 'unknown',
  );

describe('UT-9397 load: 読み取りプロセスの none・ready・mismatch・invalid を MaskProjectView へ写す', () => {
  it('ready は volumes と masks2d の件数、どれも path を持つ', async () => {
    const data = { version: 3, source: { fileName: 'site.bundle', size: 1, serial: 's' }, volumes: [VOLUME], masks2d: [{ id: 'm1' }, { id: 'm2' }], export: {} };
    const cases: readonly [ReaderProjectState, unknown][] = [
      [{ kind: 'none' }, { kind: 'none', path: PATH }],
      [{ kind: 'ready', data, migrated: true }, { kind: 'ready', path: PATH, volumes: [VOLUME], masks2dCount: 2, migrated: true }],
      [{ kind: 'mismatch', fields: ['size', 'serial'] }, { kind: 'mismatch', path: PATH, fields: ['size', 'serial'] }],
      [{ kind: 'invalid', code: 'PROJECT_VERSION' }, { kind: 'invalid', path: PATH, code: 'PROJECT_VERSION' }],
    ];
    for (const [state, view] of cases) {
      const reader = fakeReader(state);
      expect(await backend({ current: { handle: 3, path: '/data/site.bundle', reader } }).load(3), state.kind).toEqual(view);
      expect(reader.projectLoad).toHaveBeenCalledTimes(1);
    }
  });
});

describe('UT-9398 load・save・reset: 開いている bundle が無ければ unsupported、handle 違いは invalidArgument。読み取りプロセスを呼ばない', () => {
  it('IVION(current が null)と handle 違い', async () => {
    const reader = fakeReader();
    const none = backend({ current: null });
    expect(await kindOf(none.load(1))).toBe('unsupported');
    expect(await kindOf(none.save(1, []))).toBe('unsupported');
    expect(await kindOf(none.reset(1))).toBe('unsupported');
    const other = backend({ current: { handle: 2, path: '/data/site.bundle', reader } });
    expect(await kindOf(other.load(1))).toBe('invalidArgument');
    expect(await kindOf(other.save(1, []))).toBe('invalidArgument');
    expect(await kindOf(other.reset(1))).toBe('invalidArgument');
    expect(reader.projectLoad).not.toHaveBeenCalled();
    expect(reader.projectSave).not.toHaveBeenCalled();
    expect(reader.projectReset).not.toHaveBeenCalled();
  });
});

describe('UT-9399 save: 配列でない・件数が MASK_MAX_VOLUMES + 1 は invalidArgument。読み取りプロセスを呼ばない', () => {
  it('守りの外は呼ばず、上限ちょうどは渡す', async () => {
    const reader = fakeReader();
    const b = backend({ current: { handle: 1, path: '/data/site.bundle', reader } });
    for (const bad of [null, {}, 'x', 3, { length: 1 }]) expect(await kindOf(b.save(1, bad)), JSON.stringify(bad)).toBe('invalidArgument');
    expect(await kindOf(b.save(1, Array.from({ length: MASK_MAX_VOLUMES + 1 }, () => VOLUME)))).toBe('invalidArgument');
    expect(reader.projectSave).not.toHaveBeenCalled();
    const max = Array.from({ length: MASK_MAX_VOLUMES }, () => VOLUME);
    expect(await b.save(1, max)).toBeNull();
    expect(reader.projectSave).toHaveBeenCalledWith(max);
    expect(await b.reset(1)).toBeNull();
    expect(reader.projectReset).toHaveBeenCalledTimes(1);
  });
});

describe('UT-9400 save: 読み取りプロセスの failed は、その種類のまま返る(denied は forbidden、internal は invalid)。待ち続けない', () => {
  it('denied・internal', async () => {
    const reader = fakeReader();
    const b = backend({ current: { handle: 1, path: '/data/site.bundle', reader } });
    reader.projectSave.mockRejectedValueOnce(readerFailure({ kind: 'denied' }));
    expect(await kindOf(b.save(1, [VOLUME]))).toBe('forbidden');
    reader.projectSave.mockRejectedValueOnce(readerFailure({ kind: 'internal' }));
    expect(await kindOf(b.save(1, [VOLUME]))).toBe('invalid');
    reader.projectReset.mockRejectedValueOnce(readerFailure({ kind: 'denied' }));
    expect(await kindOf(b.reset(1))).toBe('forbidden');
    reader.projectLoad.mockRejectedValueOnce(readerFailure({ kind: 'internal' }));
    expect(await kindOf(b.load(1))).toBe('invalid');
  });
});
