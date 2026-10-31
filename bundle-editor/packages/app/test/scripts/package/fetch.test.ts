// scripts/package/fetch.ts parseShasums・ensureVerified(詳細設計 §4.30・§3.17・§2.15。test-unit/app-package.yml の UT-680〜UT-682・UT-W210)。
// fetch は偽物にし、版のフォルダは試験ごとの一時フォルダにする(ネットワークに出ない)。
import { createHash, randomBytes } from 'node:crypto';
import { existsSync, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { electronArtifact, ensureVerified, parseShasums, type Artifact, type FetchLike } from '../../../scripts/package/fetch.ts';

const hex = (c: string): string => c.repeat(64);
const H1 = hex('1');
const H2 = hex('2');
const H3 = hex('3');
const H4 = hex('4');

describe('UT-680 parseShasums は Node の区切り(空白 2 つ)と Electron の区切り(空白と *)の両方を読み、求める名前の hash を返し、名前が無ければ止める', () => {
  it('UT-680 a〜e', () => {
    const S = `${H1}  node-v22.23.4-win-x64.zip\n${H2}  win-x64/node.exe\n${H3} *electron-v44.7.2-win32-x64.zip\n${H4}  node-v22.23.4-win-x64.zip.sig\n`;
    expect(parseShasums(S, 'node-v22.23.4-win-x64.zip')).toBe(H1);
    expect(parseShasums(S, 'win-x64/node.exe')).toBe(H2);
    expect(parseShasums(S, 'electron-v44.7.2-win32-x64.zip')).toBe(H3);
    for (const name of ['node-v22.23.4-win-x64.7z', 'win-x64']) expect(() => parseShasums(S, name)).toThrow(name);
  });
});

const dirs: string[] = [];
afterEach(() => {
  for (const d of dirs.splice(0)) rmSync(d, { recursive: true, force: true });
});

const U = 'https://github.com/electron/electron/releases/download/v44.7.2/';
const Z = 'electron-v44.7.2-win32-x64.zip';
const B = randomBytes(2048);
const sha = (b: Uint8Array): string => createHash('sha256').update(b).digest('hex');
const SHASUMS = `${hex('a')} *other.zip\n${sha(B)} *${Z}\n`;
/** B の 1 バイトを変えたもの。 */
const changed = (): Buffer => {
  const b = Buffer.from(B);
  b[100] = (b[100] as number) ^ 0xff;
  return b;
};

/** 版のフォルダ C(一時フォルダ)と Electron の取得物。 */
function world(answers: { zip?: Uint8Array | 'reject' | 404 } = {}) {
  const C = mkdtempSync(join(tmpdir(), 'be-fetch-'));
  dirs.push(C);
  const artifact: Artifact = { ...electronArtifact('/unused', '44.7.2'), dir: C };
  const urls: string[] = [];
  const fetchFn: FetchLike = async (url) => {
    urls.push(url);
    if (url.endsWith('SHASUMS256.txt')) return { ok: true, status: 200, body: new Response(SHASUMS).body };
    const zip = answers.zip ?? B;
    if (zip === 'reject') throw new Error('ECONNRESET');
    if (zip === 404) return { ok: false, status: 404, body: null };
    return { ok: true, status: 200, body: new Response(new Uint8Array(zip)).body };
  };
  return { C, artifact, urls, fetchFn };
}
const names = (dir: string): Set<string> => new Set(readdirSync(dir));

describe('UT-681 ensureVerified は版のフォルダに無いものだけ取り、取った zip は .part に書いて照合が合ってから改名し、キャッシュに在る zip は取らずに照合し直す', () => {
  it('UT-681 a〜d', async () => {
    expect(electronArtifact('/c', '44.7.2').baseUrl).toBe(U);
    // a. 空 → b. もう 1 度。
    const a = world();
    await ensureVerified(a.artifact, a.fetchFn);
    expect(a.urls).toEqual([`${U}SHASUMS256.txt`, `${U}${Z}`]);
    a.urls.length = 0;
    await ensureVerified(a.artifact, a.fetchFn);
    expect(a.urls).toEqual([]);
    // c. SHASUMS256.txt だけ。
    const c = world();
    writeFileSync(join(c.C, 'SHASUMS256.txt'), SHASUMS);
    await ensureVerified(c.artifact, c.fetchFn);
    expect(c.urls).toEqual([`${U}${Z}`]);
    // d. 前回の途中の Z.part が在る。
    const d = world();
    writeFileSync(join(d.C, 'SHASUMS256.txt'), SHASUMS);
    writeFileSync(join(d.C, `${Z}.part`), 'partial');
    const result = await ensureVerified(d.artifact, d.fetchFn);
    expect(d.urls).toEqual([`${U}${Z}`]);
    expect(result.file).toBe(join(d.C, Z));
    for (const x of [a, c, d]) {
      expect(names(x.C)).toEqual(new Set(['SHASUMS256.txt', Z]));
      expect(readFileSync(join(x.C, Z)).equals(B)).toBe(true);
    }
  });
});

describe('UT-682 ensureVerified はキャッシュの zip が合わなければ取り直さずにパスと案内を出して止め、取った zip が合わなければ .part を消して止め、取得の失敗でも何も残さない', () => {
  it('UT-682 a〜d', async () => {
    // a. キャッシュの不一致。
    const a = world();
    writeFileSync(join(a.C, 'SHASUMS256.txt'), SHASUMS);
    writeFileSync(join(a.C, Z), changed());
    const error = await ensureVerified(a.artifact, a.fetchFn).then(
      () => null,
      (e: unknown) => e as Error,
    );
    expect(error?.message).toContain(join(a.C, Z));
    expect(error?.message).toContain('消してから流し直してください');
    expect(a.urls).toEqual([]);
    expect(readFileSync(join(a.C, Z)).equals(changed())).toBe(true);
    // b. 取った zip の不一致・c. 取得の reject・d. HTTP 404。
    for (const zip of [changed(), 'reject', 404] as const) {
      const x = world({ zip });
      writeFileSync(join(x.C, 'SHASUMS256.txt'), SHASUMS);
      await expect(ensureVerified(x.artifact, x.fetchFn)).rejects.toThrow();
      expect(names(x.C)).toEqual(new Set(['SHASUMS256.txt']));
      expect(x.urls.filter((u) => u.endsWith(Z))).toHaveLength(1);
    }
    // c・d は版のフォルダが空から始めても SHASUMS256 だけが残る。
    for (const zip of ['reject', 404] as const) {
      const x = world({ zip });
      await expect(ensureVerified(x.artifact, x.fetchFn)).rejects.toThrow();
      expect(names(x.C)).toEqual(new Set(['SHASUMS256.txt']));
    }
  });
});

describe('UT-W210 ensureVerified の残りの枝: zip が在って SHASUMS256 が無いときは SHASUMS256 だけ取ってから照合する。parseShasums は空行と 64 桁でない行を読み飛ばす', () => {
  it('UT-W210 a〜d', async () => {
    const a = world();
    writeFileSync(join(a.C, Z), B);
    await ensureVerified(a.artifact, a.fetchFn);
    expect(a.urls).toEqual([`${U}SHASUMS256.txt`]);
    const b = world();
    writeFileSync(join(b.C, Z), changed());
    await expect(ensureVerified(b.artifact, b.fetchFn)).rejects.toThrow();
    expect(b.urls).toEqual([`${U}SHASUMS256.txt`]);
    expect(existsSync(join(b.C, 'SHASUMS256.txt'))).toBe(true);
    // c・d. 空行と 63 桁の行。
    const h63 = hex('f').slice(1);
    expect(parseShasums(`\n${h63}  ${Z}\n${H1}  ${Z}\n`, Z)).toBe(H1);
    expect(() => parseShasums(`${h63}  ${Z}\n`, Z)).toThrow();
  });
});
