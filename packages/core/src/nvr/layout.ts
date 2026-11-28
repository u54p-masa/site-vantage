// nvr のエントリの割り当て(詳細設計 §2.3・§4.4)。k(エントリの並びの 0 始まり)から位置を返す純関数と、その逆。

export const NVR_FORMATS = ['equirect', 'cubemap'] as const;

export type NvrFormat = (typeof NVR_FORMATS)[number];

/** 型ごとのエントリ数。 */
export const NVR_ENTRY_COUNT = { equirect: 160, cubemap: 240 } as const satisfies Record<NvrFormat, number>;

/** 型ごとの画像のエントリ数(これ以上の k は深度)。 */
export const NVR_IMAGE_COUNT = { equirect: 128, cubemap: 192 } as const satisfies Record<NvrFormat, number>;

/** キューブの面の並び(0 前・1 後・2 左・3 右・4 上・5 下)。 */
export const CUBE_FACES = ['front', 'back', 'left', 'right', 'up', 'down'] as const;

export type NvrTileType = 'image' | 'depth';

/** エントリの位置。段は 0 が最も小さく、深度は段を持たない(null)。正距円筒は面を持たない(null)。 */
export interface NvrSlot {
  readonly type: NvrTileType;
  readonly level: number | null;
  readonly face: number | null;
  readonly row: number;
  readonly col: number;
}

/** 文字列が既知の nvr の型か。 */
export function isNvrFormat(value: string): value is NvrFormat {
  return (NVR_FORMATS as readonly string[]).includes(value);
}

/** k から位置を返す。k が範囲外なら RangeError。 */
export function slotOf(format: NvrFormat, k: number): NvrSlot {
  if (!Number.isInteger(k) || k < 0 || k >= NVR_ENTRY_COUNT[format]) {
    throw new RangeError(`nvr のエントリの番号が範囲外: ${format} ${k}`);
  }
  const imageCount = NVR_IMAGE_COUNT[format];
  const isImage = k < imageCount;
  const type: NvrTileType = isImage ? 'image' : 'depth';
  if (format === 'equirect') {
    // 画像は段 = k ÷ 32、m = k mod 32。深度は m = k − 128(段なし)。行 = m ÷ 8、列 = m mod 8。
    const m = isImage ? k % 32 : k - imageCount;
    return { type, level: isImage ? Math.floor(k / 32) : null, face: null, row: Math.floor(m / 8), col: m % 8 };
  }
  // キューブ: 画像は段 = k ÷ 48、m = k mod 48。深度は m = k − 192(段なし)。面 = m ÷ 8、i = m mod 8、列 = i mod 2、行 = i ÷ 2。
  const m = isImage ? k % 48 : k - imageCount;
  const i = m % 8;
  return { type, level: isImage ? Math.floor(k / 48) : null, face: Math.floor(m / 8), row: Math.floor(i / 2), col: i % 2 };
}

/** 位置から k を返す(slotOf の逆)。位置がその型に無ければ RangeError。 */
export function indexOfSlot(format: NvrFormat, slot: NvrSlot): number {
  const { type, level, face, row, col } = slot;
  let k: number;
  if (format === 'equirect') {
    const m = row * 8 + col;
    k = type === 'image' ? (level ?? Number.NaN) * 32 + m : NVR_IMAGE_COUNT.equirect + m;
  } else {
    const m = (face ?? Number.NaN) * 8 + row * 2 + col;
    k = type === 'image' ? (level ?? Number.NaN) * 48 + m : NVR_IMAGE_COUNT.cubemap + m;
  }
  // 範囲外の行・列・面・段や、型に合わない null の有無は、k を求め直して位置が一致するかで弾く。
  if (Number.isInteger(k) && k >= 0 && k < NVR_ENTRY_COUNT[format]) {
    const back = slotOf(format, k);
    if (back.type === type && back.level === level && back.face === face && back.row === row && back.col === col) return k;
  }
  throw new RangeError(`nvr の位置がその型に無い: ${format} ${JSON.stringify(slot)}`);
}
