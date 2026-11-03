// 体積の worker(詳細設計 §11.5)。1 通ごとに handleVolumeMessage を呼ぶだけ。
/// <reference lib="webworker" />
import { createVolumeWorkerState, handleVolumeMessage, type VolumeRequest } from './volume-protocol.ts';

const state = createVolumeWorkerState();

addEventListener('message', (event: MessageEvent<VolumeRequest>) => {
  handleVolumeMessage(state, event.data, (message, transfer) => postMessage(message, transfer ?? []));
});
