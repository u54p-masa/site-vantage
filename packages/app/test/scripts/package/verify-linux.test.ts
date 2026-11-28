// scripts/package/verify.ts の Ubuntu の確かめ(詳細設計 §29.6)。AppImage の --appimage-extract と dpkg-deb は偽の run にし、木は一時フォルダに合成する。
import { randomBytes } from 'node:crypto';
import { chmodSync, cpSync, mkdtempSync, rmSync, symlinkSync, unlinkSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, relative, sep } from 'node:path';
import { readdirSync, statSync } from 'node:fs';
import { afterEach, describe, expect, it } from 'vitest';
import { LINUX_ARTIFACT_EXTRAS } from '../../../scripts/package/linux-config.ts';
import type { RunLike } from '../../../scripts/package/stage.ts';
import { APP_FILES, parseDebListLine, readElfMachine, verifyAppImage, verifyDeb, verifyUnpacked, type VerifyItem } from '../../../scripts/package/verify.ts';
import { V, pe, put, storedZip } from './fixtures.ts';

const LAUNCHER = join(process.cwd(), 'scripts/package/site-vantage-launcher.sh');
const LV = { ...V, target: 'linux-x64' } as const;
const dirs: string[] = [];
afterEach(() => {
  for (const d of dirs.splice(0)) rmSync(d, { recursive: true, force: true });
});
const tmp = (): string => {
  const d = mkdtempSync(join(tmpdir(), 'sv-verify-linux-'));
  dirs.push(d);
  return d;
};
const items = (problems: readonly { readonly item: VerifyItem }[]): VerifyItem[] => [...new Set(problems.map((p) => p.item))];

/** 合成の ELF: 64 ビット(EI_CLASS 2)・リトルエンディアン(EI_DATA 1)・e_machine。 */
function elf(machine: number, cls = 2, fill: Uint8Array = randomBytes(48)): Buffer {
  const head = Buffer.alloc(0x40);
  head.set([0x7f, 0x45, 0x4c, 0x46, cls, 1, 1], 0);
  head.writeUInt16LE(machine, 0x12);
  return Buffer.concat([head, fill]);
}

/** 正しい linux-unpacked と Electron の zip。 */
function goodTree() {
  const root = tmp();
  const unpacked = join(root, 'linux-unpacked');
  const exe = elf(0x3e);
  put(join(unpacked, 'site-vantage'), exe);
  put(join(unpacked, 'libffmpeg.so'), elf(0x3e));
  put(join(unpacked, 'chrome-sandbox'), elf(0x3e));
  for (const f of APP_FILES) put(join(unpacked, 'resources/app', f), `// ${f}`);
  put(join(unpacked, 'resources/build-info.json'), JSON.stringify(LV));
  const electronZip = join(root, 'electron.zip');
  writeFileSync(electronZip, storedZip({ electron: exe }));
  return { root, unpacked, electronZip, input: { unpacked, electronZip, buildInfo: LV, platform: 'linux' as const } };
}

describe('UT-3907 readElfMachine は 64 ビットの ELF の x86-64 を見分ける', () => {
  it('a〜e', () => {
    expect(readElfMachine(elf(0x3e))).toBe('x64');
    expect(readElfMachine(elf(0xb7))).toBe('other');
    expect(readElfMachine(elf(0x3e, 1))).toBe('other');
    expect(readElfMachine(pe(0x8664))).toBeNull();
    expect(readElfMachine(Buffer.from([0x7f, 0x45, 0x4c, 0x46, 2, 1]))).toBeNull();
  });
});

