// ZipWriter(詳細設計 §2.1・§4.2)。入力は makeZip、出力の読み戻しは yauzl を直接使う(UT-13 だけ ZipReader でも読む)。
import { type FileHandle, open, readFile, stat } from 'node:fs/promises';
import { join } from 'node:path';
import { Readable } from 'node:stream';
import { crc32 } from 'node:zlib';
import yauzl from 'yauzl';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { ZipEntryMeta } from '../src/zip/records.ts';
import { ZipReader } from '../src/zip/reader.ts';
import { ZipWriter } from '../src/zip/writer.ts';
import { makeTempDir, makeZip, randomBytes, type SynthZipEntry, type TempDir } from './synth/index.ts';

/** UT-1 の 4 エントリ(reader.test.ts と同じ形)。 */
function ut1Entries(): SynthZipEntry[] {
  return [
    {
      name: 'a.txt',
      data: 'hello hello hello hello',
      comment: 'ca',
      extraFields: [{ id: 0x5455, data: Buffer.from([1, 0x10, 0x20, 0x30, 0x40]) }],
      versionMadeBy: 0x0317,
      extraFlags: 0x0002,
      dosTime: 0x1111,
      dosDate: 0x2222,
      internalAttributes: 1,
      externalAttributes: 0x81a40000,
    },
    { name: 'b.bin', data: randomBytes(1000, 2), method: 0, versionNeeded: 10, externalAttributes: 0x1234 },
    { name: 'dir/c.json', data: '{"k":1}', dataDescriptor: true, extraFields: [{ id: 0x7875, data: Buffer.from([1, 4, 0, 0, 0, 0]) }] },
    { name: '空.txt', data: '' },
  ];
}

interface Extra {
  id: number;
  hex: string;
}

function parseExtras(buf: Buffer): Extra[] {
  const out: Extra[] = [];
  let p = 0;
  while (p + 4 <= buf.length) {
    const id = buf.readUInt16LE(p);
    const size = buf.readUInt16LE(p + 2);
    out.push({ id, hex: buf.subarray(p + 4, p + 4 + size).toString('hex') });
    p += 4 + size;
  }
  return out;
}

interface OutEntry {
  entry: yauzl.Entry;
  nameBytes: Buffer;
  commentBytes: Buffer;
  extras: Extra[];
  raw: Buffer;
  data: Buffer;
  local: {
    offset: number;
    versionNeeded: number;
    flags: number;
    method: number;
    crc32: number;
    compressedSize: number;
    uncompressedSize: number;
    extraRaw: Buffer;
    extras: Extra[];
    dataStart: number;
  };
}

/** 出力を yauzl で読み、ローカルヘッダもファイルから直接読む。 */
async function readOut(path: string): Promise<{ entries: OutEntry[]; comment: Buffer; bytes: Buffer }> {
  const bytes = await readFile(path);
  const zip = await yauzl.openPromise(path, { lazyEntries: true, decodeStrings: false, autoClose: false });
  const entries: OutEntry[] = [];
  try {
    for await (const entry of zip.eachEntry()) {
      const read = async (opts: yauzl.ZipFileOptions): Promise<Buffer> => {
        const s = await zip.openReadStreamPromise(entry, opts);
        const chunks: Buffer[] = [];
        for await (const c of s) chunks.push(c as Buffer);
        return Buffer.concat(chunks);
      };
      const o = entry.relativeOffsetOfLocalHeader;
      const nameLength = bytes.readUInt16LE(o + 26);
      const extraLength = bytes.readUInt16LE(o + 28);
      const extraRaw = bytes.subarray(o + 30 + nameLength, o + 30 + nameLength + extraLength);
      entries.push({
        entry,
        nameBytes: Buffer.from(entry.fileName as unknown as Buffer),
        commentBytes: Buffer.from(entry.fileComment as unknown as Buffer),
        extras: entry.extraFields.map((f) => ({ id: f.id, hex: f.data.toString('hex') })),
        raw: await read({ decodeFileData: false }),
        data: await read({}),
        local: {
          offset: o,
          versionNeeded: bytes.readUInt16LE(o + 4),
          flags: bytes.readUInt16LE(o + 6),
          method: bytes.readUInt16LE(o + 8),
          crc32: bytes.readUInt32LE(o + 14),
          compressedSize: bytes.readUInt32LE(o + 18),
          uncompressedSize: bytes.readUInt32LE(o + 22),
          extraRaw,
          extras: parseExtras(extraRaw),
          dataStart: o + 30 + nameLength + extraLength,
        },
      });
    }
  } finally {
    zip.close();
  }
  return { entries, comment: Buffer.from(zip.comment as unknown as Buffer), bytes };
}

