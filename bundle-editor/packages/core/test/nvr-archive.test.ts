// nvr の検査・割り当て・梱包(詳細設計 §2.3・§4.4。単体試験仕様 test-unit/nvr.yml UT-50〜UT-57・UT-W15・UT-W16)。
import { createHash } from 'node:crypto';
import { describe, expect, it } from 'vitest';
import { BundleEditorError } from '../src/errors.ts';
import { slotOf } from '../src/nvr/layout.ts';
import { NvrArchive } from '../src/nvr/nvr-archive.ts';
import { makeNvr, packSynthNvr, SYNTH_NVR_VERSION } from './synth/index.ts';

function sha256(bytes: Buffer): string {
  return createHash('sha256').update(bytes).digest('hex');
}

/** 投げた BundleEditorError を返す(投げなければ失敗)。 */
function catchError(fn: () => unknown): BundleEditorError {
  try {
    fn();
  } catch (error) {
    if (error instanceof BundleEditorError) return error;
    throw error;
  }
  throw new Error('例外が投げられなかった');
}

describe('UT-50 正距円筒(160 件)の解析と梱包', () => {
  it('UT-50 エントリ・版・割り当てが一致し、梱包すると元とバイト一致する', () => {
    const synth = makeNvr({ format: 'equirect' });
    const archive = NvrArchive.parse(synth.bytes, 'equirect');
    expect(archive.format).toBe('equirect');
    expect(archive.entries).toHaveLength(160);
    archive.entries.forEach((e, k) => {
      expect(e.index).toBe(k);
      expect(e.data.equals(synth.entries[k] ?? Buffer.alloc(0))).toBe(true);
      expect(e.slot).toEqual(slotOf('equirect', k));
    });
    expect([...archive.version]).toEqual([0x00, 0x00, 0x01]);
    expect(archive.pack().equals(synth.bytes)).toBe(true);
  });
});

describe('UT-51 キューブ(240 件)の解析と梱包', () => {
  it('UT-51 エントリ・版・割り当てが一致し、梱包すると元とバイト一致する', () => {
    const synth = makeNvr({ format: 'cubemap' });
    const archive = NvrArchive.parse(synth.bytes, 'cubemap');
    expect(archive.format).toBe('cubemap');
    expect(archive.entries).toHaveLength(240);
    archive.entries.forEach((e, k) => {
      expect(e.data.equals(synth.entries[k] ?? Buffer.alloc(0))).toBe(true);
      expect(e.slot).toEqual(slotOf('cubemap', k));
    });
    expect([...archive.version]).toEqual([0x01, 0x00, 0x01]);
    expect(archive.pack().equals(synth.bytes)).toBe(true);
  });
});

describe('UT-54 長さ・先頭の印・末尾の RVN・サイズ表の不整合は NVR_FORMAT', () => {
  const base = makeNvr({ format: 'equirect' });
  const withSize = (value: number): Buffer => {
    const b = Buffer.from(base.bytes);
    b.writeUInt32BE(value, base.sizeTableOffset);
    return b;
  };
  const withCount = (value: number): Buffer => {
    const b = Buffer.from(base.bytes);
    b.writeUInt32BE(value, base.footerOffset + 32);
    return b;
  };
  const variants: Record<string, Buffer> = {
    'a. 先頭 45 バイトだけ': Buffer.from(base.bytes.subarray(0, 45)),
    'b. 先頭の印が NVR\\x02': makeNvr({ format: 'equirect', corrupt: 'magic' }).bytes,
    'c. 末尾が RVM': makeNvr({ format: 'equirect', corrupt: 'trailer' }).bytes,
    'd. 1 件目のサイズが 0xFFFFFFFF': withSize(0xffffffff),
    'e. 1 件目のサイズだけ +1': makeNvr({ format: 'equirect', corrupt: 'sizeTable' }).bytes,
    'f. エントリ数が 0x7FFFFFFF': withCount(0x7fffffff),
  };
  for (const [name, bytes] of Object.entries(variants)) {
    it(`UT-54 ${name}`, () => {
      const before = sha256(bytes);
      const error = catchError(() => NvrArchive.parse(bytes, 'equirect', { entry: 'x.nvr' }));
      expect(error.code).toBe('NVR_FORMAT');
      expect(error.params).toEqual({ entry: 'x.nvr' });
      expect(sha256(bytes)).toBe(before);
    });
  }
});

describe('UT-55 型とエントリ数の不一致は NVR_TYPE、SHA-256 の不一致は NVR_HASH', () => {
  const equirect = makeNvr({ format: 'equirect' }).bytes;
  const cubemap = makeNvr({ format: 'cubemap' }).bytes;

  it('UT-55 a: 正距円筒を cubemap で解析すると NVR_TYPE', () => {
    const error = catchError(() => NvrArchive.parse(equirect, 'cubemap', { entry: 'a.nvr' }));
    expect(error.code).toBe('NVR_TYPE');
    expect(error.params).toEqual({ entry: 'a.nvr', format: 'cubemap', count: 160 });
  });

  it('UT-55 b: キューブを equirect で解析すると NVR_TYPE', () => {
    expect(catchError(() => NvrArchive.parse(cubemap, 'equirect')).code).toBe('NVR_TYPE');
  });

  it('UT-55 c: エントリ数 159 件・161 件は NVR_TYPE', () => {
    for (const entryCount of [159, 161]) {
      const { bytes } = makeNvr({ format: 'equirect', entryCount });
      expect(catchError(() => NvrArchive.parse(bytes, 'equirect')).code).toBe('NVR_TYPE');
    }
  });

  it('UT-55 d: 未知の型 fisheye は NVR_TYPE', () => {
    const error = catchError(() => NvrArchive.parse(equirect, 'fisheye'));
    expect(error.code).toBe('NVR_TYPE');
    expect(error.params).toEqual({ entry: '', format: 'fisheye', count: 160 });
  });

  it('UT-55 e: 本体の 1 バイトを書き換えると NVR_HASH', () => {
    const { bytes } = makeNvr({ format: 'equirect', corrupt: 'body' });
    const error = catchError(() => NvrArchive.parse(bytes, 'equirect', { entry: 'e.nvr' }));
    expect(error.code).toBe('NVR_HASH');
    expect(error.params).toEqual({ entry: 'e.nvr' });
  });

  it('UT-55 f: フッタの SHA-256 の 1 バイトを書き換えると NVR_HASH', () => {
    const { bytes } = makeNvr({ format: 'equirect', corrupt: 'hash' });
    expect(catchError(() => NvrArchive.parse(bytes, 'equirect')).code).toBe('NVR_HASH');
  });
});

