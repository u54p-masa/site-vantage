// PIN のサイトの地理基準の記録(詳細設計 §13.22.2。単体試験仕様 test-unit/measure-coords.yml)。
// 仕事は本物の runPinJob を偽の PinSource(pin-fixture.ts)で流し、CacheService.offlineStore は本物の CacheService とディスクで読む。
import { join } from 'node:path';
import { describe, expect, it, vi } from 'vitest';
import { CacheService } from '../../../src/main/cache/cache-service.ts';
import { IvionError } from '../../../src/main/ivion-client.ts';
import { newPin, readPin } from '../../../src/main/cache/pin-ledger.ts';
import { SettingsStore } from '../../../src/main/settings-store.ts';
import type { SiteGeoRef } from '../../../src/shared/geo-ref.ts';
import { useTmp } from '../helpers.ts';
import { INSTANCE, SITE, fakeSource, singleChunkLayer } from './pin-fixture.ts';

const tmp = useTmp();
const enc = (t: string): Uint8Array => new TextEncoder().encode(t);
const GEO: SiteGeoRef = { version: 1, chain: [{ name: 'site', rx: 1, ry: 0, tx: 1, ty: 2, tz: 3 }], crs: { code: 'EPSG:6677', definition: '+proj=tmerc +lat_0=36', nadgrid: null } };

function serviceWith(src: ReturnType<typeof fakeSource>) {
  const dir = tmp();
  const svc = new CacheService({ dir: join(dir, 'cache'), settings: new SettingsStore(dir), now: () => Date.now(), send: () => undefined });
  svc.bind({ instanceName: () => 'Inst', loggedIn: () => true, offline: () => false, openSource: () => src.source, siteBody: () => enc('{"id":7,"name":"s","description":""}') });
  return svc;
}

async function pinWith(geo: (() => Promise<SiteGeoRef | null>) | undefined) {
  const src = fakeSource([{ id: 1, cloud: singleChunkLayer([5]), gridmap: null }]);
  src.state.apis.site_model = enc('[]');
  if (geo !== undefined) src.source.readGeoRef = geo;
  const svc = serviceWith(src);
  await svc.ready;
  const id = await svc.createPin(INSTANCE, SITE, 's', false);
  await vi.waitFor(() => expect(['done', 'stopped', 'failed']).toContain(svc.pin(id)!.state), { timeout: 10_000, interval: 5 });
  return { svc, pin: svc.pin(id)! };
}

describe('UT-9222 PIN はサイトの地理基準を記録に残し、オフラインの読み手が引く', () => {
  it('a 地理基準を持つサイト', async () => {
    const { svc, pin } = await pinWith(async () => GEO);
    expect(pin.state).toBe('done');
    expect(pin.site.geoRefSha).toMatch(/^[0-9a-f]{64}$/);
    const body = await svc.offlineStore(pin).geoRef!();
    expect(JSON.parse(new TextDecoder().decode(body!))).toEqual(GEO);
    expect(readPin(JSON.parse(JSON.stringify(pin)))!.site.geoRefSha).toBe(pin.site.geoRefSha);
  });
  it('b 持たないサイト c 口の無い通信の口 d notFound は残さずに続ける', async () => {
    for (const geo of [async () => null, undefined, async () => Promise.reject(new IvionError('notFound'))]) {
      const { svc, pin } = await pinWith(geo);
      expect(pin.state).toBe('done');
      expect(pin.site.geoRefSha).toBeUndefined();
      expect(await svc.offlineStore(pin).geoRef!()).toBeNull();
    }
  });
  it('e 通信の失敗は PIN を止める', async () => {
    const { pin } = await pinWith(async () => Promise.reject(new IvionError('network')));
    expect(pin.state).not.toBe('done');
    expect(pin.site.geoRefSha).toBeUndefined();
  });
});

describe('UT-9223 古い PIN の記録は geoRefSha を持たずに読め、形の違う値は捨てる', () => {
  it('無し・在り・形の違い', () => {
    const base = JSON.parse(JSON.stringify(newPin('p', INSTANCE, SITE, 's', false))) as Record<string, unknown>;
    expect(readPin(base)!.site.geoRefSha).toBeUndefined();
    expect(readPin({ ...base, site: { ...(base['site'] as object), geoRefSha: 'd'.repeat(64) } })!.site.geoRefSha).toBe('d'.repeat(64));
    expect(readPin({ ...base, site: { ...(base['site'] as object), geoRefSha: 'short' } })!.site.geoRefSha).toBeUndefined();
  });
});
