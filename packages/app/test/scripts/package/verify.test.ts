// scripts/package/verify.ts(詳細設計 §1.6)。7za は偽物にし、確かめる木は一時フォルダに合成する。
import { createHash, randomBytes } from 'node:crypto';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, symlinkSync, unlinkSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { crc32 } from 'node:zlib';
import { afterEach, describe, expect, it } from 'vitest';
import type { RunLike } from '../../../scripts/package/stage.ts';
import { unzipSync } from 'fflate';
import { packageInference } from '../../../scripts/package-inference.ts';
import { DECODER_WASM_FILES, DECODER_WASM_SOURCES } from '../../../src/main/ai/image-decode.ts';
import { manifestJson } from '../../main/ai/install-fixtures.ts';
import { APP_FILES, INFERENCE_FILE_RE, SEVEN_Z_SIGNATURE, TEST_HOOK_STRINGS, findEmbedded, listArchive, nativeKind, readPeMachine, verifyArtifact, verifyInferenceBundle, verifyUnpacked, type VerifyItem } from '../../../scripts/package/verify.ts';
import { stageInference } from '../../../scripts/package/inference-bundle.ts';
import { zipSync } from 'fflate';
import { V, inferenceSource, pe, put, storedZip } from './fixtures.ts';

const dirs: string[] = [];
afterEach(() => {
  for (const d of dirs.splice(0)) rmSync(d, { recursive: true, force: true });
});
const tmp = (): string => {
  const d = mkdtempSync(join(tmpdir(), 'sv-verify-'));
  dirs.push(d);
  return d;
};

/** 正しい展開済みフォルダと Electron の zip。 */
function goodTree() {
  const root = tmp();
  const unpacked = join(root, 'win-unpacked');
  const exe = pe(0x8664, randomBytes(64));
  put(join(unpacked, 'site-vantage.exe'), exe);
  for (const f of APP_FILES) put(join(unpacked, 'resources/app', f), `// ${f}`);
  put(join(unpacked, 'resources/build-info.json'), JSON.stringify(V));
  const electronZip = join(root, 'electron.zip');
  writeFileSync(electronZip, storedZip({ 'electron.exe': exe }));
  return { unpacked, electronZip, input: { unpacked, electronZip, buildInfo: V } };
}
const items = (problems: readonly { readonly item: VerifyItem }[]): Set<VerifyItem> => new Set(problems.map((p) => p.item));

describe('実行形式の見分け', () => {
  it('readPeMachine は machine を分け、PE でなければ null', () => {
    expect([0x8664, 0x14c, 0xaa64, 0x1c0].map((m) => readPeMachine(pe(m)))).toEqual(['x64', 'x86', 'arm64', 'other']);
    expect(readPeMachine(Buffer.from('MZ', 'latin1'))).toBeNull();
  });
  it('nativeKind は ELF と Mach-O を見分ける', () => {
    expect(nativeKind(Buffer.from([0x7f, 0x45, 0x4c, 0x46]))).toBe('elf');
    expect(nativeKind(Buffer.from([0xcf, 0xfa, 0xed, 0xfe]))).toBe('macho');
    expect(nativeKind(pe(0x8664))).toBeNull();
    expect(nativeKind(Buffer.from([0x7f]))).toBeNull();
  });
});

describe('findEmbedded', () => {
  it('書庫の写しの位置を返し、違えば null', () => {
    const archive = Buffer.concat([SEVEN_Z_SIGNATURE, Buffer.from([1, 2, 3])]);
    expect(findEmbedded(Buffer.concat([Buffer.from([9, 9]), archive, Buffer.from([8])]), archive)).toBe(2);
    expect(findEmbedded(Buffer.concat([SEVEN_Z_SIGNATURE, Buffer.from([1, 2, 4])]), archive)).toBeNull();
    expect(findEmbedded(archive, Buffer.from([1, 2, 3, 4, 5, 6]))).toBeNull();
  });
});

