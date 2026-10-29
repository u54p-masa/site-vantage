// worker スレッドの入口(詳細設計 §4.9)。vitest の変換を通らない素の Node で起動するので、型の除去で読める書き方だけを使う。
// parentPort から WorkerRequest を受け、tasks.ts の runTask を呼んで WorkerResponse を返す。exit の仕事は process.exit(code)。
import { parentPort } from 'node:worker_threads';

if (parentPort) {
  parentPort.on('message', () => {
    throw new Error('未実装: worker-entry');
  });
}
