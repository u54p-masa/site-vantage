// プレートの worker(詳細設計 §16.5.1)。1 通ずつ順に PlateCore.handlePlateMessage を呼ぶだけ。例外は worker の error として PlateRun が受ける。
/// <reference lib="webworker" />
import { PlateCore } from './plate-core.ts';

const core = new PlateCore((message, transfer) => postMessage(message, transfer ?? []));

let queue: Promise<void> = Promise.resolve();

addEventListener('message', (event: MessageEvent<unknown>) => {
  const message = event.data;
  queue = queue.then(() => core.handlePlateMessage(message)).catch((error: unknown) => {
    // 次の通知を受けられるよう列を切らさず、例外は error のイベントとして外へ出す。
    setTimeout(() => {
      throw error;
    });
  });
});