/** 中央ディレクトリの記録の拡張フィールドの生のバイト列(エントリの位置から探す)。 */
function centralExtraRaw(bytes: Buffer, index: number): Buffer {
  const endAt = bytes.lastIndexOf(Buffer.from([0x50, 0x4b, 0x05, 0x06]));
  let p = bytes.readUInt32LE(endAt + 16);
  if (p === 0xffffffff) {
    const loc = bytes.lastIndexOf(Buffer.from([0x50, 0x4b, 0x06, 0x07]));
    p = Number(bytes.readBigUInt64LE(Number(bytes.readBigUInt64LE(loc + 8)) + 48));
  }
  for (let i = 0; ; i++) {
    const n = bytes.readUInt16LE(p + 28);
    const m = bytes.readUInt16LE(p + 30);
    const k = bytes.readUInt16LE(p + 32);
    if (i === index) return bytes.subarray(p + 46 + n, p + 46 + n + m);
    p += 46 + n + m + k;
  }
}

let tmp: TempDir;
const readers: ZipReader[] = [];
beforeEach(async () => {
  tmp = await makeTempDir();
});
afterEach(async () => {
  vi.restoreAllMocks();
  for (const r of readers.splice(0)) await r.close();
  await tmp.dispose();
});

async function openInput(entries: SynthZipEntry[], comment?: string) {
  const zip = makeZip(entries, comment === undefined ? {} : { comment });
  const path = await tmp.write(`in-${readers.length}.zip`, zip.bytes);
  const reader = await ZipReader.open(path);
  readers.push(reader);
  return { zip, reader };
}

/** 全エントリを圧縮済みのまま写す。 */
async function copyAll(reader: ZipReader, writer: ZipWriter, stream: boolean): Promise<void> {
  for (const e of reader.entries) {
    await writer.copyEntry(e, stream ? await reader.openRawStream(e) : await reader.readRawBuffer(e));
  }
}

