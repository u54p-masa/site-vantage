// 簡易物理の索引の鍵の重なりの整理の要約(詳細設計 §65.5.1)。判定(OverlapJudge)の表と格子の中身だけから決まるバイト列と、その SHA-256 の 16 進。
// 世代の番号はセッションをまたいで同じ表を指さないので入れない。表の枠の並びは作りの順で変わりうるので、升の番号の順に並べ直してから並べる。
import type { OverlapJudge } from '../view/cloud-overlap.ts';

/** キーの表(番号 + 1。0 は空き)から升の番号を昇順で取り出す。 */
function sortedCells(keys: Uint32Array, size: number): Uint32Array {
  const out = new Uint32Array(size);
  let n = 0;
  for (const k of keys) if (k !== 0 && n < size) out[n++] = k - 1;
  return out.subarray(0, n).sort();
}

/** 格子の中身の文字列(項目の順を決めて並べ、±Infinity の階の高さも文字で残す)。 */
function gridText(judge: OverlapJudge): string {
  const g = judge.grid;
  const canonical = {
    origin: [g.origin[0], g.origin[1], g.origin[2]],
    interval: g.interval,
    dims: [g.dims[0], g.dims[1], g.dims[2]],
    floors: g.floors === undefined ? null : g.floors.map((f) => ({ zMin: f.zMin, zMax: f.zMax, polygon: f.polygon.map((p) => [p[0], p[1]]) })),
  };
  return JSON.stringify(canonical, (_k, v: unknown) => (typeof v === 'number' && !Number.isFinite(v) ? String(v) : v));
}

/**
 * 判定の中身のバイト列(little-endian の 32 ビットの並び)。格子の文字列の長さと UTF-8 の文字列、勝ちの項目の数と升の番号の順の (升, 勝ち, 高さのビット)、
 * 残す格子の持ち主の数と持ち主の位置の順の (位置, 升の数, 升の番号の昇順の列)。
 */
export function overlapKeyBytes(judge: OverlapJudge): Uint8Array {
  const { table } = judge;
  const wire = table.wire;
  const grid = new TextEncoder().encode(gridText(judge));
  const cells = sortedCells(wire.keys, wire.size);
  const survivors = [...wire.survivors].sort((a, b) => a.position - b.position).map((s) => ({ position: s.position, cells: sortedCells(s.keys, s.size) }));
  const words = 1 + Math.ceil(grid.length / 4) + 1 + cells.length * 3 + 1 + survivors.reduce((n, s) => n + 2 + s.cells.length, 0);
  const out = new Uint8Array(words * 4);
  const v = new DataView(out.buffer);
  let at = 0;
  const put = (x: number): void => {
    v.setUint32(at, x >>> 0, true);
    at += 4;
  };
  put(grid.length);
  out.set(grid, at);
  at += Math.ceil(grid.length / 4) * 4;
  put(cells.length);
  for (const cell of cells) {
    put(cell);
    put(table.get(cell));
    put(table.heightsAt(cell));
  }
  put(survivors.length);
  for (const s of survivors) {
    put(s.position);
    put(s.cells.length);
    for (const cell of s.cells) put(cell);
  }
  return out;
}

/** 鍵の overlap(§65.5.1)。判定が null なら null、あれば overlapKeyBytes を sha256(16 進を返す)に通した値。 */
export async function overlapKeyDigest(judge: OverlapJudge | null, sha256: (bytes: Uint8Array) => Promise<string>): Promise<string | null> {
  return judge === null ? null : sha256(overlapKeyBytes(judge));
}
