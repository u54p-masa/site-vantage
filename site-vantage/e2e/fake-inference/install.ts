// E2E の導入の置き場の用意(詳細設計 §15.11)。試験の置き場(SITE_VANTAGE_TEST_INFERENCE_ROOT)に導入の記録 install.json と
// 版のフォルダの manifest.json を置き、偽の推論の部品を指す SITE_VANTAGE_TEST_INFERENCE_COMMAND の値を作る。
// 形は詳細設計 §15.5.1・§15.5.2 (src/main/ai/inference-record.ts・manifest.ts が確かめる形)。Windows で直接の形(native)として起動させる。
// メッシュ化(詳細設計 §17.8)では、導入の記録の形 variant(gpu・cpu)を筋書きで選び、推論の部品の命令を偽の推論の部品ではなく
// 本物の面張りへ向けられる(inference/.venv の Python で inference/tests/fakes/run.py を起こす。偽の深度・指摘・マスクはその包みが差し込む)。
// 形と版の環境の置き場は run.py の引数 --variant・--root で渡す(推論の部品の子の環境は許した変数だけなので、環境変数では渡らない)。
// プレートの読み取りの OCR(詳細設計 §16.4.6)も既定で導入済みにする: manifest の ocr の節と kind 'ocr' のモデルの行、install.json の ocr と
// そのモデルの記録(inference-record.ts の ocrInstallState が導入済みと読む形)。調べの ocr は main.ts の probe が install.json から答える。
import { mkdirSync, writeFileSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import type { Scenario } from './scenario.ts';

export const FAKE_INFERENCE_MAIN = resolve(dirname(fileURLToPath(import.meta.url)), 'main.ts');
export const FAKE_INFERENCE_VERSION = '0.1.0';

const REV_SAM = 'a'.repeat(40);
const REV_QWEN = 'b'.repeat(40);
const SHA = '0'.repeat(64);
/** 見本の manifest が互換の表に書く Open3D の版(本物の面張りでは inference/.venv の Open3D の版と同じにする)。 */
export const FAKE_OPEN3D_VERSION = '0.19.0';
const SITE_VANTAGE_ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '..', '..');
/** 本物の面張りを起こす Python と包み(§17.8)。 */
export const MESH_INFERENCE_PYTHON = join(SITE_VANTAGE_ROOT, 'inference', '.venv', process.platform === 'win32' ? 'Scripts' : 'bin', process.platform === 'win32' ? 'python.exe' : 'python');
export const MESH_INFERENCE_RUN = join(SITE_VANTAGE_ROOT, 'inference', 'tests', 'fakes', 'run.py');
/** 本物の面張りの推論の部品の標準エラーの控え(導入の置き場 dir からの相対。E2E が落ちたときの手がかり)。 */
export const MESH_SIDECAR_LOG = 'inference-sidecar.log';

export interface FakeInstallOptions {
  /** 導入の記録の形(既定 gpu)。cpu ではモデル・段・llama.cpp を持たない配布物と記録にする。 */
  readonly variant?: 'gpu' | 'cpu';
  /** 推論の部品の命令。fake は偽の推論の部品(e2e/fake-inference/main.ts)、mesh は本物の面張り(既定 fake)。 */
  readonly inference?: 'fake' | 'mesh';
  /** manifest の互換の表の Open3D の版(既定 FAKE_OPEN3D_VERSION)。 */
  readonly open3d?: string;
  /** OCR の環境を導入済みにするか(既定 真。cpu の形では導入しない)。 */
  readonly ocr?: boolean;
}

/** 見本のモデル(SAM と段 1 の Qwen3-VL)。 */
export const FAKE_MODELS = {
  sam: { id: 'sam3.1', repo: 'facebook/sam3.1', revision: REV_SAM },
  qwen: { id: 'qwen3-vl-4b', repo: 'Qwen/Qwen3-VL-4B-Instruct-GGUF', revision: REV_QWEN },
} as const;

/** 見本の OCR のモデル(PP-OCRv5 の行の検出・認識と行の向き。§16.4.6)。 */
export const FAKE_OCR_MODELS = [
  { id: 'PP-OCRv5_mobile_det', repo: 'PaddlePaddle/PP-OCRv5_mobile_det', revision: 'c'.repeat(40) },
  { id: 'PP-OCRv5_server_rec', repo: 'PaddlePaddle/PP-OCRv5_server_rec', revision: 'd'.repeat(40) },
  { id: 'PP-LCNet_x1_0_textline_ori', repo: 'PaddlePaddle/PP-LCNet_x1_0_textline_ori', revision: 'e'.repeat(40) },
] as const;
/** OCR の環境の版(調べの ocr.version)。 */
export const FAKE_OCR_ENV_VERSION = 'paddleocr 3.7.0 / paddlepaddle 3.2.2';

export interface FakeInstall {
  /** 導入先の置き場。 */
  readonly root: string;
  readonly scenarioPath: string;
  /** SITE_VANTAGE_TEST_INFERENCE_ROOT と SITE_VANTAGE_TEST_INFERENCE_COMMAND。 */
  readonly env: Readonly<Record<string, string>>;
}

