// サイト座標から地理座標(WGS 84 の経度・緯度と高さ)への変換(詳細設計 §13.22.3)。IVION の SDK の TransformService.localToGlobal と同じく、
// サイトの行から根へのアフィンを順に当て、根の投影から EPSG:4326 へ proj4 で写す。高さは根の投影の to_meter を掛ける(SDK の GeodeticTransform と同じ)。
import proj4 from 'proj4';
import { type SiteGeoRef, WGS84_CODE, toProjected } from '../../shared/geo-ref.ts';

/** 地理座標(経度°・緯度°・高さ m)。 */
export type GeoPoint = readonly [number, number, number];

/** サイト座標を地理座標へ写す。求められなければ null。 */
export interface GeoConverter {
  toGeo(p: readonly [number, number, number]): GeoPoint | null;
}

function base64Bytes(s: string): Uint8Array {
  const bin = atob(s);
  const out = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i++) out[i] = bin.charCodeAt(i);
  return out;
}

/** 記録から変換を作る。投影の定義を proj4 が読めない・試しの点(サイトの原点)が数にならなければ null(地理の選択肢を出さない)。 */
export function createGeoConverter(ref: SiteGeoRef): GeoConverter | null {
  let forward: (p: { x: number; y: number; z: number }) => { x: number; y: number; z?: number };
  let toMeter = 1;
  try {
    if (ref.crs.nadgrid !== null) {
      const bytes = base64Bytes(ref.crs.nadgrid.content);
      proj4.nadgrid(ref.crs.nadgrid.name, bytes.buffer.slice(bytes.byteOffset, bytes.byteOffset + bytes.byteLength) as ArrayBuffer);
    }
    let source: string;
    if (ref.crs.code !== null) {
      if (ref.crs.code !== WGS84_CODE) proj4.defs(ref.crs.code, ref.crs.definition);
      source = ref.crs.code;
      const def = proj4.defs(ref.crs.code) as { to_meter?: unknown } | undefined;
      if (typeof def?.to_meter === 'number' && Number.isFinite(def.to_meter)) toMeter = def.to_meter;
    } else {
      source = ref.crs.definition;
    }
    const converter = proj4(source, WGS84_CODE);
    forward = (p) => converter.forward(p) as { x: number; y: number; z?: number };
  } catch {
    return null;
  }
  const toGeo = (p: readonly [number, number, number]): GeoPoint | null => {
    const q = toProjected(ref.chain, p);
    let r: { x: number; y: number; z?: number };
    try {
      r = forward({ x: q[0], y: q[1], z: q[2] });
    } catch {
      return null;
    }
    const z = (typeof r.z === 'number' && Number.isFinite(r.z) ? r.z : q[2]) * toMeter;
    return Number.isFinite(r.x) && Number.isFinite(r.y) && Number.isFinite(z) ? [r.x, r.y, z] : null;
  };
  return toGeo([0, 0, 0]) === null ? null : { toGeo };
}
