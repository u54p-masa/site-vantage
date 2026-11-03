// ラベルの worker(詳細設計 §15.7)。1 通ずつ順に LabelCore.handle を呼ぶだけ。例外は worker の error として AiRun が受ける。
/// <reference lib="webworker" />
import { LabelCore } from './label-core.ts';
import type { LabelRequest } from './label-protocol.ts';
import { WorkFiles, type WorkDirectory } from './work-files.ts';

// dom の型の FileSystemDirectoryHandle は createSyncAccessHandle を持たないので、worker で使う形として受ける。
const work = new WorkFiles(async () => (await navigator.storage.getDirectory()) as unknown as WorkDirectory);
const core = new LabelCore(work, (message, transfer) => postMessage(message, transfer ?? []));

let queue: Promise<void> = Promise.resolve();

addEventListener('message', (event: MessageEvent<LabelRequest>) => {
  const message = event.data;
  queue = queue.then(() => core.handle(message)).catch((error: unknown) => {
    // 次の通知を受けられるよう列を切らさず、例外は error のイベントとして外へ出す。
    setTimeout(() => {
      throw error;
    });
  });
});
