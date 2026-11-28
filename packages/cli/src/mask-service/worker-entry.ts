// mask-service の worker スレッドの入口(詳細設計 §4.11.1)。parentPort の配線だけで、処理は MaskServiceWorker が持つ。
// vitest の変換を通らない素の Node で起動するので、型の除去で読める書き方だけを使う。
import { parentPort, workerData } from 'node:worker_threads';
import { MaskServiceWorker, type ToWorker, type WorkerInit } from './worker.ts';

const port = parentPort;
if (port) {
  new MaskServiceWorker(
    {
      postMessage: (message) => port.postMessage(message),
      onMessage: (listener) => port.on('message', (message: ToWorker) => listener(message)),
    },
    workerData as WorkerInit,
  );
}
