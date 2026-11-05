// PoiService の地図の口 shownPois・iconImage(詳細設計 §41.3。単体試験仕様 test-unit/map-poi.yml)。
import { describe, expect, it, vi } from 'vitest';
import type { PoiIcon, PoiList, PoiView, SiteVantageBridge } from '../../../src/shared/bridge-api.ts';
import { ok } from '../../../src/shared/result.ts';
import { UNREGISTERED_LOCATION } from '../../../src/shared/poi-api.ts';
import { NoticeService } from '../../../src/renderer/services/notice.service.ts';
import { PoiService, type PoiImage } from '../../../src/renderer/services/poi.service.ts';
import { flush } from './service-fakes.ts';

const poi = (id: number, over: Partial<PoiView> = {}): PoiView => ({ id, typeId: null, location: [id, 0, 1], titles: { ja: `P${id}` }, descriptions: {}, iconId: null, importance: 0, updatedAt: null, attributes: {}, entityId: null, orientation: null, groupRead: null, groupWrite: null, canWrite: false, ...over });

/** POI 1 は自分の絵 1・種類 10(絵 2)、POI 2 は種類 10、POI 3 は位置未登録。 */
const LIST: PoiList = {
  pois: [poi(1, { iconId: 1, typeId: 10, importance: 2 }), poi(2, { typeId: 10 }), poi(3, { location: UNREGISTERED_LOCATION })],
  types: [{ id: 10, groupId: null, name: { ja: '種類' }, iconId: 2 }],
  groups: [],
  typesError: null,
  groupsError: null,
};

function harness(gate?: Promise<void>) {
  const decodeIcon = async (icon: PoiIcon): Promise<PoiImage | null> => {
    if (icon.bytes[0] === 1 && gate !== undefined) await gate;
    return { image: { width: icon.bytes[0]! } as unknown as CanvasImageSource, url: `blob:icon-${icon.bytes[0]}` };
  };
  const bridge = { poisList: vi.fn<SiteVantageBridge['poisList']>(async () => ok(LIST)), poiIcon: vi.fn<SiteVantageBridge['poiIcon']>(async (_h, id) => ok({ mime: 'image/png', bytes: new Uint8Array([id]) })) };
  const s = new PoiService({ bridge, notices: new NoticeService(), language: () => 'ja', untitled: () => '(タイトルなし)', decodeIcon, releaseIcon: () => undefined, parseHtml: () => ({ nodeType: 1, nodeName: 'BODY', nodeValue: null, childNodes: [] }) });
  return s;
}

describe('UT-5310 PoiService.shownPois は表示の木の判定が真で位置未登録でない POI を返し、判定を替えると替わる', () => {
  it('判定の入切', async () => {
    const s = harness();
    expect(s.shownPois()).toEqual([]);
    s.setShown(() => true);
    expect(s.shownPois()).toEqual([]);
    s.setSite(1);
    await flush();
    s.setShown(() => false);
    expect(s.shownPois()).toEqual([]);
    s.setShown(() => true);
    expect(s.shownPois().map((p) => p.id)).toEqual([1, 2]);
    expect(s.shownPois()[0]).toMatchObject({ id: 1, location: [1, 0, 1], importance: 2 });
    s.setShown((p) => p.id === 2);
    expect(s.shownPois().map((p) => p.id)).toEqual([2]);
  });
});

describe('UT-5311 PoiService.shownPois の iconId は読み込み済みの最初の候補(POI の絵 → 種類の絵)で、届くと替わる', () => {
  it('絵の届き', async () => {
    let open!: () => void;
    const gate = new Promise<void>((r) => (open = r));
    const s = harness(gate);
    s.setShown(() => true);
    s.setSite(1);
    await flush();
    expect(s.shownPois().map((p) => p.iconId)).toEqual([2, 2]);
    open();
    await flush();
    expect(s.shownPois().map((p) => p.iconId)).toEqual([1, 2]);
  });
});

describe('UT-5312 PoiService.iconImage は読み込んだ絵を返し、無い絵とサイトを閉じた後は null', () => {
  it('絵', async () => {
    const s = harness();
    s.setSite(1);
    await flush();
    expect(s.iconImage(1)).toEqual({ width: 1 });
    expect(s.iconImage(2)).toEqual({ width: 2 });
    expect(s.iconImage(9)).toBeNull();
    s.setSite(null);
    expect(s.iconImage(1)).toBeNull();
  });
});
