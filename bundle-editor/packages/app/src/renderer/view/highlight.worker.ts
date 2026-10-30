// 点の強調の worker(詳細設計 §4.27。Angular の module worker。同じオリジンなので CSP の script-src 'self' で読める)。
// ノードは持たず、渡された位置の写しを判定して印を返す。
/// <reference lib="webworker" />
import { insideFlags, type HighlightRequest, type HighlightResponse } from './highlight-core.ts';

addEventListener('message', (event: MessageEvent<HighlightRequest>) => {
  const r = event.data;
  const flags = insideFlags(r.positions, r.min, r.transform, r.prism);
  const response: HighlightResponse = { id: r.id, generation: r.generation, flags };
  postMessage(response, [flags.buffer]);
});
