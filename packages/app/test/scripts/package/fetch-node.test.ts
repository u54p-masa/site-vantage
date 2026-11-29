// scripts/package/fetch-node.ts(詳細設計 §73.10)。fetch は偽物にし、キャッシュは試験ごとの一時フォルダにする(ネットワークに出ない)。
import { randomBytes } from 'node:crypto';
import { existsSync, readFileSync, statSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { findShasum } from '../../../scripts/package/fetch.ts';
import { BUNDLED_NODE_VERSION, ensureNode, nodeArtifact, readTarGzEntries } from '../../../scripts/package/fetch-node.ts';
import { useTmp } from '../../main/helpers.ts';
import { nodeArchive, sha256 } from './bundle-tools-fixtures.ts';

describe('UT-9479 nodeArtifact は版を固定した nodejs.org の配布物と SHASUMS256.txt を指す', () => {
  it('a win32 は zip(node.exe と LICENSE)、linux は tar.gz(bin/node と LICENSE)', () => {
    expect(BUNDLED_NODE_VERSION).toBe('22.23.4');
    expect(nodeArtifact('win32')).toEqual({
      url: 'https://nodejs.org/dist/v22.23.4/node-v22.23.4-win-x64.zip',
      file: 'node-v22.23.4-win-x64.zip',
      shasumsUrl: 'https://nodejs.org/dist/v22.23.4/SHASUMS256.txt',
      entries: { node: 'node-v22.23.4-win-x64/node.exe', license: 'node-v22.23.4-win-x64/LICENSE' },
    });
    expect(nodeArtifact('linux')).toEqual({
      url: 'https://nodejs.org/dist/v22.23.4/node-v22.23.4-linux-x64.tar.gz',
      file: 'node-v22.23.4-linux-x64.tar.gz',
      shasumsUrl: 'https://nodejs.org/dist/v22.23.4/SHASUMS256.txt',
      entries: { node: 'node-v22.23.4-linux-x64/bin/node', license: 'node-v22.23.4-linux-x64/LICENSE' },
    });
  });
  it('b 版を渡せばその版', () => {
    expect(nodeArtifact('linux', '24.1.0').url).toBe('https://nodejs.org/dist/v24.1.0/node-v24.1.0-linux-x64.tar.gz');
  });
});

describe('UT-9480 findShasum(parseShasums の無ければ null の形)は見本の SHASUMS256.txt から値を引く', () => {
  it('a zip・tar.gz・win-x64/node.exe の値を引き、無い名前は null', () => {
    const h = (c: string): string => c.repeat(64);
    const text = [
      `${h('1')}  node-v22.23.4-win-x64.zip`,
      `${h('2')}  node-v22.23.4-linux-x64.tar.gz`,
      `${h('3')}  node-v22.23.4-linux-x64.tar.xz`,
      `${h('A')}  win-x64/node.exe`,
      `${h('5')}  win-x64/node.lib`,
      '',
    ].join('\n');
    expect(findShasum(text, 'node-v22.23.4-win-x64.zip')).toBe(h('1'));
    expect(findShasum(text, 'node-v22.23.4-linux-x64.tar.gz')).toBe(h('2'));
    expect(findShasum(text, 'win-x64/node.exe')).toBe(h('a'));
    for (const n of ['node-v22.23.4-linux-arm64.tar.gz', 'linux-x64/node', 'win-x64']) expect(findShasum(text, n)).toBeNull();
  });
});

describe('UT-9481 ensureNode は照合した書庫から node と LICENSE だけを出し、合わなければ取り直さずに止める', () => {
  const tmp = useTmp();
  for (const target of ['win32', 'linux'] as const) {
    it(`a ${target}: キャッシュの書庫を照合して出す(取得しない)。linux は実行の印。sha256 は出した node のもの`, async () => {
      const cache = tmp();
      const node = randomBytes(300);
      const { file, shasums } = nodeArchive(target, node);
      writeFileSync(join(cache, nodeArtifact(target).file), file);
      writeFileSync(join(cache, 'SHASUMS256.txt'), shasums);
      const urls: string[] = [];
      const dest = join(tmp(), 'node');
      const got = await ensureNode(target, dest, { cacheDir: cache, fetchFn: async (u) => (urls.push(u), { ok: false, status: 404, body: null }) });
      expect(urls).toEqual([]);
      expect(got.node).toBe(join(dest, target === 'win32' ? 'node.exe' : 'node'));
      expect(readFileSync(got.node).equals(node)).toBe(true);
      expect(readFileSync(got.license, 'utf8')).toBe('LICENSE の本文\n');
      expect(got.sha256).toBe(sha256(node));
      if (target === 'linux') expect(statSync(got.node).mode & 0o111).not.toBe(0);
    });
    it(`b ${target}: キャッシュの書庫が SHASUMS256.txt と合わなければ止め、取り直さず、何も出さない`, async () => {
      const cache = tmp();
      const { file, shasums } = nodeArchive(target, randomBytes(300));
      const broken = Buffer.from(file);
      broken[broken.length - 30] = (broken[broken.length - 30] as number) ^ 0xff;
      writeFileSync(join(cache, nodeArtifact(target).file), broken);
      writeFileSync(join(cache, 'SHASUMS256.txt'), shasums);
      const urls: string[] = [];
      const dest = join(tmp(), 'node');
      await expect(ensureNode(target, dest, { cacheDir: cache, fetchFn: async (u) => (urls.push(u), { ok: false, status: 404, body: null }) })).rejects.toThrow('合いません');
      expect(urls).toEqual([]);
      expect(existsSync(dest)).toBe(false);
    });
  }
  it('c 書庫がキャッシュに無ければ SHASUMS256.txt と書庫を nodejs.org から取る', async () => {
    const cache = tmp();
    const { file, shasums } = nodeArchive('linux', randomBytes(64));
    const urls: string[] = [];
    const body = (b: Uint8Array) => new Blob([new Uint8Array(b)]).stream();
    const fetchFn = async (u: string) => {
      urls.push(u);
      return { ok: true, status: 200, body: body(u.endsWith('SHASUMS256.txt') ? Buffer.from(shasums) : file) };
    };
    await ensureNode('linux', join(tmp(), 'node'), { cacheDir: cache, fetchFn });
    expect(urls).toEqual([nodeArtifact('linux').shasumsUrl, nodeArtifact('linux').url]);
  });
  it('d win32: node.exe が SHASUMS256.txt の win-x64/node.exe と合わなければ止める', async () => {
    const cache = tmp();
    const { file, shasums } = nodeArchive('win32', randomBytes(64), { nodeExeSha: 'f'.repeat(64) });
    writeFileSync(join(cache, nodeArtifact('win32').file), file);
    writeFileSync(join(cache, 'SHASUMS256.txt'), shasums);
    await expect(ensureNode('win32', join(tmp(), 'node'), { cacheDir: cache })).rejects.toThrow('win-x64/node.exe');
  });
  it('e readTarGzEntries は GNU の長い名前と pax の path を読み、足りなければ止める', () => {
    const dir = tmp();
    const { file } = nodeArchive('linux', Buffer.from('n'), { longNames: true });
    const path = join(dir, 'a.tar.gz');
    writeFileSync(path, file);
    const long = `node-v22.23.4-linux-x64/${'d'.repeat(120)}/pax.txt`;
    const got = readTarGzEntries(path, ['node-v22.23.4-linux-x64/bin/node', `node-v22.23.4-linux-x64/${'g'.repeat(110)}.txt`, long]);
    expect(got.get('node-v22.23.4-linux-x64/bin/node')?.toString()).toBe('n');
    expect(got.get(long)?.toString()).toBe('pax');
    expect(() => readTarGzEntries(path, ['nothing'])).toThrow('nothing');
  });
});
