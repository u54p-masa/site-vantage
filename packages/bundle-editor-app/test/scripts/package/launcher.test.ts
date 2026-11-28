// scripts/package/launcher.ts・launcher.nsi(詳細設計 §3.18.1・§4.30・§5.28.1。test-unit/app-package.yml の UT-690・UT-W216、test-unit/app-main.yml の UT-1620・UT-2046〜UT-2049・UT-W354・UT-W355)。
import { createHash, randomBytes } from 'node:crypto';
import { existsSync, mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { PackageError } from '../../../scripts/package/fetch.ts';
import { ARCHIVE_OPTIONS, archiveName, buildLauncher, exeName, launcherId, makensisArgs, packArchive, payloadStats, version4, type ArchiveLike, type LauncherInput } from '../../../scripts/package/launcher.ts';
import { put } from './fixtures.ts';

const nsi = readFileSync(join(process.cwd(), 'packages/bundle-editor-app/scripts/package/launcher.nsi'), 'utf8');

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

describe('UT-690 packArchive は展開済みフォルダを check/ の書庫にし、Nsis7z が読める形を指定する', () => {
  it('UT-690', async () => {
    const calls: unknown[][] = [];
    const bytes = randomBytes(1000);
    const archive: ArchiveLike = async (format, outFile, dir, options) => {
      calls.push([format, outFile, dir, options]);
      put(outFile, bytes);
    };
    const check = join(root, 'check');
    const out = await packArchive(archive, '/w/win-unpacked', check, '0.4.0');
    expect(out).toBe(join(check, 'bundle-editor-0.4.0-x64.nsis.7z'));
    expect(calls).toEqual([['7z', out, '/w/win-unpacked', { withoutDir: true, compression: 'normal', installTimeDecodable: true }]]);
    expect(ARCHIVE_OPTIONS.installTimeDecodable).toBe(true);
    expect(readFileSync(out).equals(bytes)).toBe(true);
    expect([archiveName('1.2.3'), exeName('1.2.3')]).toEqual(['bundle-editor-1.2.3-x64.nsis.7z', 'bundle-editor-1.2.3-win-x64.exe']);
  });
});

describe('UT-W216 packArchive は書庫ができなければ止める', () => {
  it('UT-W216', async () => {
    const check = join(root, 'check');
    await expect(packArchive(async () => undefined, '/w/u', check, '0.4.0')).rejects.toThrow(new PackageError(`書庫ができませんでした: ${join(check, 'bundle-editor-0.4.0-x64.nsis.7z')}`));
  });
});

describe('UT-1620 展開中の画像は展開するときだけ出し、置いてある BMP は 24 ビット・無圧縮で 420×200', () => {
  it('UT-1620', () => {
    // .onGUIInit は silent では呼ばれず、展開が要らないときは .onInit が silent にする。
    expectOrder(fn('.onInit'), ['Call IsReady', '${If} $0 == 1\n    SetSilent silent\n']);
    expectOrder(fn('.onGUIInit'), ['File /oname=$PLUGINSDIR\\splash.bmp "${SPLASH_IMAGE}"', 'BgImage::SetBg', 'BgImage::Redraw', 'StrCpy $SplashShown 1']);
    expect(nsi.match(/BgImage::SetBg/g)?.length).toBe(1);
    expect(makensisArgs(input)).toContain('-DSPLASH_IMAGE=/a/splash.bmp');
    const bmp = readFileSync(join(process.cwd(), 'packages/bundle-editor-app/scripts/package/splash.bmp'));
    expect(bmp.subarray(0, 2).toString('latin1')).toBe('BM');
    expect([bmp.readInt32LE(18), bmp.readInt32LE(22), bmp.readUInt16LE(28), bmp.readUInt32LE(30)]).toEqual([420, 200, 24, 0]);
  });
});

describe('UT-2046 launcherId は書庫の sha256 の先頭 16 桁で、payloadStats は全ファイルの数と大きさの合計を返す', () => {
  it('UT-2046', async () => {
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

describe('UT-2047 makensisArgs は launcher.nsi が使う定義をちょうど渡し、警告を誤りにする', () => {
  it('UT-2047', () => {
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
      '-DOUT_FILE=/w/out/x.exe',
      '-DSTDUTILS_NSH=/n/StdUtils.nsh',
      '-X!addplugindir /x86-unicode "/p/plugins/x86-unicode"',
      '/a/launcher.nsi',
    ]);
    // launcher.nsi が参照する、自分で定義していない ${名前} と渡す定義の集合が一致する。
    const passed = new Set(args.filter((a) => a.startsWith('-D')).map((a) => a.slice(2, a.indexOf('='))));
    const used = new Set([...nsi.matchAll(/\$\{([A-Z][A-Z0-9_]+)\}/g)].map((m) => m[1] as string));
    for (const own of ['APP_EXE', 'READY_MARK']) used.delete(own);
    expect(used).toEqual(passed);
  });
});

describe('UT-2048 buildLauncher は makensis の失敗と exe の無いことで止める', () => {
  it('UT-2048', async () => {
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

describe('UT-2049 launcher.nsi は初回だけ tmp-<pid> で展開して改名し、2 回目は展開せず、終わっても消さない', () => {
  it('a 展開先と、展開するかの判定', () => {
    expectOrder(fn('.onInit'), ['StrCpy $Root "$LOCALAPPDATA\\bundle-editor"', 'StrCpy $INSTDIR "$Root\\app-${APP_ID}"']);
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
      '("PORTABLE_EXECUTABLE_APP_FILENAME", "bundle-editor")',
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

describe('UT-W354 version4 は 4 つの数にそろえ、数で始まらない版で止める', () => {
  it('UT-W354', () => {
    expect(['1', '0.1.0', '1.2.3.4', '1.2.3.4.5', '1.2.3-beta.1'].map(version4)).toEqual(['1.0.0.0', '0.1.0.0', '1.2.3.4', '1.2.3.4', '1.2.3.0']);
    expect(() => version4('beta')).toThrow(new PackageError('版の形が読めません: beta'));
  });
});

describe('UT-W355 展開の失敗の枝: .lock が開けないとき閉じず、失敗の終わり方は tmp を消して終了コード 1', () => {
  it('UT-W355', () => {
    expectOrder(fn('Extract'), ['FileOpen $Lock "$Work\\.lock" w', '${If} ${Errors}', 'StrCpy $Lock ""', 'Call FailExtract']);
    expectOrder(fn('FailExtract'), ['${If} $Lock != ""', 'FileClose $Lock', 'Call CloseSplash', 'SetOutPath "$EXEDIR"', 'RMDir /r "$Work"', 'MessageBox', 'SetErrorLevel 1', 'Quit']);
    // メッセージは silent でも出す(/SD を付けると silent で出ない)。
    expect(nsi).not.toContain('/SD ');
  });
});
