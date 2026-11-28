// provider-registry.ts(詳細設計 §15.17.5・§15.9.3)。設定の種類から口を 1 つ作り、表に 1 行足した種類を選べることを確かめる。
import { describe, expect, it, vi } from 'vitest';
import { InstallJobs } from '../../../../src/main/ai/install-job.ts';
import { LocalProvider } from '../../../../src/main/ai/provider/local-provider.ts';
import { PROVIDERS, type ProviderContext, type ProviderFactory, createProvider } from '../../../../src/main/ai/provider/provider-registry.ts';
import { normalizeSettings } from '../../../../src/main/settings-store.ts';
import { useTmp } from '../../helpers.ts';
import { FakeProvider } from '../fake-provider.ts';

const tmp = useTmp();

function context(): ProviderContext {
  let token: string | null = null;
  return {
    root: tmp(),
    platform: 'linux',
    env: {},
    testCommand: null,
    tokens: {
      get saved() {
        return token !== null;
      },
      get: () => token,
      set: (t: string) => void (token = t),
      clear: () => void (token = null),
    },
    selectPackage: async () => null,
    spawn: () => {
      throw new Error('子プロセスを起こさない');
    },
  };
}

describe('provider-registry.ts', () => {
  it('UT-1699 実装の表に 1 行足した種類を選べ、設定の種類が無い・表に無いときは local になる', async () => {
    // a〜c. settings.json の aiLabel.provider が無い・local・remote(表に無い)。
    for (const aiLabel of [{}, { provider: 'local' }, { provider: 'remote' }]) {
      const settings = normalizeSettings({ aiLabel });
      expect(settings.aiLabel.provider, JSON.stringify(aiLabel)).toBe('local');
      const { provider, admin } = createProvider(settings.aiLabel.provider, context());
      expect(provider).toBeInstanceOf(LocalProvider);
      expect(provider.kind).toBe('local');
      expect(admin).toBeInstanceOf(InstallJobs);
    }
    // 設定を通さずに表に無い種類・undefined を渡しても local。
    expect(createProvider('remote', context()).provider).toBeInstanceOf(LocalProvider);
    expect(createProvider(undefined, context()).provider).toBeInstanceOf(LocalProvider);
    expect(createProvider('__proto__', context()).provider).toBeInstanceOf(LocalProvider);
    // d. PROVIDERS の写しに fake の行を 1 つ足した表と種類 fake。
    const fake = new FakeProvider();
    const fakeFactory = vi.fn<ProviderFactory>(() => ({ provider: fake, admin: null }));
    const local = vi.fn<ProviderFactory>((ctx) => PROVIDERS.local(ctx));
    const table: Readonly<Record<string, ProviderFactory>> = { ...PROVIDERS, local, fake: fakeFactory };
    const made = createProvider('fake', context(), table);
    expect(fakeFactory).toHaveBeenCalledTimes(1);
    expect(local).not.toHaveBeenCalled();
    expect(made.provider).toBe(fake);
    expect(made.admin).toBeNull();
    // 作った口は推論の口の型のまま使える(AiService は kind で分岐しない)。
    expect((await made.provider.capabilities('auto')).available).toBe(true);
    // 表の行は local だけ。
    expect(Object.keys(PROVIDERS)).toEqual(['local']);
  });
});
