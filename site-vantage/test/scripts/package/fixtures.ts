// 配布物の試験の共通の値と合成()。
import { mkdirSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { crc32 } from 'node:zlib';
import { manifestJson } from '../../main/ai/install-fixtures.ts';

/** の a の値(出自の記録)。 */
export const V = {
  name: 'site-vantage',
  version: '0.4.0',
  commit: '0123456789abcdef0123456789abcdef01234567',
  dirty: false,
  builtAt: '2026-10-31T03:04:05.000Z',
  electron: '44.7.2',
  node: 'electron',
  target: 'win32-x64',
} as const;

/** 合成の PE: 先頭 MZ・0x3C に e_lfanew 0x80・0x80 に PE\0\0・続く 2 バイトに machine(LE)、その後に埋め草。 */
export function pe(machine: number, fill: Uint8Array = new Uint8Array(64)): Buffer {
  const head = Buffer.alloc(0x86);
  head.write('MZ', 0, 'latin1');
  head.writeInt32LE(0x80, 0x3c);
  head.write('PE\0\0', 0x80, 'latin1');
  head.writeUInt16LE(machine, 0x84);
  return Buffer.concat([head, fill]);
}

/** 親フォルダを作って書く。 */
export function put(path: string, data: string | Uint8Array): void {
  mkdirSync(dirname(path), { recursive: true });
  writeFileSync(path, data);
}

/** 無圧縮(stored)の zip を作る(試験で Electron の zip を合成するため。yauzl が読める最小の形)。 */
export function storedZip(entries: Readonly<Record<string, Uint8Array>>): Buffer {
  const locals: Buffer[] = [];
  const centrals: Buffer[] = [];
  let offset = 0;
  for (const [name, data] of Object.entries(entries)) {
    const nameBuf = Buffer.from(name, 'utf8');
    const crc = crc32(data);
    const local = Buffer.alloc(30);
    local.writeUInt32LE(0x04034b50, 0);
    local.writeUInt16LE(20, 4);
    local.writeUInt16LE(0x0800, 6);
    local.writeUInt32LE(crc, 14);
    local.writeUInt32LE(data.length, 18);
    local.writeUInt32LE(data.length, 22);
    local.writeUInt16LE(nameBuf.length, 26);
    const central = Buffer.alloc(46);
    central.writeUInt32LE(0x02014b50, 0);
    central.writeUInt16LE(20, 4);
    central.writeUInt16LE(20, 6);
    central.writeUInt16LE(0x0800, 8);
    central.writeUInt32LE(crc, 16);
    central.writeUInt32LE(data.length, 20);
    central.writeUInt32LE(data.length, 24);
    central.writeUInt16LE(nameBuf.length, 28);
    central.writeUInt32LE(offset, 42);
    locals.push(local, nameBuf, Buffer.from(data));
    centrals.push(central, nameBuf);
    offset += 30 + nameBuf.length + data.length;
  }
  const centralBuf = Buffer.concat(centrals);
  const end = Buffer.alloc(22);
  end.writeUInt32LE(0x06054b50, 0);
  const count = Object.keys(entries).length;
  end.writeUInt16LE(count, 8);
  end.writeUInt16LE(count, 10);
  end.writeUInt32LE(centralBuf.length, 12);
  end.writeUInt32LE(offset, 16);
  return Buffer.concat([...locals, centralBuf, end]);
}

/** 推論の部品の元(manifest-base.json は fixture の manifest から files と version を外したもの)。 */
export function inferenceSource(source: string, version = '0.4.0'): string {
  const { files: _f, version: _v, ...base } = manifestJson();
  put(join(source, 'pyproject.toml'), `[project]\nname = "sv-inference"\nversion = "${version}"\n\n[tool.x]\nversion = "9.9.9"\n`);
  put(join(source, 'manifest-base.json'), JSON.stringify(base));
  put(join(source, 'SETUP.md'), '# ガイド\n');
  put(join(source, 'src/sv_inference/__main__.py'), 'print(1)\n');
  // GPU の形の配布物にも CPU のみの形の lock を入れる(§17.7.12)。
  for (const lock of ['requirements-cpu-win.lock', 'requirements-cpu-linux.lock']) put(join(source, lock), 'x==1\n');
  // 面張りの見本の基準(§17.7.12)。
  put(join(source, 'samples/mesh/reference.json'), '{"faces":1}\n');
  put(join(source, 'install/install.sh'), '#!/bin/bash\n');
  put(join(source, 'install/tests/install-sh.test.sh'), '#!/bin/bash\n');
  put(join(source, 'tests/test_x.py'), 'def test(): pass\n');
  return source;
}
