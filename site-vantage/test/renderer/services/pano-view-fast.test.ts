// PanoViewService の段の順と先読み(詳細設計 §43.5.3。単体試験仕様 test-unit/pano-fast.yml)。橋・3D 表示の口・絵の読みを偽物にする。
import { signal } from '@angular/core';
import { describe, expect, it, vi } from 'vitest';
import { ok, type Result } from '../../../src/shared/result.ts';
import type { ViewPano, ViewPanoImage, ViewPanoImageRequest, ViewPanoList, ViewerBridge } from '../../../src/shared/viewer-api.ts';
import { NoticeService } from '../../../src/renderer/services/notice.service.ts';
import { PanoViewService, type PanoViewPort } from '../../../src/renderer/services/pano-view.service.ts';
import type { PanoLook } from '../../../src/renderer/view/pano-look.ts';

const pano = (imageId: number, x: number): ViewPano => ({ imageId, datasetId: 1, position: [x, 0, 1.5], quaternion: [1, 0, 0, 0], hidden: false, floorZ: null });
const flush = async (): Promise<void> => {
  for (let i = 0; i < 40; i++) await Promise.resolve();
};
const tiles = (level: number): Result<ViewPanoImage> => ok({ kind: 'tiles', level, columns: 8, rows: 4, tileWidth: 128 << level, tileHeight: 128 << level, tiles: [] });

function port() {
  const log: string[] = [];
  let look: PanoLook | null = null;
  const p: PanoViewPort & { log: string[] } = {
    log,
    visit: () => undefined,
    enter(pv, l, image) {
      look = l;
      log.push(`enter ${pv.imageId} ${(image as unknown as { tag: string }).tag}`);
    },
    setImage: (id, image) => void log.push(`image ${id} ${(image as unknown as { tag: string }).tag}`),
    setDepth: () => undefined,
    exit: () => void log.push('exit'),
    get look() {
      return look;
    },
    cloudCamera: () => ({ position: [0, 0, 0], yaw: 0, pitch: 0, fov: 60 }),
  };
  return p;
}

function harness(level: (r: ViewPanoImageRequest) => number = (r) => ({ coarse: 0, medium: 1, fine: 2 })[r.stage]) {
  const requests: ViewPanoImageRequest[] = [];
  const closed: string[] = [];
  const bridge: Pick<ViewerBridge, 'viewerPanoramas' | 'viewerPanoImage' | 'viewerPanoDepth'> = {
    viewerPanoramas: vi.fn(async (): Promise<Result<ViewPanoList>> => ok({ panos: [pano(1, 0), pano(2, 5), pano(3, 10), pano(4, 100)], reason: null })),
    viewerPanoImage: async (r) => {
      requests.push(r);
      return tiles(level(r));
    },
    viewerPanoDepth: async () => ok(null),
  };
  const service = new PanoViewService({
    bridge,
    notices: new NoticeService(),
    site: { handle: () => 5, datasets: () => [{ id: 1, visible: true }] },
    floors: () => null,
    decode: async (image) => {
      const tag = `L${image.level}`;
      return { tag, close: () => void closed.push(tag) } as unknown as ImageBitmap;
    },
  });
  return { service, requests, closed };
}

async function opened(h: ReturnType<typeof harness>) {
  await h.service.handleChanged(5);
  const p = port();
  h.service.attachView(p);
  return p;
}

describe('UT-5550 open は粗い・中くらい・細かいの順に求め、深い段だけを差し替え、浅い段は絵を捨てて段の名前だけを替える', () => {
  it('a 段 0・1・2 / b 段 0 がすでに細かい(偽 IVION の既定の .nvr)', async () => {
    const h = harness();
    const p = await opened(h);
    h.service.prefetchCount = 0;
    expect(await h.service.open(2)).toBe(true);
    expect(p.log).toEqual(['enter 2 L0', 'image 2 L1', 'image 2 L2']);
    expect(h.requests.map((r) => r.stage)).toEqual(['coarse', 'medium', 'fine']);
    expect(h.service.stage()).toBe('fine');
    const flat = harness(() => 0);
    const q = await opened(flat);
    flat.service.prefetchCount = 0;
    await flat.service.open(2);
    expect(q.log).toEqual(['enter 2 L0']);
    expect(flat.service.stage()).toBe('fine');
    expect(flat.closed).toEqual(['L0', 'L0']);
  });
});

describe('UT-5551 細かい段の後に 30 m 以内の近い順に粗い段を先読みして棚に置き、棚のパノラマへは要求を待たずに入る', () => {
  it('先読みの要求・棚・棚からの入り・入った後の段', async () => {
    const h = harness();
    const p = await opened(h);
    await h.service.open(1);
    await flush();
    expect(h.requests.slice(3).map((r) => `${r.imageId}-${r.stage}`)).toEqual(['2-coarse', '3-coarse']);
    expect(h.service.probe().prefetched).toEqual([2, 3]);
    const before = h.requests.length;
    const opening = h.service.open(3);
    // 棚の絵で同じ呼び出しの中で入る(粗い段を求めない)。
    expect(p.log.at(-1)).toBe('enter 3 L0');
    expect(h.service.current()?.imageId).toBe(3);
    await opening;
    expect(h.requests.slice(before, before + 2).map((r) => r.stage)).toEqual(['medium', 'fine']);
    expect(h.service.probe().prefetched).not.toContain(3);
  });
  it('別のパノラマを開く・戻ると、まだ始めていない先読みをやめ、サイトを替えると棚を空にする', async () => {
    const h = harness();
    await opened(h);
    h.service.prefetchCount = 3;
    await h.service.open(1);
    h.service.back();
    await flush();
    // 同時 2 本の最初の 2 件だけが始まり、3 件目は始めない。
    expect(h.requests.slice(3).map((r) => r.imageId)).toEqual([2, 3]);
    expect(h.service.probe().prefetched).toEqual([2, 3]);
    await h.service.handleChanged(null);
    expect(h.service.probe().prefetched).toEqual([]);
    expect(h.closed.filter((t) => t === 'L0').length).toBeGreaterThanOrEqual(2);
  });
});