describe('listArchive', () => {
  it('ファイルのパス・大きさ・CRC を読み、フォルダを除く。7za の失敗で止める', async () => {
    const out = 'Path = x.7z\nType = 7z\n\n----------\nPath = a\\b.txt\nSize = 3\nAttributes = A\nCRC = 0000000A\n\nPath = dir\nSize = 0\nAttributes = D\nCRC =\n\n';
    const run: RunLike = async (_c, args) => ({ status: 0, stdout: args[0] === 'l' ? out : '' });
    expect(await listArchive('x.7z', '7za', run, '/')).toEqual([{ path: 'a/b.txt', size: 3, crc: 10 }]);
    await expect(listArchive('x.7z', '7za', async () => ({ status: 2, stdout: '' }), '/')).rejects.toThrow('7za t');
  });
});

describe('verifyUnpacked', () => {
  it('正しい木で外れ 0', async () => {
    expect(await verifyUnpacked(goodTree().input)).toEqual([]);
  });

  it('箇条を 1 つずつ壊すとその箇条だけが外れる', async () => {
    const cases: [VerifyItem, (t: ReturnType<typeof goodTree>) => void][] = [
      ['site-vantage.exe', (t) => put(join(t.unpacked, 'site-vantage.exe'), pe(0x8664, randomBytes(64)))],
      ['app の置き場', (t) => unlinkSync(join(t.unpacked, 'resources/app/dist/main/main.mjs'))],
      ['依存', (t) => put(join(t.unpacked, 'resources/app/node_modules/a/index.js'), 'a')],
      ['ELF・Mach-O・リンク', (t) => put(join(t.unpacked, 'resources/app/x.bin'), Buffer.from([0x7f, 0x45, 0x4c, 0x46]))],
      ['ELF・Mach-O・リンク', (t) => symlinkSync('package.json', join(t.unpacked, 'resources/app/l'))],
      ['map・d.ts', (t) => put(join(t.unpacked, 'resources/app/dist/main/main.mjs.map'), '{}')],
      ['試験の口', (t) => put(join(t.unpacked, 'resources/app/dist/main/main.mjs'), `x=${TEST_HOOK_STRINGS[0]}`)],
      ['出自の記録', (t) => put(join(t.unpacked, 'resources/build-info.json'), JSON.stringify({ ...V, commit: 'x' }))],
      ['出自の記録', (t) => put(join(t.unpacked, 'resources/build-info.json'), 'x')],
    ];
    for (const [item, breakIt] of cases) {
      const t = goodTree();
      breakIt(t);
      expect(items(await verifyUnpacked(t.input)), item).toEqual(new Set([item]));
    }
  });
});

describe('verifyArtifact', () => {
  /** 正しい exe と書庫。7za は展開済みフォルダと同じ中身を答える。 */
  function artifact() {
    const root = tmp();
    const unpacked = join(root, 'u');
    const body = Buffer.from('hello');
    put(join(unpacked, 'a.txt'), body);
    const archiveBytes = Buffer.concat([SEVEN_Z_SIGNATURE, Buffer.from([1, 2, 3])]);
    const checkDir = join(root, 'check');
    put(join(checkDir, 'x.nsis.7z'), archiveBytes);
    const exe = join(root, 'o.exe');
    put(exe, Buffer.concat([pe(0x14c), archiveBytes]));
    const listing = `----------\nPath = a.txt\nSize = ${body.length}\nAttributes = A\nCRC = ${crc32(body).toString(16).toUpperCase()}\n\n`;
    const run: RunLike = async (_c, args) => ({ status: 0, stdout: args[0] === 'l' ? `head\n${listing}` : '' });
    return { exe, maxBytes: 1_000_000, checkDir, unpacked, sevenZip: '7za', run };
  }

  it('正しければ外れ 0', async () => {
    expect(await verifyArtifact(artifact())).toEqual([]);
  });
  it('大きさの超過と exe の不在は外側の exe の外れ', async () => {
    expect(items(await verifyArtifact({ ...artifact(), maxBytes: 1 }))).toEqual(new Set(['外側の exe']));
    const a = artifact();
    unlinkSync(a.exe);
    expect(items(await verifyArtifact(a))).toEqual(new Set(['外側の exe']));
  });
  it('中身の食い違いと 7za の失敗は書庫の外れで、投げない', async () => {
    const a = artifact();
    put(join(a.unpacked, 'b.txt'), 'x');
    expect(items(await verifyArtifact(a))).toEqual(new Set(['書庫']));
    expect(items(await verifyArtifact({ ...artifact(), run: () => Promise.reject(new Error('x')) }))).toEqual(new Set(['書庫']));
  });
});

