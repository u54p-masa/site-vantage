// tiled-ipc.ts の registerTiledIpc(詳細設計 §19.3.1)。受け口は偽の ipcMain に登録し、本物の TiledService(tiled-service-harness.ts)を目印入りの userData で動かす。
import type { IpcMainInvokeEvent, WebContents } from 'electron';
import { mkdirSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it, vi } from 'vitest';
import { registerTiledIpc } from '../../../src/main/mesh-tiled/tiled-ipc.ts';
import { tiledSiteKey } from '../../../src/main/mesh-tiled/tiled-store.ts';
import { MESH_TILED_CHANNELS as C, type MeshTiledNext } from '../../../src/shared/mesh-tiled-api.ts';
import { fakeIpcMain } from '../fake-electron.ts';
import { useTmp } from '../helpers.ts';
import { HANDLE, pointsOf } from '../mesh/mesh-service-harness.ts';
import { SCOPE, planReq, tiledHarness } from './tiled-service-harness.ts';

const tmp = useTmp();
const MARK = 'MARKER-USERDATA-7f3a';

/** 型付きの配列は latin1 の文字列にして直列化する(バイト列に埋まった文字列も見る)。 */
const serialize = (v: unknown): string =>
  JSON.stringify(v, (_k, x: unknown) => (ArrayBuffer.isView(x) ? Buffer.from(x.buffer, x.byteOffset, x.byteLength).toString('latin1') : x));

describe('UT-2482 どの口の戻りと mesh-tiled:changed にも置き場のパス・鍵・推論の部品の中のパスが無い', () => {
  it('plan から discard までの全部の口と changed の直列化に目印と鍵が無く、目録の levels[].file の名前だけが現れる', async () => {
    const userData = join(tmp(), MARK);
    mkdirSync(userData, { recursive: true });
    const h = tiledHarness(tmp, { userData });
    const { ipcMain, routes } = fakeIpcMain();
    const mainFrame = { url: 'app://site-vantage/index.html' };
    const contents = { mainFrame } as unknown as WebContents;
    registerTiledIpc(ipcMain, () => contents, h.service);
    const outs: unknown[] = [];
    const call = async (channel: string, ...args: unknown[]): Promise<unknown> => {
      const r = await routes.get(channel)!({ sender: contents, senderFrame: mainFrame } as unknown as IpcMainInvokeEvent, ...args);
      outs.push(r);
      return r;
    };
    expect([...routes.keys()].sort()).toEqual(Object.values(C).sort());
    const plan = (await call(C.plan, planReq())) as { ok: true; value: { planId: string } };
    expect(plan.ok).toBe(true);
    const start = (await call(C.start, { planId: plan.value.planId, discard: true })) as { ok: true; value: { runId: string } };
    const runId = start.value.runId;
    for (;;) {
      const n = (await call(C.next, runId)) as { ok: true; value: MeshTiledNext };
      if (!n.ok || !('tile' in n.value)) break;
      const t = n.value.tile;
      for (const p of t.panoramas) await h.mesh.pano({ runId: t.tileRunId, imageId: p.imageId, requestId: '11111111-1111-4111-8111-111111111111' });
      await h.mesh.points({ runId: t.tileRunId, seq: 0, count: 10, ...pointsOf(10) });
      await call(C.build, { tileRunId: t.tileRunId, representatives: 10, chunks: 1, rangePoints: 2000, boxPoints: 1500 });
    }
    await vi.waitFor(() => expect(h.service.state()).toBe('done'));
    await call(C.work, HANDLE);
    await call(C.tileGlb, { workId: runId, tile: 'A1', level: 0 });
    await call(C.tileGlb, { workId: runId, tile: 'B1', level: 2 });
    await call(C.deleteFaces, { workId: runId, tile: 'A1', deleted: [] });
    await call(C.pointed, { workId: runId, tile: 'A1', items: [] });
    await call(C.exportPly, { workId: runId, tile: null, warned: false });
    const saved = (await call(C.save, { workId: runId, name: 'F', overwrite: false })) as { ok: true; value: { resultId: string } };
    await call(C.libraryPrepare, { workId: runId, opId: '33333333-3333-4333-8333-333333333333' });
    const opened = (await call(C.openWork, HANDLE)) as { ok: true; value: { workId: string } };
    await call(C.load, HANDLE, saved.value.resultId, true);
    await call(C.redo, { workId: opened.value.workId, tiles: ['A1'], conditions: planReq().conditions, discardEdits: false });
    await call(C.resume, HANDLE);
    await call(C.cancel, runId);
    await call(C.tileAbort, { tileRunId: runId, state: 'failed', reason: 'buildFailed' });
    const w = (await call(C.work, HANDLE)) as { ok: true };
    expect(w.ok).toBe(true);
    const loaded = outs.find((o) => serialize(o).includes('"manifest"'));
    expect(loaded).toBeDefined();
    await call(C.discard, runId);
    const key = tiledSiteKey(SCOPE.instanceUrl);
    const text = serialize([outs, h.sent]);
    expect(text).not.toContain(MARK);
    expect(text).not.toContain(key);
    expect(text).not.toContain('mesh-work');
    expect(text).not.toContain('tiles.json');
    const names = [...text.matchAll(/"file":"([^"]+)"/g)].map((m) => m[1]);
    expect(names.length).toBeGreaterThan(0);
    for (const n of names) expect(n).toMatch(/^[A-Z]+[1-9][0-9]*-g[1-9][0-9]*-(l[012]\.glb|marks\.bin)$/);
  });

  it('形の誤った引数は TiledService へ渡さず invalidArgument', async () => {
    const h = tiledHarness(tmp);
    const { ipcMain, routes } = fakeIpcMain();
    const mainFrame = { url: 'app://site-vantage/index.html' };
    const contents = { mainFrame } as unknown as WebContents;
    registerTiledIpc(ipcMain, () => contents, h.service);
    const plan = vi.spyOn(h.service, 'plan');
    const r = await routes.get(C.plan)!({ sender: contents, senderFrame: mainFrame } as unknown as IpcMainInvokeEvent, { ...planReq(), estimates: [{ range: -1, core: 0 }] });
    expect(r).toEqual({ ok: false, error: { kind: 'invalidArgument' } });
    expect(plan).not.toHaveBeenCalled();
    const l = await routes.get(C.load)!({ sender: contents, senderFrame: mainFrame } as unknown as IpcMainInvokeEvent, HANDLE, 'r', 'yes');
    expect(l).toEqual({ ok: false, error: { kind: 'invalidArgument' } });
  });
});
