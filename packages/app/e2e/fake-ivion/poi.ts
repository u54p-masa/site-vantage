// 偽 IVION の POI(詳細設計 §9.2.1 の口)。行は kke の実データ(2026-11-03)の形: pois は id・scs_location(数値 3 つ)・titles と descriptions(言語ごと)・
// poi_type_id・icon(null あり)・importance・updated_date(UNIX ミリ秒)・visibility_check・attributes、poi_types は id・name・icon(インスタンスからの相対パス)・
// poi_type_group_id、poi_type_groups は id・name。アイコンは単色の PNG をその場で作る。icon の __MARK__ は配るときに偽 IVION の目印へ替える(漏れの判定 X)。
import { crc32, deflateSync } from 'node:zlib';

export interface PoiCatalog {
  readonly pois: readonly Record<string, unknown>[];
  readonly types: readonly Record<string, unknown>[];
  readonly groups: readonly Record<string, unknown>[];
}

/** 目印に替える文字列。 */
export const POI_MARK_PLACEHOLDER = '__MARK__';

/** 機能試験の Alpha 現場(D1 は [0, 16]^3、D2 は x が 40〜56)の POI。 */
export const ALPHA_POIS: PoiCatalog = {
  pois: [
    {
      id: 501,
      scs_location: [4, 4, 4],
      titles: { ja: '消火器 1F-01', en: 'Extinguisher 1F-01', de: 'Feuerlöscher 1F-01' },
      descriptions: { ja: '<p>1F 東側の階段の脇。</p><p>点検は毎年 4 月。</p>', en: '<p>Beside the east stairs.</p>' },
      poi_type_id: 601,
      icon: null,
      importance: 1,
      updated_date: 1761011520000,
      visibility_check: true,
      attributes: { inspection: 'yearly' },
      security: { group_read: 0, group_write: 900, can_write: true },
    },
    {
      id: 502,
      scs_location: [12, 12, 8],
      titles: { ja: '非常口', en: 'Emergency exit' },
      descriptions: { ja: '<div>北側の扉<script>window.__poiXss = 1</script><img src="https://evil.example/x.png"></div>' },
      poi_type_id: 602,
      icon: `img/poi_navvis/exit_custom.png?x_authorization=${POI_MARK_PLACEHOLDER}&v=2`,
      importance: 0,
      updated_date: 1761011520000,
      visibility_check: false,
      attributes: {},
      security: { group_read: 901, group_write: 900, can_write: true },
    },
    { id: 503, scs_location: [8, 4, 12], titles: {}, descriptions: {}, poi_type_id: null, icon: null, importance: 0, updated_date: null, visibility_check: false, attributes: {} },
    {
      id: 504,
      scs_location: [48, 8, 8],
      titles: { de: 'Treppe Nord' },
      descriptions: {},
      poi_type_id: 603,
      icon: 'https://cdn.example/elsewhere.png',
      importance: 0,
      updated_date: 1761011520000,
      visibility_check: false,
      attributes: {},
    },
  ],
  types: [
    { id: 601, name: { ja: '消火器', en: 'Extinguisher' }, icon: 'img/poi_navvis/extinguisher.png', poi_type_group_id: 701 },
    { id: 602, name: { ja: '非常口', en: 'Exit' }, icon: 'img/poi_navvis/exit.png', poi_type_group_id: 701 },
    { id: 603, name: { ja: '階段', en: 'Stairs' }, icon: 'img/poi_navvis/access_steps.png', poi_type_group_id: 702 },
  ],
  groups: [
    { id: 701, name: { ja: '防災設備', en: 'Safety' } },
    { id: 702, name: { ja: '動線', en: 'Circulation' } },
  ],
};

/** インスタンスの下のアイコンのパス → 色。 */
export const POI_ICONS: Readonly<Record<string, readonly [number, number, number]>> = {
  '/img/poi_navvis/extinguisher.png': [220, 40, 40],
  '/img/poi_navvis/exit.png': [30, 150, 60],
  '/img/poi_navvis/exit_custom.png': [30, 90, 200],
  '/img/poi_navvis/access_steps.png': [140, 90, 30],
  // FT-2600(POI の無い種類と icon が null の種類)で使う。generic_poi.png は IVION の既定の POI のアイコン。
  '/img/poi_navvis/hose.png': [200, 120, 220],
  '/img/poi_navvis/generic_poi.png': [90, 90, 90],
};

/** 単色の RGB の PNG(size × size)。 */
export function solidPng(rgb: readonly [number, number, number], size = 32): Buffer {
  const chunk = (type: string, data: Buffer): Buffer => {
    const head = Buffer.alloc(8);
    head.writeUInt32BE(data.length, 0);
    head.write(type, 4, 'ascii');
    const crc = Buffer.alloc(4);
    crc.writeUInt32BE(crc32(Buffer.concat([Buffer.from(type, 'ascii'), data])) >>> 0, 0);
    return Buffer.concat([head, data, crc]);
  };
  const ihdr = Buffer.alloc(13);
  ihdr.writeUInt32BE(size, 0);
  ihdr.writeUInt32BE(size, 4);
  ihdr[8] = 8; // ビット深度
  ihdr[9] = 2; // RGB
  const row = Buffer.concat([Buffer.from([0]), Buffer.from(Array.from({ length: size }, () => [...rgb]).flat())]);
  const raw = Buffer.concat(Array.from({ length: size }, () => row));
  return Buffer.concat([Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]), chunk('IHDR', ihdr), chunk('IDAT', deflateSync(raw)), chunk('IEND', Buffer.alloc(0))]);
}
