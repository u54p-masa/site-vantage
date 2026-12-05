// 重なりの整理の worker スレッドの入口(配線だけ。処理は OverlapEngine。詳細設計 §74.2.4)。束は dist/main/overlap-worker.mjs。
// bundle-editor の src/reader/overlap-worker.ts から移した。core は be-read.ts を通して読む(sharp を辿らない)。
import { readFile, rename, rm, writeFile } from 'node:fs/promises';
import { parentPort, workerData } from 'node:worker_threads';
import { PotreeCloud, decodeNode } from './be-read.ts';
import { overlapTempPath } from './overlap-cache.ts';
import { OverlapEngine, type OverlapDataset, type OverlapUpdate } from './overlap-engine.ts';
import type { OverlapFromWorker, OverlapToWorker, OverlapWorkerData } from './overlap-host.ts';

const data = workerData as OverlapWorkerData;
const port = parentPort!;
const clouds: PotreeCloud[] = [];

async function openDataset(d: OverlapWorkerData['datasets'][number]): Promise<OverlapDataset> {
  const cloud = await PotreeCloud.open(d.metadataText, Buffer.from(d.hierarchyBytes), d.octreePath);
  clouds.push(cloud);
  const [sx, sy, sz] = cloud.metadata.scale;
  const [ox, oy, oz] = cloud.metadata.offset;
  return {
    position: d.position,
    rotation: d.rotation,
    translation: d.translation,
    box: d.box,
    nodes: cloud.nodes.map((n) => ({ name: n.name, points: n.pointCount })),
    readPositions: async (name) => {
      const node = cloud.node(name);
      const decoded = decodeNode(await cloud.readDecompressed(node), cloud.metadata.attributes, node.pointCount, name);
      const ints = decoded.positions;
      const out = new Float64Array(ints.length);
      for (let i = 0; i < ints.length; i += 3) {
        out[i] = ints[i]! * sx + ox;
        out[i + 1] = ints[i + 1]! * sy + oy;
        out[i + 2] = ints[i + 2]! * sz + oz;
      }
      return out;
    },
  };
}

async function main(): Promise<void> {
  const datasets: OverlapDataset[] = [];
  for (const d of data.datasets) {
    try {
      datasets.push(await openDataset(d));
    } catch {
      // 開けないデータセットは候補から外す(§74.2.2)。
    }
  }
  // 最初の結果(キャッシュを読んだ後)を送るまで、隠し方は控えておく。ホストは最初の結果の段を「読んだ段」にするので(§74.2.3)、
  // キャッシュを読む前に隠し方で結果を送らない。
  let first = true;
  let held: readonly number[] | null = null;
  const engine = new OverlapEngine({
    grid: data.grid,
    source: data.source,
    datasets,
    cachePath: data.cachePath,
    send: (update: OverlapUpdate) => {
      const { winners, ...rest } = update;
      port.postMessage({ t: 'update', update: { ...rest, winners: winners?.wire ?? null } } satisfies OverlapFromWorker);
      if (!first) return;
      first = false;
      const hidden = held;
      held = null;
      if (hidden !== null) queueMicrotask(() => engine.setHidden(hidden));
    },
    readFile: (path) => readFile(path),
    writeFile: async (path, bytes) => {
      const temp = overlapTempPath(path);
      try {
        await writeFile(temp, bytes);
        await rename(temp, path);
      } catch (error) {
        await rm(temp, { force: true }).catch(() => undefined);
        throw error;
      }
    },
  });
  port.on('message', (message: OverlapToWorker) => {
    if (message.t === 'hidden') {
      if (first) held = message.datasets;
      else engine.setHidden(message.datasets);
    } else if (message.t === 'save') {
      const reply = (error: string | null): void => port.postMessage({ t: 'saved', id: message.id, error } satisfies OverlapFromWorker);
      engine.save(message.path).then(
        () => reply(null),
        (error: unknown) => reply(error instanceof Error ? error.message : String(error)),
      );
    } else if (message.t === 'stop') {
      engine.stop();
      void Promise.all(clouds.map((c) => c.close())).finally(() => process.exit(0));
    }
  });
  await engine.run();
}

void main();