describe('UT-3908 verifyUnpacked の linux は site-vantage の ELF と一致を見て、PE を外れにし ELF を許す', () => {
  it('a 正しい木は外れ 0 件(ELF の .so と chrome-sandbox を許す)', async () => {
    expect(await verifyUnpacked(goodTree().input)).toEqual([]);
  });

  it('b site-vantage が zip の electron と違う', async () => {
    const t = goodTree();
    put(join(t.unpacked, 'site-vantage'), elf(0x3e));
    const p = await verifyUnpacked(t.input);
    expect(items(p)).toEqual(['site-vantage']);
    expect(p[0]!.detail).toContain('electron と一致しません');
  });

  it('b2 site-vantage が無い・ELF の x64 でない', async () => {
    const t = goodTree();
    unlinkSync(join(t.unpacked, 'site-vantage'));
    expect(items(await verifyUnpacked(t.input))).toEqual(['site-vantage']);
    const u = goodTree();
    const arm = elf(0xb7);
    put(join(u.unpacked, 'site-vantage'), arm);
    writeFileSync(u.electronZip, storedZip({ electron: arm }));
    const p = await verifyUnpacked(u.input);
    expect(p.map((x) => x.detail).join('\n')).toContain('ELF の x86-64 ではありません');
  });

  it('c resources に PE の dll があれば PE・Mach-O・リンク(Mach-O とリンクも)', async () => {
    const t = goodTree();
    put(join(t.unpacked, 'resources/x.dll'), pe(0x8664));
    put(join(t.unpacked, 'y.dylib'), Buffer.from([0xcf, 0xfa, 0xed, 0xfe, 0, 0, 0, 0]));
    symlinkSync('site-vantage', join(t.unpacked, 'link'));
    const p = await verifyUnpacked(t.input);
    expect(items(p)).toEqual(['PE・Mach-O・リンク']);
    expect(p.length).toBe(3);
  });

  it('d 出自の記録の target が win32-x64', async () => {
    const t = goodTree();
    put(join(t.unpacked, 'resources/build-info.json'), JSON.stringify(V));
    const p = await verifyUnpacked(t.input);
    expect(items(p)).toEqual(['出自の記録']);
    expect(p[0]!.detail).toContain('target');
  });

  it('既定(win32)は linux-unpacked の site-vantage.exe が無いことで外れる(win の確かめのまま)', async () => {
    const t = goodTree();
    const { platform: _p, ...win } = t.input;
    const p = await verifyUnpacked({ ...win, buildInfo: LV });
    expect(items(p)).toContain('site-vantage.exe');
    expect(items(p)).toContain('ELF・Mach-O・リンク');
  });
});

/** フォルダの写し(リンクを保つ)。 */
const copy = (from: string, to: string): void => cpSync(from, to, { recursive: true, verbatimSymlinks: true });

/** 包みを入れた AppImage の元のフォルダと、偽の AppImage(ELF)。 */
function appImageTree() {
  const t = goodTree();
  const appDir = join(t.root, 'appimage-dir');
  copy(t.unpacked, appDir);
  put(join(appDir, 'site-vantage-bin'), elf(0x3e));
  cpSync(LAUNCHER, join(appDir, 'site-vantage'));
  chmodSync(join(appDir, 'site-vantage'), 0o755);
  const appImage = join(t.root, 'site-vantage-0.4.0-linux-x86_64.AppImage');
  writeFileSync(appImage, elf(0x3e));
  const checkDir = join(t.root, 'check');
  return { ...t, appDir, appImage, checkDir };
}

/** --appimage-extract の偽物: cwd に squashfs-root を作り、元のフォルダと足すもの(edit で手を入れる)を置く。 */
function fakeExtract(appDir: string, edit: (root: string) => void = () => {}, status = 0): RunLike & { calls: string[][] } {
  const calls: string[][] = [];
  const run = (async (command: string, args: readonly string[], options: { readonly cwd: string }) => {
    calls.push([command, ...args]);
    if (status === 0) {
      const root = join(options.cwd, 'squashfs-root');
      copy(appDir, root);
      put(join(root, 'AppRun'), '#!/bin/bash\n');
      put(join(root, 'site-vantage.desktop'), '[Desktop Entry]\n');
      put(join(root, 'usr/share/icons/hicolor/256x256/apps/site-vantage.png'), 'png');
      put(join(root, 'usr/lib/libXss.so.1'), elf(0x3e));
      symlinkSync('usr/share/icons/hicolor/256x256/apps/site-vantage.png', join(root, '.DirIcon'));
      symlinkSync('usr/share/icons/hicolor/256x256/apps/site-vantage.png', join(root, 'site-vantage.png'));
      edit(root);
    }
    return { status, stdout: '' };
  }) as RunLike & { calls: string[][] };
  run.calls = calls;
  return run;
}

const appInput = (t: ReturnType<typeof appImageTree>, run: RunLike, maxBytes = 1_000_000) => ({ appImage: t.appImage, maxBytes, appDir: t.appDir, checkDir: t.checkDir, launcher: LAUNCHER, extras: LINUX_ARTIFACT_EXTRAS, run });