const hookProblems = async (t: ReturnType<typeof goodTree>) => (await verifyUnpacked(t.input)).filter((p) => p.item === '試験の口');

describe('UT-333 verify は束に試験の口の文字列があれば落とす', () => {
  it.each([
    ['b __siteVantageTest', '__siteVantageTest'],
    ['c SITE_VANTAGE_TEST_HOOKS', 'SITE_VANTAGE_TEST_HOOKS'],
  ])('%s は失敗し、見つけた文字列を名指しする', async (_label, word) => {
    const t = goodTree();
    put(join(t.unpacked, 'resources/app/dist/main/main.mjs'), `const x = "${word}";`);
    const problems = await hookProblems(t);
    expect(problems.length).toBe(1);
    expect(problems[0]!.detail).toContain(word);
  });

  it('a 文字列が無ければ通る', async () => {
    expect(await hookProblems(goodTree())).toEqual([]);
  });
});

describe('UT-W90 verify の走査で空のフォルダと入れ子を通す', () => {
  it('a 空のフォルダは通る', async () => {
    const t = goodTree();
    mkdirSync(join(t.unpacked, 'resources/app/dist/main/empty'));
    expect(await verifyUnpacked(t.input)).toEqual([]);
  });

  it('b 3 段下のファイルの文字列で失敗する', async () => {
    const t = goodTree();
    put(join(t.unpacked, 'resources/app/dist/main/a/b/c/x.mjs'), '__siteVantageTest');
    expect((await hookProblems(t)).length).toBe(1);
  });
});

describe('UT-375 verify は読み取りの口の名前とレンダラの束も検査する', () => {
  it.each(['memoryBudget', 'tokenStats', 'ipcLog', 'secretProbe', '[secret:', '__siteVantageTestRenderer'])('%s がレンダラの束にあれば失敗する', async (word) => {
    const t = goodTree();
    put(join(t.unpacked, 'resources/app/dist/renderer/browser/main-ABC.js'), `var x = "${word}";`);
    const problems = await hookProblems(t);
    expect(problems.length).toBe(1);
    expect(problems[0]!.detail).toContain('dist/renderer/browser/main-ABC.js');
  });

  it('allowlist のように通常のコードにも現れる語は名指ししない', () => {
    expect(TEST_HOOK_STRINGS).not.toContain('allowlist');
    for (const w of ['memoryBudget', 'tokenStats', 'ipcLog', 'secretProbe']) expect(TEST_HOOK_STRINGS).toContain(w);
  });
});

describe('UT-1324 verify は 3D モデルの試験の口の文字列を束に見つけたら落とし、2 つの wasm が無ければ落とす', () => {
  it('a 2 つの .wasm があり口の文字列が無ければ通る', async () => {
    const t = goodTree();
    expect(APP_FILES).toContain('dist/renderer/browser/wasm/web-ifc/web-ifc.wasm');
    expect(APP_FILES).toContain('dist/renderer/browser/wasm/occt/occt-import-js.wasm');
    expect(await verifyUnpacked(t.input)).toEqual([]);
  });

  it.each([
    ['b storageFault', 'storageFault', 'dist/main/main.mjs'],
    ['c SITE_VANTAGE_TEST_STORAGE', 'SITE_VANTAGE_TEST_STORAGE', 'dist/main/main.mjs'],
    ['d memory-storage', 'memory-storage', 'dist/renderer/browser/main-ABC.js'],
  ])('%s は失敗して文字列とファイルを名指しする', async (_label, word, file) => {
    const t = goodTree();
    put(join(t.unpacked, 'resources/app', file), `// src/main/model3d/x.ts\nvar x = "${word}";`);
    const problems = await hookProblems(t);
    expect(problems.length).toBe(1);
    expect(problems[0]!.detail).toContain(word);
    expect(problems[0]!.detail).toContain(file);
  });

  it('e occt-import-js.wasm が無ければ失敗して無いファイルを名指しする', async () => {
    const t = goodTree();
    unlinkSync(join(t.unpacked, 'resources/app/dist/renderer/browser/wasm/occt/occt-import-js.wasm'));
    const problems = await verifyUnpacked(t.input);
    expect(problems.map((p) => p.item)).toEqual(['app の置き場']);
    expect(problems[0]!.detail).toContain('occt-import-js.wasm');
  });
});

