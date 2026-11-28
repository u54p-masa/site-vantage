// zip のレコードの組み立てと ZIP64 の判定(詳細設計 §2.1・§4.2)。データは書かず、大きな値を関数へ直接渡す。
import { describe, expect, it } from 'vitest';
import {
  buildCentralRecord,
  buildEndRecords,
  buildLocalHeader,
  type CentralRecordInput,
  type ExtraField,
  maxDeflateExpansion,
  needsZip64Count,
  needsZip64Value,
  patchLocalHeader,
  shouldReserveZip64,
  SIGNATURE,
} from '../src/zip/records.ts';

/** 拡張フィールドの並びを読む。 */
function parseExtras(buf: Buffer): ExtraField[] {
  const out: ExtraField[] = [];
  let p = 0;
  while (p + 4 <= buf.length) {
    const id = buf.readUInt16LE(p);
    const size = buf.readUInt16LE(p + 2);
    out.push({ id, data: buf.subarray(p + 4, p + 4 + size) });
    p += 4 + size;
  }
  return out;
}

/** 中央ディレクトリの記録の主な項目を読む。 */
function readCentral(rec: Buffer) {
  const nameLength = rec.readUInt16LE(28);
  const extraLength = rec.readUInt16LE(30);
  return {
    versionNeeded: rec.readUInt16LE(6),
    compressedSize: rec.readUInt32LE(20),
    uncompressedSize: rec.readUInt32LE(24),
    localHeaderOffset: rec.readUInt32LE(42),
    extras: parseExtras(rec.subarray(46 + nameLength, 46 + nameLength + extraLength)),
  };
}

const BASE: CentralRecordInput = {
  nameBytes: Buffer.from('a.bin'),
  commentBytes: Buffer.alloc(0),
  versionMadeBy: 0x0314,
  versionNeeded: 20,
  flags: 0,
  method: 8,
  dosTime: 0x1234,
  dosDate: 0x5678,
  crc32: 0xdeadbeef,
  compressedSize: 100,
  uncompressedSize: 200,
  internalAttributes: 0,
  externalAttributes: 0,
  extraFields: [],
  localHeaderOffset: 300,
};

const BIG = 0x100000000;

