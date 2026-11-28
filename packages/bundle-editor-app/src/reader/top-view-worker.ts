// 上面図の worker スレッドの入口(配線だけ。計算は top-view.ts の buildTopView。詳細設計 §4.75.7)。
import { parentPort, workerData } from 'node:worker_threads';
import { PotreeCloud, decodeNode } from '@bundle-editor/core';
import { readCloudExtras } from './cloud-store.ts';
import type { TopViewFromWorker, TopViewToWorker, TopViewWorkerData } from './top-view-host.ts';
import { buildTopView } from './top-view.ts';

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
    const opened = await PotreeCloud.open(data.metadataText, Buffer.from(data.hierarchyBytes), data.octreePath);
    cloud = opened;
    const extras = readCloudExtras(data.metadataText, 'metadata.json');
    result = await buildTopView({
      nodes: opened.nodes,
      spacing: extras.spacing,
      scale: opened.metadata.scale,
      offset: opened.metadata.offset,
      floorZ: data.floorZ,
      colorDivisor: opened.metadata.attributes.some((a) => a.name === 'rgb') ? extras.colorDivisor : null,
      readNode: async (name, pointCount) => decodeNode(await opened.readDecompressed(opened.node(name)), opened.metadata.attributes, pointCount, name),
      stopping: () => stopping,
    });
  } catch {
    result = { t: 'failed' };
  }
  // 記述子を閉じてから知らせて終わる(読み取りプロセスは exit まで待って作業領域を消す)。
  await cloud?.close().catch(() => undefined);
  if (result?.t === 'done') port.postMessage(result, result.colorPng === null ? [result.png.buffer as ArrayBuffer] : [result.png.buffer as ArrayBuffer, result.colorPng.buffer as ArrayBuffer]);
  else if (result !== null) port.postMessage(result);
  port.close();
}

void main();