describe('UT-1799 ビルドは pano-worker と .wasm を置き、verify と推論の部品の配布物を検査する', () => {
  it('a build の esbuild の設定に pano-worker.ts の入口(出力 dist/main/pano-worker.mjs)があり、.wasm を dist/main/wasm/ へ写す', () => {
    const src = readFileSync(join(process.cwd(), 'scripts/build.ts'), 'utf8');
    expect(src).toMatch(/entryPoints: \[join\(appRoot, 'src\/main\/ai\/pano-worker\.ts'\)\], outfile: join\(appRoot, 'dist\/main\/pano-worker\.mjs'\), platform: 'node'/);
    expect(src).toMatch(/copyFileSync\(join\(appRoot, DECODER_WASM_SOURCES\[format\]\), join\(appRoot, 'dist\/main\/wasm', DECODER_WASM_FILES\[format\]\)\)/);
    // 写す元が node_modules に在り、名前が APP_FILES と同じ。
    for (const format of ['jpeg', 'webp'] as const) {
      expect(existsSync(join(process.cwd(), DECODER_WASM_SOURCES[format])), format).toBe(true);
      expect(APP_FILES).toContain(`dist/main/wasm/${DECODER_WASM_FILES[format]}`);
    }
    expect(APP_FILES).toContain('dist/main/pano-worker.mjs');
  });

  it('b .wasm があり Python と重みが無いときだけ通る', async () => {
    expect(await verifyUnpacked(goodTree().input)).toEqual([]);
    const noWasm = goodTree();
    unlinkSync(join(noWasm.unpacked, 'resources/app/dist/main/wasm/webp_dec.wasm'));
    const missing = await verifyUnpacked(noWasm.input);
    expect(missing.map((p) => p.item)).toEqual(['app の置き場']);
    expect(missing[0]!.detail).toContain('webp_dec.wasm');
    for (const file of ['resources/app/inference/src/sv_inference/server.py', 'resources/app/x/segment.py', 'resources/models/sam3.1.safetensors', 'resources/app/q.gguf', 'resources/app/m.pt']) {
      const t = goodTree();
      put(join(t.unpacked, file), 'x');
      const problems = await verifyUnpacked(t.input);
      expect(problems.map((p) => p.item), file).toEqual(['推論の部品']);
      expect(problems[0]!.detail).toContain(file);
    }
    // CAD 変換の部品の置き場の .py は推論の部品の項目で咎めない(verifyCadBundle が見る。詳細設計 §67.1.5)。
    const cad = goodTree();
    put(join(cad.unpacked, 'resources/cad/src/sv_cad/convert.py'), 'x');
    expect(await verifyUnpacked(cad.input)).toEqual([]);
    // 名前に .py を含むだけのファイルは咎めない。
    const near = goodTree();
    put(join(near.unpacked, 'resources/app/dist/renderer/browser/copy.pyramid.js'), 'x');
    expect(await verifyUnpacked(near.input)).toEqual([]);
    expect(INFERENCE_FILE_RE.test('locales/pt-BR.pak')).toBe(false);
  });

  it('c 6 ファイル(CPU のみの形の lock 2 本と面張りの見本の基準を含む。§17.7.12)の一時フォルダで package-inference を流すと、manifest.json の files が 6 ファイルの SHA-256 で manifest.json 自身を含まない', () => {
    const source = tmp();
    const bodies: Record<string, string> = {
      'pyproject.toml': '[project]\n',
      'src/sv_inference/__main__.py': 'print(1)\n',
      'requirements-win.lock': 'x==1\n',
      'requirements-cpu-win.lock': 'y==1\n',
      'requirements-cpu-linux.lock': 'z==1\n',
      'samples/mesh/reference.json': '{"faces":1}\n',
    };
    for (const [f, body] of Object.entries(bodies)) put(join(source, f), body);
    const { files: _files, version: _version, ...base } = manifestJson();
    const out = tmp();
    const r = packageInference({ source, base, version: '1.2.3', out });
    expect(r.zipPath).toBe(join(out, 'site-vantage-inference-1.2.3.zip'));
    const sha = (s: string): string => createHash('sha256').update(s).digest('hex');
    expect(r.manifest.files).toEqual(Object.fromEntries(Object.entries(bodies).map(([f, b]) => [f, sha(b)])));
    const zip = unzipSync(readFileSync(r.zipPath));
    expect(Object.keys(zip).sort()).toEqual(['manifest.json', ...Object.keys(bodies)].sort());
    const manifest = JSON.parse(new TextDecoder().decode(zip['manifest.json'])) as { files: Record<string, string> };
    expect(Object.keys(manifest.files)).not.toContain('manifest.json');
    expect(manifest.files).toEqual(r.manifest.files);
  });
});

