// manifest.ts(詳細設計 §15.5.2、タスク §4.2 の 10)。
import { writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { isPackagePath, ocrModels, parseManifest, parseManifestText, readManifest, samModelIds } from '../../../src/main/ai/manifest.ts';
import { useTmp } from '../helpers.ts';
import { GB, MODEL_IDS, manifestJson } from './install-fixtures.ts';

const tmp = useTmp();
type Json = Record<string, unknown>;
const clone = (v: Json): Json => JSON.parse(JSON.stringify(v)) as Json;
/** 1 か所だけ変えた manifest。 */
const tweak = (fn: (m: Json) => void): Json => {
  const m = clone(manifestJson());
  fn(m);
  return m;
};
const models = (m: Json) => m['models'] as Json[];
const tiers = (m: Json) => m['tiers'] as Json[];
const llama = (m: Json) => m['llama'] as Json;

describe('parseManifest', () => {
  it('UT-1665 manifest.json の正しい形を受ける', () => {
    const r = parseManifest(manifestJson());
    expect(r.ok).toBe(true);
    if (!r.ok) return;
    const m = r.manifest;
    expect(m).toMatchObject({ format: 1, version: '1.2.3', apiVersion: 1, disk: { env: 6_000_000_000, temp: 1_000_000_000 } });
    expect(Object.keys(m.files)).toEqual(['pyproject.toml', 'src/sv_inference/__main__.py', 'requirements-win.lock']);
    expect(m.compat.native.minDriverCuda).toBe('12.6');
    expect(m.models.map((x) => x.licenseUrl.slice(0, 22))).toContain('https://github.com/Qwe');
    expect(m.models.find((x) => x.id === MODEL_IDS.q2)!.include).toEqual(['Qwen3VL-2B-Instruct-Q8_0.gguf', 'mmproj-Qwen3VL-2B-Instruct-Q8_0.gguf']);
    expect(m.models.find((x) => x.id === MODEL_IDS.sam)!.include).toBeNull();
    expect(m.llama!.wsl).toBeNull();
    expect(m.llama!.native.url).toMatch(/^https:\/\/github\.com\/ggml-org\/llama\.cpp\/releases\/download\//);
    // 段の閾値は manifest の値(アプリの定数でない)。
    expect(m.tiers.map((t) => [t.tier, t.residency, t.gpuMiB, t.ramMiB])).toEqual([
      [1, 'swap', 3.5 * GB, 16 * GB],
      [2, 'swap', 4.5 * GB, 16 * GB],
      [3, 'swap', 7 * GB, 16 * GB],
      [4, 'together', 20 * GB, 32 * GB],
    ]);
    const other = parseManifest(tweak((x) => (tiers(x)[0]!['gpuMiB'] = 1234)));
    expect(other.ok && other.manifest.tiers[0]!.gpuMiB).toBe(1234);
    expect(r.ok && samModelIds(m)).toEqual([MODEL_IDS.sam]);
    const withWsl = parseManifest(tweak((x) => (llama(x)['wsl'] = { tag: 'b12063', url: 'https://github.com/ggml-org/llama.cpp/releases/download/b12063/x.tar.gz', sha256: 'f'.repeat(64) })));
    expect(withWsl.ok && withWsl.manifest.llama!.wsl?.tag).toBe('b12063');
  });

  it('UT-1666 manifest.json の形の違いは理由 manifest', () => {
    const bad: [string, Json | string][] = [
      ['a', tweak((m) => (m['format'] = 2))],
      ['b', tweak((m) => (m['version'] = '1.2'))],
      ['c1', tweak((m) => (models(m)[0]!['licenseUrl'] = 'http://huggingface.co/x'))],
      ['c2', tweak((m) => (models(m)[0]!['licenseUrl'] = 'https://huggingface.co.evil.example/x'))],
      ['c3', tweak((m) => (models(m)[0]!['licenseUrl'] = 'https://example.com/x'))],
      ['d', tweak((m) => (tiers(m)[0]!['residency'] = 'other'))],
      ['e', tweak((m) => (tiers(m)[0]!['gpuMiB'] = -1))],
      ['f', tweak((m) => delete m['files'])],
      ['g', '{not json'],
      ['h', tweak((m) => ((llama(m)['native'] as Json)['url'] = 'https://github.com/evil/llama.cpp/releases/download/x.zip'))],
      ['i1', tweak((m) => (models(m)[1]!['include'] = ['../x']))],
      ['i2', tweak((m) => (models(m)[1]!['include'] = ['a/b']))],
      ['i3', tweak((m) => (models(m)[1]!['include'] = ['a\\b']))],
    ];
    for (const [name, v] of bad) expect(typeof v === 'string' ? parseManifestText(v) : parseManifest(v), name).toEqual({ ok: false, reason: 'manifest' });
  });
});

describe('manifest の検証の分岐', () => {
  it('UT-W921 各キーを欠く・型を違える。models と tiers を空にする', () => {
    const top = ['format', 'version', 'apiVersion', 'files', 'compat', 'models', 'llama', 'tiers', 'disk', 'wslImage'];
    const cases: Json[] = [
      ...top.map((k) => tweak((m) => delete m[k])),
      tweak((m) => (m['extra'] = 1)),
      tweak((m) => (m['apiVersion'] = 0)),
      tweak((m) => (m['apiVersion'] = '1')),
      tweak((m) => (m['files'] = {})),
      tweak((m) => (m['files'] = [])),
      tweak((m) => (m['files'] = { 'a.py': 'A'.repeat(64) })),
      tweak((m) => (m['files'] = { 'manifest.json': 'a'.repeat(64) })),
      tweak((m) => (m['compat'] = { native: { table: 't', minDriverCuda: 'x' }, wsl: { table: 't', minDriverCuda: '12.6' } })),
      tweak((m) => (m['compat'] = { native: { table: 't', minDriverCuda: '12.6' } })),
      tweak((m) => (m['models'] = [])),
      tweak((m) => (m['models'] = 'x')),
      tweak((m) => models(m).push(clone(models(m)[0]!))),
      ...['id', 'repo', 'revision', 'licenseName', 'licenseUrl', 'gated', 'quant', 'sizeBytes'].map((k) => tweak((m) => delete models(m)[0]![k])),
      tweak((m) => (models(m)[0]!['revision'] = 'main')),
      tweak((m) => (models(m)[0]!['repo'] = 'noslash')),
      tweak((m) => (models(m)[0]!['gated'] = 'yes')),
      tweak((m) => (models(m)[0]!['quant'] = 5)),
      tweak((m) => (models(m)[0]!['sizeBytes'] = 1.5)),
      tweak((m) => (models(m)[1]!['include'] = [])),
      tweak((m) => (models(m)[1]!['include'] = 'a.gguf')),
      tweak((m) => (models(m)[0]!['extra'] = 1)),
      tweak((m) => (llama(m)['native'] = null)),
      tweak((m) => ((llama(m)['native'] as Json)['sha256'] = 'x')),
      tweak((m) => ((llama(m)['native'] as Json)['tag'] = '../b1')),
      tweak((m) => (m['tiers'] = 'x')),
      tweak((m) => (tiers(m)[0]!['tier'] = 5)),
      tweak((m) => (tiers(m)[1]!['tier'] = 1)),
      tweak((m) => (tiers(m)[0]!['qwen'] = 'unknown')),
      tweak((m) => (tiers(m)[0]!['ramMiB'] = 0)),
      tweak((m) => tiers(m).push({ tier: 1, qwen: MODEL_IDS.q2, residency: 'swap', gpuMiB: 1, ramMiB: 1 })),
      tweak((m) => (m['disk'] = { env: -1, temp: 0 })),
      tweak((m) => (m['wslImage'] = { url: 'http://x', sha256: 'a'.repeat(64) })),
      tweak((m) => (m['wslImage'] = { url: 'https://x/a b', sha256: 'a'.repeat(64) })),
    ];
    for (const c of cases) expect(parseManifest(c), JSON.stringify(c).slice(0, 80)).toEqual({ ok: false, reason: 'manifest' });
    // 段の表が空は受ける(判定で語の指示だけになる)。
    expect(parseManifest(tweak((m) => (m['tiers'] = []))).ok).toBe(true);
    expect(parseManifest(tweak((m) => (models(m)[1]!['include'] = null))).ok).toBe(true);
    expect(parseManifest(null).ok).toBe(false);
  });

  it('UT-W921 files のキーと読み込み', () => {
    for (const ok of ['a.py', 'src/sv_inference/x.py', 'wsl/setup-root.sh']) expect(isPackagePath(ok), ok).toBe(true);
    for (const bad of ['', '../x', 'a/../b', '/abs', 'C:/x', 'c:x', 'a\\b', 'a//b', './a', 'a/', 'a\u0001b', 'x'.repeat(513)]) expect(isPackagePath(bad), bad).toBe(false);
    const dir = tmp();
    expect(readManifest(join(dir, 'none.json'))).toEqual({ ok: false, reason: 'manifest' });
    writeFileSync(join(dir, 'm.json'), JSON.stringify(manifestJson()));
    expect(readManifest(join(dir, 'm.json')).ok).toBe(true);
  });
});

describe('manifest の ocr(詳細設計 §16.4.6)', () => {
  const OCR_ROWS = [
    ['pp-ocrv5-mobile-det', 'PaddlePaddle/PP-OCRv5_mobile_det'],
    ['pp-ocrv5-server-rec', 'PaddlePaddle/PP-OCRv5_server_rec'],
    ['pp-lcnet-textline-ori', 'PaddlePaddle/PP-LCNet_x1_0_textline_ori'],
  ] as const;
  /** ocr の節を持つ manifest(lock は files に在る)。 */
  const withOcr = (fn: (m: Json) => void = () => undefined): Json => {
    const m = clone(manifestJson());
    m['files'] = { ...(m['files'] as Json), 'ocr/requirements-win.lock': 'c'.repeat(64), 'ocr/requirements-linux.lock': 'd'.repeat(64) };
    for (const [id, repo] of OCR_ROWS) models(m).push({ id, repo, revision: 'e'.repeat(40), licenseName: 'Apache-2.0', licenseUrl: `https://huggingface.co/${repo}`, gated: false, quant: null, sizeBytes: 5_000_000, kind: 'ocr' });
    m['ocr'] = { requirements: { native: 'ocr/requirements-win.lock', wsl: 'ocr/requirements-linux.lock' }, models: OCR_ROWS.map(([id]) => id) };
    (m['compat'] as Record<string, Json>)['native']!['ocr'] = 'paddleocr 3.7.0 / paddlepaddle 3.2.2';
    fn(m);
    return m;
  };

  it('UT-1981 manifest の ocr の節は requirements とモデルの ID を確かめる', () => {
    const a = parseManifest(withOcr()); // a
    expect(a.ok).toBe(true);
    if (!a.ok) return;
    expect(a.manifest.ocr).toEqual({ requirements: { native: 'ocr/requirements-win.lock', wsl: 'ocr/requirements-linux.lock' }, models: OCR_ROWS.map(([id]) => id) });
    expect(ocrModels(a.manifest).map((m) => [m.id, m.repo, m.kind])).toEqual(OCR_ROWS.map(([id, repo]) => [id, repo, 'ocr']));
    expect(samModelIds(a.manifest)).toEqual([MODEL_IDS.sam]); // OCR のモデルは SAM の重みに数えない
    expect(a.manifest.compat.native.ocr).toBe('paddleocr 3.7.0 / paddlepaddle 3.2.2');
    expect(a.manifest.compat.wsl.ocr).toBeUndefined();
    const b = parseManifest(manifestJson()); // b. 持たない(OCR を選べない)
    expect(b.ok && b.manifest.ocr).toBeNull();
    expect(b.ok && ocrModels(b.manifest)).toEqual([]);
    expect(b.ok && b.manifest.models.every((m) => m.kind === undefined)).toBe(true);
    const ocrOf = (m: Json) => m['ocr'] as Json;
    const bad: [string, Json][] = [
      ['c', withOcr((m) => (ocrOf(m)['models'] = ['pp-ocrv5-mobile-det', 'pp-ocrv5-server-rec', 'unknown']))],
      ['c', withOcr((m) => (ocrOf(m)['models'] = ['pp-ocrv5-mobile-det', 'pp-ocrv5-server-rec', MODEL_IDS.sam]))],
      ['c', withOcr((m) => (ocrOf(m)['models'] = ['pp-ocrv5-mobile-det', 'pp-ocrv5-server-rec']))], // 行の 1 つを指さない
      ['c', withOcr((m) => (ocrOf(m)['models'] = ['pp-ocrv5-mobile-det', 'pp-ocrv5-mobile-det', 'pp-ocrv5-server-rec']))],
      ['c', withOcr((m) => (ocrOf(m)['models'] = []))],
      ['d', withOcr((m) => (models(m).at(-1)!['repo'] = 'someone/PP-LCNet_x1_0_textline_ori'))],
      ['e', withOcr((m) => ((ocrOf(m)['requirements'] as Json)['native'] = 'ocr/missing.lock'))],
      ['e', withOcr((m) => ((ocrOf(m)['requirements'] as Json)['wsl'] = '../requirements-linux.lock'))],
      ['形', withOcr((m) => (ocrOf(m)['extra'] = 1))],
      ['形', withOcr((m) => ((ocrOf(m)['requirements'] as Json)['mac'] = 'x'))],
      ['形', withOcr((m) => (models(m)[0]!['kind'] = 'sam'))],
      ['形', withOcr((m) => (delete m['ocr']))], // kind ocr の行だけがある
      ['形', withOcr((m) => (tiers(m)[0]!['qwen'] = 'pp-ocrv5-server-rec'))], // 段の qwen に OCR のモデル
      ['形', withOcr((m) => ((m['compat'] as Record<string, Json>)['wsl']!['ocr'] = ''))],
    ];
    for (const [name, value] of bad) expect(parseManifest(value), name).toEqual({ ok: false, reason: 'manifest' });
    expect(parseManifest(withOcr((m) => (m['ocr'] = null))).ok).toBe(false); // 行があるのに節が null
    expect(parseManifest({ ...manifestJson(), ocr: null }).ok).toBe(true);
  });
});

describe('UT-7952 manifest の llama の cudart(詳細設計 §15.5.9)', () => {
  const U = 'https://github.com/ggml-org/llama.cpp/releases/download/b12063/';
  const withRuntime = (cudart: unknown): Record<string, unknown> => {
    const m = manifestJson();
    const l = m['llama'] as { native: Record<string, unknown> };
    return { ...m, llama: { native: { ...l.native, cudart }, wsl: null } };
  };
  it('a. 無ければ省き、在れば url と sha256 を読む', () => {
    const a = parseManifest(manifestJson());
    expect(a.ok && a.manifest.llama!.native.cudart).toBe(undefined);
    const b = parseManifest(withRuntime({ url: `${U}cudart-llama-bin-win-cuda-12.4-x64.zip`, sha256: 'a'.repeat(64) }));
    expect(b.ok && b.manifest.llama!.native.cudart).toEqual({ url: `${U}cudart-llama-bin-win-cuda-12.4-x64.zip`, sha256: 'a'.repeat(64) });
  });
  it('b. 取得先が llama.cpp の公式のリリースでない・SHA-256 の形が違う・余分なキー・null は manifest', () => {
    for (const cudart of [
      { url: 'https://example.com/cudart.zip', sha256: 'a'.repeat(64) },
      { url: `${U}cudart.zip`, sha256: 'A'.repeat(64) },
      { url: `${U}cudart.zip`, sha256: 'a'.repeat(64), tag: 'b1' },
      { url: `${U}cudart.zip` },
      null,
    ]) {
      expect(parseManifest(withRuntime(cudart)), JSON.stringify(cudart)).toEqual({ ok: false, reason: 'manifest' });
    }
  });
});
