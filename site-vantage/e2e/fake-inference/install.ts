// E2E の導入の置き場の用意(詳細設計 §15.11)。試験の置き場(SITE_VANTAGE_TEST_INFERENCE_ROOT)に導入の記録 install.json と
// 版のフォルダの manifest.json を置き、偽の推論の部品を指す SITE_VANTAGE_TEST_INFERENCE_COMMAND の値を作る。
// 形は詳細設計 §15.5.1・§15.5.2 (src/main/ai/inference-record.ts・manifest.ts が確かめる形)。Windows で直接の形(native)として起動させる。
import { mkdirSync, writeFileSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import type { Scenario } from './scenario.ts';

export const FAKE_INFERENCE_MAIN = resolve(dirname(fileURLToPath(import.meta.url)), 'main.ts');
export const FAKE_INFERENCE_VERSION = '0.1.0';

const REV_SAM = 'a'.repeat(40);
const REV_QWEN = 'b'.repeat(40);
const SHA = '0'.repeat(64);

/** 見本のモデル(SAM と段 1 の Qwen3-VL)。 */
export const FAKE_MODELS = {
  sam: { id: 'sam3.1', repo: 'facebook/sam3.1', revision: REV_SAM },
  qwen: { id: 'qwen3-vl-4b', repo: 'Qwen/Qwen3-VL-4B-Instruct-GGUF', revision: REV_QWEN },
} as const;

export interface FakeInstall {
  /** 導入先の置き場。 */
  readonly root: string;
  readonly scenarioPath: string;
  /** SITE_VANTAGE_TEST_INFERENCE_ROOT と SITE_VANTAGE_TEST_INFERENCE_COMMAND。 */
  readonly env: Readonly<Record<string, string>>;
}

function manifest(): Record<string, unknown> {
  const model = (m: (typeof FAKE_MODELS)[keyof typeof FAKE_MODELS], sizeBytes: number): Record<string, unknown> => ({
    id: m.id,
    repo: m.repo,
    revision: m.revision,
    licenseName: 'Fake License',
    licenseUrl: `https://huggingface.co/${m.repo}`,
    gated: false,
    quant: null,
    sizeBytes,
  });
  const llama = { tag: 'b6000', url: 'https://github.com/ggml-org/llama.cpp/releases/download/b6000/llama-b6000-bin-win-cuda-12.4-x64.zip', sha256: SHA };
  return {
    format: 1,
    version: FAKE_INFERENCE_VERSION,
    apiVersion: 1,
    files: { 'src/sv_inference/__main__.py': SHA },
    compat: { native: { table: 'fake-1', minDriverCuda: '12.6' }, wsl: { table: 'fake-1', minDriverCuda: '12.6' } },
    models: [model(FAKE_MODELS.sam, 3_000_000_000), model(FAKE_MODELS.qwen, 3_000_000_000)],
    llama: { native: llama, wsl: null },
    tiers: [{ tier: 1, qwen: FAKE_MODELS.qwen.id, residency: 'swap', gpuMiB: 8_000, ramMiB: 16_000 }],
    disk: { env: 1_000_000_000, temp: 100_000_000 },
    wslImage: { url: 'https://cloud-images.ubuntu.com/wsl/noble/current/ubuntu-noble-wsl-amd64-wsl.rootfs.tar.gz', sha256: SHA },
  };
}

function installRecord(): Record<string, unknown> {
  const at = '2026-11-03T00:00:00.000Z';
  const installed = (m: (typeof FAKE_MODELS)[keyof typeof FAKE_MODELS]): Record<string, unknown> => ({ revision: m.revision, licenseName: 'Fake License', licenseUrl: `https://huggingface.co/${m.repo}`, consentAt: at });
  return {
    version: 1,
    current: { version: FAKE_INFERENCE_VERSION, form: 'native', apiVersion: 1 },
    previous: null,
    distro: null,
    models: { [FAKE_MODELS.sam.id]: installed(FAKE_MODELS.sam), [FAKE_MODELS.qwen.id]: installed(FAKE_MODELS.qwen) },
    verification: { [FAKE_INFERENCE_VERSION]: { at, tiers: { '1': { precision: 'bf16', secondsPerFace: 0.5, peakGpuMiB: 4_096, peakRamMiB: 8_192 } } } },
  };
}

/** dir の下に導入の置き場(inference/)と筋書き(fake-inference-scenario.json)を書く。node は試験を流している Node を使う。 */
export function writeFakeInstall(dir: string, scenario: Scenario): FakeInstall {
  const root = join(dir, 'inference');
  const versionDir = join(root, 'versions', FAKE_INFERENCE_VERSION);
  mkdirSync(versionDir, { recursive: true });
  mkdirSync(join(root, 'models'), { recursive: true });
  writeFileSync(join(root, 'install.json'), JSON.stringify(installRecord(), null, 2));
  writeFileSync(join(versionDir, 'manifest.json'), JSON.stringify(manifest(), null, 2));
  const scenarioPath = join(dir, 'fake-inference-scenario.json');
  writeFileSync(scenarioPath, JSON.stringify(scenario, null, 2));
  return {
    root,
    scenarioPath,
    env: {
      SITE_VANTAGE_TEST_INFERENCE_ROOT: root,
      SITE_VANTAGE_TEST_INFERENCE_COMMAND: JSON.stringify([process.execPath, FAKE_INFERENCE_MAIN, '--scenario', scenarioPath]),
    },
  };
}
