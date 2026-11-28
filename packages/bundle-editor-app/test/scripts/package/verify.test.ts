// scripts/package/verify.ts(詳細設計 §4.30・§5.28 の 6。test-unit/app-package.yml の UT-683〜UT-688・UT-W211・UT-W212・UT-W218・UT-W219)。
// 外の世界(7za)は引数で受けるので偽物にし、確かめる木は試験ごとの一時フォルダに合成する(Windows にも触れない)。
import { createHash, randomBytes } from 'node:crypto';
import { existsSync, mkdtempSync, readdirSync, readFileSync, rmSync, statSync, symlinkSync, unlinkSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, relative, sep } from 'node:path';
import { crc32 } from 'node:zlib';
import { afterEach, describe, expect, it } from 'vitest';
import { PackageError } from '../../../scripts/package/fetch.ts';
import type { RunLike } from '../../../scripts/package/stage.ts';
import {
  SEVEN_Z_SIGNATURE,
  expectedPackages,
  findEmbedded,
  listArchive,
  nativeKind,
  readPeMachine,
  verifyArtifact,
  verifyUnpacked,
  type VerifyItem,
} from '../../../scripts/package/verify.ts';
import { V, pe, put, storedZip } from './fixtures.ts';

const dirs: string[] = [];
afterEach(() => {
  for (const d of dirs.splice(0)) rmSync(d, { recursive: true, force: true });
});
const tmp = (): string => {
  const d = mkdtempSync(join(tmpdir(), 'be-verify-'));
  dirs.push(d);
  return d;
};

describe('UT-683 readPeMachine は PE の machine を x64・x86・arm64・other に分け、PE でなければ null。nativeKind は ELF と Mach-O(32/64 の両エンディアンと fat)を見分ける', () => {
  it('UT-683 a〜c', () => {
    expect([0x8664, 0x14c, 0xaa64, 0x1c0].map((m) => readPeMachine(pe(m)))).toEqual(['x64', 'x86', 'arm64', 'other']);
    const zm = pe(0x8664);
    zm.write('ZM', 0, 'latin1');
    const pe01 = pe(0x8664);
    pe01[0x83] = 1;
    const short40 = pe(0x8664).subarray(0, 0x40);
    const two = Buffer.from('MZ', 'latin1');
    expect([zm, pe01, short40, two].map((b) => readPeMachine(b))).toEqual([null, null, null, null]);
    const heads = {
      elf: Buffer.from([0x7f, 0x45, 0x4c, 0x46]),
      m1: Buffer.from([0xfe, 0xed, 0xfa, 0xce]),
      m2: Buffer.from([0xce, 0xfa, 0xed, 0xfe]),
      m3: Buffer.from([0xfe, 0xed, 0xfa, 0xcf]),
      m4: Buffer.from([0xcf, 0xfa, 0xed, 0xfe]),
      m5: Buffer.from([0xca, 0xfe, 0xba, 0xbe]),
      pe: pe(0x8664),
      shebang: Buffer.from('#!/b', 'latin1'),
      two: Buffer.from([0x7f, 0x45]),
    };
    const kinds = Object.fromEntries(Object.entries(heads).map(([k, b]) => [k, nativeKind(b)]));
    expect(new Set(Object.keys(kinds).filter((k) => kinds[k] === 'elf'))).toEqual(new Set(['elf']));
    expect(new Set(Object.keys(kinds).filter((k) => kinds[k] === 'macho'))).toEqual(new Set(['m1', 'm2', 'm3', 'm4', 'm5']));
  });
});

describe('UT-W211 readPeMachine は e_lfanew が範囲外・PE の見出しの途中で切れたものを null にし、nativeKind は 4 バイトに満たないものを判定しない', () => {
  it('UT-W211 a〜e', () => {
    const a = pe(0x8664);
    a.writeInt32LE(a.length, 0x3c);
    const b = pe(0x8664);
    b.writeUInt32LE(0xffffffff, 0x3c);
    const c = pe(0x8664).subarray(0, 0x84);
    const d = pe(0x8664).subarray(0, 0x85);
    expect([a, b, c, d].map((x) => readPeMachine(x))).toEqual([null, null, null, null]);
    expect(nativeKind(Buffer.from([0x7f, 0x45, 0x4c]))).toBeNull();
    expect(nativeKind(Buffer.from([0xca, 0xfe, 0xba]))).toBeNull();
  });
});

