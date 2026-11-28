// SiteSession のカラーの地図の口(詳細設計 §21.3.5。単体試験仕様 test-unit/pano-map.yml)。{ sitePath } は storage_file_path の 2〜3 番目の区間で署名し、データセットを引かない。
import { describe, expect, it } from 'vitest';
import { json } from './ivion-fake.ts';
import { callsTo, prefixOf, siteFixture } from './site-fixture.ts';

const PATH = '7/datasets_web/bundle_x/maps/building_1/maps-1.nvr';
const NVR = Uint8Array.from({ length: 10 }, (_, i) => i + 1);

describe('UT-2988 SiteSession は { sitePath } の参照を storage_file_path の接頭辞で署名し、データセットを引かずに読む', () => {
  it('a probe・fetchTo、b 形の違うパス、c readApi(tiled_maps)', async () => {
    const m = siteFixture({
      'maps-1.nvr': (c) => {
        if (c.init.method === 'HEAD') return new Response(null, { status: 200, headers: { 'Content-Length': '10', ETag: '"t"' } });
        return new Response(NVR as BodyInit, { status: 206, headers: { 'Content-Range': 'bytes 0-9/10', ETag: '"t"' } });
      },
      '/tiled_maps': () => json([{ id: 1 }]),
    });
    // データセットの一覧を読まずに読める(データセットを引かない)。
    expect(await m.session.probe(-1, { sitePath: PATH })).toEqual({ size: 10, etag: '"t"' });
    const chunks: Uint8Array[] = [];
    const got = await m.session.fetchTo(-1, { sitePath: PATH }, 0, 10, { write: async (c) => void chunks.push(c), reset: async () => void chunks.splice(0) }, new AbortController().signal);
    expect(got).toMatchObject({ length: 10, total: 10 });
    expect(Buffer.concat(chunks).equals(Buffer.from(NVR))).toBe(true);
    const signed = callsTo(m.f, 'signed/url');
    expect(signed.map(prefixOf)).toEqual(['datasets_web/bundle_x']);
    expect(new URL(callsTo(m.f, 'maps-1.nvr')[0]!.url).pathname).toBe(`/base/${PATH}`);
    await expect(m.session.probe(-1, { sitePath: '8/datasets_web/bundle_x/maps/maps-1.nvr' })).rejects.toMatchObject({ kind: 'invalidArgument' });
    expect(new TextDecoder().decode(await m.session.readApi('tiled_maps'))).toBe('[{"id":1}]');
    expect(callsTo(m.f, '/api/site/7/tiled_maps')).toHaveLength(1);
  });
});
