// 部材の worker(詳細設計 §18.5.3)。1 通ずつ handleBimMessage を呼ぶだけ。例外は worker の error として BimRun が受ける。
/// <reference lib="webworker" />
import { type BimWorkerRequest, handleBimMessage, newBimWorkerState } from './bim-protocol.ts';

const state = newBimWorkerState();

addEventListener('message', (event: MessageEvent<BimWorkerRequest>) => {
  handleBimMessage(state, event.data, (message, transfer) => postMessage(message, transfer));
});
