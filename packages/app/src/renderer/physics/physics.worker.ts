// 簡易物理の索引の構築の worker(詳細設計 §65.4.2)。1 通ずつ handlePhysicsMessage を呼ぶだけ。例外は worker の error として index-run が受ける。
/// <reference lib="webworker" />
import { type PhysicsRequest, handlePhysicsMessage, newPhysicsWorkerState } from './physics-protocol.ts';

const state = newPhysicsWorkerState();

addEventListener('message', (event: MessageEvent<PhysicsRequest>) => {
  handlePhysicsMessage(state, event.data, (message, transfer) => postMessage(message, transfer));
});
