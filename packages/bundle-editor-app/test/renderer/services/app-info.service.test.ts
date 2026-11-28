// renderer/services/app-info.service.ts AppInfoService(詳細設計 §3.19。test-unit/app-package.yml の UT-701)。
import { afterEach, describe, expect, it } from 'vitest';
import type { AppInfo } from '../../../src/shared/bridge-api.ts';
import { AppInfoService } from '../../../src/renderer/services/app-info.service.ts';

const savedTz = process.env['TZ'];
afterEach(() => {
  if (savedTz === undefined) delete process.env['TZ'];
  else process.env['TZ'] = savedTz;
});

const C = '0123456789abcdef0123456789abcdef01234567';

/** bridge の偽物と、キーと引数を記録する辞書の引き手で読み、記録を返す。 */
async function textOf(info: AppInfo) {
  const calls: { key: string; params: Readonly<Record<string, unknown>> | undefined }[] = [];
  const service = new AppInfoService({ bridge: { appInfo: async () => info }, t: (key, params) => (calls.push({ key, params }), key) });
  expect(service.text()).toBeNull();
  await service.load();
  const text = service.text();
  return { text, calls };
}

describe('UT-701 AppInfoService は記録が無いか builtAt が日付として読めなければ view.appVersion、在れば view.appBuild を、コミットの先頭 7 桁と builtAt を地方時に直した日付で引く', () => {
  it('UT-701 a〜d', async () => {
    // a. 記録なし。
    const a = await textOf({ version: '0.4.0', build: null });
    expect(a.text).toBe('view.appVersion');
    expect(a.calls).toEqual([{ key: 'view.appVersion', params: { version: '0.4.0' } }]);
    // b. TZ=Asia/Tokyo。
    process.env['TZ'] = 'Asia/Tokyo';
    const b = await textOf({ version: '0.4.0', build: { commit: C, builtAt: '2026-10-31T15:30:00.000Z' } });
    expect(b.calls).toEqual([{ key: 'view.appBuild', params: { version: '0.4.0', commit: '0123456', date: '2026-11-01' } }]);
    // c. TZ=UTC。
    process.env['TZ'] = 'UTC';
    const c = await textOf({ version: '0.4.0', build: { commit: C, builtAt: '2026-10-31T15:30:00.000Z' } });
    expect(c.calls).toEqual([{ key: 'view.appBuild', params: { version: '0.4.0', commit: '0123456', date: '2026-10-31' } }]);
    for (const x of [b, c]) expect(new Set(Object.keys(x.calls[0]?.params ?? {}))).toEqual(new Set(['version', 'commit', 'date']));
    // d. builtAt が日付として読めない。版だけを引き、view.appBuild を引かない。
    const d = await textOf({ version: '0.4.0', build: { commit: C, builtAt: 'not-a-date' } });
    expect(d.text).toBe('view.appVersion');
    expect(d.calls).toEqual([{ key: 'view.appVersion', params: { version: '0.4.0' } }]);
  });
});
