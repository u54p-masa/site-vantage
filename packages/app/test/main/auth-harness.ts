// 実物の Backend と IPC の受け口を、偽の fetch とメモリのトークンの上で組む(UT-13〜15・18・19・36・39・41 の共通)。
import type { IpcMain, IpcMainInvokeEvent, WebContents } from 'electron';
import { InstanceStore } from '../../src/main/instance-store.ts';
import { MeasureStore } from '../../src/main/measure-store.ts';
import { Backend, registerIpc } from '../../src/main/ipc.ts';
import { OriginAllowlist } from '../../src/main/network-guard.ts';
import { SettingsStore } from '../../src/main/settings-store.ts';
import { VolumeStore } from '../../src/main/volume-store.ts';
import type { AuthChanged } from '../../src/shared/bridge-api.ts';
import type { Result } from '../../src/shared/result.ts';
import { testCache } from './helpers.ts';
import { fakeFetch, type Route } from './ivion-fake.ts';

export const URL_A = 'https://ivion.example';
export const URL_B = 'https://other.example';
export const ID_A = 'i1';
export const ID_B = 'i2';

type Handler = (event: IpcMainInvokeEvent, ...args: unknown[]) => Promise<unknown>;

export function harness(dir: string, routes: Readonly<Record<string, Route>>, stored: Readonly<Record<string, string>> = {}) {
  const settings = new SettingsStore(dir);
  let next = 1;
  const instances = new InstanceStore(settings, { newId: () => `i${next++}` });
  instances.add(URL_A, 'A');
  instances.add(URL_B, 'B');
  const saved = new Map<string, string>(Object.entries(stored));
  const tokens = { encryptionAvailable: true, load: (id: string) => saved.get(id), save: (id: string, t: string) => void saved.set(id, t), remove: (id: string) => void saved.delete(id) };
  const f = fakeFetch(routes);
  const events: AuthChanged[] = [];
  const opened: string[] = [];
  const b = new Backend({ cache: testCache(dir, settings), settings, instances, measures: new MeasureStore(dir), tokens, allowlist: new OriginAllowlist(), fetch: f.fetch, resolveHost: async () => ['8.8.8.8'], openExternal: (u) => void opened.push(u), osLanguage: 'ja', send: (e) => void events.push(e), volumes: new VolumeStore(dir) });
  const handlers = new Map<string, Handler>();
  const mainFrame = { url: 'app://site-vantage/index.html' };
  const app = { mainFrame } as unknown as WebContents;
  const ipcMain: Pick<IpcMain, 'handle'> = { handle: (channel, handler) => void handlers.set(channel, handler as Handler) };
  registerIpc(ipcMain, () => app, b);
  const event = { sender: app, senderFrame: mainFrame } as unknown as IpcMainInvokeEvent;
  const call = (channel: string, ...args: unknown[]): Promise<Result<unknown>> => handlers.get(channel)!(event, ...args) as Promise<Result<unknown>>;
  return { b, call, events, opened, saved, calls: f.calls };
}
