// scripts/fetch-uv.ts(詳細設計 §66.5)。外へ通信しない: 偽の fetchFn が試験で作った資産(zip・tar.gz)と .sha256 を返す。tar.gz は手元の tar で開く。
import { execFileSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { existsSync, mkdirSync, readFileSync, readdirSync, rmSync, statSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { UV_ASSETS, UV_MARK_FILE, UV_VERSION, type UvPlatform, ensureUv, fetchUvCli, parseFetchUvArgs, spawnRun, uvCacheDir, uvToolsDir } from '../../scripts/fetch-uv.ts';
import { PackageError, type FetchLike } from '../../scripts/package/fetch.ts';
import { useTmp } from '../main/helpers.ts';
import { storedZip } from './package/fixtures.ts';

const BASE = `https://github.com/astral-sh/uv/releases/download/0.13.7/`;
const UV_BODY = Buffer.from('fake-uv-binary');
const sha = (b: Uint8Array): string => createHash('sha256').update(b).digest('hex');

/** 試験の資産(win32 は uv.exe・uvx.exe の zip、linux は uv・uvx の tar.gz)。 */
function makeAsset(platform: UvPlatform, tmp: string): Buffer {
  if (platform === 'win32') return storedZip({ 'uv.exe': UV_BODY, 'uvx.exe': Buffer.from('uvx') });
  const src = join(tmp, 'tar-src');
  mkdirSync(join(src, 'uv-x86_64-unknown-linux-gnu'), { recursive: true });
  writeFileSync(join(src, 'uv-x86_64-unknown-linux-gnu', 'uv'), UV_BODY);
  writeFileSync(join(src, 'uv-x86_64-unknown-linux-gnu', 'uvx'), 'uvx');
  const out = join(tmp, 'asset.tar.gz');
  execFileSync('tar', ['-czf', out, '-C', src, 'uv-x86_64-unknown-linux-gnu']);
  return readFileSync(out);
}

/** URL → 中身の表から偽の fetchFn を作る。表に無い URL は 404。 */
function fakeFetch(table: Readonly<Record<string, Uint8Array>>, fail = false): { fetchFn: FetchLike; urls: string[] } {
  const urls: string[] = [];
  const fetchFn: FetchLike = async (url) => {
    urls.push(url);
    if (fail) throw new Error('network down');
    const body = table[url];
    if (body === undefined) return { ok: false, status: 404, body: null };
    return { ok: true, status: 200, body: new Blob([new Uint8Array(body)]).stream() };
  };
  return { fetchFn, urls };
}

function serve(platform: UvPlatform, asset: Buffer, served: Buffer = asset) {
  const name = UV_ASSETS[platform].asset;
  return fakeFetch({ [`${BASE}${name}`]: served, [`${BASE}${name}.sha256`]: Buffer.from(`${sha(asset)}  ${name}\n`) });
}

describe('UT-7107 ensureUv は固定の版の資産と .sha256 を取り、照合して uv だけを tools/uv/<platform>/ に置き、印を書き、印が合えば取り直さない', () => {
  const tmp = useTmp();
  it('a. win32 b. linux c. b の後にもう一度 d. CLI に --platform linux', async () => {
    expect(UV_VERSION).toBe('0.13.7');
    for (const platform of ['win32', 'linux'] as const) {
      const appRoot = tmp();
      const asset = makeAsset(platform, tmp());
      const f = serve(platform, asset);
      const dest = await ensureUv({ appRoot, platform, fetchFn: f.fetchFn, run: spawnRun });
      const name = UV_ASSETS[platform].asset;
      expect(f.urls, platform).toEqual([`${BASE}${name}.sha256`, `${BASE}${name}`]);
      const dir = uvToolsDir(appRoot, platform);
      expect(dest).toBe(join(dir, UV_ASSETS[platform].binary));
      expect(readdirSync(dir).sort(), platform).toEqual([UV_MARK_FILE, UV_ASSETS[platform].binary].sort());
      expect(readFileSync(dest)).toEqual(UV_BODY);
      expect(readFileSync(join(dir, UV_MARK_FILE), 'utf8')).toBe(`0.13.7 ${sha(asset)}\n`);
      if (platform === 'linux') {
        expect(statSync(dest).mode & 0o777).toBe(0o755);
        // c. 印が合えば取らない(.sha256 もキャッシュから読む)。
        const again = serve(platform, asset);
        expect(await ensureUv({ appRoot, platform, fetchFn: again.fetchFn, run: spawnRun })).toBe(dest);
        expect(again.urls).toEqual([]);
        // d. CLI の入口。
        const lines: string[] = [];
        const code = await fetchUvCli(['--platform', 'linux'], { appRoot, current: 'win32', fetchFn: again.fetchFn, run: spawnRun, log: (l) => lines.push(l), error: (l) => lines.push(`E ${l}`) });
        expect(code).toBe(0);
        expect(lines.some((l) => l.startsWith('E '))).toBe(false);
      }
    }
  });
});

describe('UT-7108 ensureUv は SHA-256 が合わない・取得の失敗で PackageError、uv も印も置かず、CLI は終了コード 1', () => {
  const tmp = useTmp();
  const noUv = (appRoot: string, platform: UvPlatform) => !existsSync(join(uvToolsDir(appRoot, platform), UV_ASSETS[platform].binary)) && !existsSync(join(uvToolsDir(appRoot, platform), UV_MARK_FILE));

  it('a. 資産の 1 バイトを変える b. キャッシュに壊れた資産 c. fetchFn の失敗', async () => {
    const asset = makeAsset('win32', tmp());
    const broken = Buffer.from(asset);
    broken[0] = broken[0]! ^ 0xff;
    const a = tmp();
    const ea = await ensureUv({ appRoot: a, platform: 'win32', fetchFn: serve('win32', asset, broken).fetchFn, run: spawnRun }).catch((e: unknown) => e);
    expect(ea).toBeInstanceOf(PackageError);
    expect((ea as Error).message).toMatch(/合いません/);
    expect(noUv(a, 'win32')).toBe(true);

    const b = tmp();
    mkdirSync(uvCacheDir(b), { recursive: true });
    writeFileSync(join(uvCacheDir(b), UV_ASSETS.win32.asset), broken);
    const fb = serve('win32', asset);
    await expect(ensureUv({ appRoot: b, platform: 'win32', fetchFn: fb.fetchFn, run: spawnRun })).rejects.toBeInstanceOf(PackageError);
    expect(fb.urls).toEqual([`${BASE}${UV_ASSETS.win32.asset}.sha256`]);
    expect(noUv(b, 'win32')).toBe(true);

    const c = tmp();
    await expect(ensureUv({ appRoot: c, platform: 'linux', fetchFn: fakeFetch({}, true).fetchFn, run: spawnRun })).rejects.toBeInstanceOf(PackageError);
    await expect(ensureUv({ appRoot: c, platform: 'linux', fetchFn: fakeFetch({}).fetchFn, run: spawnRun })).rejects.toThrow(/HTTP 404/);
    expect(noUv(c, 'linux')).toBe(true);
    expect(readdirSync(uvCacheDir(c))).toEqual([]);
  });

  it('d. 印の版が違えば取り直す e. CLI の入口で a を起こすと終了コード 1・標準エラー 1 行', async () => {
    const appRoot = tmp();
    const asset = makeAsset('linux', tmp());
    const dir = uvToolsDir(appRoot, 'linux');
    mkdirSync(dir, { recursive: true });
    writeFileSync(join(dir, 'uv'), 'old');
    writeFileSync(join(dir, UV_MARK_FILE), `0.1.0 ${sha(asset)}\n`);
    await ensureUv({ appRoot, platform: 'linux', fetchFn: serve('linux', asset).fetchFn, run: spawnRun });
    expect(readFileSync(join(dir, 'uv'))).toEqual(UV_BODY);

    const e = tmp();
    const broken = Buffer.from(asset);
    broken[10] = broken[10]! ^ 0xff;
    const errors: string[] = [];
    const code = await fetchUvCli(['--platform', 'linux'], { appRoot: e, current: 'linux', fetchFn: serve('linux', asset, broken).fetchFn, run: spawnRun, log: () => {}, error: (l) => errors.push(l) });
    expect(code).toBe(1);
    expect(errors).toHaveLength(1);
    expect(errors[0]).not.toContain('\n');
  });
});

describe('UT-W3023 fetch-uv の分岐(印は合うが実行ファイルが無い・--platform の有無・tar の失敗)', () => {
  const tmp = useTmp();
  it('印が合っても実行ファイルが無ければ取り直し、引数を読み分け、tar が開けなければ止める', async () => {
    const appRoot = tmp();
    const asset = makeAsset('win32', tmp());
    await ensureUv({ appRoot, platform: 'win32', fetchFn: serve('win32', asset).fetchFn, run: spawnRun });
    const exe = join(uvToolsDir(appRoot, 'win32'), 'uv.exe');
    rmSync(exe);
    const again = serve('win32', asset);
    await ensureUv({ appRoot, platform: 'win32', fetchFn: again.fetchFn, run: spawnRun });
    expect(existsSync(exe)).toBe(true);
    // .sha256 はキャッシュ、資産もキャッシュに在るので取らない。
    expect(again.urls).toEqual([]);

    expect(parseFetchUvArgs([], 'linux')).toBe('linux');
    expect(parseFetchUvArgs([], 'win32')).toBe('win32');
    expect(() => parseFetchUvArgs([], 'darwin')).toThrow(PackageError);
    expect(parseFetchUvArgs(['--platform', 'win32'], 'linux')).toBe('win32');
    expect(() => parseFetchUvArgs(['--platform', 'mac'], 'linux')).toThrow(PackageError);
    expect(() => parseFetchUvArgs(['linux'], 'linux')).toThrow(PackageError);

    const t = tmp();
    const tarAsset = makeAsset('linux', tmp());
    const failing = await ensureUv({ appRoot: t, platform: 'linux', fetchFn: serve('linux', tarAsset).fetchFn, run: async () => ({ status: 2, stdout: '' }) }).catch((e: unknown) => e);
    expect(failing).toBeInstanceOf(PackageError);
    expect(noMark(t)).toBe(true);
  });
  const noMark = (appRoot: string) => !existsSync(join(uvToolsDir(appRoot, 'linux'), UV_MARK_FILE));
});
