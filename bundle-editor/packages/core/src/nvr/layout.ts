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
  throw new Error('未実装: slotOf');
}

/** 位置から k を返す(slotOf の逆)。位置がその型に無ければ RangeError。 */
export function indexOfSlot(format: NvrFormat, slot: NvrSlot): number {
  throw new Error('未実装: indexOfSlot');
}