/** UT-684 の合成ロック L。 */
const L = {
  packages: {
    'packages/cli': { dependencies: { '@bundle-editor/core': '0.1.0', a: '1', d: '1' }, devDependencies: { t: '1' } },
    'packages/core': { dependencies: { b: '1', e: '1', sharp: '1' } },
    'packages/bundle-editor-app': { dependencies: { ng: '1' } },
    'node_modules/@bundle-editor/core': { resolved: 'packages/core', link: true },
    'node_modules/@bundle-editor/cli': { resolved: 'packages/cli', link: true },
    'node_modules/a': { dependencies: { c: '2' } },
    'node_modules/a/node_modules/c': {},
    'node_modules/b': { dependencies: { c: '1' } },
    'node_modules/c': {},
    'packages/cli/node_modules/d': {},
    'packages/core/node_modules/e': {},
    'node_modules/sharp': { optionalDependencies: { '@img/sharp-win32-x64': '1', '@img/sharp-linux-x64': '1', '@img/sharp-win32-arm64': '1' } },
    'node_modules/@img/sharp-win32-x64': { os: ['win32'], cpu: ['x64'] },
    'node_modules/@img/sharp-linux-x64': { os: ['linux'], cpu: ['x64'] },
    'node_modules/@img/sharp-win32-arm64': { os: ['win32'], cpu: ['arm64'] },
    'node_modules/t': { dev: true },
    'node_modules/ng': {},
  },
};
const L_SET = [
  'node_modules/@bundle-editor/core',
  'node_modules/a',
  'node_modules/a/node_modules/c',
  'node_modules/b',
  'node_modules/c',
  'node_modules/sharp',
  'node_modules/@img/sharp-win32-x64',
  'cli/node_modules/d',
  'node_modules/@bundle-editor/core/node_modules/e',
];

describe('UT-684 expectedPackages はロックから CLI の本番の依存を辿り、dev と win32・x64 に合わない項目を除き、入れ子・workspace のリンクの先も辿って置き場のパスへ写した集合を返す', () => {
  it('UT-684', () => {
    expect(expectedPackages(L)).toEqual(new Set(L_SET));
  });
});

describe('UT-W212 expectedPackages の残りの枝: 循環する依存で止まる・ロックに無い optional は飛ばす・os だけ・cpu だけの項目・ロックに無い必須の依存は止める', () => {
  it('UT-W212 a〜d', () => {
    const cli = (deps: Record<string, Record<string, string>>) => ({ 'packages/cli': deps });
    const a = { packages: { ...cli({ dependencies: { p: '1' } }), 'node_modules/p': { dependencies: { q: '1' } }, 'node_modules/q': { dependencies: { p: '1' } } } };
    expect(expectedPackages(a)).toEqual(new Set(['node_modules/p', 'node_modules/q']));
    const b = { packages: { ...cli({ optionalDependencies: { r: '1' } }) } };
    expect(expectedPackages(b)).toEqual(new Set());
    const c = {
      packages: {
        ...cli({ dependencies: { s1: '1', s2: '1', s3: '1', s4: '1' } }),
        'node_modules/s1': { os: ['win32'] },
        'node_modules/s2': { os: ['darwin'] },
        'node_modules/s3': { cpu: ['x64'] },
        'node_modules/s4': { cpu: ['arm64'] },
      },
    };
    expect(expectedPackages(c)).toEqual(new Set(['node_modules/s1', 'node_modules/s3']));
    const d = { packages: { ...cli({ dependencies: { u: '1' } }) } };
    expect(() => expectedPackages(d)).toThrow(/u/);
  });
});