describe('UT-2819 組み立ての確かめで同梱の配布物を確かめる(UT-W1501 の verifyInferenceBundle の分岐)', () => {
  const staged = (): { dir: string; zip: string } => {
    const work = tmp();
    const r = stageInference(inferenceSource(tmp()), work);
    return { dir: join(work, 'resources', 'inference'), zip: r.zipPath };
  };
  const rezip = (zip: string, edit: (entries: Record<string, Uint8Array>) => void): void => {
    const entries = unzipSync(readFileSync(zip));
    edit(entries);
    writeFileSync(zip, zipSync(entries));
  };
  const items = (dir: string, version = '0.4.0') => verifyInferenceBundle({ dir, version });

  it('a. そのままなら外れが無い', () => {
    expect(items(staged().dir)).toEqual([]);
  });

  it('b〜h. 中身の差し替え・余分な項目・余分なファイル・ガイドの不一致・版・重み・置き場の不在は外れ', () => {
    const cases: [string, (s: { dir: string; zip: string }) => string | undefined][] = [
      ['b 中身', (s) => void rezip(s.zip, (e) => void (e['pyproject.toml'] = new TextEncoder().encode('x')))],
      ['c 項目', (s) => void rezip(s.zip, (e) => void (e['extra.txt'] = new Uint8Array(1)))],
      ['d ファイル', (s) => void writeFileSync(join(s.dir, 'other.txt'), 'x')],
      ['e ガイド', (s) => void writeFileSync(join(s.dir, 'SETUP.md'), 'changed')],
      ['f 版', () => '0.5.0'],
      ['g 重み', (s) => void rezip(s.zip, (e) => void (e['models/w.gguf'] = new Uint8Array(1)))],
      ['h 置き場', (s) => void rmSync(s.dir, { recursive: true })],
    ];
    for (const [name, edit] of cases) {
      const s = staged();
      const version = edit(s) ?? '0.4.0';
      const problems = items(s.dir, version);
      expect(problems.length, name).toBeGreaterThan(0);
      expect(new Set(problems.map((p) => p.item)), name).toEqual(new Set(['推論の部品']));
    }
  });

  it('UT-W1501 zip を読めない・manifest が無い・ガイドの無い置き場も外れ', () => {
    const broken = staged();
    writeFileSync(broken.zip, 'not a zip');
    expect(items(broken.dir).map((p) => p.detail).join()).toContain('zip として読めません');
    const noManifest = staged();
    rezip(noManifest.zip, (e) => void delete e['manifest.json']);
    expect(items(noManifest.dir).map((p) => p.detail).join()).toContain('検証に通りません');
    const noGuide = staged();
    rmSync(join(noGuide.dir, 'SETUP.md'));
    expect(items(noGuide.dir).map((p) => p.detail).join()).toContain('SETUP.md がありません');
    const missingEntry = staged();
    rezip(missingEntry.zip, (e) => void delete e['pyproject.toml']);
    expect(items(missingEntry.dir).map((p) => p.detail).join()).toContain('manifest の pyproject.toml がありません');
  });
});

