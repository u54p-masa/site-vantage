// mesh-ipc.ts の registerMeshIpc(詳細設計 §17.3.1・§17.1.1)。受け口は偽の ipcMain に登録し、送り手を信頼できるものと別のウィンドウで呼ぶ。
// UT-2056 は MeshService の口を記録の偽物にし、UT-2057 は本物の MeshService(mesh-service-harness.ts)を目印入りの userData で動かす。
import type { IpcMainInvokeEvent, WebContents } from 'electron';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it, vi } from 'vitest';
import { type MeshHandlers, registerMeshIpc } from '../../../src/main/mesh/mesh-ipc.ts';
import { DEFAULT_MESH_CONDITIONS, MESH_CHANNELS as C } from '../../../src/shared/mesh-api.ts';
import { ok } from '../../../src/shared/result.ts';
import { fakeIpcMain } from '../fake-electron.ts';
import { useTmp } from '../helpers.ts';
import { BOX, HANDLE, buildReq, harness, toReading } from './mesh-service-harness.ts';

const tmp = useTmp();
const UUID1 = '00000000-0000-4000-8000-0000000000aa';
const GRID = 2048 * 1024;
const FACE = 1008 * 1008 * 3;

function routesFor(handlers: MeshHandlers) {
  const { ipcMain, routes } = fakeIpcMain();
  const mainFrame = { url: 'app://site-vantage/index.html' };
  const contents = { mainFrame } as unknown as WebContents;
  registerMeshIpc(ipcMain, () => contents, handlers);
  const call = (channel: string, ...args: unknown[]): Promise<unknown> => routes.get(channel)!({ sender: contents, senderFrame: mainFrame } as unknown as IpcMainInvokeEvent, ...args);
  const foreign = (channel: string, ...args: unknown[]): Promise<unknown> => routes.get(channel)!({ sender: {} as WebContents, senderFrame: { url: 'https://evil.example/' } } as unknown as IpcMainInvokeEvent, ...args);
  return { call, foreign, routes };
}

/** 各チャネルの正しい引数と、形の誤った引数。 */
const CASES: readonly (readonly [string, keyof MeshHandlers, readonly unknown[], readonly unknown[]])[] = [
  [C.prepare, 'prepare', [{ handle: 1, box: BOX, datasets: [5], conditions: DEFAULT_MESH_CONDITIONS, estimate: 10 }], [{ handle: 1, box: BOX, datasets: [], conditions: DEFAULT_MESH_CONDITIONS, estimate: 10 }]],
  [C.pano, 'pano', [{ runId: UUID1, imageId: 1, requestId: UUID1 }], [{ runId: 'x', imageId: 1, requestId: UUID1 }]],
  [C.panoDepth, 'panoDepth', [{ runId: UUID1, index: 0, depth: new Float32Array(GRID), count: new Uint8Array(GRID) }], [{ runId: UUID1, index: 0, depth: new Float32Array(3), count: new Uint8Array(GRID) }]],
  [C.points, 'points', [{ runId: UUID1, seq: 0, count: 1, positions: new Uint8Array(12), colors: new Uint8Array(3) }], [{ runId: UUID1, seq: 0, count: 1, positions: new Uint8Array(11), colors: new Uint8Array(3) }]],
  [C.build, 'build', [{ runId: UUID1, representatives: 1, chunks: 1, rangePoints: 1, boxPoints: 1 }], [{ runId: UUID1, representatives: -1, chunks: 1, rangePoints: 1, boxPoints: 1 }]],
  [C.comparePano, 'comparePano', [{ runId: UUID1, imageId: 1, faces: Array.from({ length: 6 }, () => new Uint8Array(FACE)), requestId: UUID1 }], [{ runId: UUID1, imageId: 1, faces: [], requestId: UUID1 }]],
  [C.cancel, 'cancel', [UUID1], ['not-a-uuid']],
  [C.panoImage, 'panoImage', [UUID1, 3], [UUID1, -1]],
  [C.list, 'list', [1], [0]],
  [C.load, 'load', [1, 'r1'], [1, '']],
  [C.save, 'save', [{ handle: 1, workId: UUID1, name: '部屋', deleted: [1, 3], pointed: [], overwrite: false }], [{ handle: 1, workId: UUID1, name: ' ', deleted: [], pointed: [], overwrite: false }]],
  [C.delete, 'delete', [1, 'r1'], [1.5, 'r1']],
  [C.glb, 'glb', [UUID1, [0, 2]], [UUID1, [2, 0]]],
  [C.exportPly, 'exportPly', [UUID1, [], '部屋.ply'], [UUID1, [], '']],
  [C.discard, 'discard', [UUID1], [7]],
];

function recorder() {
  const calls: [string, unknown[]][] = [];
  const handlers = Object.fromEntries(CASES.map(([, name]) => [name, vi.fn(async (...args: unknown[]) => (calls.push([name, args]), ok(undefined)))])) as unknown as MeshHandlers;
  return { calls, handlers };
}