describe('UT-685 findEmbedded は書庫の写しのバイト列が exe の先頭・途中・末尾に在ればその位置を返し、1 バイト違い・途中で切れたもの・signature だけの一致では null', () => {
  it('UT-685 a〜f', () => {
    const A = Buffer.concat([SEVEN_Z_SIGNATURE, randomBytes(4096)]);
    const r = (n: number): Buffer => randomBytes(n);
    const broken = Buffer.from(A);
    broken[2000] = (broken[2000] as number) ^ 0xff;
    expect(findEmbedded(Buffer.concat([A, r(1000)]), A)).toBe(0);
    expect(findEmbedded(Buffer.concat([r(1000), A, r(1000)]), A)).toBe(1000);
    expect(findEmbedded(Buffer.concat([r(1000), A]), A)).toBe(1000);
    expect(findEmbedded(Buffer.concat([r(1000), broken, r(1000)]), A)).toBeNull();
    expect(findEmbedded(Buffer.concat([r(1000), A.subarray(0, 4000)]), A)).toBeNull();
    expect(findEmbedded(Buffer.concat([r(100), SEVEN_Z_SIGNATURE, r(300), A, r(10)]), A)).toBe(406);
  });
});

describe('UT-686 listArchive は 7za l -slt の出力から書庫のファイルのパス・大きさ・CRC32 を読み、書庫そのものの欄とフォルダ(Attributes の先頭が D)の塊を除き、7za t も流す', () => {
  it('UT-686', async () => {
    const out = [
      '',
      '7-Zip (a) 16.02',
      '',
      'Listing archive: /w/check/x.7z',
      '',
      '--',
      'Path = x.7z',
      'Type = 7z',
      'Physical Size = 900',
      '',
      '----------',
      // 7z の書庫は Folder の欄を持たない。フォルダは Attributes の先頭の D で見分ける。
      'Path = bundle-editor.exe',
      'Size = 1000',
      'Attributes = A',
      'CRC = 0A1B2C3D',
      '',
      'Path = resources/app',
      'Size = 0',
      'Attributes = D',
      '',
      'Path = resources/app/package.json',
      'Size = 120',
      'Attributes = A',
      'CRC = FFFFFFFF',
      '',
    ].join('\n');
    const calls: { command: string; args: readonly string[] }[] = [];
    const run: RunLike = async (command, args) => (calls.push({ command, args }), args[0] === 'l' ? { status: 0, stdout: out } : { status: 0, stdout: '' });
    expect(await listArchive('/w/check/x.7z', '/bin/7za', run, '/w')).toEqual([
      { path: 'bundle-editor.exe', size: 1000, crc: 0x0a1b2c3d },
      { path: 'resources/app/package.json', size: 120, crc: 0xffffffff },
    ]);
    expect(calls).toContainEqual({ command: '/bin/7za', args: ['l', '-slt', '/w/check/x.7z'] });
    expect(calls).toContainEqual({ command: '/bin/7za', args: ['t', '/w/check/x.7z'] });
    // 実物の 7z の書庫の出力は Folder の欄を持たず、フォルダは Attributes の先頭の D で分かる(組み立ての実物で確かめた形)。
    const real = ['Path = x.7z', 'Type = 7z', '', '----------', 'Path = locales', 'Size = 0', 'Attributes = D_ drwxr-xr-x', 'CRC = ', '', 'Path = locales/ja.pak', 'Size = 5', 'Attributes = A_ -rw-r--r--', 'CRC = 0000000A', ''].join('\n');
    const realRun: RunLike = async (_command, args) => ({ status: 0, stdout: args[0] === 'l' ? real : '' });
    expect(await listArchive('/w/check/x.7z', '/bin/7za', realRun, '/w')).toEqual([{ path: 'locales/ja.pak', size: 5, crc: 10 }]);
  });
});

// ---- 正しい木 G(UT-687・UT-688)----

const sha = (b: Uint8Array): string => createHash('sha256').update(b).digest('hex');