describe('UT-7965 組み立ての確かめは同梱の配布物に面張りの見本の基準が無ければ外れにする(詳細設計 §15.5.6・§17.7.12)', () => {
  it('zip から samples/mesh/reference.json を除くと、項目 推論の部品の外れに基準の名前が出る', () => {
    const work = tmp();
    const r = stageInference(inferenceSource(tmp()), work);
    const dir = join(work, 'resources', 'inference');
    expect(verifyInferenceBundle({ dir, version: '0.4.0' })).toEqual([]);
    const entries = unzipSync(readFileSync(r.zipPath));
    delete entries['samples/mesh/reference.json'];
    writeFileSync(r.zipPath, zipSync(entries));
    const problems = verifyInferenceBundle({ dir, version: '0.4.0' });
    expect(problems.filter((p) => p.detail.includes('面張りの見本の基準 samples/mesh/reference.json'))).toEqual([{ item: '推論の部品', detail: 'site-vantage-inference-0.4.0.zip に面張りの見本の基準 samples/mesh/reference.json がありません' }]);
  });
});

describe('UT-9343 配布物の app の置き場に bundle の読み取りプロセスの束(dist/main/bundle-reader.mjs)が要る(詳細設計 §72.6.6)', () => {
  it('ビルドがその名前で出力し、APP_FILES に在り、無ければ verify が app の置き場の問題にする', async () => {
    const src = readFileSync(join(process.cwd(), 'scripts/build.ts'), 'utf8');
    expect(src).toMatch(/entryPoints: \[join\(appRoot, 'src\/main\/bundle\/reader\/reader-entry\.ts'\)\], outfile: join\(appRoot, 'dist\/main\/bundle-reader\.mjs'\)/);
    expect(APP_FILES).toContain('dist/main/bundle-reader.mjs');
    const tree = goodTree();
    expect(await verifyUnpacked(tree.input)).toEqual([]);
    unlinkSync(join(tree.unpacked, 'resources/app/dist/main/bundle-reader.mjs'));
    const missing = await verifyUnpacked(tree.input);
    expect(missing.map((p) => p.item)).toEqual(['app の置き場']);
    expect(missing[0]!.detail).toContain('bundle-reader.mjs');
  });
});

describe('UT-9757 配布物の app の置き場に重なりの整理の worker の束(dist/main/overlap-worker.mjs)が要る(詳細設計 §74.2.4)', () => {
  it('ビルドが読み取りプロセスの隣にその名前で出力し、APP_FILES に在り、無ければ verify が app の置き場の問題にする', async () => {
    const src = readFileSync(join(process.cwd(), 'scripts/build.ts'), 'utf8');
    expect(src).toMatch(/entryPoints: \[join\(appRoot, 'src\/main\/bundle\/reader\/overlap-worker\.ts'\)\], outfile: join\(appRoot, 'dist\/main\/overlap-worker\.mjs'\)/);
    expect(APP_FILES).toContain('dist/main/overlap-worker.mjs');
    const tree = goodTree();
    expect(await verifyUnpacked(tree.input)).toEqual([]);
    unlinkSync(join(tree.unpacked, 'resources/app/dist/main/overlap-worker.mjs'));
    const missing = await verifyUnpacked(tree.input);
    expect(missing.map((p) => p.item)).toEqual(['app の置き場']);
    expect(missing[0]!.detail).toContain('overlap-worker.mjs');
  });
});