describe('UT-2056 mesh:* の口は送り手と取り回し番号と実行 ID・作業 ID を確かめる', () => {
  it('a 正しい引数は MeshService の対応する関数を 1 回呼ぶ', async () => {
    const { calls, handlers } = recorder();
    const { call, routes } = routesFor(handlers);
    expect([...routes.keys()].sort()).toEqual(Object.values(C).sort());
    for (const [channel, name, good] of CASES) {
      calls.length = 0;
      expect(await call(channel, ...good)).toEqual({ ok: true, value: undefined });
      expect(calls.map(([n]) => n)).toEqual([name]);
    }
  });
  it('b 別のウィンドウの送り手は拒み、呼ばない', async () => {
    const { calls, handlers } = recorder();
    const { foreign } = routesFor(handlers);
    for (const [channel, , good] of CASES) {
      await expect(foreign(channel, ...good)).rejects.toThrow();
    }
    expect(calls).toEqual([]);
  });
  it('e 形の誤った引数は invalidArgument で MeshService を呼ばない', async () => {
    const { calls, handlers } = recorder();
    const { call } = routesFor(handlers);
    for (const [channel, , , bad] of CASES) expect(await call(channel, ...bad)).toEqual({ ok: false, error: { kind: 'invalidArgument' } });
    expect(calls).toEqual([]);
  });
  it('c・d 開いていない取り回し番号と、UUID の形の今でない runId・workId は aborted', async () => {
    const h = harness(tmp);
    const { call } = routesFor(h.service);
    const not = '00000000-0000-4000-8000-0000000000ff';
    expect(await call(C.list, 99)).toEqual({ ok: false, error: { kind: 'aborted' } });
    expect(await call(C.load, 99, 'r1')).toEqual({ ok: false, error: { kind: 'aborted' } });
    expect(await call(C.delete, 99, 'r1')).toEqual({ ok: false, error: { kind: 'aborted' } });
    expect(await call(C.prepare, { handle: 99, box: BOX, datasets: [5], conditions: DEFAULT_MESH_CONDITIONS, estimate: 10 })).toEqual({ ok: false, error: { kind: 'aborted' } });
    for (const [channel, args] of [
      [C.pano, [{ runId: not, imageId: 1, requestId: not }]],
      [C.points, [{ runId: not, seq: 0, count: 1, positions: new Uint8Array(12), colors: new Uint8Array(3) }]],
      [C.build, [{ runId: not, representatives: 1, chunks: 1, rangePoints: 1, boxPoints: 1 }]],
      [C.cancel, [not]],
      [C.panoImage, [not, 1]],
      [C.glb, [not, []]],
      [C.exportPly, [not, [], 'a.ply']],
      [C.discard, [not]],
    ] as const) expect(await call(channel, ...args)).toEqual({ ok: false, error: { kind: 'aborted' } });
  });
});

describe('UT-2057 mesh:* の戻りにファイルのパス・鍵・ポート・推論の部品の中のパスを載せない', () => {
  it('prepare から export-ply までと失敗の戻り、mesh:progress の直列化に目印が無い', async () => {
    const MARK = 'SECRET-MARK-USERDATA';
    const h = harness(() => join(tmp(), MARK));
    const { call } = routesFor(h.service);
    const texts: string[] = [];
    const record = (v: unknown): void => void texts.push(JSON.stringify(v, (_k, x: unknown) => (x instanceof Uint8Array || x instanceof Float32Array ? `bytes:${x.length}` : x)));
    const { runId, prepared } = await toReading(h);
    record(prepared);
    for (const p of prepared.panoramas) record(await call(C.pano, { runId, imageId: p.imageId, requestId: UUID1 }));
    h.provider.build = ((orig) => () => orig())(h.provider.build);
    const built = await call(C.build, buildReq(runId));
    record(built);
    record(await call(C.panoImage, runId, prepared.panoramas[0]!.imageId));
    for (const p of prepared.panoramas) record(await call(C.comparePano, { runId, imageId: p.imageId, faces: Array.from({ length: 6 }, () => new Uint8Array(FACE)), requestId: UUID1 }));
    record(await call(C.glb, runId, [0]));
    record(await call(C.exportPly, runId, [0], 'a.ply'));
    record(await call(C.list, HANDLE));
    record(await call(C.save, { handle: HANDLE, workId: runId, name: 'x', deleted: [], pointed: [], overwrite: false }));
    record(await call(C.load, HANDLE, 'missing'));
    record(await call(C.cancel, UUID1));
    record(h.sent);
    expect(texts.length).toBeGreaterThan(5);
    for (const t of texts) {
      expect(t).not.toContain(MARK);
      expect(t).not.toContain('mesh-work');
      expect(t).not.toMatch(/\.grid|\.svf|\.f32/);
    }
    // PLY は選んだ場所(userData の下)に書かれた。
    expect(readFileSync(join(h.userData, 'a.ply')).byteLength).toBeGreaterThan(0);
  });
});