/** 木のファイルから 7za l -slt の出力を作る(crcOverride はパスごとの CRC の差し替え)。 */
function sltOf(unpacked: string, crcOverride: Readonly<Record<string, number>> = {}): string {
  const blocks: string[] = [];
  const go = (dir: string): void => {
    for (const e of readdirSync(dir, { withFileTypes: true })) {
      const abs = join(dir, e.name);
      const rel = relative(unpacked, abs).split(sep).join('/');
      if (e.isSymbolicLink()) continue;
      if (e.isDirectory()) {
        blocks.push(`Path = ${rel.replaceAll('/', '\\')}\nFolder = +\nSize = 0\nAttributes = D`);
        go(abs);
      } else {
        const data = readFileSync(abs);
        const crc = crcOverride[rel] ?? crc32(data);
        blocks.push(`Path = ${rel}\nFolder = -\nSize = ${data.length}\nAttributes = A\nCRC = ${crc.toString(16).toUpperCase().padStart(8, '0')}`);
      }
    }
  };
  go(unpacked);
  return `Path = x.7z\nType = 7z\n\n----------\n${blocks.join('\n\n')}\n`;
}

interface Breaks {
  maxBytes?: (n: number) => number;
  sevenZip?: { crc?: boolean; tStatus?: number; reject?: string };
  /** bundle-editor.exe(と Electron の zip の electron.exe)の machine(既定 x64)。 */
  electronMachine?: number;
  /** node.exe の machine(既定 x64。SHASUMS256 の行もその sha256 になる)。 */
  nodeMachine?: number;
  tree?: (g: { root: string; unpacked: string; resources: string; exe: string; check: string; archive: Buffer }) => void;
}

/** G を作り、壊し、2 つの確かめを流して外れの箇条の集合と一覧を返す。 */
async function verifyG(breaks: Breaks = {}) {
  const root = tmp();
  const unpacked = join(root, 'win-unpacked');
  const resources = join(unpacked, 'resources');
  const electronExe = pe(breaks.electronMachine ?? 0x8664, randomBytes(512));
  const nodeExe = pe(breaks.nodeMachine ?? 0x8664, randomBytes(512));
  put(join(unpacked, 'bundle-editor.exe'), electronExe);
  put(join(unpacked, 'LICENSE.electron.txt'), 'MIT');
  for (const f of ['package.json', 'dist/main/main.mjs', 'dist/preload/preload.cjs', 'dist/reader/reader.mjs', 'dist/reader/overlap-worker.mjs', 'dist/reader/top-view-worker.mjs', 'dist/renderer/browser/index.html']) put(join(resources, 'app', f), f);
  put(join(resources, 'cli', 'package.json'), '{}');
  put(join(resources, 'cli', 'dist', 'main.js'), 'main');
  put(join(resources, 'node', 'node.exe'), nodeExe);
  put(join(resources, 'node', 'LICENSE'), 'MIT');
  put(join(resources, 'build-info.json'), JSON.stringify(V));
  for (const p of L_SET) put(join(resources, p, 'package.json'), '{}');
  put(join(resources, 'node_modules/@img/sharp-win32-x64/lib/sharp.node'), pe(0x8664));
  put(join(resources, 'node_modules/@bundle-editor/core/dist/vips.dll'), pe(0x8664));
  put(join(resources, 'node_modules/@bundle-editor/core/dist/index.js'), 'core');
  const electronZip = join(root, 'electron.zip');
  writeFileSync(electronZip, storedZip({ 'LICENSE': Buffer.from('MIT'), 'electron.exe': electronExe }));
  const nodeShasums = `${'0'.repeat(64)}  node-v22.23.4-win-x64.zip\n${sha(nodeExe)}  win-x64/node.exe\n`;
  const archive = Buffer.concat([SEVEN_Z_SIGNATURE, randomBytes(2048)]);
  const check = join(root, 'check');
  put(join(check, 'bundle-editor-0.4.0-x64.nsis.7z'), archive);
  const exe = join(root, 'bundle-editor-0.4.0-win-x64.exe');
  put(exe, Buffer.concat([pe(0x14c, randomBytes(300)), archive, randomBytes(200)]));
  breaks.tree?.({ root, unpacked, resources, exe, check, archive });
  const size = existsSync(exe) ? statSync(exe).size : 0;
  const run: RunLike = async (_command, args) => {
    if (breaks.sevenZip?.reject !== undefined) return Promise.reject(breaks.sevenZip.reject);
    if (args[0] === 't') return { status: breaks.sevenZip?.tStatus ?? 0, stdout: '' };
    return { status: 0, stdout: sltOf(unpacked, breaks.sevenZip?.crc === true ? { 'LICENSE.electron.txt': 0x12345678 } : {}) };
  };
  const problems = [
    ...(await verifyArtifact({ exe, maxBytes: breaks.maxBytes?.(size) ?? 1 << 30, checkDir: check, unpacked, sevenZip: '/bin/7za', run })),
    ...(await verifyUnpacked({ unpacked, electronZip, nodeShasums, expectedPackages: new Set(L_SET), buildInfo: V })),
  ];
  return { items: new Set<VerifyItem>(problems.map((p) => p.item)), problems };
}

