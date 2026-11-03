// IVION の site_model の応答を階の列へ読む(詳細設計 §12.2.1、機能設計 §11.5・§11.10)。読むのは name・id・children・scs_z_min・scs_z_max・scs_polygon だけで、
// type の値で判定しない。階の children(孫)は区画の頂点を読むだけで階にせず、それより深い要素は読まない。
import type { FloorRegion, FloorView } from '../shared/bridge-api.ts';

/** 階の件数と名前の長さの上限(詳細設計 §12.8)。 */
export const MAX_FLOORS = 1000;
export const MAX_FLOOR_NAME = 200;
/** 階の id の長さの上限(§12.2.1)。 */
export const MAX_FLOOR_ID = 200;
/** 1 つの階で読む区画の頂点の上限(§12.2.1)。 */
export const MAX_REGION_VERTICES = 100_000;

const isRecord = (v: unknown): v is Record<string, unknown> => typeof v === 'object' && v !== null && !Array.isArray(v);
const finite = (v: unknown): v is number => typeof v === 'number' && Number.isFinite(v);
const nameOf = (v: unknown): string => (typeof v === 'string' ? v.slice(0, MAX_FLOOR_NAME) : '');

/** 階の id。数か 1〜200 字の文字列なら文字列、201 字以上('long')と他の値は null。 */
function idOf(v: unknown): string | null | 'long' {
  if (finite(v)) return String(v);
  if (typeof v !== 'string' || v === '') return null;
  return v.length > MAX_FLOOR_ID ? 'long' : v;
}

/** 区画の頂点を数える箱(上限に達したら読みを止める)。 */
class RegionBox {
  xMin = Infinity;
  yMin = Infinity;
  xMax = -Infinity;
  yMax = -Infinity;
  /** 読んだ頂点(受けなかった頂点も数える)。 */
  read = 0;
  /** 受けた頂点の数。 */
  taken = 0;

  get full(): boolean {
    return this.read >= MAX_REGION_VERTICES;
  }

  /** scs_polygon を読む。頂点は [x, y, …] か {x, y}。有限の数でない頂点は捨てる。 */
  add(polygon: unknown): void {
    if (!Array.isArray(polygon)) return;
    for (const v of polygon) {
      if (this.full) return;
      this.read++;
      let x: unknown;
      let y: unknown;
      if (Array.isArray(v)) [x, y] = v as unknown[];
      else if (isRecord(v)) ({ x, y } = v);
      if (!finite(x) || !finite(y)) continue;
      this.taken++;
      this.xMin = Math.min(this.xMin, x);
      this.yMin = Math.min(this.yMin, y);
      this.xMax = Math.max(this.xMax, x);
      this.yMax = Math.max(this.yMax, y);
    }
  }

  region(): FloorRegion | null {
    if (this.taken === 0 || !(this.xMax > this.xMin) || !(this.yMax > this.yMin)) return null;
    return { xMin: this.xMin, yMin: this.yMin, xMax: this.xMax, yMax: this.yMax };
  }
}

/** 区画: 階の scs_polygon の頂点を囲む矩形。階が受ける頂点を持たなければ children の要素の scs_polygon の頂点の全部を囲む矩形。 */
function regionOf(e: Record<string, unknown>): FloorRegion | null {
  const own = new RegionBox();
  own.add(e['scs_polygon']);
  if (own.taken > 0) return own.region();
  const children = e['children'];
  if (!Array.isArray(children)) return null;
  // 階の頂点の数も上限に数える。
  const box = new RegionBox();
  box.read = own.read;
  for (const c of children) {
    if (box.full) break;
    if (isRecord(c)) box.add(c['scs_polygon']);
  }
  return box.region();
}

/** 要素を階にする(scs_z_min が有限の数でなければ null)。 */
function floorOf(e: Record<string, unknown>, building: string | null): FloorView | null {
  const floor = e['scs_z_min'];
  if (!finite(floor)) return null;
  const top = e['scs_z_max'];
  const id = idOf(e['id']);
  // 201 字以上の id の階は区画も使わない(切った ID が別の階と同じになりうるため)。
  const region = id === 'long' ? null : regionOf(e);
  return { name: nameOf(e['name']), building, floor, top: finite(top) && top > floor ? top : null, id: id === 'long' ? null : id, region };
}

/**
 * 応答を階の列へ。配列でなければ null(invalid)。最上位の要素で children が空でない配列のものは建物とし、その children を階にする(孫は区画の頂点だけを読む)。
 * children を持たない・空の最上位の要素は建物の無い階にする。応答の順のまま、1,000 件で打ち切る。
 */
export function parseSiteModel(json: unknown): FloorView[] | null {
  if (!Array.isArray(json)) return null;
  const out: FloorView[] = [];
  const push = (f: FloorView | null): boolean => {
    if (f !== null) out.push(f);
    return out.length >= MAX_FLOORS;
  };
  for (const top of json) {
    if (!isRecord(top)) continue;
    const children = top['children'];
    if (Array.isArray(children) && children.length > 0) {
      const building = nameOf(top['name']);
      for (const child of children) if (isRecord(child) && push(floorOf(child, building))) return out;
    } else if (push(floorOf(top, null))) {
      return out;
    }
  }
  return out;
}
