// メッシュの worker(詳細設計 §17.5.3)。1 通ずつ handleMeshMessage を呼ぶだけ。例外は worker の error として MeshRun が受ける。
/// <reference lib="webworker" />
import { type MeshRequest, handleMeshMessage, newMeshWorkerState } from './mesh-protocol.ts';

const state = newMeshWorkerState();

addEventListener('message', (event: MessageEvent<MeshRequest>) => {
  handleMeshMessage(state, event.data, (message, transfer) => postMessage(message, transfer));
});
