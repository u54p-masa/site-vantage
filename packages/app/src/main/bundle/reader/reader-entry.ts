// bundle の読み取りプロセスの入口(utilityProcess。詳細設計 §72.3)。parentPort と BundleReader をつなぐ配線だけで、処理は BundleReader が持つ。
// MessagePort は受け渡さず、main との間は parentPort の postMessage だけを使う。closed を送ったらプロセスを終える。
import type { FromReader, ToReader } from '../reader-protocol.ts';
import { BundleReader } from './bundle-reader.ts';

interface ParentPort {
  on(event: 'message', listener: (event: { data: ToReader }) => void): void;
  postMessage(message: FromReader): void;
}

const parentPort = (process as unknown as { parentPort: ParentPort }).parentPort;

const reader = new BundleReader((message) => {
  parentPort.postMessage(message);
  if (message.t === 'closed') process.exit(0);
});

parentPort.on('message', (event) => {
  void reader.handle(event.data);
});

// 聞き手を置いたので、起動の合図を送る(§72.5.1)。合図が来ないまま時間が過ぎると、main はこのプロセスを kill する。
parentPort.postMessage({ t: 'ready' });
