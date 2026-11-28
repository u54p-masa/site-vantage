// 読み取りプロセスの入口(utilityProcess)。parentPort の配線だけで、処理は ReaderService が持つ(詳細設計 §4.21)。
import type { MessagePortMain } from 'electron';
import type { FromReader, HostToReader, ReaderToHost, ToReader } from '../shared/protocol.ts';
import { ReaderService } from './reader-service.ts';
import { WorkDir } from './work-dir.ts';

interface ParentPort {
  on(event: 'message', listener: (event: { data: HostToReader; ports: MessagePortMain[] }) => void): void;
  postMessage(message: ReaderToHost): void;
}

const parentPort = (process as unknown as { parentPort: ParentPort }).parentPort;
let service: ReaderService | null = null;

parentPort.on('message', (event) => {
  const data = event.data;
  if (data.t === 'init' && service === null) {
    const port = event.ports[0];
    if (port === undefined) return;
    const workDir = new WorkDir({
      ...(data.workRoot === undefined ? {} : { root: data.workRoot }),
      onCreated: (path) => parentPort.postMessage({ t: 'workDir', path }),
    });
    service = new ReaderService(
      {
        send: (message: FromReader) => port.postMessage(message),
        onMessage: (listener) => port.on('message', (e) => listener(e.data as ToReader)),
      },
      { workDir, maskService: data.maskService ?? null },
    );
    port.start();
  } else if (data.t === 'maskServicePid') {
    // 試験用の口(詳細設計 §5.27)。
    parentPort.postMessage({ t: 'maskServicePid', requestId: data.requestId, pid: service?.maskServicePid() ?? null });
  } else if (data.t === 'killMaskService') {
    service?.killMaskService();
  } else if (data.t === 'shutdown') {
    void (async () => {
      try {
        await service?.shutdown();
      } finally {
        parentPort.postMessage({ t: 'stopped' });
        process.exit(0);
      }
    })();
  }
});
