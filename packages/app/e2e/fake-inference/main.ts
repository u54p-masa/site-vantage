// 偽の推論の部品の入口(詳細設計 §15.11)。`python -m sv_inference` の代わりに SITE_VANTAGE_TEST_INFERENCE_COMMAND で指す。
// 形: node e2e/fake-inference/main.ts [--scenario <筋書きの JSON>] <serve|probe|verify|fetch> ...(下位のコマンドの引数はアプリが後ろに付ける)。
// 製品のコードを読み込まない。下位のコマンドの出力の形は inference/src/sv_inference/__main__.py・probe.py・verify.py・fetch.py と同じ。
import { type Scenario, loadScenario } from './scenario.ts';
import { FAKE_OCR_ENV_VERSION } from './install.ts';
import { FakeInferenceServer, installedModels, installedOcr, readKeyLine } from './serve.ts';

const KEY_RE = /^[0-9a-f]{64}$/;

const emit = (value: Readonly<Record<string, unknown>>): void => void process.stdout.write(`${JSON.stringify(value)}\n`);

/** `serve --tier <段>`: 鍵を標準入力の 1 行目から読み、待ち受けを開いて準備の行を書き、標準入力の終わりで止まる。 */
async function serve(scenario: Scenario, args: readonly string[]): Promise<void> {
  const i = args.indexOf('--tier');
  const tier = i >= 0 ? Number(args[i + 1]) : NaN;
  if (!Number.isInteger(tier) || tier < 1 || tier > 4) process.exit(2);
  const line = await readKeyLine(process.stdin);
  if (line === null || !KEY_RE.test(line)) process.exit(2);
  const server = new FakeInferenceServer(Buffer.from(line, 'hex'), { scenario, tier, env: process.env });
  server.onStop = () => setTimeout(() => process.exit(0), 20);
  const port = await server.start();
  process.stdout.write(`${JSON.stringify({ sv: 'ready', api: 1, port, pid: process.pid })}\n`);
  // 標準入力の終わり(main のプロセスの終わり)で止まる。
  process.stdin.on('end', () => server.stop());
  process.stdin.resume();
}

/**
 * `probe`: GPU がある体の調べの結果(最後の JSON の行)。モデルは導入の記録の revision でそろっていることにする。
 * ocr(§16.4.6 の `{ok, version}`)は導入の記録に ocr があれば通ったことにする(筋書きの probe で上書きできる)。
 */
function probe(scenario: Scenario): void {
  const models = Object.fromEntries(installedModels(process.env).map((m) => [m.id, { revision: m.revision, complete: true }]));
  const ocr = installedOcr(process.env) ? { ocr: { ok: true, version: FAKE_OCR_ENV_VERSION } } : {};
  emit({
    devices: [{ index: 0, name: 'Fake GPU', totalMiB: 24_576, freeMiB: 22_000, capability: [8, 9] }],
    driverCuda: '12.8',
    torch: '2.8.0+cu128',
    cudaAvailable: true,
    llama: { tag: 'b6000', ok: true },
    ramMiB: 65_536,
    models,
    ...ocr,
    ...scenario.probe,
  });
}

/** `verify env` / `verify sample --tier <段>`(アプリが付ける `--env`・`--sample` の形も受ける)。 */
function verify(scenario: Scenario, args: readonly string[]): number {
  const what = args.includes('env') || args.includes('--env') ? 'env' : args.includes('sample') || args.includes('--sample') ? 'sample' : null;
  if (what === null) return 2;
  const stage = what === 'env' ? 'verifyEnv' : 'verifySample';
  emit({ event: 'progress', stage, done: 0, total: 1 });
  if (what === 'env' && scenario.verifyEnv === 'fail') {
    emit({ event: 'error', kind: 'cuda' });
    return 1;
  }
  emit({ event: 'progress', stage, done: 1, total: 1 });
  emit(what === 'env' ? { event: 'result', form: 'native' } : { event: 'result', precision: scenario.precision ?? 'bf16', secondsPerFace: 0.5, peakGpuMiB: 4_096, peakRamMiB: 8_192 });
  return 0;
}

/** `fetch --repo <repo> --revision <revision> [--include <名前>]...`: token は標準入力の 1 行目(読むだけで使わない)。 */
async function fetch(scenario: Scenario, args: readonly string[]): Promise<number> {
  const repo = args[args.indexOf('--repo') + 1];
  const revision = args[args.indexOf('--revision') + 1];
  if (!args.includes('--repo') || !args.includes('--revision') || repo === undefined || revision === undefined) {
    emit({ event: 'error', kind: 'badArgs' });
    return 2;
  }
  await readKeyLine(process.stdin);
  emit({ event: 'progress', stage: 'fetch', done: 0, total: 1 });
  if (scenario.fetch === 'gated' || scenario.fetch === 'network') {
    emit({ event: 'error', kind: scenario.fetch });
    return 1;
  }
  emit({ event: 'progress', stage: 'fetch', done: 1, total: 1 });
  emit({ event: 'result', repo, revision });
  return 0;
}

async function main(argv: readonly string[]): Promise<void> {
  let rest = [...argv];
  let scenarioPath: string | null = null;
  if (rest[0] === '--scenario') {
    scenarioPath = rest[1] ?? null;
    rest = rest.slice(2);
  }
  const scenario = loadScenario(scenarioPath);
  const [command, ...args] = rest;
  switch (command) {
    case 'serve':
      await serve(scenario, args);
      return;
    case 'probe':
      probe(scenario);
      return;
    case 'verify':
      process.exitCode = verify(scenario, args);
      return;
    case 'fetch':
      process.exitCode = await fetch(scenario, args);
      return;
    default:
      process.stderr.write('usage: main.ts [--scenario <path>] <serve|probe|verify|fetch>\n');
      process.exitCode = 2;
  }
}

void main(process.argv.slice(2));
