// scripts/package-inference.ts の入れるファイルと、inference/manifest-base.json(詳細設計 §15.1.3・§15.5.2・§16.4.6)。
import { existsSync, mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { collectFiles } from '../../scripts/package-inference.ts';
import { ocrModels, parseManifest, samModelIds } from '../../src/main/ai/manifest.ts';
import { put } from './package/fixtures.ts';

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