describe('UT-56 検査の順', () => {
  it('UT-56 a: 先頭の印の破損 + 本体の書き換えは NVR_FORMAT', () => {
    const { bytes } = makeNvr({ format: 'equirect', corrupt: ['magic', 'body'] });
    expect(catchError(() => NvrArchive.parse(bytes, 'equirect')).code).toBe('NVR_FORMAT');
  });

  it('UT-56 b: エントリ数 159 + 本体の書き換えは NVR_TYPE', () => {
    const { bytes } = makeNvr({ format: 'equirect', entryCount: 159, corrupt: 'body' });
    expect(catchError(() => NvrArchive.parse(bytes, 'equirect')).code).toBe('NVR_TYPE');
  });

  it('UT-56 c: サイズ表の破損 + 型違いは NVR_FORMAT', () => {
    const { bytes } = makeNvr({ format: 'equirect', corrupt: 'sizeTable' });
    expect(catchError(() => NvrArchive.parse(bytes, 'cubemap')).code).toBe('NVR_FORMAT');
  });
});

describe('UT-57 エントリを差し替えて梱包する', () => {
  it('UT-57 サイズ表・SHA-256・エントリ数を計算し直し、版はそのまま書く', () => {
    const synth = makeNvr({ format: 'cubemap' });
    const archive = NvrArchive.parse(synth.bytes, 'cubemap');
    const replacement = Buffer.from('replaced-entry-with-a-different-length', 'ascii');
    const diff = replacement.length - (synth.entries[5]?.length ?? 0);
    expect(diff).not.toBe(0);
    archive.setEntry(5, replacement);
    const packed = archive.pack();
    expect(packed.length).toBe(synth.bytes.length + diff);

    const again = NvrArchive.parse(packed, 'cubemap');
    expect(again.entries).toHaveLength(240);
    again.entries.forEach((e, k) => {
      const expected = k === 5 ? replacement : synth.entries[k];
      expect(e.data.equals(expected ?? Buffer.alloc(0))).toBe(true);
    });
    expect([...again.version]).toEqual([0x01, 0x00, 0x01]);
    expect(archive.entries[5]?.slot).toEqual(slotOf('cubemap', 5));
  });

  it('UT-57 範囲外の番号の差し替えは RangeError', () => {
    const archive = NvrArchive.parse(makeNvr({ format: 'equirect' }).bytes, 'equirect');
    expect(() => archive.setEntry(160, Buffer.alloc(1))).toThrow(RangeError);
    expect(() => archive.setEntry(-1, Buffer.alloc(1))).toThrow(RangeError);
    expect(() => archive.setEntry(0.5, Buffer.alloc(1))).toThrow(RangeError);
  });
});

describe('UT-W15 解析は入力を写さず、エントリを入力の view として持つ', () => {
  it('UT-W15 k = 0 と k = 159 のエントリが入力と同じ ArrayBuffer の部分', () => {
    const synth = makeNvr({ format: 'equirect' });
    // 入力の byteOffset が 0 でない場合も確かめるため、前に余白を置いた大きな領域の部分を入力にする。
    const pool = Buffer.alloc(synth.bytes.length + 16);
    synth.bytes.copy(pool, 16);
    const input = pool.subarray(16);
    const archive = NvrArchive.parse(input, 'equirect');
    const sizeBefore = (k: number): number => synth.entries.slice(0, k).reduce((sum, e) => sum + e.length, 0);
    for (const k of [0, 159]) {
      const e = archive.entries[k];
      expect(e?.data.buffer).toBe(input.buffer);
      expect(e?.data.byteOffset).toBe(input.byteOffset + 4 + sizeBefore(k));
    }
  });
});

describe('UT-W16 長さの検査の境界', () => {
  const empty = packSynthNvr([], SYNTH_NVR_VERSION.equirect);

  it('UT-W16 a: 46 バイトちょうどは長さ・印・サイズ表を通り、NVR_TYPE', () => {
    expect(empty.length).toBe(46);
    const error = catchError(() => NvrArchive.parse(empty, 'equirect'));
    expect(error.code).toBe('NVR_TYPE');
    expect(error.params).toEqual({ entry: '', format: 'equirect', count: 0 });
  });

  it('UT-W16 b: 末尾以外の 1 バイトを除いた 45 バイトは NVR_FORMAT', () => {
    const short = Buffer.concat([empty.subarray(0, 4), empty.subarray(5)]);
    expect(short.length).toBe(45);
    expect(catchError(() => NvrArchive.parse(short, 'equirect')).code).toBe('NVR_FORMAT');
  });
});
