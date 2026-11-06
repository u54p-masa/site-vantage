// project:* の受け口と ProjectBackend、Backend の足し分(詳細設計 §63.3.2)。
import type { IpcMainInvokeEvent, WebContents } from 'electron';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { IvionError } from '../../src/main/ivion-client.ts';
import { ProjectBackend, type ProjectHandlers, registerProjectIpc } from '../../src/main/project-ipc.ts';
import { ProjectStore } from '../../src/main/project-store.ts';
import { EMPTY_PROJECT_DOC, PROJECT_CHANNELS, type ProjectDoc } from '../../src/shared/project-api.ts';
import { loggedIn, makeBackend } from './backend-harness.ts';
import { fakeIpcMain } from './fake-electron.ts';
import { useTmp } from './helpers.ts';

const tmp = useTmp();
beforeEach(() => void vi.spyOn(console, 'error').mockImplementation(() => undefined));
afterEach(() => void vi.restoreAllMocks());

const mainFrame = { url: 'app://site-vantage/index.html' };
const appContents = { mainFrame } as unknown as WebContents;
const event = (over: Partial<{ sender: unknown; senderFrame: unknown }> = {}) => ({ sender: appContents, senderFrame: mainFrame, ...over }) as unknown as IpcMainInvokeEvent;
const doc: ProjectDoc = { ...EMPTY_PROJECT_DOC, nodes: [{ id: 'p1', parentId: null, name: 'P', createdAt: 0 }], selectedProjectId: 'p1' };

describe('project の口', () => {
  it('UT-6918 3 つの口を登録し、引数を確かめてから渡し、違反は invalidArgument', async () => {
    const { ipcMain, routes } = fakeIpcMain();
    const handlers = { get: vi.fn(() => ({ doc, loadFailed: false })), put: vi.fn(() => ({ saved: true })), peek: vi.fn(() => [{ id: 'p1', name: 'P' }]) };
    registerProjectIpc(ipcMain, () => appContents, handlers as unknown as ProjectHandlers);
    expect([...routes.keys()].sort()).toEqual(Object.values(PROJECT_CHANNELS).sort());
    const call = (ch: string, ...a: unknown[]) => routes.get(ch)!(event(), ...a);
    expect(await call(PROJECT_CHANNELS.get, 3)).toEqual({ ok: true, value: { doc, loadFailed: false } });
    expect(await call(PROJECT_CHANNELS.put, 3, doc)).toEqual({ ok: true, value: { saved: true } });
    expect(handlers.put).toHaveBeenCalledWith(3, doc);
    expect(await call(PROJECT_CHANNELS.peek, 8)).toEqual({ ok: true, value: [{ id: 'p1', name: 'P' }] });
    const bad = { ok: false, error: { kind: 'invalidArgument' } };
    handlers.get.mockClear();
    handlers.put.mockClear();
    handlers.peek.mockClear();
    expect(await call(PROJECT_CHANNELS.get, -1)).toEqual(bad);
    expect(await call(PROJECT_CHANNELS.get, '3')).toEqual(bad);
    expect(await call(PROJECT_CHANNELS.put, 3, { ...doc, intakeId: 'none' })).toEqual(bad);
    expect(await call(PROJECT_CHANNELS.peek, -1)).toEqual(bad);
    expect(handlers.get).not.toHaveBeenCalled();
    expect(handlers.put).not.toHaveBeenCalled();
    expect(handlers.peek).not.toHaveBeenCalled();
    await expect(routes.get(PROJECT_CHANNELS.get)!(event({ sender: {} }), 3)).rejects.toThrow();
  });

  it('UT-6919 ProjectBackend は localSite のサイトと選択中のインスタンスへ読み書きし、選択中が無い peek は aborted', () => {
    const store = new ProjectStore(tmp());
    let selected: string | null = 'i';
    const b = new ProjectBackend({ store, site: { localSite: () => ({ instanceId: 'i', siteId: 7 }), selectedInstanceId: () => selected } });
    expect(b.put(1, doc)).toEqual({ saved: true });
    expect(store.get('i', 7).doc).toEqual(doc);
    expect(b.get(1)).toEqual({ doc, loadFailed: false });
    store.put('i', 8, doc);
    expect(b.peek(8)).toEqual([{ id: 'p1', name: 'P' }]);
    selected = null;
    expect(() => b.peek(8)).toThrow(IvionError);
    try {
      b.peek(8);
    } catch (e) {
      expect((e as IvionError).toResultError().kind).toBe('aborted');
    }
  });

  it('UT-6920 Backend.localSite は開いているサイトを引き、閉じた番号は aborted、インスタンスの削除でプロジェクトの保存も消す', async () => {
    const removeInstance = vi.fn();
    const m = makeBackend(tmp(), {}, { projects: { removeInstance } });
    const v = loggedIn(m);
    await m.b.sitesList();
    const { handle } = await m.b.siteOpen(7);
    expect(m.b.localSite(handle)).toEqual({ instanceId: v.id, siteId: 7 });
    expect(() => m.b.localSite(handle + 1)).toThrow(IvionError);
    expect(m.b.selectedInstanceId()).toBe(v.id);
    await m.b.instancesRemove(v.id);
    expect(removeInstance).toHaveBeenCalledWith(v.id);
    expect(m.b.selectedInstanceId()).toBeNull();
  });
});
