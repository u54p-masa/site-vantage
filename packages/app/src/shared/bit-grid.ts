// 1 ビットの格子(詳細設計 §15.1.2・§15.6.5)。行優先・各行の先頭から 8 画素ずつ 1 バイトで、上位ビットが先・1 が立つ。
// 推論の部品の面のマスク(1,008 × 1,008)と、パノラマの和・縁の格子(4,096 × 2,048)が同じ形。行の区間(RLE)は [x0, x1) の半開区間。

export interface BitGrid {
  readonly width: number;
  readonly height: number;
  /** ceil(width × height / 8) バイト。 */
  readonly bits: Uint8Array;
}

/** 行の区間の列。[x0, x1, x0, x1, …] で、x0 の昇順・重ならず接しない。 */
export type RowRuns = readonly number[];

export function bitGridBytes(width: number, height: number): number {
  return Math.ceil((width * height) / 8);
}

export function createBitGrid(width: number, height: number): BitGrid {
  return { width, height, bits: new Uint8Array(bitGridBytes(width, height)) };
}

/** 既存のバイト列を格子として読む。長さが合わなければ null。 */
export function wrapBitGrid(width: number, height: number, bits: Uint8Array): BitGrid | null {
  return bits.byteLength === bitGridBytes(width, height) ? { width, height, bits } : null;
}

export function getBit(grid: BitGrid, x: number, y: number): boolean {
  const i = y * grid.width + x;
  return ((grid.bits[i >> 3] as number) & (0x80 >> (i & 7))) !== 0;
}

export function setBit(grid: BitGrid, x: number, y: number): void {
  const i = y * grid.width + x;
  grid.bits[i >> 3] = (grid.bits[i >> 3] as number) | (0x80 >> (i & 7));
}

/** 行 y の [x0, x1) を立てる。 */
export function addRun(grid: BitGrid, y: number, x0: number, x1: number): void {
  let i = y * grid.width + Math.max(0, x0);
  const end = y * grid.width + Math.min(grid.width, x1);
  // 端の半端なビットを 1 つずつ、間のバイトをまとめて立てる。
  while (i < end && (i & 7) !== 0) {
    grid.bits[i >> 3] = (grid.bits[i >> 3] as number) | (0x80 >> (i & 7));
    i++;
  }
  while (i + 8 <= end) {
    grid.bits[i >> 3] = 0xff;
    i += 8;
  }
  while (i < end) {
    grid.bits[i >> 3] = (grid.bits[i >> 3] as number) | (0x80 >> (i & 7));
    i++;
  }
}

/** 行 y の立った画素の区間の列。 */
export function rowRuns(grid: BitGrid, y: number): number[] {
  const out: number[] = [];
  let start = -1;
  for (let x = 0; x < grid.width; x++) {
    const on = getBit(grid, x, y);
    if (on && start < 0) start = x;
    else if (!on && start >= 0) {
      out.push(start, x);
      start = -1;
    }
  }
  if (start >= 0) out.push(start, grid.width);
  return out;
}

/** 立った画素の数。 */
export function countBits(grid: BitGrid): number {
  let n = 0;
  for (const byte of grid.bits) {
    let b = byte;
    while (b !== 0) {
      b &= b - 1;
      n++;
    }
  }
  return n;
}

/** 0/1 の画素の配列(width × height)を格子に詰める。 */
export function packBits(width: number, height: number, pixels: Uint8Array): BitGrid {
  const grid = createBitGrid(width, height);
  const n = width * height;
  for (let i = 0; i < n; i++) if (pixels[i] !== 0) grid.bits[i >> 3] = (grid.bits[i >> 3] as number) | (0x80 >> (i & 7));
  return grid;
}

/** 格子の立った画素の外接矩形 [x0, y0, x1, y1](含む)。1 つも立っていなければ null。 */
export function bitBounds(grid: BitGrid): readonly [number, number, number, number] | null {
  let x0 = grid.width;
  let y0 = grid.height;
  let x1 = -1;
  let y1 = -1;
  const { width, bits } = grid;
  for (let byte = 0; byte < bits.length; byte++) {
    const v = bits[byte] as number;
    if (v === 0) continue;
    for (let k = 0; k < 8; k++) {
      if ((v & (0x80 >> k)) === 0) continue;
      const i = byte * 8 + k;
      const x = i % width;
      const y = (i - x) / width;
      if (y >= grid.height) break;
      if (x < x0) x0 = x;
      if (x > x1) x1 = x;
      if (y < y0) y0 = y;
      if (y > y1) y1 = y;
    }
  }
  return x1 < 0 ? null : [x0, y0, x1, y1];
}