describe('records', () => {
  it('UT-W1 ZIP64 の判定はサイズ・位置が 0xFFFFFFFF 以上、エントリ数が 0xFFFF 以上で真', () => {
    for (const field of ['uncompressedSize', 'compressedSize', 'localHeaderOffset'] as const) {
      const judge = (v: number): boolean => {
        // 判定の関数そのものと、それを使う中央ディレクトリの記録の組み立ての両方で確かめる。
        const rec = readCentral(buildCentralRecord({ ...BASE, [field]: v }));
        const viaRecord = rec.extras.some((e) => e.id === 0x0001);
        expect(viaRecord).toBe(needsZip64Value(v));
        return needsZip64Value(v);
      };
      expect([judge(0xfffffffe), judge(0xffffffff), judge(BIG)], field).toEqual([false, true, true]);
    }
    expect([needsZip64Count(0xfffe), needsZip64Count(0xffff), needsZip64Count(0x10000)]).toEqual([false, true, true]);
  });

  describe('UT-W2 終端の組み立て', () => {
    const base = { entryCount: 3, centralDirectorySize: 1000, centralDirectoryOffset: 5000, comment: Buffer.from('zc') };

    it('UT-W2 a どれも収まれば終端レコード 22 バイト(+コメント)だけ', () => {
      const out = buildEndRecords(base);
      expect(out.length).toBe(22 + 2);
      expect(out.readUInt32LE(0)).toBe(SIGNATURE.END);
      expect(out.indexOf(Buffer.from([0x50, 0x4b, 0x06, 0x06]))).toBe(-1);
      expect(out.indexOf(Buffer.from([0x50, 0x4b, 0x06, 0x07]))).toBe(-1);
      expect(out.readUInt16LE(8)).toBe(3);
      expect(out.readUInt16LE(10)).toBe(3);
      expect(out.readUInt32LE(12)).toBe(1000);
      expect(out.readUInt32LE(16)).toBe(5000);
      expect(out.subarray(22).toString()).toBe('zc');
    });

    const cases = [
      { label: 'b 位置だけ', input: { centralDirectoryOffset: 0xffffffff }, marks: { count: false, size: false, offset: true } },
      { label: 'c 大きさだけ', input: { centralDirectorySize: 0xffffffff }, marks: { count: false, size: true, offset: false } },
      { label: 'd 件数だけ', input: { entryCount: 0xffff }, marks: { count: true, size: false, offset: false } },
    ];
    for (const c of cases) {
      it(`UT-W2 ${c.label} ZIP64 の終端 + ロケータ + 終端レコードの順で、該当の項目だけ印の値`, () => {
        const v = { ...base, ...c.input };
        const out = buildEndRecords(v);
        expect(out.length).toBe(56 + 20 + 22 + 2);
        // ZIP64 の終端(実の値)
        expect(out.readUInt32LE(0)).toBe(SIGNATURE.ZIP64_END);
        expect(Number(out.readBigUInt64LE(4))).toBe(44);
        expect(Number(out.readBigUInt64LE(24))).toBe(v.entryCount);
        expect(Number(out.readBigUInt64LE(32))).toBe(v.entryCount);
        expect(Number(out.readBigUInt64LE(40))).toBe(v.centralDirectorySize);
        expect(Number(out.readBigUInt64LE(48))).toBe(v.centralDirectoryOffset);
        // ロケータ(ZIP64 の終端の位置 = 中央ディレクトリの直後)
        expect(out.readUInt32LE(56)).toBe(SIGNATURE.ZIP64_LOCATOR);
        expect(Number(out.readBigUInt64LE(64))).toBe(v.centralDirectoryOffset + v.centralDirectorySize);
        expect(out.readUInt32LE(72)).toBe(1);
        // 終端レコード
        const end = out.subarray(76);
        expect(end.readUInt32LE(0)).toBe(SIGNATURE.END);
        expect(end.readUInt16LE(8)).toBe(c.marks.count ? 0xffff : v.entryCount);
        expect(end.readUInt16LE(10)).toBe(c.marks.count ? 0xffff : v.entryCount);
        expect(end.readUInt32LE(12)).toBe(c.marks.size ? 0xffffffff : v.centralDirectorySize);
        expect(end.readUInt32LE(16)).toBe(c.marks.offset ? 0xffffffff : v.centralDirectoryOffset);
        expect(end.subarray(22).toString()).toBe('zc');
      });
    }

    it('UT-W2 forceZip64 は収まる値でも ZIP64 の終端とロケータを組み、終端レコードを印の値にする', () => {
      const out = buildEndRecords({ ...base, forceZip64: true });
      expect(out.readUInt32LE(0)).toBe(SIGNATURE.ZIP64_END);
      const end = out.subarray(76);
      expect([end.readUInt16LE(10), end.readUInt32LE(12), end.readUInt32LE(16)]).toEqual([0xffff, 0xffffffff, 0xffffffff]);
    });
  });

  describe('UT-W3 中央ディレクトリの記録の ZIP64 の拡張', () => {
    for (const version of [20, 63]) {
      it(`UT-W3 a 圧縮前のサイズだけ収まらない(元の必要版 ${version})`, () => {
        const rec = readCentral(buildCentralRecord({ ...BASE, versionNeeded: version, uncompressedSize: BIG }));
        expect(rec.extras).toHaveLength(1);
        const z = rec.extras[0]!;
        expect(z.id).toBe(0x0001);
        expect(z.data.length).toBe(8);
        expect(Number(z.data.readBigUInt64LE(0))).toBe(BIG);
        expect(rec.uncompressedSize).toBe(0xffffffff);
        expect(rec.compressedSize).toBe(100);
        expect(rec.localHeaderOffset).toBe(300);
        expect(rec.versionNeeded).toBe(Math.max(45, version));
      });

      it(`UT-W3 b 3 つとも収まらない(元の必要版 ${version})`, () => {
        const rec = readCentral(
          buildCentralRecord({
            ...BASE,
            versionNeeded: version,
            uncompressedSize: BIG + 1,
            compressedSize: BIG + 2,
            localHeaderOffset: BIG + 3,
          }),
        );
        const z = rec.extras[0]!;
        expect(z.id).toBe(0x0001);
        expect(z.data.length).toBe(24);
        expect([0, 8, 16].map((o) => Number(z.data.readBigUInt64LE(o)))).toEqual([BIG + 1, BIG + 2, BIG + 3]);
        expect([rec.uncompressedSize, rec.compressedSize, rec.localHeaderOffset]).toEqual([
          0xffffffff, 0xffffffff, 0xffffffff,
        ]);
        expect(rec.versionNeeded).toBe(Math.max(45, version));
      });

      it(`UT-W3 c どれも収まる(元の必要版 ${version})`, () => {
        const extra = { id: 0x5455, data: Buffer.from([1, 2, 3]) };
        const rec = readCentral(buildCentralRecord({ ...BASE, versionNeeded: version, extraFields: [extra] }));
        expect(rec.extras.map((e) => e.id)).toEqual([0x5455]);
        expect(rec.versionNeeded).toBe(version);
      });
    }

    it('UT-W3 渡した拡張フィールドに ID 0x0001 があっても組み直した 1 つだけを先頭に置く', () => {
      const rec = readCentral(
        buildCentralRecord({
          ...BASE,
          compressedSize: BIG,
          extraFields: [
            { id: 0x5455, data: Buffer.from([9]) },
            { id: 0x0001, data: Buffer.alloc(8) },
          ],
        }),
      );
      expect(rec.extras.map((e) => e.id)).toEqual([0x0001, 0x5455]);
      expect(Number(rec.extras[0]!.data.readBigUInt64LE(0))).toBe(BIG);
    });
  });

  describe('UT-W4 ローカルヘッダの ZIP64 の予約', () => {
    // n + 膨張(n) ≥ 0xFFFFFFFF となる最小の n を二分探索で求める(判定は n について単調)。
    let lo = 0;
    let hi = 0xffffffff;
    while (lo < hi) {
      const mid = Math.floor((lo + hi) / 2);
      if (mid + maxDeflateExpansion(mid) >= 0xffffffff) hi = mid;
      else lo = mid + 1;
    }
    const n = lo;
    const header = (size: number): Buffer =>
      buildLocalHeader({
        nameBytes: Buffer.from('x.bin'),
        versionNeeded: 20,
        flags: 0,
        method: 8,
        dosTime: 0,
        dosDate: 0,
        crc32: 0,
        compressedSize: 0,
        uncompressedSize: 0,
        extraFields: [],
        zip64: shouldReserveZip64(size),
      });

    it('UT-W4 n で予約し、n − 1 と 0 では予約しない', () => {
      expect(n).toBeGreaterThan(0);
      expect(n).toBeLessThan(0xffffffff);
      expect([shouldReserveZip64(n), shouldReserveZip64(n - 1), shouldReserveZip64(0)]).toEqual([true, false, false]);
      const a = header(n);
      const b = header(n - 1);
      const c = header(0);
      expect(parseExtras(a.subarray(30 + 5)).map((e) => e.id)).toEqual([0x0001]);
      expect(a.length).toBe(c.length + 20);
      expect(b.length).toBe(c.length);
      // 予約したヘッダの 32 ビットのサイズ欄は印の値、必要版は 45。
      expect([a.readUInt32LE(18), a.readUInt32LE(22), a.readUInt16LE(4)]).toEqual([0xffffffff, 0xffffffff, 45]);
    });

    it('UT-W4 予約したヘッダは小さな値を埋めても長さが変わらず、値は拡張の中に入る', () => {
      const a = header(n);
      const patched = patchLocalHeader(a, { crc32: 0xcafebabe, compressedSize: 10, uncompressedSize: 20 });
      expect(patched.length).toBe(a.length);
      expect(patched.readUInt32LE(14)).toBe(0xcafebabe);
      expect([patched.readUInt32LE(18), patched.readUInt32LE(22)]).toEqual([0xffffffff, 0xffffffff]);
      const z = parseExtras(patched.subarray(35))[0]!;
      expect([Number(z.data.readBigUInt64LE(0)), Number(z.data.readBigUInt64LE(8))]).toEqual([20, 10]);
      // 元は変わらない(写しを返す)。
      expect(a.readUInt32LE(14)).toBe(0);
    });

    it('UT-W4 予約しないヘッダの埋め直しは 32 ビットの欄に書き、収まらない値は INTERNAL', () => {
      const c = header(0);
      const extra = { id: 0x5455, data: Buffer.from([7, 7]) };
      const withExtra = buildLocalHeader({
        nameBytes: Buffer.from('x.bin'),
        versionNeeded: 20,
        flags: 0,
        method: 8,
        dosTime: 0,
        dosDate: 0,
        crc32: 0,
        compressedSize: 0,
        uncompressedSize: 0,
        extraFields: [extra],
        zip64: false,
      });
      for (const h of [c, withExtra]) {
        const patched = patchLocalHeader(h, { crc32: 1, compressedSize: 10, uncompressedSize: 20 });
        expect(patched.length).toBe(h.length);
        expect([patched.readUInt32LE(14), patched.readUInt32LE(18), patched.readUInt32LE(22)]).toEqual([1, 10, 20]);
      }
      expect(() => patchLocalHeader(c, { crc32: 1, compressedSize: BIG, uncompressedSize: 20 })).toThrow(
        expect.objectContaining({ code: 'INTERNAL' }),
      );
    });

    it('UT-W4 膨張の見込みは zlib の deflateBound 相当の増分を持つ', () => {
      expect(maxDeflateExpansion(0)).toBe(13);
      expect(maxDeflateExpansion(1 << 20)).toBe(256 + 64 + 0 + 13);
    });
  });
});
