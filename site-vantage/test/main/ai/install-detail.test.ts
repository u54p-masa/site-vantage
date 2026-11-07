// install-detail.ts(詳細設計 §15.5.8)。uv・curl の標準エラーの行を段の中の細かい進みへ直す純関数と、送りすぎの抑え。
import { describe, expect, it } from 'vitest';
import { DetailThrottle, InstallDetailReader, installToolOf, parseCurlProgress, parseUvLine, startDetail } from '../../../src/main/ai/install-detail.ts';

describe('UT-7900 子の種類と起こした直後の細かい進み', () => {
  it('uv・curl.exe・tar.exe・setup-*.sh を流す wsl.exe・他を見分け、tar は展開・curl は 0 %・スクリプトは名前だけを出す', () => {
    expect(installToolOf('C:\\Program Files\\SiteVantage\\resources\\uv\\uv.exe', ['venv'])).toBe('uv');
    expect(installToolOf('/opt/sv/uv', ['pip', 'sync'])).toBe('uv');
    expect(installToolOf('C:\\Windows\\System32\\curl.exe', [])).toBe('curl');
    expect(installToolOf('C:\\Windows\\System32\\tar.exe', ['-x'])).toBe('tar');
    const setup = ['-d', 'SiteVantage-Inference', '-u', 'root', '--exec', '/bin/bash', '/mnt/c/Users/x/versions/1.2.3/wsl/setup-root.sh', '1.2.3'];
    expect(installToolOf('C:\\Windows\\System32\\wsl.exe', setup)).toBe('script');
    expect(installToolOf('C:\\Windows\\System32\\wsl.exe', ['--import', 'x'])).toBe('other');
    expect(installToolOf('C:\\x\\python.exe', ['-m', 'sv_inference'])).toBe('other');
    expect(startDetail('tar', [])).toEqual({ kind: 'extract' });
    expect(startDetail('curl', [])).toEqual({ kind: 'fetchFile', percent: 0 });
    expect(startDetail('script', setup)).toEqual({ kind: 'script', name: 'setup-root.sh' });
    expect(startDetail('uv', ['venv'])).toBeNull();
    expect(startDetail('other', [])).toBeNull();
  });
});

describe('UT-7901 uv venv の行', () => {
  it('Python の本体の取得は名前と MiB、Using CPython・Creating virtual environment は venv、Downloaded cpython は捨てる', () => {
    expect(parseUvLine('Downloading cpython-3.12.16-linux-x86_64-gnu (download) (32.9MiB)')).toEqual({ kind: 'python', name: 'cpython-3.12.16-linux-x86_64-gnu', sizeMiB: 32.9 });
    expect(parseUvLine(' Downloaded cpython-3.12.16-linux-x86_64-gnu (download)')).toBeNull();
    expect(parseUvLine('Using CPython 3.12.16')).toEqual({ kind: 'venv' });
    expect(parseUvLine('Creating virtual environment at: .venv')).toEqual({ kind: 'venv' });
    const r = new InstallDetailReader('uv');
    expect(r.line('Downloading cpython-3.12.16-windows-x86_64-none (download) (20.5MiB)\r')).toEqual({ kind: 'python', name: 'cpython-3.12.16-windows-x86_64-none', sizeMiB: 20.5 });
    expect(r.line('Creating virtual environment at: C:\\Users\\someone\\AppData\\Local\\SiteVantage\\inference\\versions\\1.2.3\\.venv')).toEqual({ kind: 'venv' });
  });
});

describe('UT-7902 uv pip sync の行', () => {
  it('Resolved・Downloading・Downloaded・Building・Prepared・Installed を読み、他の行は null', () => {
    expect(parseUvLine('Resolved 1 package in 116ms')).toEqual({ kind: 'resolve', total: 1 });
    expect(parseUvLine('Resolved 87 packages in 1.20s')).toEqual({ kind: 'resolve', total: 87 });
    expect(parseUvLine('Downloading numpy (15.8MiB)')).toEqual({ kind: 'downloadStart', name: 'numpy', sizeMiB: 15.8 });
    expect(parseUvLine('Downloading torch (2.4GiB)')).toEqual({ kind: 'downloadStart', name: 'torch', sizeMiB: 2457.6 });
    expect(parseUvLine('Downloading tqdm (76.5KiB)')).toEqual({ kind: 'downloadStart', name: 'tqdm', sizeMiB: 0.1 });
    expect(parseUvLine(' Downloaded numpy')).toEqual({ kind: 'downloadDone', name: 'numpy' });
    expect(parseUvLine('Building sam3 @ file:///C:/x/sam3')).toEqual({ kind: 'prepare', name: 'sam3' });
    expect(parseUvLine('Prepared 1 package in 513ms')).toEqual({ kind: 'install', total: 1 });
    expect(parseUvLine('Installed 12 packages in 29ms')).toEqual({ kind: 'installDone', total: 12 });
    for (const other of ['Uninstalled 3 packages in 1ms', ' + numpy==2.2.6', ' - six==1.16.0', 'DEBUG uv 0.13.7', 'error: Failed to fetch: https://pypi.org/simple/x hf_abcdefghijklmn', '', 'Downloading ../../etc/passwd (1MiB)'])
      expect(parseUvLine(other), other).toBeNull();
  });

  it('色の印は外して読む', () => {
    expect(parseUvLine('\u001b[1mResolved\u001b[0m 3 packages in 10ms')).toEqual({ kind: 'resolve', total: 3 });
  });
});