/** 末尾の 1 バイトを変える。 */
const flipLast = (path: string): void => {
  const b = readFileSync(path);
  b[b.length - 1] = (b[b.length - 1] as number) ^ 0xff;
  writeFileSync(path, b);
};

describe('UT-687 verifyUnpacked・verifyArtifact は正しい木 G で外れ 0、依存・混入の箇条を 1 つずつ壊した木でその箇条だけが外れ、投げない', () => {
  it('UT-687 G と a〜j', async () => {
    expect((await verifyG()).problems).toEqual([]);
    const cases: [string, Breaks['tree'], VerifyItem, string][] = [
      ['a', (g) => put(join(g.resources, 'node_modules/@img/sharp-linux-x64/package.json'), '{}'), '依存', 'sharp-linux-x64'],
      ['b', (g) => rmSync(join(g.resources, 'node_modules/b'), { recursive: true }), '依存', 'node_modules/b'],
      ['c', (g) => put(join(g.resources, 'node_modules/@img/sharp-win32-x64/lib/sharp.node'), pe(0x14c)), '依存', 'sharp.node'],
      ['d', (g) => put(join(g.resources, 'app/dist/x.bin'), Buffer.from([0x7f, 0x45, 0x4c, 0x46, 1, 2])), 'ELF・Mach-O・リンク', 'resources/app/dist/x.bin'],
      ['e', (g) => put(join(g.resources, 'cli/dist/lib.dylib'), Buffer.from([0xcf, 0xfa, 0xed, 0xfe, 7])), 'ELF・Mach-O・リンク', 'resources/cli/dist/lib.dylib'],
      ['f', (g) => symlinkSync('LICENSE.electron.txt', join(g.unpacked, 'link.txt')), 'ELF・Mach-O・リンク', 'link.txt'],
      ['g', (g) => put(join(g.resources, 'cli/dist/main.js.map'), '{}'), 'map・d.ts', 'resources/cli/dist/main.js.map'],
      ['h', (g) => put(join(g.resources, 'node_modules/@bundle-editor/core/dist/index.d.ts'), 'x'), 'map・d.ts', 'index.d.ts'],
      ['i', (g) => unlinkSync(join(g.resources, 'app/dist/main/main.mjs')), 'app の置き場', 'dist/main/main.mjs'],
      ['j', (g) => put(join(g.resources, 'node_modules/b/index.js.map'), '{}'), 'map・d.ts', 'resources/node_modules/b/index.js.map'],
    ];
    for (const [label, tree, item, path] of cases) {
      const r = await verifyG({ tree });
      expect(r.items, label).toEqual(new Set([item]));
      for (const p of r.problems) expect(p.detail, label).toContain(path);
    }
  });
});

