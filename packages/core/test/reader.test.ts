// ZipReader(詳細設計 §2.1・§4.1)。入力は makeZip(本体の ZipWriter を使わない)で試験ごとの一時フォルダに作る。
import { createHash } from 'node:crypto';
import { readFile, stat, truncate } from 'node:fs/promises';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { BundleEditorError } from '../src/errors.ts';
import { ZipReader } from '../src/zip/reader.ts';
import { makeTempDir, makeZip, randomBytes, type SynthZip, type SynthZipEntry, type TempDir } from './synth/index.ts';

/** UT-1 の 4 エントリ。big なら a を 3 MiB の乱数にする。 */
function ut1Entries(big = false): SynthZipEntry[] {
  return [
    {
      name: 'a.txt',
      data: big ? randomBytes(3 * 1024 * 1024, 1) : 'hello hello hello hello',
      comment: 'ca',
      extraFields: [{ id: 0x5455, data: Buffer.from([1, 0x10, 0x20, 0x30, 0x40]) }],
      versionMadeBy: 0x0317,
      versionNeeded: 20,
      extraFlags: 0x0002,
      dosTime: 0x1111,
      dosDate: 0x2222,
      internalAttributes: 1,
      externalAttributes: 0x81a40000,
    },
    { name: 'b.bin', data: randomBytes(1000, 2), method: 0, versionNeeded: 10 },
    { name: 'dir/c.json', data: '{"k":1}', dataDescriptor: true },
    { name: '空.txt', data: '' },
  ];
}

const sha256 = (b: Buffer): string => createHash('sha256').update(b).digest('hex');

async function expectCorrupt(p: Promise<unknown>, entry?: string): Promise<BundleEditorError> {
  const err = await p.then(
    () => {
      throw new Error('例外が出なかった');
    },
    (e: unknown) => e,
  );
  expect(err).toBeInstanceOf(BundleEditorError);
  const be = err as BundleEditorError;
  expect(be.code).toBe('ZIP_CORRUPT');
  if (entry !== undefined) expect(be.params.entry).toBe(entry);
  return be;
}

let tmp: TempDir;
const readers: ZipReader[] = [];
beforeEach(async () => {
  tmp = await makeTempDir();
});
afterEach(async () => {
  for (const r of readers.splice(0)) await r.close();
  await tmp.dispose();
});

async function openZip(zip: SynthZip, name = 'in.zip'): Promise<{ reader: ZipReader; path: string }> {
  const path = await tmp.write(name, zip.bytes);
  const reader = await ZipReader.open(path);
  readers.push(reader);
  return { reader, path };
}

