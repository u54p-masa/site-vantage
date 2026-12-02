// 上面図の worker スレッドの入口(配線だけ。計算は top-view.ts の buildTopView。詳細設計 §76.1.3)。束は dist/main/top-view-worker.mjs。
// bundle-editor の src/reader/top-view-worker.ts から移した。core は be-read.ts を通して読み(sharp を辿らない)、色の属性は読まない。
import { parentPort, workerData } from 'node:worker_threads';
import { PotreeCloud, decodeNode } from './be-read.ts';
import type { TopViewFromWorker, TopViewToWorker, TopViewWorkerData } from './top-view-host.ts';
import { buildTopView, cloudSpacing } from './top-view.ts';

const data = workerData as TopViewWorkerData;
const port = parentPort!;
let stopping = false;
port.on('message', (message: TopViewToWorker) => {
  if (message.t === 'stop') stopping = true;
});

async function main(): Promise<void> {
  let cloud: PotreeCloud | null = null;
  let result: TopViewFromWorker | null;
  try {
    const opened = await PotreeCloud.open(data.metadataText, Buffer.from(data.hierarchyBytes.buffer, data.hierarchyBytes.byteOffset, data.hierarchyBytes.byteLength), data.octreePath);
    cloud = opened;
    result = await buildTopView({
      nodes: opened.nodes,
      spacing: cloudSpacing(data.metadataText),
      scale: opened.metadata.scale,
      offset: opened.metadata.offset,
      floorZ: data.floorZ,
      readNode: async (name, pointCount) => decodeNode(await opened.readDecompressed(opened.node(name)), opened.metadata.attributes, pointCount, name).positions,
      stopping: () => stopping,
    });
  } catch {
    result = { t: 'failed' };
  }
  // 記述子を閉じてから知らせて終わる(読み取りプロセスは exit まで待つ)。
  await cloud?.close().catch(() => undefined);
  if (result?.t === 'done') port.postMessage(result, [result.png.buffer as ArrayBuffer]);
  else if (result !== null) port.postMessage(result);
  port.close();
}

void main();