describe('UT-3909 verifyAppImage は展開した中身を包みを入れたフォルダと比べる', () => {
  it('a 元と同じ中身に AppRun・.desktop・png・usr/ を足したものは外れ 0 件で、開いた跡を消す', async () => {
    const t = appImageTree();
    const run = fakeExtract(t.appDir);
    expect(await verifyAppImage(appInput(t, run))).toEqual([]);
    expect(run.calls).toEqual([[t.appImage, '--appimage-extract']]);
    expect(readdirSync(t.checkDir)).toEqual([]);
  });

  it.each([
    ['b 余計な x.txt', (r: string) => put(join(r, 'x.txt'), 'x'), 'AppImage にだけ'],
    ['c ファイルが 1 つ欠ける', (r: string) => unlinkSync(join(r, 'libffmpeg.so')), '元のフォルダにだけ'],
    ['d site-vantage が包みと違う', (r: string) => put(join(r, 'site-vantage'), elf(0x3e)), ''],
    ['d2 site-vantage-bin が無い', (r: string) => unlinkSync(join(r, 'site-vantage-bin')), 'site-vantage-bin がありません'],
    ['d3 包みに実行の権限が無い', (r: string) => chmodSync(join(r, 'site-vantage'), 0o644), '実行の権限'],
    ['d4 余計なリンク', (r: string) => symlinkSync('site-vantage', join(r, 'lnk')), 'シンボリックリンク'],
  ])('%s', async (_label, edit, word) => {
    const t = appImageTree();
    const p = await verifyAppImage(appInput(t, fakeExtract(t.appDir, edit)));
    expect(items(p)).toEqual(['AppImage']);
    if (word !== '') expect(p.map((x) => x.detail).join('\n')).toContain(word);
  });

  it('e 上限を 1 バイト f ELF でない g run が 0 でない h squashfs-root を作らない', async () => {
    const e = appImageTree();
    const size = statSync(e.appImage).size;
    const pe1 = await verifyAppImage(appInput(e, fakeExtract(e.appDir), size - 1));
    expect(pe1.map((x) => x.detail).join('\n')).toContain('上限');
    const f = appImageTree();
    writeFileSync(f.appImage, pe(0x8664));
    expect((await verifyAppImage(appInput(f, fakeExtract(f.appDir)))).map((x) => x.detail).join('\n')).toContain('ELF の x86-64 ではありません');
    const g = appImageTree();
    expect((await verifyAppImage(appInput(g, fakeExtract(g.appDir, () => {}, 1)))).map((x) => x.detail)).toEqual(['--appimage-extract が失敗しました(終了コード 1)']);
    const h = appImageTree();
    const none: RunLike = async () => ({ status: 0, stdout: '' });
    expect((await verifyAppImage(appInput(h, none))).map((x) => x.detail).join('\n')).toContain('作りませんでした');
  });

  it('AppImage が無い・run が投げても投げずに外れを返す', async () => {
    const t = appImageTree();
    const throwing: RunLike = async () => {
      throw new Error('spawn failed');
    };
    expect(items(await verifyAppImage(appInput(t, throwing)))).toEqual(['AppImage']);
    rmSync(t.appImage);
    expect((await verifyAppImage(appInput(t, throwing))).map((x) => x.detail).join('')).toContain('ありません');
  });
});

/** 展開済みフォルダから dpkg-deb -c の出力を作る。 */
function debList(unpacked: string, edit: (lines: string[]) => string[] = (l) => l): string {
  const lines = ['drwxr-xr-x 0/0               0 2026-11-05 08:26 ./', 'drwxr-xr-x 0/0               0 2026-11-05 08:26 ./opt/site-vantage/'];
  const go = (d: string): void => {
    for (const n of readdirSync(d, { withFileTypes: true })) {
      const abs = join(d, n.name);
      const rel = relative(unpacked, abs).split(sep).join('/');
      if (n.isDirectory()) {
        lines.push(`drwxr-xr-x 0/0               0 2026-11-05 08:26 ./opt/site-vantage/${rel}/`);
        go(abs);
      } else lines.push(`-rw-r--r-- 0/0 ${String(statSync(abs).size).padStart(15)} 2026-11-05 08:24 ./opt/site-vantage/${rel}`);
    }
  };
  go(unpacked);
  lines.push('-rw-r--r-- 0/0             173 2026-11-05 08:26 ./usr/share/applications/site-vantage.desktop');
  lines.push('lrwxrwxrwx 0/0               0 2026-11-05 08:26 ./usr/bin/site-vantage -> /opt/site-vantage/site-vantage');
  return `${edit(lines).join('\n')}\n`;
}

