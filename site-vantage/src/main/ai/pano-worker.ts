// パノラマの worker thread の入口(詳細設計 §15.6.2)。dist/main/pano-worker.mjs に束ね、中身は pano-protocol.ts の handlePanoMessage。
// 復号器の wasm は束の隣の wasm/(scripts/build.ts が写す)から読む。単体試験のカバレッジに数えない(§15.14)。
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { parentPort } from 'node:worker_threads';
import { loadTileDecoder } from './image-decode.ts';
import { loadJpegEncoder } from './jpeg-encode.ts';
import { createPanoWorkerState, handlePanoMessage } from './pano-protocol.ts';

const port = parentPort;
if (port !== null) {
  const wasmDir = join(dirname(fileURLToPath(import.meta.url)), 'wasm');
  const state = createPanoWorkerState(
    () => loadTileDecoder(wasmDir),
    () => loadJpegEncoder(wasmDir),
  );
  port.on('message', (message: unknown) => {
    void handlePanoMessage(state, message, (reply, transfer) => port.postMessage(reply, transfer)).catch(() => undefined);
  });
}
