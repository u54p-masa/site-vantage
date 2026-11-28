// 階層の解析と Morton の復号の worker(詳細設計 §4.1)。Angular の module worker。同じオリジンなので CSP の script-src 'self' で読める。
/// <reference lib="webworker" />
import { handleWorkerRequest, type WorkerGeneration, type WorkerRequest } from './node-decode.ts';

let generation = 0;

addEventListener('message', (event: MessageEvent<WorkerRequest | WorkerGeneration>) => {
  if ('setGeneration' in event.data) {
    generation = event.data.setGeneration;
    return;
  }
  const { response, transfer } = handleWorkerRequest(event.data, generation);
  postMessage(response, transfer);
});