type AnyModel = (typeof FAKE_MODELS)[keyof typeof FAKE_MODELS] | (typeof FAKE_OCR_MODELS)[number];

const OCR_LOCKS = { native: 'ocr/requirements-win.lock', wsl: 'ocr/requirements-linux.lock' } as const;

function manifest(variant: 'gpu' | 'cpu', open3d: string): Record<string, unknown> {
  const model = (m: AnyModel, sizeBytes: number): Record<string, unknown> => ({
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
  const cpu = variant === 'cpu';
  return {
    format: 1,
    variant,
    version: FAKE_INFERENCE_VERSION,
    apiVersion: 1,
    files: { 'src/sv_inference/__main__.py': SHA, [OCR_LOCKS.native]: SHA, [OCR_LOCKS.wsl]: SHA },
    compat: { native: { table: 'fake-1', minDriverCuda: '12.6' }, wsl: { table: 'fake-1', minDriverCuda: '12.6' } },
    // CPU のみの形はモデル・段・llama.cpp・OCR を持たない(§17.7.12)。
    models: cpu ? [] : [model(FAKE_MODELS.sam, 3_000_000_000), model(FAKE_MODELS.qwen, 3_000_000_000), ...FAKE_OCR_MODELS.map((m) => ({ ...model(m, 20_000_000), kind: 'ocr' }))],
    ...(cpu ? {} : { ocr: { requirements: OCR_LOCKS, models: FAKE_OCR_MODELS.map((m) => m.id) } }),
    llama: cpu ? null : { native: llama, wsl: null },
    tiers: cpu ? [] : [{ tier: 1, qwen: FAKE_MODELS.qwen.id, residency: 'swap', gpuMiB: 8_000, ramMiB: 16_000 }],
    open3d,
    disk: { env: 1_000_000_000, temp: 100_000_000 },
    wslImage: { url: 'https://cloud-images.ubuntu.com/wsl/noble/current/ubuntu-noble-wsl-amd64-wsl.rootfs.tar.gz', sha256: SHA },
  };
}

function installRecord(variant: 'gpu' | 'cpu', withOcr: boolean): Record<string, unknown> {
  const at = '2026-11-03T00:00:00.000Z';
  const installed = (m: AnyModel): Record<string, unknown> => ({ revision: m.revision, licenseName: 'Fake License', licenseUrl: `https://huggingface.co/${m.repo}`, consentAt: at });
  const ocrModels = withOcr ? Object.fromEntries(FAKE_OCR_MODELS.map((m) => [m.id, installed(m)])) : {};
  return {
    version: 1,
    current: { version: FAKE_INFERENCE_VERSION, form: 'native', apiVersion: 1, variant },
    previous: null,
    distro: null,
    models: variant === 'cpu' ? {} : { [FAKE_MODELS.sam.id]: installed(FAKE_MODELS.sam), [FAKE_MODELS.qwen.id]: installed(FAKE_MODELS.qwen), ...ocrModels },
    verification: {
      [FAKE_INFERENCE_VERSION]:
        variant === 'cpu'
          ? { at, tiers: {}, meshSample: { seconds: 1, peakRamMiB: 1_024 } }
          : { at, tiers: { '1': { precision: 'bf16', secondsPerFace: 0.5, peakGpuMiB: 4_096, peakRamMiB: 8_192 } } },
    },
    ocr: withOcr ? { version: FAKE_INFERENCE_VERSION, models: FAKE_OCR_MODELS.map((m) => m.id) } : null,
  };
}

/** dir の下に導入の置き場(inference/)と筋書き(fake-inference-scenario.json)を書く。node は試験を流している Node を使う。 */
export function writeFakeInstall(dir: string, scenario: Scenario, options: FakeInstallOptions = {}): FakeInstall {
  const variant = options.variant ?? 'gpu';
  const root = join(dir, 'inference');
  const versionDir = join(root, 'versions', FAKE_INFERENCE_VERSION);
  mkdirSync(versionDir, { recursive: true });
  mkdirSync(join(root, 'models'), { recursive: true });
  writeFileSync(join(root, 'install.json'), JSON.stringify(installRecord(variant, variant !== 'cpu' && (options.ocr ?? true)), null, 2));
  writeFileSync(join(versionDir, 'manifest.json'), JSON.stringify(manifest(variant, options.open3d ?? FAKE_OPEN3D_VERSION), null, 2));
  const scenarioPath = join(dir, 'fake-inference-scenario.json');
  writeFileSync(scenarioPath, JSON.stringify(scenario, null, 2));
  return {
    root,
    scenarioPath,
    env: {
      SITE_VANTAGE_TEST_INFERENCE_ROOT: root,
      SITE_VANTAGE_TEST_INFERENCE_COMMAND: JSON.stringify(
        options.inference === 'mesh'
          ? [MESH_INFERENCE_PYTHON, MESH_INFERENCE_RUN, '--variant', variant, '--root', join(dir, 'inference-sidecar'), '--log', join(dir, MESH_SIDECAR_LOG)]
          : [process.execPath, FAKE_INFERENCE_MAIN, '--scenario', scenarioPath],
      ),
    },
  };
}