describe('ZipReader', () => {
  it('UT-1 中央ディレクトリ上の番号の順にエントリを並べ、写すメタデータをすべて持つ', async () => {
    const zip = makeZip(ut1Entries(), { comment: 'zc' });
    const { reader, path } = await openZip(zip);
    expect(reader.path).toBe(path);
    expect(reader.fileSize).toBe(zip.bytes.length);
    expect(reader.entries).toHaveLength(4);
    reader.entries.forEach((e, i) => {
      const r = zip.records[i]!;
      expect(e.index).toBe(i);
      expect(e.nameBytes.equals(r.nameBytes)).toBe(true);
      expect(e.name).toBe(r.name);
      expect(e.commentBytes.equals(r.commentBytes)).toBe(true);
      expect({
        versionMadeBy: e.versionMadeBy,
        versionNeeded: e.versionNeeded,
        flags: e.flags,
        method: e.method,
        dosTime: e.dosTime,
        dosDate: e.dosDate,
        crc32: e.crc32,
        compressedSize: e.compressedSize,
        uncompressedSize: e.uncompressedSize,
        internalAttributes: e.internalAttributes,
        externalAttributes: e.externalAttributes,
        localHeaderOffset: e.localHeaderOffset,
      }).toEqual({
        versionMadeBy: r.versionMadeBy,
        versionNeeded: r.versionNeeded,
        flags: r.flags,
        method: r.method,
        dosTime: r.dosTime,
        dosDate: r.dosDate,
        crc32: r.crc32,
        compressedSize: r.compressedSize,
        uncompressedSize: r.uncompressedSize,
        internalAttributes: r.internalAttributes,
        externalAttributes: r.externalAttributes,
        localHeaderOffset: r.localHeaderOffset,
      });
      expect(e.extraFields.map((f) => [f.id, f.data.toString('hex')])).toEqual(
        r.extraFields.map((f) => [f.id, f.data.toString('hex')]),
      );
    });
    expect(reader.entries.map((e) => e.name)).toEqual(['a.txt', 'b.bin', 'dir/c.json', '空.txt']);
    expect(reader.entries[2]!.flags & 0x0008).toBe(0x0008);
    expect(reader.comment.equals(Buffer.from('zc'))).toBe(true);
    // 番号でもエントリでも同じものを得る。範囲外は INTERNAL。
    expect(reader.entry(1)).toBe(reader.entries[1]);
    expect(reader.entry(reader.entries[3]!)).toBe(reader.entries[3]);
    expect(() => reader.entry(4)).toThrow(expect.objectContaining({ code: 'INTERNAL' }));
  });

  it('UT-2 名前はビット 11 があれば UTF-8、無ければ latin1 で復号し、元のバイト列も持つ', async () => {
    const latin = Buffer.from([0x63, 0x61, 0x66, 0xe9, 0x2e, 0x74, 0x78, 0x74]);
    const zip = makeZip([
      { name: '点群/雲.ply', data: 'a', utf8: true },
      { name: latin, data: 'b', utf8: false },
      { name: 'pano/00001.nvr', data: 'c', utf8: false },
    ]);
    const { reader } = await openZip(zip);
    expect(reader.entries.map((e) => e.name)).toEqual(['点群/雲.ply', 'café.txt', 'pano/00001.nvr']);
    expect(reader.entries[0]!.flags & 0x0800).toBe(0x0800);
    reader.entries.forEach((e, i) => expect(e.nameBytes.equals(zip.records[i]!.nameBytes)).toBe(true));
  });

  for (const big of [false, true]) {
    it(`UT-3 3 つの口が元の中身を返す(a が ${big ? '3 MiB の乱数' : '短い文字列'})`, async () => {
      const zip = makeZip(ut1Entries(big), { comment: 'zc' });
      const { reader } = await openZip(zip);
      for (const [i, r] of zip.records.entries()) {
        const stream = await reader.openReadStream(i);
        const chunks: Buffer[] = [];
        for await (const c of stream) chunks.push(c as Buffer);
        expect(Buffer.concat(chunks).equals(r.data), `stream ${r.name}`).toBe(true);

        expect((await reader.readBuffer(reader.entries[i]!)).equals(r.data), `buffer ${r.name}`).toBe(true);

        const dest = join(tmp.path, `out-${i}`);
        const result = await reader.extractToFile(i, dest);
        expect(result).toEqual({ path: dest, size: r.data.length, crc32: r.actualCrc32 });
        expect((await stat(dest)).size).toBe(r.data.length);
        expect(sha256(await readFile(dest))).toBe(sha256(r.data));
      }
    });
  }

  it('UT-4 解凍した中身の CRC-32 が中央ディレクトリの値と違えば ZIP_CORRUPT', async () => {
    const zip = makeZip([
      { name: 'ok1.txt', data: 'first' },
      { name: 'x.bin', data: randomBytes(5000, 3), crc32Delta: 1 },
      { name: 'ok2.bin', data: 'stored', method: 0 },
    ]);
    const { reader } = await openZip(zip);

    // a. 解凍して読む口(ストリームのエラー)
    const stream = await reader.openReadStream(1);
    const consume = (async () => {
      for await (const _ of stream) {
        // 読み捨てる
      }
    })();
    const ea = await expectCorrupt(consume, 'x.bin');
    expect(ea.params.path).toBe(reader.path);
    // b. Buffer で読む口
    await expectCorrupt(reader.readBuffer(1), 'x.bin');
    // c. ファイルへ解凍する口(書きかけは残さない)
    const dest = join(tmp.path, 'x.out');
    await expectCorrupt(reader.extractToFile(1, dest), 'x.bin');
    await expect(stat(dest)).rejects.toThrow();

    // 他のエントリは読める。
    expect((await reader.readBuffer(0)).toString()).toBe('first');
    expect((await reader.readBuffer(2)).toString()).toBe('stored');
  });

  it('UT-4 格納のエントリの CRC-32 の不一致も ZIP_CORRUPT', async () => {
    const zip = makeZip([{ name: 's.bin', data: 'stored data', method: 0, crc32Delta: 5 }]);
    const { reader } = await openZip(zip);
    await expectCorrupt(reader.readBuffer(0), 's.bin');
  });

  it('UT-4 解凍の失敗(壊れた deflate)も ZIP_CORRUPT で、元の例外を cause に残す', async () => {
    const zip = makeZip([{ name: 'd.bin', data: randomBytes(4000, 9) }]);
    const bytes = Buffer.from(zip.bytes);
    const r = zip.records[0]!;
    // deflate のブロックの種別を予約値(11)にして解凍を失敗させる。
    bytes[r.dataOffset] = 0x07;
    const path = await tmp.write('bad.zip', bytes);
    const reader = await ZipReader.open(path);
    readers.push(reader);
    const err = await expectCorrupt(reader.readBuffer(0), 'd.bin');
    expect(err.cause).toBeInstanceOf(Error);
  });

  describe('UT-5 中央ディレクトリが読めない zip は開く時に ZIP_CORRUPT', () => {
    const variants: [string, () => Buffer][] = [
      ['a 中央ディレクトリの印の破損', () => makeZip([{ name: 'a.txt', data: 'x' }], { corruptCentralDirectory: true }).bytes],
      ['b 終端レコードの無い 100 バイトの乱数', () => randomBytes(100, 5)],
      ['c 0 バイト', () => Buffer.alloc(0)],
    ];
    for (const [label, make] of variants) {
      it(`UT-5 ${label}`, async () => {
        const path = await tmp.write('broken.zip', make());
        const err = await expectCorrupt(ZipReader.open(path), '');
        expect(err.params.path).toBe(path);
        expect(err.cause).toBeInstanceOf(Error);
        expect(err.cause).not.toBeInstanceOf(BundleEditorError);
      });
    }

    it('UT-5 開いた記述子が閉じられている(/proc/self/fd に残らない)', async () => {
      const path = await tmp.write('broken.zip', makeZip([{ name: 'a.txt', data: 'x' }], { corruptCentralDirectory: true }).bytes);
      const before = await openFdsTo(path);
      await expectCorrupt(ZipReader.open(path));
      expect(await openFdsTo(path)).toBe(before);
      expect(before).toBe(0);
    });

    it('UT-5 無いファイルは INPUT_NOT_FOUND', async () => {
      await expect(ZipReader.open(join(tmp.path, 'none.zip'))).rejects.toMatchObject({ code: 'INPUT_NOT_FOUND' });
    });
  });

  it('UT-6 a 圧縮済みのまま読む口は圧縮後のバイト列を返し、元の zip は変わらない', async () => {
    const zip = makeZip(ut1Entries(), { comment: 'zc' });
    const { reader, path } = await openZip(zip);
    const before = sha256(await readFile(path));
    for (const [i, r] of zip.records.entries()) {
      const raw = await reader.readRawBuffer(i);
      expect(raw.equals(r.compressed), r.name).toBe(true);
      const stream = await reader.openRawStream(reader.entries[i]!);
      const chunks: Buffer[] = [];
      for await (const c of stream) chunks.push(c as Buffer);
      expect(Buffer.concat(chunks).equals(r.compressed)).toBe(true);
    }
    // 0 バイトのエントリは makeZip の圧縮後の長さどおり(deflate の空ブロック)。
    expect((await reader.readRawBuffer(3)).length).toBe(zip.records[3]!.compressed.length);
    expect(sha256(await readFile(path))).toBe(before);
  });

  it('UT-6 b 圧縮後のサイズが実際より 16 大きく、ファイルがデータの直後で切れていれば ZIP_CORRUPT', async () => {
    const zip = makeZip([
      { name: 'first.txt', data: 'first' },
      { name: 'last.bin', data: randomBytes(2000, 7), compressedSizeDelta: 16 },
    ]);
    const { reader, path } = await openZip(zip);
    const last = zip.records[1]!;
    // 中央ディレクトリを読んだ後で、ファイルを最後のエントリのデータの直後で切る。
    await truncate(path, last.dataOffset + last.compressed.length);
    const before = sha256(await readFile(path));
    await expectCorrupt(reader.readRawBuffer(1), 'last.bin');
    expect(sha256(await readFile(path))).toBe(before);
  });

  it('UT-6 開いた時のファイルの範囲を越える圧縮後のサイズは開く口で ZIP_CORRUPT', async () => {
    // 中央ディレクトリの位置まで含めても足りない大きさにずらす。
    const zip = makeZip([{ name: 'over.bin', data: 'abc', compressedSizeDelta: 10_000 }]);
    const { reader } = await openZip(zip);
    await expectCorrupt(reader.openRawStream(0), 'over.bin');
    await expectCorrupt(reader.openReadStream(0), 'over.bin');
  });

  it('閉じる口は 2 度呼んでもよく、閉じた後の読みは INTERNAL、読みかけのストリームは壊す', async () => {
    const zip = makeZip([{ name: 'big.bin', data: randomBytes(2 * 1024 * 1024, 11) }]);
    const { reader, path } = await openZip(zip);
    const stream = await reader.openReadStream(0);
    await reader.close();
    await reader.close();
    expect(stream.destroyed).toBe(true);
    await expect(reader.readBuffer(0)).rejects.toMatchObject({ code: 'INTERNAL' });
    expect(await openFdsTo(path)).toBe(0);
  });
});

/** このプロセスが path を開いている記述子の数(Linux の /proc を見る)。 */
async function openFdsTo(path: string): Promise<number> {
  const { readdir, readlink } = await import('node:fs/promises');
  let n = 0;
  for (const fd of await readdir('/proc/self/fd')) {
    try {
      if ((await readlink(`/proc/self/fd/${fd}`)) === path) n++;
    } catch {
      // 読む間に閉じた記述子は数えない。
    }
  }
  return n;
}