describe('UT-9835 配布物の app の置き場に上面図の worker の束(dist/main/top-view-worker.mjs)が要る(詳細設計 §76.1.3)', () => {
  it('ビルドが読み取りプロセスの隣にその名前で出力し、APP_FILES に在り、無ければ verify が app の置き場の問題にする', async () => {
    const src = readFileSync(join(process.cwd(), 'scripts/build.ts'), 'utf8');
    expect(src).toMatch(/entryPoints: \[join\(appRoot, 'src\/main\/bundle\/reader\/top-view-worker\.ts'\)\], outfile: join\(appRoot, 'dist\/main\/top-view-worker\.mjs'\)/);
    expect(APP_FILES).toContain('dist/main/top-view-worker.mjs');
    const tree = goodTree();
    expect(await verifyUnpacked(tree.input)).toEqual([]);
    unlinkSync(join(tree.unpacked, 'resources/app/dist/main/top-view-worker.mjs'));
    const missing = await verifyUnpacked(tree.input);
    expect(missing.map((p) => p.item)).toEqual(['app の置き場']);
    expect(missing[0]!.detail).toContain('top-view-worker.mjs');
  });
});

describe('UT-9483 verify は resources の下の node_modules を resources/bundle-tools/node_modules の 1 か所だけ許し、Electron の束が bundle-tools の中も @img/sharp も指さないことを見る(詳細設計 §73.10)', () => {
  const deps = async (t: ReturnType<typeof goodTree>) => (await verifyUnpacked(t.input)).filter((p) => p.item === '依存');
  it('a resources/bundle-tools/node_modules(入れ子を含む)は通る', async () => {
    const t = goodTree();
    put(join(t.unpacked, 'resources/bundle-tools/node_modules/sharp/package.json'), '{}');
    put(join(t.unpacked, 'resources/bundle-tools/node_modules/a/node_modules/b/package.json'), '{}');
    expect(await verifyUnpacked(t.input)).toEqual([]);
  });
  it.each([
    ['b resources/app/node_modules', 'resources/app/node_modules/x/index.js'],
    ['c resources/bundle-tools/cli/node_modules/x', 'resources/bundle-tools/cli/node_modules/x/index.js'],
    ['d resources/node_modules', 'resources/node_modules/x/index.js'],
    ['e resources/bundle-tools/node/node_modules', 'resources/bundle-tools/node/node_modules/x/index.js'],
  ])('%s は依存の外れ 1 件', async (_label, file) => {
    const t = goodTree();
    put(join(t.unpacked, file), 'x');
    const got = await deps(t);
    expect(got).toHaveLength(1);
    expect(got[0]?.detail).toContain(file.replace(/\/x\/index\.js$/, ''));
  });
  it("f main の束に 'bundle-tools/node_modules' があれば依存の外れ。パスの組み立ての 'bundle-tools' だけなら通る", async () => {
    const t = goodTree();
    put(join(t.unpacked, 'resources/app/dist/main/main.mjs'), "const d = join(resourcesPath, 'bundle-tools', 'cli', 'dist', 'main.js');");
    expect(await deps(t)).toEqual([]);
    put(join(t.unpacked, 'resources/app/dist/main/bundle-reader.mjs'), 'import "../../bundle-tools/node_modules/sharp/lib/index.js";');
    const got = await deps(t);
    expect(got).toHaveLength(1);
    expect(got[0]?.detail).toContain('bundle-reader.mjs');
  });
  it("g main の束に '@img/sharp' があれば依存の外れ(bundle-tools の中を指さなくても)", async () => {
    const t = goodTree();
    put(join(t.unpacked, 'resources/app/dist/main/main.mjs'), 'const sharp = require("@img/sharp-linux-x64/sharp.node");');
    const got = await deps(t);
    expect(got).toHaveLength(1);
    expect(got[0]?.detail).toContain('main.mjs');
    expect(got[0]?.detail).toContain('@img/sharp');
  });
});