describe('UT-7903 取得の数と今取っている物', () => {
  it('取り始めと取り終わりを数え、取っている物があればいちばん新しく始めた物を出す', () => {
    const r = new InstallDetailReader('uv');
    expect(r.line('Resolved 5 packages in 100ms')).toEqual({ kind: 'resolve', total: 5 });
    expect(r.line('Downloading torch (2400.0MiB)')).toEqual({ kind: 'download', name: 'torch', sizeMiB: 2400, done: 0, total: 1 });
    expect(r.line('Downloading numpy (15.8MiB)')).toEqual({ kind: 'download', name: 'numpy', sizeMiB: 15.8, done: 0, total: 2 });
    expect(r.line(' Downloaded numpy')).toEqual({ kind: 'download', name: 'torch', sizeMiB: 2400, done: 1, total: 2 });
    expect(r.line(' Downloaded torch')).toEqual({ kind: 'download', name: 'torch', done: 2, total: 2 });
    // 始めていない物の取り終わりは数えない。
    expect(r.line(' Downloaded six')).toBeNull();
    expect(r.line('Prepared 2 packages in 3s')).toEqual({ kind: 'install', total: 2 });
    expect(r.line('Installed 5 packages in 1s')).toEqual({ kind: 'installDone', done: 5, total: 5 });
  });

  it('WSL2 のスクリプトの中の uv の行も読み、他の子の行は読まない', () => {
    expect(new InstallDetailReader('script').line('Resolved 2 packages in 1ms')).toEqual({ kind: 'resolve', total: 2 });
    expect(new InstallDetailReader('other').line('Resolved 2 packages in 1ms')).toBeNull();
    expect(new InstallDetailReader('tar').line('Downloading numpy (1MiB)')).toBeNull();
  });
});

describe('UT-7904 curl の進み', () => {
  it('--progress-bar の 1 区切りから percent を読み、整数に切り下げる。読めない行は null', () => {
    expect(parseCurlProgress('######                                                     8.4%')).toBe(8.4);
    expect(parseCurlProgress('#################################################### 100.0%')).toBe(100);
    expect(parseCurlProgress('  0.0%')).toBe(0);
    expect(parseCurlProgress('12,5%')).toBe(12.5);
    for (const other of ['curl: (22) The requested URL returned error: 404', '##########', '', '250%', 'Warning: hf_abcdefghijk'])
      expect(parseCurlProgress(other), other).toBeNull();
    const r = new InstallDetailReader('curl');
    expect(r.line('#####   37.9%')).toEqual({ kind: 'fetchFile', percent: 37 });
    expect(r.line('curl: (6) Could not resolve host: github.com')).toBeNull();
  });
});

describe('UT-7906 送りすぎの抑え', () => {
  it('同じ細かい進みは送らず、fetchFile は 1 % 刻み・250 ms 以上の間隔だけを送り、100 % は必ず送る', () => {
    let t = 0;
    const f = new DetailThrottle(() => t);
    expect(f.accept({ kind: 'venv' })).toBe(true);
    expect(f.accept({ kind: 'venv' })).toBe(false);
    expect(f.accept({ kind: 'resolve', total: 3 })).toBe(true);
    expect(f.accept({ kind: 'fetchFile', percent: 0 })).toBe(true);
    t = 100;
    expect(f.accept({ kind: 'fetchFile', percent: 5 })).toBe(false); // 250 ms に満たない
    t = 300;
    expect(f.accept({ kind: 'fetchFile', percent: 5 })).toBe(true);
    t = 700;
    expect(f.accept({ kind: 'fetchFile', percent: 5 })).toBe(false); // 同じ値
    expect(f.accept({ kind: 'fetchFile', percent: 4 })).toBe(false); // 戻る値
    t = 710;
    expect(f.accept({ kind: 'fetchFile', percent: 100 })).toBe(true); // 終わりは間隔を問わない
  });
});
