// scripts/package/launcher.ts・launcher.nsi(詳細設計 §1.6。)。
import { createHash, randomBytes } from 'node:crypto';
import { existsSync, mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { PackageError } from '../../../scripts/package/fetch.ts';
import { ARCHIVE_OPTIONS, archiveName, buildLauncher, exeName, launcherId, makensisArgs, packArchive, payloadStats, version4, type ArchiveLike, type LauncherInput } from '../../../scripts/package/launcher.ts';
import { put } from './fixtures.ts';

const nsi = readFileSync(join(process.cwd(), 'scripts/package/launcher.nsi'), 'utf8');

/** 関数(Function 名 〜 FunctionEnd)の本文。 */
function fn(name: string): string {
  const start = nsi.indexOf(`Function ${name}\n`);
  expect(start, name).toBeGreaterThanOrEqual(0);
  return nsi.slice(start, nsi.indexOf('FunctionEnd', start));
}

const section = nsi.slice(nsi.indexOf('\nSection\n'), nsi.indexOf('SectionEnd'));

/** 本文の中で文字列が出てくる順を確かめる。 */
function expectOrder(body: string, parts: readonly string[]): void {
  let from = 0;
  for (const part of parts) {
    const at = body.indexOf(part, from);
    expect(at, part).toBeGreaterThanOrEqual(0);
    from = at + part.length;
  }
}

const input: LauncherInput = {
  script: '/a/launcher.nsi',
  id: '0123456789abcdef',
  version: '0.4.0',
  archive: '/w/check/a.7z',
  stats: { files: 12, bytes: 3456 },
  splashImage: '/a/splash.bmp',
  splashAlpha: '/a/splash.bgra',
  outFile: '/w/out/x.exe',
  stdUtilsNsh: '/n/StdUtils.nsh',
  pluginsDir: '/p/plugins',
};

let root: string;
beforeEach(() => {
  root = mkdtempSync(join(tmpdir(), 'be-launcher-'));
});
afterEach(() => {
  rmSync(root, { recursive: true, force: true });
});

describe('は展開済みフォルダを check/ の書庫にし、Nsis7z が読める形を指定する', () => {
  it('全体', async () => {
    const calls: unknown[][] = [];
    const bytes = randomBytes(1000);
    const archive: ArchiveLike = async (format, outFile, dir, options) => {
      calls.push([format, outFile, dir, options]);
      put(outFile, bytes);
    };
    const check = join(root, 'check');
    const out = await packArchive(archive, '/w/win-unpacked', check, '0.4.0');
    expect(out).toBe(join(check, 'site-vantage-0.4.0-x64.nsis.7z'));
    expect(calls).toEqual([['7z', out, '/w/win-unpacked', { withoutDir: true, compression: 'normal', installTimeDecodable: true }]]);
    expect(ARCHIVE_OPTIONS.installTimeDecodable).toBe(true);
    expect(readFileSync(out).equals(bytes)).toBe(true);
    expect([archiveName('1.2.3'), exeName('1.2.3')]).toEqual(['site-vantage-1.2.3-x64.nsis.7z', 'site-vantage-1.2.3-win-x64.exe']);
  });
});

describe('は書庫ができなければ止める', () => {
  it('全体', async () => {
    const check = join(root, 'check');
    await expect(packArchive(async () => undefined, '/w/u', check, '0.4.0')).rejects.toThrow(new PackageError(`書庫ができませんでした: ${join(check, 'site-vantage-0.4.0-x64.nsis.7z')}`));
  });
});

describe('UT-340 展開の間の画像 splash.bmp は app-logo のロゴから作った 24 ビット・無圧縮の 420 × 200 の BMP で、splash.bgra はそのピクセルごとのアルファ(詳細設計 §1.6)', () => {
  const bmp = readFileSync(join(process.cwd(), 'scripts/package/splash.bmp'));
  const bgra = readFileSync(join(process.cwd(), 'scripts/package/splash.bgra'));
  /** 24 ビット・無圧縮の BMP の画素(行は下から上、各行は 4 バイトに詰める)。 */
  const pixel = (x: number, y: number): [number, number, number] => {
    const [w, h, offset] = [bmp.readInt32LE(18), bmp.readInt32LE(22), bmp.readUInt32LE(10)];
    const stride = Math.ceil((w * 3) / 4) * 4;
    const at = offset + (h - 1 - y) * stride + x * 3;
    return [bmp[at + 2]!, bmp[at + 1]!, bmp[at]!];
  };
  const near = (p: [number, number, number], q: [number, number, number], tol: number): boolean => p.every((v, i) => Math.abs(v - q[i]!) <= tol);

  it('ヘッダが BM・420 × 200・24 ビット・圧縮 0 で、.onGUIInit が BgImage で出してアルファで描き直し、makensis に -DSPLASH_IMAGE と -DSPLASH_ALPHA を渡す', () => {
    // .onGUIInit は silent では呼ばれず、展開が要らないときは .onInit が silent にする。
    expectOrder(fn('.onInit'), ['Call IsReady', '${If} $0 == 1\n    SetSilent silent\n']);
    // 背景の窓を WS_EX_LAYERED にし、ピクセルごとのアルファ(ShowAlphaSplash)で出す。出せなければ黒の色キーの透過(2026-11-07)。
    expectOrder(fn('.onGUIInit'), ['File /oname=$PLUGINSDIR\\splash.bmp "${SPLASH_IMAGE}"', 'File /oname=$PLUGINSDIR\\splash.bgra "${SPLASH_ALPHA}"', 'BgImage::SetBg', 'BgImage::Redraw', 'FindWindow $0 "NSISBGImage"', 'IntOp $1 $1 | 0x80000', 'Call ShowAlphaSplash', 'Pop $1', '${If} $1 != 1', 'user32::SetLayeredWindowAttributes(i r0, i 0, i 0, i 1)', 'StrCpy $SplashShown 1']);
    // ShowAlphaSplash: 中央へ → 上の行からの 32 ビットの DIB → splash.bgra を読む → UpdateLayeredWindow(ULW_ALPHA) → 片付け。
    expectOrder(fn('ShowAlphaSplash'), ['GetSystemMetrics(i 0)', 'GetSystemMetrics(i 1)', 'SetWindowPos(p r0, p 0, i R0, i R1, i ${SPLASH_W}, i ${SPLASH_H}, i 0x14)', '*(i 40, i ${SPLASH_W}, i -${SPLASH_H}, &i2 1, &i2 32, i 0, i ${SPLASH_BYTES}', 'CreateDIBSection', 'CreateFileW(w "$PLUGINSDIR\\splash.bgra"', 'ReadFile(p R6, p R4, i ${SPLASH_BYTES}', '${AndIf} $R7 = ${SPLASH_BYTES}', '*(&i1 0, &i1 0, &i1 255, &i1 1)', 'UpdateLayeredWindow(p r0, p 0, p 0, p R8, p R6, p R0, i 0, p R1, i 2)i.R9', 'DeleteDC', 'DeleteObject', 'ReleaseDC', 'Exch $R9']);
    expect(nsi).toContain('!define SPLASH_W 420');
    expect(nsi).toContain('!define SPLASH_H 200');
    expect(nsi).toContain('!define SPLASH_BYTES 336000');
    expect(nsi.match(/BgImage::SetBg/g)?.length).toBe(1);
    expect(makensisArgs(input)).toContain('-DSPLASH_IMAGE=/a/splash.bmp');
    expect(makensisArgs(input)).toContain('-DSPLASH_ALPHA=/a/splash.bgra');
    expect(bmp.subarray(0, 2).toString('latin1')).toBe('BM');
    expect([bmp.readInt32LE(18), bmp.readInt32LE(22), bmp.readUInt16LE(28), bmp.readUInt32LE(30)]).toEqual([420, 200, 24, 0]);
  });

  it('四隅が透過の色キーの黒 #000000 で、ロゴの赤 #d7261e と板の白の画素を持ち、make_splash.py が app-logo.ts とフォントと地の色を名指しする', () => {
    const bg: [number, number, number] = [0, 0, 0];
    for (const [x, y] of [[0, 0], [419, 0], [0, 199], [419, 199]] as const) expect(pixel(x, y), `${x},${y}`).toEqual(bg);
    let red = 0;
    let white = 0;
    for (let y = 0; y < 200; y++)
      for (let x = 0; x < 420; x++) {
        const p = pixel(x, y);
        if (near(p, [0xd7, 0x26, 0x1e], 24)) red++;
        if (near(p, [0xff, 0xff, 0xff], 8)) white++;
      }
    expect(red).toBeGreaterThan(1000);
    expect(white).toBeGreaterThan(5000);
    const script = readFileSync(join(process.cwd(), 'scripts/package/make_splash.py'), 'utf8');
    expect(script).toContain("'app-logo.ts'");
    expect(script).toContain("'Anton-Regular.woff2'");
    expect(script).toContain("'#000000'");
    expect(script).toContain('W, H = 420, 200');
  });

  it('splash.bgra は 420 × 200 × 4 バイトの premultiplied BGRA で、四隅が透明、縁に半透明の画素があり、BMP は同じ絵を黒に合成したもの', () => {
    expect(bgra.length).toBe(420 * 200 * 4);
    const px = (x: number, y: number): [number, number, number, number] => {
      const at = (y * 420 + x) * 4;
      return [bgra[at]!, bgra[at + 1]!, bgra[at + 2]!, bgra[at + 3]!];
    };
    for (const [x, y] of [[0, 0], [419, 0], [0, 199], [419, 199]] as const) expect(px(x, y), `${x},${y}`).toEqual([0, 0, 0, 0]);
    let partial = 0;
    let opaque = 0;
    let overAlpha = 0;
    let mismatch = 0;
    for (let y = 0; y < 200; y++)
      for (let x = 0; x < 420; x++) {
        const [b, g, r, a] = px(x, y);
        // premultiplied: 色はアルファを超えない。
        if (Math.max(b, g, r) > a) overAlpha++;
        if (a === 255) opaque++;
        else if (a > 0) partial++;
        // BMP は黒に合成した絵(premultiplied の色がそのまま)。画素ごとに expect すると 5 秒の制限に掛かるので数えて 1 回で見る。
        if (a === 255 || a === 0) {
          const [pr, pg, pb] = pixel(x, y);
          if (pr !== r || pg !== g || pb !== b) mismatch++;
        }
      }
    expect(overAlpha).toBe(0);
    expect(mismatch).toBe(0);
    expect(opaque).toBeGreaterThan(20000);
    expect(partial).toBeGreaterThan(1000);
    const script = readFileSync(join(process.cwd(), 'scripts/package/make_splash.py'), 'utf8');
    expect(script).toContain('--default-background-color=00000000');
    expect(script).toContain("'splash.bgra'");
    expect(script).toContain("convert('RGBa')");
  });
});

describe('は書庫の sha256 の先頭 16 桁で、payloadStats は全ファイルの数と大きさの合計を返す', () => {
  it('全体', async () => {
    const a = join(root, 'a.7z');
    const b = join(root, 'b.7z');
    put(a, 'one');
    put(b, 'two');
    expect(await launcherId(a)).toBe(createHash('sha256').update('one').digest('hex').slice(0, 16));
    expect(await launcherId(a)).not.toBe(await launcherId(b));
    const tree = join(root, 'tree');
    put(join(tree, 'x.bin'), Buffer.alloc(10));
    put(join(tree, 'd', 'y.bin'), Buffer.alloc(20));
    put(join(tree, 'd', 'e', 'empty'), '');
    expect(payloadStats(tree)).toEqual({ files: 3, bytes: 30 });
  });
});

describe('は launcher.nsi が使う定義をちょうど渡し、警告を誤りにする', () => {
  it('全体', () => {
    const args = makensisArgs(input);
    expect(args).toEqual([
      '-WX',
      '-INPUTCHARSET',
      'UTF8',
      '-DAPP_ID=0123456789abcdef',
      '-DAPP_VERSION=0.4.0',
      '-DAPP_VERSION4=0.4.0.0',
      '-DAPP_ARCHIVE=/w/check/a.7z',
      '-DAPP_FILE_COUNT=12',
      '-DAPP_BYTES=3456',
      '-DSPLASH_IMAGE=/a/splash.bmp',
      '-DSPLASH_ALPHA=/a/splash.bgra',
      '-DOUT_FILE=/w/out/x.exe',
      '-DSTDUTILS_NSH=/n/StdUtils.nsh',
      '-X!addplugindir /x86-unicode "/p/plugins/x86-unicode"',
      '/a/launcher.nsi',
    ]);
    // launcher.nsi が参照する、自分で定義していない ${名前} と渡す定義の集合が一致する。
    const passed = new Set(args.filter((a) => a.startsWith('-D')).map((a) => a.slice(2, a.indexOf('='))));
    const used = new Set([...nsi.matchAll(/\$\{([A-Z][A-Z0-9_]+)\}/g)].map((m) => m[1] as string));
    for (const own of ['APP_EXE', 'READY_MARK', 'SPLASH_W', 'SPLASH_H', 'SPLASH_BYTES']) used.delete(own);
    expect(used).toEqual(passed);
  });
});

describe('は makensis の失敗と exe の無いことで止める', () => {
  it('全体', async () => {
    const outFile = join(root, 'x.exe');
    const seen: unknown[][] = [];
    const ok = async (command: string, a: readonly string[], options: { readonly cwd: string }) => {
      seen.push([command, a, options.cwd]);
      put(outFile, 'exe');
      return { status: 0, stdout: '' };
    };
    await buildLauncher('/m/makensis', { ...input, outFile }, ok, '/w');
    expect(seen).toEqual([['/m/makensis', makensisArgs({ ...input, outFile }), '/w']]);
    await expect(buildLauncher('/m/makensis', { ...input, outFile }, async () => ({ status: 2, stdout: 'warning 9100' }), '/w')).rejects.toThrow(new PackageError('makensis が失敗しました(終了コード 2)\nwarning 9100'));
    const missing = join(root, 'none.exe');
    await expect(buildLauncher('/m/makensis', { ...input, outFile: missing }, async () => ({ status: 0, stdout: '' }), '/w')).rejects.toThrow(new PackageError(`makensis が exe を出しませんでした: ${missing}`));
    expect(existsSync(missing)).toBe(false);
  });
});

describe('は初回だけ tmp-<pid> で展開して改名し、2 回目は展開せず、終わっても消さない', () => {
  it('a 展開先と、展開するかの判定', () => {
    expectOrder(fn('.onInit'), ['StrCpy $Root "$LOCALAPPDATA\\site-vantage"', 'StrCpy $INSTDIR "$Root\\app-${APP_ID}"']);
    expectOrder(fn('IsReady'), ['${If} ${FileExists} "$INSTDIR\\${READY_MARK}"', '${AndIf} ${FileExists} "$INSTDIR\\${APP_EXE}"', 'Push 1', 'Push 0']);
    expectOrder(section, ['Call IsReady', '${If} $0 != 1', 'Call Extract', '${EndIf}', 'Call CleanOthers']);
    expect(nsi).not.toContain('$TEMP');
  });

  it('b 展開の順: 開いたままの .lock → 書庫 → 数と大きさの確かめ → 印 → .lock を閉じる → 改名', () => {
    expectOrder(fn('Extract'), [
      'StrCpy $Work "$Root\\tmp-$Pid"',
      'RMDir /r "$Work"',
      'FileOpen $Lock "$Work\\.lock" w',
      'SetCompress off',
      'File /oname=$Work\\.payload.7z "${APP_ARCHIVE}"',
      'SetCompress auto',
      'Nsis7z::Extract "$Work\\.payload.7z"',
      'Delete "$Work\\.payload.7z"',
      '${GetSize} "$Work" "/S=0B /G=1" $R1 $R2 $R3',
      'IntOp $R3 ${APP_FILE_COUNT} + 1',
      '${OrIf} $R1 != "${APP_BYTES}"',
      'Call FailExtract',
      'FileOpen $R1 "$Work\\${READY_MARK}" w',
      'FileClose $Lock',
      'Delete "$Work\\.lock"',
      'SetOutPath "$EXEDIR"',
      'Rename "$Work" "$INSTDIR"',
    ]);
  });

  it('c 改名できないとき: 先に終えた起動を使い、やり直し、それでもだめなら tmp から起こす', () => {
    expectOrder(fn('Extract'), ['Rename "$Work" "$INSTDIR"', 'Call IsReady', 'RMDir /r "$Work"', '${If} $R1 >= 20', 'Sleep 500', 'StrCpy $INSTDIR "$Work"']);
  });

  it('d 掃除は改名できたフォルダだけを消し、今の版を外す', () => {
    expectOrder(fn('Retire'), ['Rename "$R0" "$R1"', '${IfNot} ${Errors}', 'RMDir /r "$R1"']);
    expect(fn('Retire')).toContain('StrCpy $R1 "$Root\\del-$Pid-$Retired"');
    const clean = fn('CleanOthers');
    expectOrder(clean, ['${AndIf} $R3 != "$INSTDIR"', '${If} $R4 == "app-"', '${OrIf} $R4 == "tmp-"', 'Call Retire', '${ElseIf} $R4 == "del-"', 'RMDir /r "$R3"']);
    // app-・tmp- を改名せずに消す行が無い(消すのは Retire の中の改名の後と、del-・自分の tmp だけ)。
    expect([...nsi.matchAll(/RMDir \/r "([^"]+)"/g)].map((m) => m[1]).sort()).toEqual(['$R1', '$R3', '$Work', '$Work', '$Work'].sort());
  });

  it('e 起動: 環境変数 3 つ、引数と終了コードを渡し、終わっても展開先を消さない', () => {
    expectOrder(section, [
      '("PORTABLE_EXECUTABLE_DIR", "$EXEDIR")',
      '("PORTABLE_EXECUTABLE_FILE", "$EXEPATH")',
      '("PORTABLE_EXECUTABLE_APP_FILENAME", "site-vantage")',
      '${StdUtils.GetAllParameters} $R0 0',
      'Call CloseSplash',
      'SetOutPath "$INSTDIR"',
      `ExecWait '"$INSTDIR\\\${APP_EXE}" $R0' $0`,
      'SetErrorLevel $0',
    ]);
    expect(section).not.toContain('RMDir');
    expect(nsi).toContain('CRCCheck off');
    expect(nsi).toContain('RequestExecutionLevel user');
  });
});

describe('は 4 つの数にそろえ、数で始まらない版で止める', () => {
  it('全体', () => {
    expect(['1', '0.1.0', '1.2.3.4', '1.2.3.4.5', '1.2.3-beta.1'].map(version4)).toEqual(['1.0.0.0', '0.1.0.0', '1.2.3.4', '1.2.3.4', '1.2.3.0']);
    expect(() => version4('beta')).toThrow(new PackageError('版の形が読めません: beta'));
  });
});

describe('.lock が開けないとき閉じず、失敗の終わり方は tmp を消して終了コード 1', () => {
  it('全体', () => {
    expectOrder(fn('Extract'), ['FileOpen $Lock "$Work\\.lock" w', '${If} ${Errors}', 'StrCpy $Lock ""', 'Call FailExtract']);
    expectOrder(fn('FailExtract'), ['${If} $Lock != ""', 'FileClose $Lock', 'Call CloseSplash', 'SetOutPath "$EXEDIR"', 'RMDir /r "$Work"', 'MessageBox', 'SetErrorLevel 1', 'Quit']);
    // メッセージは silent でも出す(/SD を付けると silent で出ない)。
    expect(nsi).not.toContain('/SD ');
  });
});

describe('UT-337 launcher の版の 4 桁と makensis の引数', () => {
  it.each(['1.2.3', '1.2.3-rc.1'])('%s', (version) => {
    expect(version4(version)).toBe('1.2.3.0');
    const args = makensisArgs({ script: '/a/launcher.nsi', id: '0123456789abcdef', version, archive: `/w/${archiveName(version)}`, stats: { files: 1, bytes: 2 }, splashImage: '/a/splash.bmp', splashAlpha: '/a/splash.bgra', outFile: `/w/${exeName(version)}`, stdUtilsNsh: '/n/StdUtils.nsh', pluginsDir: '/p' });
    expect(args).toContain('-DAPP_VERSION4=1.2.3.0');
    expect(args.at(-1)).toBe('/a/launcher.nsi');
    expect(args.some((a) => a.includes('site-vantage'))).toBe(true);
    expect(args.filter((a) => /\bnode\b/i.test(a))).toEqual([]);
  });
});