describe('UT-688 verifyUnpacked・verifyArtifact は exe・node.exe・大きさ・書庫・出自の記録の箇条を 1 つずつ壊すとその箇条だけが外れ、2 つ壊せば両方を並べる(打ち切らない)', () => {
  it('UT-688 a〜j', async () => {
    // a. 上限が N と N − 1。
    expect((await verifyG({ maxBytes: (n) => n })).problems).toEqual([]);
    expect((await verifyG({ maxBytes: (n) => n - 1 })).items).toEqual(new Set(['外側の exe']));
    const outerArm64: Breaks['tree'] = (g) => {
      const b = readFileSync(g.exe);
      b.writeUInt16LE(0xaa64, 0x84);
      writeFileSync(g.exe, b);
    };
    const nodeFlip: Breaks['tree'] = (g) => flipLast(join(g.resources, 'node/node.exe'));
    const cases: [string, Breaks, VerifyItem[]][] = [
      ['b', { tree: outerArm64 }, ['外側の exe']],
      ['c', { tree: (g) => flipLast(join(g.unpacked, 'bundle-editor.exe')) }, ['bundle-editor.exe']],
      ['d', { tree: nodeFlip }, ['node.exe']],
      ['e0', { tree: (g) => rmSync(g.check, { recursive: true }) }, ['書庫']],
      ['e2', { tree: (g) => put(join(g.check, 'other-0.4.0-x64.nsis.7z'), g.archive) }, ['書庫']],
      [
        'f',
        {
          tree: (g) => {
            const b = readFileSync(g.exe);
            const at = b.indexOf(g.archive);
            writeFileSync(g.exe, Buffer.concat([b.subarray(0, at), b.subarray(at + g.archive.length)]));
          },
        },
        ['書庫'],
      ],
      ['g', { sevenZip: { crc: true } }, ['書庫']],
      ['h', { sevenZip: { tStatus: 2 } }, ['書庫']],
      ['i1', { tree: (g) => put(join(g.resources, 'build-info.json'), JSON.stringify({ ...V, commit: 'f'.repeat(40) })) }, ['出自の記録']],
      ['i2', { tree: (g) => put(join(g.resources, 'build-info.json'), 'not json') }, ['出自の記録']],
      [
        'j',
        {
          tree: (g) => {
            outerArm64(g);
            nodeFlip(g);
          },
        },
        ['外側の exe', 'node.exe'],
      ],
    ];
    for (const [label, breaks, items] of cases) expect((await verifyG(breaks)).items, label).toEqual(new Set(items));
  });
});


describe('UT-W218 verify.ts の部品の残りの枝: ロックに packages/cli が無い・否定の os と cpu・置けない置き場、7z でない書庫の写し、7za l の失敗と -slt の欄の欠け', () => {
  it('UT-W218 a〜c. expectedPackages', () => {
    for (const lock of [null, {}, { packages: {} }]) expect(() => expectedPackages(lock)).toThrow(new PackageError('package-lock.json に packages/cli がありません'));
    const b = {
      packages: {
        'packages/cli': { dependencies: { n1: '1', n2: '1', n3: '1', n4: '1', n5: '1' } },
        'node_modules/n1': { os: ['!win32'] },
        'node_modules/n2': { os: ['!linux'] },
        'node_modules/n3': { cpu: ['!arm64'] },
        'node_modules/n4': { os: ['!darwin', 'win32'] },
        'node_modules/n5': { os: ['!darwin', 'linux'] },
      },
    };
    expect(expectedPackages(b)).toEqual(new Set(['node_modules/n2', 'node_modules/n3', 'node_modules/n4']));
    const c = { packages: { 'packages/cli': { dependencies: { '@bundle-editor/app': '0.4.0' } }, 'node_modules/@bundle-editor/app': { link: true, resolved: 'packages/bundle-editor-app' } } };
    expect(() => expectedPackages(c)).toThrow(new PackageError('配布物に置けない依存の置き場です: packages/bundle-editor-app'));
  });

  it('UT-W218 d. findEmbedded は 7z でない書庫の写しを null にする', () => {
    const five = SEVEN_Z_SIGNATURE.subarray(0, 5);
    const exe = Buffer.concat([randomBytes(100), SEVEN_Z_SIGNATURE, randomBytes(100)]);
    expect(exe.indexOf(five)).toBeGreaterThanOrEqual(0);
    expect(findEmbedded(exe, Buffer.from(five))).toBeNull();
    const notSevenZ = randomBytes(4096);
    notSevenZ[0] = 0;
    expect(findEmbedded(Buffer.concat([exe, notSevenZ]), notSevenZ)).toBeNull();
  });

  it('UT-W218 e〜g. listArchive', async () => {
    const runWith =
      (lStatus: number, stdout: string): RunLike =>
      async (_command, args) => (args[0] === 'l' ? { status: lStatus, stdout } : { status: 0, stdout: '' });
    await expect(listArchive('/w/x.7z', '/bin/7za', runWith(2, ''), '/w')).rejects.toThrow(new PackageError('7za l が失敗しました(終了コード 2)'));
    expect(await listArchive('/w/x.7z', '/bin/7za', runWith(0, 'Path = x.7z\nType = 7z\n\nPath = a.txt\nSize = 1\n'), '/w')).toEqual([]);
    const g = ['Path = x.7z', 'Type = 7z', '', '----------', 'Path = d', 'Folder = +', '', 'Path = e.txt', 'Size = 0', 'Attributes = A', 'CRC = ', '', 'Path = f.bin', 'Size = 7', ''].join('\n');
    expect(await listArchive('/w/x.7z', '/bin/7za', runWith(0, g), '/w')).toEqual([
      { path: 'e.txt', size: 0, crc: 0 },
      { path: 'f.bin', size: 7, crc: 0 },
    ]);
  });
});

