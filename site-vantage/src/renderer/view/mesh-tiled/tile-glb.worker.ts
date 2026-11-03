// タイルの GLB の解析の worker(詳細設計 §19.5.4)。1 通ずつ parseTileGlb を呼んで配列を transfer で返すだけ。読めなければ arrays が null。
/// <reference lib="webworker" />
import { parseTileGlb, tileArraysTransfer } from './tile-glb-parse.ts';
import type { TileGlbRequest, TileGlbResponse } from './tile-loader.ts';

addEventListener('message', (event: MessageEvent<TileGlbRequest>) => {
  const arrays = parseTileGlb(event.data.bytes);
  const response: TileGlbResponse = { id: event.data.id, arrays };
  postMessage(response, arrays === null ? [] : tileArraysTransfer(arrays));
});
