// IVION の site_model の応答を階の列へ読む(詳細設計 §12.2.1、機能設計 §11.5・§11.10)。読むのは name・children・scs_z_min・scs_z_max だけで、type の値で判定しない。
import type { FloorView } from '../shared/bridge-api.ts';

/** 階の件数と名前の長さの上限(詳細設計 §12.8)。 */
export const MAX_FLOORS = 1000;
export const MAX_FLOOR_NAME = 200;

const isRecord = (v: unknown): v is Record<string, unknown> => typeof v === 'object' && v !== null && !Array.isArray(v);
const finite = (v: unknown): v is number => typeof v === 'number' && Number.isFinite(v);
const nameOf = (v: unknown): string => (typeof v === 'string' ? v.slice(0, MAX_FLOOR_NAME) : '');

/** 要素を階にする(scs_z_min が有限の数でなければ null)。 */
function floorOf(e: Record<string, unknown>, building: string | null): FloorView | null {
  const floor = e['scs_z_min'];
  if (!finite(floor)) return null;
  const top = e['scs_z_max'];
  return { name: nameOf(e['name']), building, floor, top: finite(top) && top > floor ? top : null };
}

/**
 * 応答を階の列へ。配列でなければ null(invalid)。最上位の要素で children が空でない配列のものは建物とし、その children を階にする(孫は読まない)。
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
