// main.ts を偽の electron の下で読み込む。
import { vi } from 'vitest';
import { createFakeElectron, FakeBrowserWindow, type FakeElectron } from './fake-electron.ts';

export interface BootOptions {
  readonly lock?: boolean;
  readonly isPackaged?: boolean;
  readonly env?: Readonly<Record<string, string | undefined>>;
  /** 辞書の読みを失敗させる。 */
  readonly stringsFail?: boolean;
  /** ready を発火させない。 */
  readonly holdReady?: boolean;
}

export const tick = (): Promise<void> => new Promise((r) => setTimeout(r, 0));

export async function bootMain(options: BootOptions = {}): Promise<{ fake: FakeElectron; window: FakeBrowserWindow | undefined }> {
  vi.resetModules();
  FakeBrowserWindow.created.length = 0;
  const fake = createFakeElectron({ ...(options.lock === undefined ? {} : { lock: options.lock }), ...(options.isPackaged === undefined ? {} : { isPackaged: options.isPackaged }) });
  vi.doMock('electron', () => ({ ...fake.module, default: fake.module }));
  vi.doMock('../../src/main/strings.ts', () => ({
    loadStrings: () => {
      if (options.stringsFail) throw new Error('辞書が読めない');
      return { t: (key: string) => `[${key}]` };
    },
  }));
  vi.doMock('../../src/main/stale-work-dirs.ts', async (orig) => ({ ...(await orig<object>()), cleanStaleWorkDirs: vi.fn(async () => []) }));
  // Node の確かめは既定で無いパスを指して、本物の node を起こさない(maskService は null になる。詳細設計 §4.29)。
  vi.stubEnv('BUNDLE_EDITOR_NODE', '/nonexistent/bundle-editor-test/node');
  for (const [k, v] of Object.entries(options.env ?? {})) vi.stubEnv(k, v);
  await import('../../src/main/main.ts');
  if (!options.holdReady) {
    fake.ready.resolve();
    for (let i = 0; i < 5; i++) await tick();
  }
  return { fake, window: FakeBrowserWindow.created[0] };
}