function fakeDpkg(fields: string, list: string, status = { f: 0, c: 0 }): RunLike {
  return async (command, args) => {
    expect(command).toBe('dpkg-deb');
    return args[0] === '-f' ? { status: status.f, stdout: fields } : { status: status.c, stdout: list };
  };
}
const FIELDS = 'Package: site-vantage\nVersion: 0.4.0\nArchitecture: amd64\n';

function debTree() {
  const t = goodTree();
  const deb = join(t.root, 'site-vantage_0.4.0_amd64.deb');
  writeFileSync(deb, 'deb');
  return { ...t, deb };
}
const debInput = (t: ReturnType<typeof debTree>, run: RunLike, maxBytes = 1_000_000) => ({ deb: t.deb, maxBytes, unpacked: t.unpacked, version: '0.4.0', run, cwd: t.root });

describe('UT-3910 verifyDeb は制御情報と /opt/site-vantage の中身を見る', () => {
  it('a 一致すれば外れ 0 件', async () => {
    const t = debTree();
    expect(await verifyDeb(debInput(t, fakeDpkg(FIELDS, debList(t.unpacked))))).toEqual([]);
  });

  it.each([
    ['b Architecture が arm64', FIELDS.replace('amd64', 'arm64'), (l: string[]) => l, 'Architecture'],
    ['c 大きさが違う', FIELDS, (l: string[]) => l.map((x) => (x.endsWith('/libffmpeg.so') ? x.replace(/ (\d+) 2026/, ' 1 2026') : x)), 'libffmpeg.so'],
    ['d .desktop が無い', FIELDS, (l: string[]) => l.filter((x) => !x.endsWith('.desktop')), 'site-vantage.desktop'],
    ['d2 .deb にだけ在る', FIELDS, (l: string[]) => [...l, '-rw-r--r-- 0/0 3 2026-11-05 08:24 ./opt/site-vantage/extra'], '.deb にだけ'],
  ])('%s', async (_label, fields, edit, word) => {
    const t = debTree();
    const p = await verifyDeb(debInput(t, fakeDpkg(fields, debList(t.unpacked, edit))));
    expect(items(p)).toEqual(['deb']);
    expect(p.map((x) => x.detail).join('\n')).toContain(word);
  });

  it('e dpkg-deb が起きない f 上限を超える g -f・-c が 0 でない h .deb が無い', async () => {
    const t = debTree();
    const throwing: RunLike = async () => {
      throw new Error('ENOENT dpkg-deb');
    };
    expect((await verifyDeb(debInput(t, throwing))).map((x) => x.detail)).toEqual(['ENOENT dpkg-deb']);
    expect((await verifyDeb(debInput(t, fakeDpkg(FIELDS, debList(t.unpacked)), 1))).map((x) => x.detail).join('')).toContain('上限');
    expect((await verifyDeb(debInput(t, fakeDpkg(FIELDS, '', { f: 2, c: 0 })))).map((x) => x.detail)).toEqual(['dpkg-deb -f が失敗しました(終了コード 2)']);
    expect((await verifyDeb(debInput(t, fakeDpkg(FIELDS, '', { f: 0, c: 3 })))).map((x) => x.detail)).toEqual(['dpkg-deb -c が失敗しました(終了コード 3)']);
    rmSync(t.deb);
    expect((await verifyDeb(debInput(t, throwing))).map((x) => x.detail).join('')).toContain('ありません');
  });
});

describe('UT-W2900 Linux の確かめの関数の分岐', () => {
  it('parseDebListLine はリンクの先を落とし、形の違う行は null', () => {
    expect(parseDebListLine('lrwxrwxrwx 0/0 0 2026-11-05 08:26 ./usr/bin/site-vantage -> /opt/site-vantage/site-vantage')).toEqual({ type: 'l', size: 0, path: './usr/bin/site-vantage' });
    expect(parseDebListLine('-rw-r--r-- 0/0 12 2026-11-05 08:24 ./opt/site-vantage/a b')).toEqual({ type: '-', size: 12, path: './opt/site-vantage/a b' });
    expect(parseDebListLine('')).toBeNull();
    expect(parseDebListLine('garbage')).toBeNull();
  });

  it('空の展開済みフォルダでも投げずに外れを返す', async () => {
    const root = tmp();
    const electronZip = join(root, 'e.zip');
    writeFileSync(electronZip, storedZip({ electron: elf(0x3e) }));
    const p = await verifyUnpacked({ unpacked: join(root, 'none'), electronZip, buildInfo: LV, platform: 'linux' });
    expect(items(p)).toContain('site-vantage');
    expect(items(p)).toContain('app の置き場');
    expect(items(p)).toContain('出自の記録');
  });
});
