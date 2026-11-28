// 合成の nvr(詳細設計 §2.3・§5.7)。画像タイルは番号を埋めた数バイトの任意のバイト列(復号しないため)、
// 深度は fast-png で作る 2 × 2 の 8 ビット RGB png(既知の mm 値)。本体の NvrArchive を使わずに組む。
import { createHash } from 'node:crypto';
import { encode } from 'fast-png';

export type SynthNvrFormat = 'equirect' | 'cubemap';

export const SYNTH_NVR_COUNT = { equirect: 160, cubemap: 240 } as const;
export const SYNTH_NVR_IMAGE_COUNT = { equirect: 128, cubemap: 192 } as const;
/** 型ごとの既定の版の 3 バイト。 */
export const SYNTH_NVR_VERSION = {
  equirect: Buffer.from([0x00, 0x00, 0x01]),
  cubemap: Buffer.from([0x01, 0x00, 0x01]),
} as const;

export interface DepthPngOptions {
  readonly width?: number;
  readonly height?: number;
  /** 既定 8。 */
  readonly depth?: 8 | 16;
  /** 既定 3。 */
  readonly channels?: 1 | 2 | 3 | 4;
}

/**
 * 深度の png を作る。values は mm(行優先)で、各画素を R + G × 256 + B × 65,536 に分ける。
 * 8 ビット RGB 以外(試験の変種)は、各チャンネルに値の下位のバイトを入れるだけの画像にする。
 */
export function makeDepthPng(values: readonly number[], options: DepthPngOptions = {}): Buffer {
  const width = options.width ?? 2;
  const height = options.height ?? 2;
  const depth = options.depth ?? 8;
  const channels = options.channels ?? 3;
  const n = width * height;
  const data = depth === 16 ? new Uint16Array(n * channels) : new Uint8Array(n * channels);
  for (let i = 0; i < n; i++) {
    const v = values[i] ?? 0;
    const rgb = [v & 0xff, (v >>> 8) & 0xff, (v >>> 16) & 0xff];
    for (let c = 0; c < channels; c++) {
      data[i * channels + c] = channels === 3 && depth === 8 ? (rgb[c] ?? 0) : c === 3 ? 255 : (rgb[0] ?? 0);
    }
  }
  return Buffer.from(encode({ width, height, data, depth, channels }));
}

/** 画像タイルの既定の中身(番号を埋めた数バイト)。 */
export function synthTile(k: number): Buffer {
  return Buffer.from(`tile-${k}`, 'ascii');
}

/** 深度タイルの既定の mm 値(k ごとに違う既知の値)。 */
export function synthDepthValues(k: number): number[] {
  return [0, 1000 + k, 65_536 + k, 3_500];
}

export type NvrCorruption = 'magic' | 'trailer' | 'sizeTable' | 'hash' | 'body';

export interface MakeNvrOptions {
  readonly format: SynthNvrFormat;
  /** 版の 3 バイト(既定は型ごと)。 */
  readonly version?: Buffer;
  /** エントリ数(過不足の変種。既定は型の件数)。 */
  readonly entryCount?: number;
  /** k のエントリの中身を差し替える(返り値が undefined なら既定)。 */
  readonly entry?: (k: number) => Buffer | undefined;
  /**
   * 破損の変種。magic は先頭を NVR\x02、trailer は末尾を RVM、sizeTable は 1 件目のサイズ表の値を +1、
   * hash はフッタの SHA-256 の 1 バイト、body は本体の 1 バイト(印・サイズ表・フッタは整合)を書き換える。
   */
  readonly corrupt?: NvrCorruption | readonly NvrCorruption[];
}

export interface SynthNvr {
  readonly bytes: Buffer;
  readonly format: SynthNvrFormat;
  /** 梱包したエントリ(破損の前)。 */
  readonly entries: readonly Buffer[];
  readonly version: Buffer;
  /** 本体の始まり(4)と、サイズ表・フッタの位置。 */
  readonly sizeTableOffset: number;
  readonly footerOffset: number;
}

/** エントリの列を nvr の配置に組む(検査に通る形)。 */
export function packSynthNvr(entries: readonly Buffer[], version: Buffer): Buffer {
  const body = Buffer.concat(entries);
  const table = Buffer.alloc(entries.length * 4);
  entries.forEach((e, i) => table.writeUInt32BE(e.length, i * 4));
  const footer = Buffer.alloc(42);
  createHash('sha256').update(body).digest().copy(footer, 0);
  footer.writeUInt32BE(entries.length, 32);
  version.copy(footer, 36, 0, 3);
  footer.write('RVN', 39, 'latin1');
  return Buffer.concat([Buffer.from('NVR\x01', 'latin1'), body, table, footer]);
}

export function makeNvr(options: MakeNvrOptions): SynthNvr {
  const { format } = options;
  const count = options.entryCount ?? SYNTH_NVR_COUNT[format];
  const imageCount = SYNTH_NVR_IMAGE_COUNT[format];
  const version = options.version ?? SYNTH_NVR_VERSION[format];
  const entries: Buffer[] = [];
  for (let k = 0; k < count; k++) {
    entries.push(options.entry?.(k) ?? (k < imageCount ? synthTile(k) : makeDepthPng(synthDepthValues(k))));
  }
  const bytes = packSynthNvr(entries, version);
  const footerOffset = bytes.length - 42;
  const sizeTableOffset = footerOffset - count * 4;
  const corruptions = options.corrupt === undefined ? [] : typeof options.corrupt === 'string' ? [options.corrupt] : options.corrupt;
  for (const c of corruptions) {
    switch (c) {
      case 'magic':
        bytes[3] = 0x02;
        break;
      case 'trailer':
        bytes[bytes.length - 1] = 0x4d; // RVN → RVM
        break;
      case 'sizeTable':
        bytes.writeUInt32BE((bytes.readUInt32BE(sizeTableOffset) + 1) >>> 0, sizeTableOffset);
        break;
      case 'hash':
        bytes[footerOffset] = (bytes[footerOffset] ?? 0) ^ 0xff;
        break;
      case 'body':
        bytes[4] = (bytes[4] ?? 0) ^ 0xff;
        break;
    }
  }
  return { bytes, format, entries, version, sizeTableOffset, footerOffset };
}
