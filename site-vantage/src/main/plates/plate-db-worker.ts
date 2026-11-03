// プレートのデータベースの worker thread の入口(詳細設計 §16.8.6)。dist/main/plate-db-worker.mjs に束ねる。
// 1 通ごとに plate-db-core.ts の handleDbMessage を呼ぶだけ(同期の口なので、受けた順に 1 つずつ処理される)。単体試験のカバレッジに数えない(§16.16)。
import { parentPort } from 'node:worker_threads';
import { createDbState, handleDbMessage } from './plate-db-core.ts';

const port = parentPort;
if (port !== null) {
  const state = createDbState();
  port.on('message', (message: unknown) => {
    handleDbMessage(state, message, (reply, transfer) => port.postMessage(reply, transfer ?? []));
  });
}
