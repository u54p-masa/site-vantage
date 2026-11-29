// 書き出しの道具(resources/bundle-tools)の試験の合成(詳細設計 §73.10)。Node の書庫(zip・tar.gz)と、そろった置き場の木を一時フォルダに作る。
import { createHash, randomBytes } from 'node:crypto';
import { chmodSync, copyFileSync, mkdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { gzipSync } from 'node:zlib';
import { nodeArtifact, type ToolsTarget } from '../../../scripts/package/fetch-node.ts';
import { expectedToolPackages } from '../../../scripts/package/bundle-tools.ts';
import { pe, put, storedZip } from './fixtures.ts';

export const sha256 = (b: Uint8Array): string => createHash('sha256').update(b).digest('hex');

/** 直下の package-lock.json(本物)。 */
export const REPO_LOCK = fileURLToPath(new URL('../../../../../package-lock.json', import.meta.url));

/** x86-64 の ELF64 の見出しと埋め草。 */
export function elf(fill: Uint8Array = randomBytes(64)): Buffer {
  const b = Buffer.alloc(128);
  b.write('\x7fELF', 0, 'latin1');
  b[4] = 2;
  b[5] = 1;
  b.writeUInt16LE(0x3e, 0x12);
  return Buffer.concat([b, fill]);
}

/** ustar の見出し 1 つ。 */
function tarHeader(name: string, size: number, type: string): Buffer {
  const h = Buffer.alloc(512);
  h.write(name.slice(0, 100), 0, 'utf8');
  h.write('0000755\0', 100, 'latin1');
  h.write('0000000\0', 108, 'latin1');
  h.write('0000000\0', 116, 'latin1');
  h.write(`${size.toString(8).padStart(11, '0')}\0`, 124, 'latin1');
  h.write('00000000000\0', 136, 'latin1');
  h.write('        ', 148, 'latin1');
  h.write(type, 156, 'latin1');
  h.write('ustar\0', 257, 'latin1');
  h.write('00', 263, 'latin1');
  let sum = 0;
  for (const b of h) sum += b;
  h.write(`${sum.toString(8).padStart(6, '0')}\0 `, 148, 'latin1');
  return h;
}

const pad = (data: Buffer): Buffer => Buffer.concat([data, Buffer.alloc((512 - (data.length % 512)) % 512)]);

/** tar の中身(普通のファイルと、名前が 100 字を超えるものは GNU の L か pax の x の見出しを前に置く)。 */
export function tarOf(entries: readonly { readonly name: string; readonly data: Buffer; readonly long?: 'gnu' | 'pax' }[]): Buffer {
  const parts: Buffer[] = [];
  for (const e of entries) {
    if (e.long === 'gnu') {
      const body = Buffer.from(`${e.name}\0`, 'utf8');
      parts.push(tarHeader('././@LongLink', body.length, 'L'), pad(body));
    } else if (e.long === 'pax') {
      const rec = (len: number): string => `${len} path=${e.name}\n`;
      let len = rec(0).length;
      while (rec(len).length !== len) len = rec(len).length;
      const body = Buffer.from(rec(len), 'utf8');
      parts.push(tarHeader('PaxHeader', body.length, 'x'), pad(body));
    }
    parts.push(tarHeader(e.name, e.data.length, '0'), pad(e.data));
  }
  parts.push(Buffer.alloc(1024));
  return Buffer.concat(parts);
}

/** Node の書庫と、それを載せた SHASUMS256.txt。nodeExeSha は win-x64/node.exe の行の値(既定は node の値)。 */
export function nodeArchive(target: ToolsTarget, node: Buffer, opts: { readonly nodeExeSha?: string; readonly longNames?: boolean } = {}): { readonly file: Buffer; readonly shasums: string } {
  const a = nodeArtifact(target);
  const license = Buffer.from('LICENSE の本文\n');
  const stem = a.file.replace(/\.(zip|tar\.gz)$/, '');
  let file: Buffer;
  if (target === 'win32') file = storedZip({ [`${stem}/README.md`]: Buffer.from('r'), [a.entries.node]: node, [a.entries.license]: license });
  else {
    const extra = opts.longNames
      ? [
          { name: `${stem}/${'g'.repeat(110)}.txt`, data: Buffer.from('gnu'), long: 'gnu' as const },
          { name: `${stem}/${'d'.repeat(120)}/pax.txt`, data: Buffer.from('pax'), long: 'pax' as const },
        ]
      : [];
    file = gzipSync(tarOf([{ name: `${stem}/README.md`, data: Buffer.from('r') }, ...extra, { name: a.entries.node, data: node }, { name: a.entries.license, data: license }]));
  }
  const lines = [`${'0'.repeat(64)}  node-v22.23.4-darwin-x64.tar.gz`, `${sha256(file)}  ${a.file}`];
  if (target === 'win32') lines.push(`${opts.nodeExeSha ?? sha256(node)}  win-x64/node.exe`);
  return { file, shasums: `${lines.join('\n')}\n` };
}

/** そろった resources/bundle-tools と、照合に使う Node のキャッシュと、直下の package-lock.json を持つリポジトリの根。 */
export function toolsWorld(tmp: () => string, target: ToolsTarget) {
  const repoRoot = tmp();
  copyFileSync(REPO_LOCK, join(repoRoot, 'package-lock.json'));
  const resourcesDir = join(tmp(), 'resources');
  const tools = join(resourcesDir, 'bundle-tools');
  const nodeCacheDir = tmp();
  const node = target === 'win32' ? pe(0x8664, randomBytes(64)) : elf();
  const { file, shasums } = nodeArchive(target, node);
  put(join(nodeCacheDir, nodeArtifact(target).file), file);
  put(join(nodeCacheDir, 'SHASUMS256.txt'), shasums);
  const nodePath = join(tools, 'node', target === 'win32' ? 'node.exe' : 'node');
  put(nodePath, node);
  if (target === 'linux') chmodSync(nodePath, 0o755);
  put(join(tools, 'node', 'LICENSE'), 'LICENSE の本文\n');
  put(join(tools, 'cli', 'package.json'), '{"name":"@bundle-editor/cli"}');
  put(join(tools, 'cli', 'dist', 'main.js'), '// cli\n');
  const expected = expectedToolPackages(JSON.parse(readFileSync(REPO_LOCK, 'utf8')) as unknown, target);
  for (const p of expected) put(join(tools, 'node_modules', p, 'package.json'), `{"name":"${p}"}`);
  mkdirSync(join(tools, 'node_modules', '.bin'), { recursive: true });
  return { repoRoot, resourcesDir, tools, nodeCacheDir, nodePath, expected, input: { target, resourcesDir, repoRoot, nodeCacheDir } };
}
