// scripts/package/linux-launcher.ts と起動の包み site-vantage-launcher.sh(機能設計 §28.2、詳細設計 §29.4)。
// 包みは一時フォルダに写して sh で流し、site-vantage-bin・unshare・id は偽物を置く(PATH の先頭)。
import { spawnSync } from 'node:child_process';
import { chmodSync, copyFileSync, existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, statSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { PackageError } from '../../../scripts/package/fetch.ts';
import { LAUNCHER_BIN, installLauncher } from '../../../scripts/package/linux-launcher.ts';

const SCRIPT = join(process.cwd(), 'scripts/package/site-vantage-launcher.sh');
const dirs: string[] = [];
afterEach(() => {
  for (const d of dirs.splice(0)) rmSync(d, { recursive: true, force: true });
});
const tmp = (): string => {
  const d = mkdtempSync(join(tmpdir(), 'sv-launcher-'));
  dirs.push(d);
  return d;
};
const exec = (path: string, body: string): void => {
  writeFileSync(path, `#!/bin/sh\n${body}\n`);
  chmodSync(path, 0o755);
};

describe('UT-3903 installLauncher は Electron を site-vantage-bin へ改名し、包みを実行の権限で置く', () => {
  it('a 改名して包みを 0755 で置く', () => {
    const d = tmp();
    writeFileSync(join(d, 'site-vantage'), 'ELF');
    installLauncher(d, SCRIPT);
    expect(readFileSync(join(d, LAUNCHER_BIN), 'utf8')).toBe('ELF');
    expect(readFileSync(join(d, 'site-vantage')).equals(readFileSync(SCRIPT))).toBe(true);
    expect(statSync(join(d, 'site-vantage')).mode & 0o777).toBe(0o755);
  });

  it('b site-vantage が無い c site-vantage-bin が既に在る は止めて変えない', () => {
    const b = tmp();
    expect(() => installLauncher(b, SCRIPT)).toThrow(PackageError);
    expect(existsSync(join(b, LAUNCHER_BIN))).toBe(false);
    const c = tmp();
    writeFileSync(join(c, 'site-vantage'), 'ELF');
    writeFileSync(join(c, LAUNCHER_BIN), 'OLD');
    expect(() => installLauncher(c, SCRIPT)).toThrow(PackageError);
    expect(readFileSync(join(c, 'site-vantage'), 'utf8')).toBe('ELF');
    expect(readFileSync(join(c, LAUNCHER_BIN), 'utf8')).toBe('OLD');
  });

  it('包みの原本は実行の権限を持ち sh の構文が通る', () => {
    expect(statSync(SCRIPT).mode & 0o111).not.toBe(0);
    expect(spawnSync('sh', ['-n', SCRIPT]).status).toBe(0);
  });
});

interface Fake {
  /** unshare の振る舞い(none は置かない)。 */
  readonly unshare: 'caps' | 'zero' | 'fail' | 'none';
  readonly uid?: number;
}

/** 包みを流して、site-vantage-bin が受けた引数(1 行 1 つ)・環境の ELECTRON_RUN_AS_NODE・標準エラー・unshare の呼ばれを返す。 */
function launch(fake: Fake, args: readonly string[]) {
  const d = tmp();
  const app = join(d, 'app');
  const bin = join(d, 'bin');
  mkdirSync(app);
  mkdirSync(bin);
  copyFileSync(SCRIPT, join(app, 'site-vantage'));
  chmodSync(join(app, 'site-vantage'), 0o755);
  exec(join(app, LAUNCHER_BIN), `for a in "$@"; do printf '%s\\n' "$a"; done >"${d}/args"\nprintf '%s' "\${ELECTRON_RUN_AS_NODE-unset}" >"${d}/env"`);
  if (fake.unshare === 'caps') exec(join(bin, 'unshare'), `touch "${d}/called"\nprintf 'Name:\\tcat\\nCapEff:\\t000001ffffffffff\\n'`);
  if (fake.unshare === 'zero') exec(join(bin, 'unshare'), `touch "${d}/called"\nprintf 'Name:\\tcat\\nCapEff:\\t0000000000000000\\n'`);
  if (fake.unshare === 'fail') exec(join(bin, 'unshare'), `touch "${d}/called"\nexit 1`);
  exec(join(bin, 'id'), `echo ${fake.uid ?? 1000}`);
  // unshare を置かない枝のために、PATH は偽物のフォルダと sh の基本の命令の置き場だけにする(unshare は /usr/bin に在るので外す)。
  const sys = join(d, 'sys');
  mkdirSync(sys);
  for (const c of ['sh', 'dirname', 'readlink', 'sed', 'cat', 'touch', 'printf']) {
    const found = spawnSync('sh', ['-c', `command -v ${c}`], { encoding: 'utf8' }).stdout.trim();
    if (!found.startsWith('/')) continue;
    copyFileSync(found, join(sys, c));
    chmodSync(join(sys, c), 0o755);
  }
  const r = spawnSync(join(app, 'site-vantage'), [...args], { encoding: 'utf8', env: { PATH: `${bin}:${sys}`, ELECTRON_RUN_AS_NODE: '1', HOME: d } });
  return {
    status: r.status,
    args: existsSync(join(d, 'args')) ? readFileSync(join(d, 'args'), 'utf8').split('\n').slice(0, -1) : null,
    envValue: existsSync(join(d, 'env')) ? readFileSync(join(d, 'env'), 'utf8') : null,
    stderr: r.stderr,
    called: existsSync(join(d, 'called')),
  };
}

describe('UT-3904 起動の包みは名前空間を使えればそのまま起こし、ELECTRON_RUN_AS_NODE を外す', () => {
  it('引数のまま起こし、標準エラーが空', () => {
    const r = launch({ unshare: 'caps' }, ['a', 'b c']);
    expect(r.status).toBe(0);
    expect(r.args).toEqual(['a', 'b c']);
    expect(r.envValue).toBe('unset');
    expect(r.stderr).toBe('');
    expect(r.called).toBe(true);
  });
});

describe('UT-3905 起動の包みは名前空間を使えないときと root のとき --no-sandbox を足して知らせる', () => {
  it.each([
    ['a CapEff が 0', { unshare: 'zero' } as Fake, 'userns'],
    ['b unshare が失敗', { unshare: 'fail' } as Fake, 'userns'],
    ['c unshare が無い', { unshare: 'none' } as Fake, 'userns'],
    ['d root', { unshare: 'caps', uid: 0 } as Fake, 'root'],
  ])('%s', (_label, fake, reason) => {
    const r = launch(fake, ['x']);
    expect(r.status).toBe(0);
    expect(r.args).toEqual(['--no-sandbox', 'x']);
    expect(r.envValue).toBe('unset');
    const lines = r.stderr.split('\n').filter((l) => l !== '');
    expect(lines.length).toBe(1);
    expect(lines[0]).toMatch(/^site-vantage: /);
    expect(lines[0]).toContain(`理由: ${reason}`);
    expect(lines[0]).toContain('SETUP.md §9');
  });
});

describe('UT-3906 起動の包みは利用者の --no-sandbox に従い、確かめを流さない', () => {
  it('--no-sandbox x の 1 回だけで起こし、unshare を呼ばない', () => {
    const r = launch({ unshare: 'caps' }, ['--no-sandbox', 'x']);
    expect(r.args).toEqual(['--no-sandbox', 'x']);
    expect(r.called).toBe(false);
    expect(r.stderr).toBe('');
  });
});
