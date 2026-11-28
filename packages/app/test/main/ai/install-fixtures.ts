// 導入と判定の試験の共通の値(test-unit/ai-label-install.yml の共通)。段 1〜4 = 実際の空き VRAM 3.5・4.5・7・20 GB、PC 16・16・16・32 GB。
import type { ProbeResult } from '../../../src/main/ai/ai-judge.ts';
import type { InstallRecord } from '../../../src/main/ai/inference-record.ts';
import { type Manifest, parseManifest } from '../../../src/main/ai/manifest.ts';

export const GB = 1024;
export const rev = (c: string): string => c.repeat(40);
export const sha = (c: string): string => c.repeat(64);

export const MODEL_IDS = { sam: 'sam3.1', q2: 'qwen3-vl-2b', q4: 'qwen3-vl-4b', q8: 'qwen3-vl-8b', q30: 'qwen3-vl-30b-a3b' } as const;

/** manifest.json の値(JSON にできる形)。 */
export function manifestJson(over: Record<string, unknown> = {}): Record<string, unknown> {
  return {
    format: 1,
    version: '1.2.3',
    apiVersion: 1,
    files: { 'pyproject.toml': sha('a'), 'src/sv_inference/__main__.py': sha('b'), 'requirements-win.lock': sha('c') },
    compat: { native: { table: 'n1', minDriverCuda: '12.6' }, wsl: { table: 'w1', minDriverCuda: '12.6' } },
    models: [
      { id: MODEL_IDS.sam, repo: 'facebook/sam3.1', revision: rev('1'), licenseName: 'SAM License', licenseUrl: 'https://huggingface.co/facebook/sam3.1', gated: true, quant: null, sizeBytes: 3_000_000_000 },
      { id: MODEL_IDS.q2, repo: 'Qwen/Qwen3-VL-2B-Instruct-GGUF', revision: rev('2'), licenseName: 'Apache-2.0', licenseUrl: 'https://github.com/QwenLM/Qwen3-VL', gated: false, quant: 'Q8_0', include: ['Qwen3VL-2B-Instruct-Q8_0.gguf', 'mmproj-Qwen3VL-2B-Instruct-Q8_0.gguf'], sizeBytes: 2_000_000_000 },
      { id: MODEL_IDS.q4, repo: 'Qwen/Qwen3-VL-4B-Instruct-GGUF', revision: rev('4'), licenseName: 'Apache-2.0', licenseUrl: 'https://huggingface.co/Qwen/Qwen3-VL-4B-Instruct-GGUF', gated: false, quant: 'Q4_K_M', include: ['a.gguf', 'mmproj.gguf'], sizeBytes: 3_000_000_000 },
      { id: MODEL_IDS.q8, repo: 'Qwen/Qwen3-VL-8B-Instruct-GGUF', revision: rev('8'), licenseName: 'Apache-2.0', licenseUrl: 'https://huggingface.co/Qwen/Qwen3-VL-8B-Instruct-GGUF', gated: false, quant: 'Q4_K_M', include: ['b.gguf'], sizeBytes: 5_000_000_000 },
      { id: MODEL_IDS.q30, repo: 'Qwen/Qwen3-VL-30B-A3B-Instruct-GGUF', revision: rev('3'), licenseName: 'Apache-2.0', licenseUrl: 'https://huggingface.co/Qwen/Qwen3-VL-30B-A3B-Instruct-GGUF', gated: false, quant: 'Q4_K_M', include: ['c.gguf'], sizeBytes: 18_000_000_000 },
    ],
    llama: {
      native: { tag: 'b12063', url: 'https://github.com/ggml-org/llama.cpp/releases/download/b12063/llama-b12063-bin-win-cuda-x64.zip', sha256: sha('d') },
      wsl: null,
    },
    tiers: [
      { tier: 1, qwen: MODEL_IDS.q2, residency: 'swap', gpuMiB: 3.5 * GB, ramMiB: 16 * GB },
      { tier: 2, qwen: MODEL_IDS.q4, residency: 'swap', gpuMiB: 4.5 * GB, ramMiB: 16 * GB },
      { tier: 3, qwen: MODEL_IDS.q8, residency: 'swap', gpuMiB: 7 * GB, ramMiB: 16 * GB },
      { tier: 4, qwen: MODEL_IDS.q30, residency: 'together', gpuMiB: 20 * GB, ramMiB: 32 * GB },
    ],
    disk: { env: 6_000_000_000, temp: 1_000_000_000 },
    wslImage: { url: 'https://cloud-images.ubuntu.com/wsl/noble/current/ubuntu-noble-wsl-amd64-wsl.rootfs.tar.gz', sha256: sha('e') },
    ...over,
  };
}

/** 検証を通した後の形(判定の入力)。 */
export function manifestValue(over: Record<string, unknown> = {}): Manifest {
  const r = parseManifest(manifestJson(over));
  if (!r.ok) throw new Error('fixture manifest is invalid');
  return r.manifest;
}

const consentAt = '2026-11-03T00:00:00.000Z';
export const installedModel = (id: keyof typeof MODEL_IDS) => {
  const m = (manifestJson()['models'] as { id: string; revision: string; licenseName: string; licenseUrl: string }[]).find((x) => x.id === MODEL_IDS[id])!;
  return { revision: m.revision, licenseName: m.licenseName, licenseUrl: m.licenseUrl, consentAt };
};

export function recordValue(models: readonly (keyof typeof MODEL_IDS)[] = ['sam', 'q2', 'q4', 'q8'], over: Partial<InstallRecord> = {}): InstallRecord {
  return {
    version: 1,
    current: { version: '1.2.3', form: 'native', apiVersion: 1, variant: 'gpu' },
    previous: null,
    distro: null,
    models: Object.fromEntries(models.map((k) => [MODEL_IDS[k], installedModel(k)])),
    verification: {},
    ...over,
  };
}

/** 満たす調べの結果(機器 1 つ。空き・PC は MiB)。models は全モデルがそろっている。 */
export function probeValue(over: Partial<ProbeResult> & { readonly freeMiB?: number; readonly totalMiB?: number } = {}): ProbeResult {
  const { freeMiB = 7 * GB, totalMiB = 8 * GB, ...rest } = over;
  return {
    devices: [{ index: 0, name: 'GPU A', totalMiB, freeMiB, capability: [7, 5] }],
    driverCuda: '12.8',
    torch: '2.11.0+cu128',
    cudaAvailable: true,
    llama: { tag: 'b12063', ok: true },
    ramMiB: 16 * GB,
    models: Object.fromEntries(Object.entries(MODEL_IDS).map(([k, id]) => [id, { revision: installedModel(k as keyof typeof MODEL_IDS).revision, complete: true }])),
    ...rest,
  };
}