describe('UT-W219 verifyUnpacked・verifyArtifact の残りの枝: 展開済みフォルダが無い・exe と node.exe が x64 でない・app の置き場の node_modules・外側の exe が無い・7za を起こせない', () => {
  /** 外れの箇条ごとの件数。 */
  const countByItem = (problems: readonly { item: VerifyItem }[]): Record<string, number> => {
    const out: Record<string, number> = {};
    for (const p of problems) out[p.item] = (out[p.item] ?? 0) + 1;
    return out;
  };

  it('UT-W219 a. 展開済みフォルダが無い', async () => {
    const root = tmp();
    const problems = await verifyUnpacked({ unpacked: join(root, 'absent'), electronZip: join(root, 'electron.zip'), nodeShasums: '', expectedPackages: new Set(L_SET), buildInfo: V });
    expect(countByItem(problems)).toEqual({ 'bundle-editor.exe': 1, 'node.exe': 1, 'app の置き場': 8, '依存': 9, '出自の記録': 1 });
  });

  it('UT-W219 b〜f', async () => {
    // b. bundle-editor.exe と electron.exe が同じ PE x86。
    const b = await verifyG({ electronMachine: 0x14c });
    expect(b.problems).toHaveLength(1);
    expect(b.problems[0]?.item).toBe('bundle-editor.exe');
    expect(b.problems[0]?.detail).toContain('(x86)');
    // c. node.exe が PE arm64 で、SHASUMS256 の行はその sha256。
    const c = await verifyG({ nodeMachine: 0xaa64 });
    expect(c.problems).toHaveLength(1);
    expect(c.problems[0]?.item).toBe('node.exe');
    expect(c.problems[0]?.detail).toContain('(arm64)');
    // d. resources/app/node_modules/z/index.js。
    const d = await verifyG({ tree: (g) => put(join(g.resources, 'app/node_modules/z/index.js'), 'z') });
    expect(d.problems).toEqual(
      ['resources/app/node_modules', 'resources/app/node_modules/z', 'resources/app/node_modules/z/index.js'].map((rel) => ({ item: 'app の置き場', detail: `${rel} は置きません` })),
    );
    // e. 外側の exe が無い。
    let exePath = '';
    const e = await verifyG({
      tree: (g) => {
        exePath = g.exe;
        rmSync(g.exe);
      },
    });
    expect(e.problems).toEqual([{ item: '外側の exe', detail: `${exePath} がありません` }]);
    // f. 7za を起こせない(Error でない値で reject)。
    const f = await verifyG({ sevenZip: { reject: 'spawn 7za EACCES' } });
    expect(f.problems).toEqual([{ item: '書庫', detail: 'spawn 7za EACCES' }]);
  });
});