describe('ZipWriter', () => {
  for (const stream of [false, true]) {
    it(`UT-10 写す口は元のメタデータと圧縮済みのバイト列をそのまま書く(${stream ? 'ストリーム' : 'Buffer'}で渡す)`, async () => {
      const { zip, reader } = await openInput(ut1Entries(), 'zc');
      const outPath = join(tmp.path, 'out.zip');
      const writer = await ZipWriter.create(outPath, { zip64: 'auto', comment: reader.comment });
      expect(writer.path).toBe(outPath);
      await copyAll(reader, writer, stream);
      const { size } = await writer.close();
      expect(size).toBe((await stat(outPath)).size);

      const out = await readOut(outPath);
      expect(out.entries).toHaveLength(4);
      out.entries.forEach((o, i) => {
        const r = zip.records[i]!;
        const e = o.entry;
        expect(o.nameBytes.equals(r.nameBytes)).toBe(true);
        expect(o.commentBytes.equals(r.commentBytes)).toBe(true);
        expect([
          e.versionMadeBy,
          e.versionNeededToExtract,
          e.compressionMethod,
          e.lastModFileTime,
          e.lastModFileDate,
          e.crc32,
          e.compressedSize,
          e.uncompressedSize,
          e.internalFileAttributes,
          e.externalFileAttributes >>> 0,
        ]).toEqual([
          r.versionMadeBy,
          r.versionNeeded,
          r.method,
          r.dosTime,
          r.dosDate,
          r.crc32,
          r.compressedSize,
          r.uncompressedSize,
          r.internalAttributes,
          r.externalAttributes >>> 0,
        ]);
        expect(e.generalPurposeBitFlag).toBe(r.flags & ~0x0008);
        expect(o.extras).toEqual(r.extraFields.map((f) => ({ id: f.id, hex: f.data.toString('hex') })));
        expect(o.raw.equals(r.compressed)).toBe(true);
        expect(o.data.equals(r.data)).toBe(true);
        // ローカルヘッダの拡張フィールドは中央ディレクトリのものと同じバイト列。
        expect(o.local.extraRaw.equals(centralExtraRaw(out.bytes, i))).toBe(true);
      });
      expect(out.comment.equals(Buffer.from('zc'))).toBe(true);
    });
  }

  describe('UT-11 deflate の口', () => {
    const contents: [string, (orig: Buffer) => Buffer][] = [
      ['a 元と同じ中身', (orig) => orig],
      ['b 別の 5 KiB', () => randomBytes(5 * 1024, 77)],
    ];
    for (const [label, pick] of contents) {
      for (const stream of [false, true]) {
        it(`UT-11 ${label}(${stream ? 'ストリーム' : 'Buffer'}で渡す)`, async () => {
          const { zip, reader } = await openInput(ut1Entries());
          const outPath = join(tmp.path, 'out.zip');
          const writer = await ZipWriter.create(outPath);
          const metas = [reader.entries[1]!, reader.entries[2]!];
          const given: Buffer[] = [];
          for (const meta of metas) {
            const content = pick(zip.records[meta.index]!.data);
            given.push(content);
            const result = await writer.addDeflated(meta, stream ? Readable.from([content]) : content);
            expect(result.crc32).toBe(crc32(content) >>> 0);
            expect(result.uncompressedSize).toBe(content.length);
          }
          await writer.close();

          const out = await readOut(outPath);
          expect(out.entries).toHaveLength(2);
          out.entries.forEach((o, i) => {
            const meta = metas[i]!;
            const content = given[i]!;
            const e = o.entry;
            expect(e.compressionMethod).toBe(8);
            expect(o.local.method).toBe(8);
            expect(o.nameBytes.equals(meta.nameBytes)).toBe(true);
            expect([e.lastModFileTime, e.lastModFileDate, e.externalFileAttributes >>> 0]).toEqual([
              meta.dosTime,
              meta.dosDate,
              meta.externalAttributes,
            ]);
            expect(o.extras).toEqual(meta.extraFields.map((f) => ({ id: f.id, hex: f.data.toString('hex') })));
            expect(e.generalPurposeBitFlag).toBe(meta.flags & ~0x0008);
            expect(o.local.flags).toBe(meta.flags & ~0x0008);
            const crc = crc32(content) >>> 0;
            expect([e.crc32, e.uncompressedSize, e.compressedSize]).toEqual([crc, content.length, o.raw.length]);
            expect([o.local.crc32, o.local.uncompressedSize, o.local.compressedSize]).toEqual([
              crc,
              content.length,
              o.raw.length,
            ]);
            expect(o.raw.length).toBeGreaterThan(0);
            expect(o.data.equals(content)).toBe(true);
            // 格納(必要版 10)から deflate にしたものは 20 以上を名乗る。
            expect(e.versionNeededToExtract).toBeGreaterThanOrEqual(20);
          });
        });
      }
    }
  });

  it('UT-12 a 0 バイトの中身を deflate の口で書ける', async () => {
    const { reader } = await openInput(ut1Entries());
    const outPath = join(tmp.path, 'out.zip');
    const writer = await ZipWriter.create(outPath);
    const result = await writer.addDeflated(reader.entries[0]!, Buffer.alloc(0));
    expect(result).toMatchObject({ crc32: 0, uncompressedSize: 0 });
    await writer.close();
    const out = await readOut(outPath);
    expect(out.entries).toHaveLength(1);
    const o = out.entries[0]!;
    expect([o.entry.uncompressedSize, o.entry.crc32, o.data.length]).toEqual([0, 0, 0]);
    expect(o.entry.compressedSize).toBe(result.compressedSize);
  });

  for (const comment of ['', 'whole comment']) {
    it(`UT-12 b 何も足さずに閉じると終端レコードだけ(コメント ${comment.length} バイト)`, async () => {
      const outPath = join(tmp.path, 'empty.zip');
      const writer = await ZipWriter.create(outPath, comment ? { comment: Buffer.from(comment) } : undefined);
      const { size } = await writer.close();
      expect(size).toBe(22 + comment.length);
      const out = await readOut(outPath);
      expect(out.entries).toHaveLength(0);
      expect(out.bytes.length).toBe(22 + comment.length);
      expect(out.comment.toString()).toBe(comment);
    });
  }

  it("UT-13 zip64: 'always' で書いた zip を yauzl と ZipReader で読み戻せ、ZIP64 の構造を持つ", async () => {
    const { zip, reader } = await openInput(ut1Entries());
    const big = randomBytes(3 * 1024 * 1024, 13);
    const outPath = join(tmp.path, 'z64.zip');
    const writer = await ZipWriter.create(outPath, { zip64: 'always' });
    await writer.copyEntry(reader.entries[0]!, await reader.openRawStream(0));
    const deflated = await writer.addDeflated(reader.entries[1]!, big);
    await writer.close();

    const expected = [
      { name: 'a.txt', data: zip.records[0]!.data, crc: zip.records[0]!.crc32 },
      { name: 'b.bin', data: big, crc: deflated.crc32 },
    ];
    const out = await readOut(outPath);
    expect(out.entries).toHaveLength(2);
    out.entries.forEach((o, i) => {
      const x = expected[i]!;
      expect(o.nameBytes.toString()).toBe(x.name);
      expect([o.entry.crc32, o.entry.uncompressedSize]).toEqual([x.crc, x.data.length]);
      expect(o.entry.compressedSize).toBe(o.raw.length);
      expect(o.data.equals(x.data)).toBe(true);
      expect(o.extras[0]?.id).toBe(0x0001);
      expect(o.extras.filter((f) => f.id === 0x0001)).toHaveLength(1);
      expect(o.entry.versionNeededToExtract).toBeGreaterThanOrEqual(45);
      // ローカルヘッダも ZIP64 の拡張を持ち、32 ビットの欄は印の値。
      expect(o.local.extras[0]?.id).toBe(0x0001);
      expect([o.local.compressedSize, o.local.uncompressedSize]).toEqual([0xffffffff, 0xffffffff]);
    });
    expect(out.entries[0]!.extras.slice(1)).toEqual(
      zip.records[0]!.extraFields.map((f) => ({ id: f.id, hex: f.data.toString('hex') })),
    );

    const zr = await ZipReader.open(outPath);
    readers.push(zr);
    expect(zr.entries.map((e) => [e.name, e.crc32, e.uncompressedSize])).toEqual(
      expected.map((x) => [x.name, x.crc, x.data.length]),
    );
    for (const [i, x] of expected.entries()) expect((await zr.readBuffer(i)).equals(x.data)).toBe(true);

    // 末尾は ZIP64 の終端(56)+ ロケータ(20)+ 終端レコード(22)。
    const b = out.bytes;
    const end = b.length - 22;
    expect(b.readUInt32LE(end)).toBe(0x06054b50);
    expect(b.readUInt32LE(end - 20)).toBe(0x07064b50);
    expect(b.readUInt32LE(end - 20 - 56)).toBe(0x06064b50);
    expect(Number(b.readBigUInt64LE(end - 20 + 8))).toBe(end - 20 - 56);
  });

  it('UT-14 データディスクリプタ付きの入力を写すと、ディスクリプタを持たずローカルヘッダに CRC とサイズを持つ', async () => {
    const { zip, reader } = await openInput([
      { name: 'd1.txt', data: 'descriptor one', dataDescriptor: true },
      { name: 'd2.bin', data: randomBytes(3000, 14), dataDescriptor: true },
    ]);
    expect(zip.bytes.includes(Buffer.from([0x50, 0x4b, 0x07, 0x08]))).toBe(true);
    const outPath = join(tmp.path, 'out.zip');
    const writer = await ZipWriter.create(outPath);
    await copyAll(reader, writer, true);
    await writer.close();

    const out = await readOut(outPath);
    const cdOffset = out.bytes.readUInt32LE(out.bytes.length - 22 + 16);
    out.entries.forEach((o, i) => {
      const r = zip.records[i]!;
      expect(o.local.flags & 0x0008).toBe(0);
      expect([o.local.crc32, o.local.compressedSize, o.local.uncompressedSize]).toEqual([
        o.entry.crc32,
        o.entry.compressedSize,
        o.entry.uncompressedSize,
      ]);
      expect(o.entry.crc32).toBe(r.crc32);
      const after = o.local.dataStart + o.entry.compressedSize;
      const next = out.entries[i + 1]?.local.offset ?? cdOffset;
      expect(after).toBe(next);
      expect(out.bytes.readUInt32LE(after)).toBe(i + 1 < out.entries.length ? 0x04034b50 : 0x02014b50);
      expect(o.data.equals(r.data)).toBe(true);
    });
    expect(out.bytes.includes(Buffer.from([0x50, 0x4b, 0x07, 0x08]))).toBe(false);
  });

  it('UT-15 写すエントリの拡張フィールドは ZIP64(ID 0x0001)だけを除き、他を元の並びで残す', async () => {
    const z1 = Buffer.alloc(8);
    z1.writeBigUInt64LE(5n);
    const fields = [
      { id: 0x5455, data: Buffer.from([3, 1, 2, 3, 4]) },
      { id: 0x0001, data: z1 },
      { id: 0x7875, data: Buffer.from([1, 4, 0xe8, 3, 0, 0, 4, 0xe8, 3, 0, 0]) },
    ];
    const { zip, reader } = await openInput([{ name: 's.txt', data: 'small', extraFields: fields }]);
    const outPath = join(tmp.path, 'out.zip');
    const writer = await ZipWriter.create(outPath, { zip64: 'auto' });
    await copyAll(reader, writer, false);
    await writer.close();

    const out = await readOut(outPath);
    const o = out.entries[0]!;
    const want = [fields[0]!, fields[2]!].map((f) => ({ id: f.id, hex: f.data.toString('hex') }));
    expect(o.extras).toEqual(want);
    expect(o.local.extras).toEqual(want);
    const r = zip.records[0]!;
    expect([o.entry.crc32, o.entry.compressedSize, o.entry.uncompressedSize]).toEqual([
      r.crc32,
      r.compressedSize,
      r.uncompressedSize,
    ]);
    expect(o.data.toString()).toBe('small');
  });

  it('UT-16 同じ名前のエントリは読みが番号で区別し、書きはそれぞれを写す', async () => {
    const { reader } = await openInput([
      { name: 'x.json', data: '1' },
      { name: 'y.txt', data: 'y' },
      { name: 'x.json', data: '2' },
    ]);
    expect(reader.entries.map((e) => e.name)).toEqual(['x.json', 'y.txt', 'x.json']);
    expect((await reader.readBuffer(0)).toString()).toBe('1');
    expect((await reader.readBuffer(2)).toString()).toBe('2');

    const outPath = join(tmp.path, 'out.zip');
    const writer = await ZipWriter.create(outPath);
    await copyAll(reader, writer, true);
    await writer.close();
    const out = await readOut(outPath);
    expect(out.entries.map((o) => [o.nameBytes.toString(), o.data.toString()])).toEqual([
      ['x.json', '1'],
      ['y.txt', 'y'],
      ['x.json', '2'],
    ]);
  });

  describe('UT-17 破棄する口と閉じる口', () => {
    it('UT-17 a 2 件書いた後に破棄すると書き先のファイルが無い', async () => {
      const { reader } = await openInput(ut1Entries());
      const outPath = join(tmp.path, 'abort.zip');
      const writer = await ZipWriter.create(outPath);
      await writer.copyEntry(reader.entries[0]!, await reader.readRawBuffer(0));
      await writer.addDeflated(reader.entries[1]!, randomBytes(2 * 1024 * 1024, 17));
      await writer.abort();
      await expect(stat(outPath)).rejects.toMatchObject({ code: 'ENOENT' });
      // 破棄した後の書きは INTERNAL。
      await expect(writer.close()).rejects.toMatchObject({ code: 'INTERNAL' });
    });

    it('UT-17 b 閉じる口は sync を close より前に呼ぶ', async () => {
      const probe = await open(join(tmp.path, 'probe'), 'w');
      // sync は FileHandle の prototype に、close は各インスタンスの自前の値にある(Node 22〜24)。
      const proto = Object.getPrototypeOf(probe) as { sync(): Promise<void> };
      await probe.close();
      const original = proto.sync;
      const calls: string[] = [];
      const sync = vi.spyOn(proto, 'sync').mockImplementation(function (this: FileHandle) {
        calls.push('sync');
        // sync を呼んだ記述子の close を数える。
        const handle = this as FileHandle & { close(): Promise<void> };
        const close = handle.close;
        handle.close = function (this: FileHandle) {
          calls.push('close');
          return close.call(this);
        };
        return original.call(this);
      });
      const { reader } = await openInput(ut1Entries());
      const writer = await ZipWriter.create(join(tmp.path, 'sync.zip'));
      await writer.addDeflated(reader.entries[0]!, Buffer.from('abc'));
      expect(calls).toEqual([]);
      await writer.close();
      expect(sync).toHaveBeenCalled();
      expect(calls[0]).toBe('sync');
      expect(calls).toContain('close');
      expect(calls.lastIndexOf('sync')).toBeLessThan(calls.indexOf('close'));
    });

    it('UT-17 c 破棄を 2 回呼んでも例外を出さない(閉じた後の破棄も)', async () => {
      const w1 = await ZipWriter.create(join(tmp.path, 'c1.zip'));
      await w1.abort();
      await expect(w1.abort()).resolves.toBeUndefined();
      const p2 = join(tmp.path, 'c2.zip');
      const w2 = await ZipWriter.create(p2);
      await w2.close();
      await expect(w2.abort()).resolves.toBeUndefined();
      await expect(w2.abort()).resolves.toBeUndefined();
    });

    it('UT-17 既にあるファイルへは作れない', async () => {
      const p = await tmp.write('exists.zip', 'x');
      await expect(ZipWriter.create(p)).rejects.toMatchObject({ code: 'EEXIST' });
      expect((await readFile(p)).toString()).toBe('x');
    });
  });

  describe('UT-W5 deflate の口は溜めを流した後にヘッダを埋め直す', () => {
    for (const mode of ['auto', 'always'] as const) {
      it(`UT-W5 ${mode === 'auto' ? 'a 予約なし' : 'b 予約あり'}(zip64 ${mode})`, async () => {
        const { zip, reader } = await openInput(ut1Entries());
        const big = randomBytes(3 * 1024 * 1024, 55);
        const outPath = join(tmp.path, `w5-${mode}.zip`);
        const writer = await ZipWriter.create(outPath, { zip64: mode });
        const result = await writer.addDeflated(reader.entries[0]!, Readable.from(chunksOf(big, 64 * 1024)));
        await writer.copyEntry(reader.entries[1]!, await reader.openRawStream(1));
        await writer.close();

        const out = await readOut(outPath);
        const [first, second] = out.entries as [OutEntry, OutEntry];
        const crc = crc32(big) >>> 0;
        expect(result).toEqual({ crc32: crc, uncompressedSize: big.length, compressedSize: first.raw.length });
        expect(first.local.crc32).toBe(crc);
        if (mode === 'auto') {
          expect(first.local.extras.some((f) => f.id === 0x0001)).toBe(false);
          expect([first.local.uncompressedSize, first.local.compressedSize]).toEqual([big.length, first.raw.length]);
        } else {
          expect([first.local.uncompressedSize, first.local.compressedSize]).toEqual([0xffffffff, 0xffffffff]);
          const z = Buffer.from(first.local.extras[0]!.hex, 'hex');
          expect(first.local.extras[0]!.id).toBe(0x0001);
          expect([Number(z.readBigUInt64LE(0)), Number(z.readBigUInt64LE(8))]).toEqual([big.length, first.raw.length]);
        }
        // 2 件目は 1 件目のデータの直後から始まり、中央ディレクトリが指す位置にある。
        expect(second.local.offset).toBe(first.local.dataStart + first.raw.length);
        expect(out.bytes.readUInt32LE(second.local.offset)).toBe(0x04034b50);
        expect(first.data.equals(big)).toBe(true);
        expect(second.data.equals(zip.records[1]!.data)).toBe(true);
      });
    }
  });

  it('写すバイト列の長さが圧縮後のサイズと違えば INTERNAL', async () => {
    const { reader } = await openInput(ut1Entries());
    const writer = await ZipWriter.create(join(tmp.path, 'bad.zip'));
    const meta: ZipEntryMeta = reader.entries[0]!;
    await expect(writer.copyEntry(meta, Buffer.from('short'))).rejects.toMatchObject({ code: 'INTERNAL' });
    await writer.abort();
  });

  it('中身のストリームのエラーは deflate の口からそのまま出る', async () => {
    const { reader } = await openInput(ut1Entries());
    const writer = await ZipWriter.create(join(tmp.path, 'err.zip'));
    const failing = new Readable({
      read() {
        this.destroy(new Error('source failed'));
      },
    });
    await expect(writer.addDeflated(reader.entries[0]!, failing)).rejects.toThrow('source failed');
    await writer.abort();
  });
});

function chunksOf(buf: Buffer, size: number): Buffer[] {
  const out: Buffer[] = [];
  for (let i = 0; i < buf.length; i += size) out.push(buf.subarray(i, i + size));
  return out;
}
