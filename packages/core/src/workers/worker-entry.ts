// worker スレッドの入口(詳細設計 §4.9)。vitest の変換を通らない素の Node で起動するので、型の除去で読める書き方だけを使う。
// parentPort から WorkerRequest を受け、tasks.ts の runTask を呼んで WorkerResponse を返す。exit の仕事は process.exit(code)。
import { parentPort, type TransferListItem } from 'node:worker_threads';
import { toTransferableError } from '../errors.ts';
import type { WorkerRequest, WorkerResponse } from './pool.ts';
import { runTask, type TaskResult } from './tasks.ts';

/** 結果のバイト列のうち、所有権を移せるもの(ArrayBuffer を丸ごと占めるもの)を集める。 */
function transferListOf(result: TaskResult): TransferListItem[] {
  const list: TransferListItem[] = [];
  for (const value of Object.values(result) as unknown[]) {
    if (value instanceof Uint8Array && value.byteOffset === 0 && value.byteLength === value.buffer.byteLength && value.buffer instanceof ArrayBuffer) {
      list.push(value.buffer);
    }
  }
  return list;
}

const port = parentPort;
if (port) {
  port.on('message', async (request: WorkerRequest) => {
    const { id, task } = request;
    if (task.kind === 'exit') process.exit(task.code);
    let response: WorkerResponse;
    try {
      response = { id, ok: true, result: await runTask(task) };
    } catch (error) {
      port.postMessage({ id, ok: false, error: toTransferableError(error) } satisfies WorkerResponse);
      return;
    }
    try {
      port.postMessage(response, transferListOf(response.result));
    } catch {
      // 移せない ArrayBuffer(Node の共有プールなど)は写して送る。
      port.postMessage(response);
    }
  });
}
