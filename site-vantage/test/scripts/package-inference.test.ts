// scripts/package-inference.ts の入れるファイルと、inference/manifest-base.json(詳細設計 §15.1.3・§15.5.2・§16.4.6)。
import { existsSync, mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { buildManifest, collectFiles } from '../../scripts/package-inference.ts';
import { ocrModels, parseManifest, samModelIds } from '../../src/main/ai/manifest.ts';
import { put } from './package/fixtures.ts';
import { manifestJson } from '../main/ai/install-fixtures.ts';

const dirs: string[] = [];
afterEach(() => {
  for (const d of dirs.splice(0)) rmSync(d, { recursive: true, force: true });
});

describe('UT-2821 配布物に manifest の基の値と入れ子の tests を入れない', () => {
  it('SETUP.md・install/install.ps1・src/a.py だけを返す', () => {
    const d = mkdtempSync(join(tmpdir(), 'sv-pkginf-'));
    dirs.push(d);
    for (const f of ['manifest-base.json', 'manifest.json', 'SETUP.md', 'install/install.ps1', 'install/tests/x.sh', 'src/a.py']) put(join(d, f), 'x');
    expect(collectFiles(d)).toEqual(['SETUP.md', 'install/install.ps1', 'src/a.py']);
  });
});

describe('UT-2822 manifest の基の値が検証に通り、段とモデルがそろう', () => {
  it('version と files を足すと parseManifest に通り、SAM・段・OCR・ハッシュの形がそろう', () => {
    const base = JSON.parse(readFileSync(join(process.cwd(), 'inference/manifest-base.json'), 'utf8')) as Record<string, unknown>;
    expect('files' in base || 'version' in base).toBe(false);
    const r = parseManifest({ ...base, version: '0.1.0', files: { 'ocr/requirements-win.lock': '0'.repeat(64), 'ocr/requirements-linux.lock': '0'.repeat(64) } });
    if (!r.ok) throw new Error('manifest-base.json が検証に通りません');
    const m = r.manifest;
    expect(samModelIds(m)).toEqual(['sam3.1']);
    expect(m.models.find((x) => x.id === 'sam3.1')).toMatchObject({ repo: 'facebook/sam3.1', gated: true, include: ['sam3.1_multiplex.pt'] });
    expect(m.tiers.map((t) => t.tier)).toEqual([1, 2, 3]);
    for (const t of m.tiers) expect(m.models.some((x) => x.id === t.qwen && x.kind === undefined)).toBe(true);
    expect(ocrModels(m).map((x) => x.id)).toEqual(['PP-OCRv5_mobile_det', 'PP-OCRv5_server_rec', 'PP-LCNet_x1_0_textline_ori']);
    for (const p of [m.ocr!.requirements.native, m.ocr!.requirements.wsl]) expect(existsSync(join(process.cwd(), 'inference', p)), p).toBe(true);
    for (const h of [m.llama!.native.sha256, m.llama!.wsl!.sha256, m.wslImage.sha256]) expect(h).toMatch(/^[0-9a-f]{64}$/);
    expect(m.samFastMiB).toBe(7_680);
  });
});

describe('UT-2845 lock に SAM 3.1 のコードを固定したコミットで入れる', () => {
  it('2 つの lock が sam3 をアーカイブの URL と SHA-256 で持ち、依存を版の固定で持つ', () => {
    for (const lock of ['requirements-win.lock', 'requirements-linux.lock']) {
      const text = readFileSync(join(process.cwd(), 'inference', lock), 'utf8');
      const lines = text.split('\n').filter((l) => l !== '' && !l.startsWith(' ') && !l.startsWith('#') && !l.startsWith('-'));
      expect(lines, lock).toContain(
        'sam3 @ https://github.com/facebookresearch/sam3/archive/f1647e8d0c1d280991f4d1b7d974c2704537fe66.zip#sha256=3e1c4119c0fc50e091dd8dd23a70a01f7ea5d6797772148d72206d10c74f8819',
      );
      for (const dep of ['timm', 'ftfy', 'regex', 'iopath', 'portalocker', 'safetensors', 'wcwidth']) expect(lines.some((l) => new RegExp(`^${dep}==\\S+$`).test(l)), `${lock} ${dep}`).toBe(true);
      expect(text, lock).not.toMatch(/git\+/);
    }
  });
});

describe('UT-7956 manifest の基の値は llama.cpp の本体と CUDA の実行時の部品を同じリリースで持つ(詳細設計 §15.5.9)', () => {
  it('native・wsl の cudart が b12063 の公式の資産の URL と実物の SHA-256', () => {
    const base = JSON.parse(readFileSync(join(process.cwd(), 'inference/manifest-base.json'), 'utf8')) as { llama: Record<'native' | 'wsl', { tag: string; cudart: { url: string; sha256: string } }> };
    const rel = 'https://github.com/ggml-org/llama.cpp/releases/download/b12063/';
    expect(base.llama.native.cudart).toEqual({ url: `${rel}cudart-llama-bin-win-cuda-12.4-x64.zip`, sha256: '8c79a9b226de4b3cacfd1f83d24f962d0773be79f1e7b75c6af4ded7e32ae1d6' });
    expect(base.llama.wsl.cudart).toEqual({ url: `${rel}cudart-llama-b12063-bin-ubuntu-cuda-12.8-x64.tar.gz`, sha256: '2d6e5c5c2e9f20ebd030e1d1b7dd7deace25a849b4b601d3d5cf5fdfe19d11c1' });
  });
});

describe('UT-7959 GPU の形の配布物は CPU のみの形の lock も入れ、Windows の lock は sam3 が import する triton を triton-windows で持つ(詳細設計 §17.7.12・§15.5.9)', () => {
  const tree = (): string => {
    const d = mkdtempSync(join(tmpdir(), 'sv-pkginf-'));
    dirs.push(d);
    for (const f of ['pyproject.toml', 'requirements-win.lock', 'requirements-linux.lock', 'requirements-cpu-win.lock', 'requirements-cpu-linux.lock', 'src/a.py']) put(join(d, f), 'x');
    return d;
  };
  const { files: _f, version: _v, ...base } = manifestJson();
  it('a. gpu は 4 本の lock を全部、cpu は CPU のみの形の 2 本だけを入れる', () => {
    expect(buildManifest(tree(), base, '1.2.3').files).toEqual(['pyproject.toml', 'requirements-cpu-linux.lock', 'requirements-cpu-win.lock', 'requirements-linux.lock', 'requirements-win.lock', 'src/a.py']);
    const cpu = buildManifest(tree(), { ...base, models: [], tiers: [], llama: null }, '1.2.3', 'cpu');
    expect(cpu.files).toEqual(['pyproject.toml', 'requirements-cpu-linux.lock', 'requirements-cpu-win.lock', 'src/a.py']);
    expect(cpu.manifest.variant).toBe('cpu');
  });
  it('b. CPU のみの形の lock が欠ければ gpu でも止める', () => {
    const d = tree();
    rmSync(join(d, 'requirements-cpu-linux.lock'));
    expect(() => buildManifest(d, base, '1.2.3')).toThrow(/requirements-cpu-linux.lock/);
  });
  it('c. Windows の lock の triton-windows は Linux の lock の triton と同じ版', () => {
    const pinned = (lock: string, name: string): string | undefined => readFileSync(join(process.cwd(), 'inference', lock), 'utf8').split('\n').find((l) => l.startsWith(`${name}==`))?.slice(name.length + 2);
    const linux = pinned('requirements-linux.lock', 'triton');
    expect(linux).toBe('3.8.0');
    expect(pinned('requirements-win.lock', 'triton-windows')).toMatch(new RegExp(`^${linux!.replace(/\./g, '\\.')}\\.post\\d+$`));
    expect(pinned('requirements-win.lock', 'triton')).toBeUndefined();
  });
});
