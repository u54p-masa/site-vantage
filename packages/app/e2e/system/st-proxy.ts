// 総合試験 §2.12 の記録つきのプロキシ X。CONNECT と素の HTTP を通し、宛先のホストと送受信のバイト数を控える(中身は見ない)。
import { createServer, request, type IncomingMessage, type Server } from 'node:http';
import { connect, type Socket } from 'node:net';

export interface ProxyEntry {
  readonly method: string;
  readonly host: string;
  sent: number;
  received: number;
}

export class RecordingProxy {
  readonly entries: ProxyEntry[] = [];
  #server: Server | null = null;
  port = 0;

  static async start(): Promise<RecordingProxy> {
    const p = new RecordingProxy();
    await p.#listen();
    return p;
  }

  get url(): string {
    return `http://127.0.0.1:${this.port}`;
  }

  async #listen(): Promise<void> {
    const server = createServer((req, res) => {
      // 素の HTTP(絶対 URL の要求)。
      let target: URL;
      try {
        target = new URL(req.url ?? '');
      } catch {
        res.writeHead(400).end();
        return;
      }
      const e: ProxyEntry = { method: req.method ?? 'GET', host: target.host, sent: 0, received: 0 };
      this.entries.push(e);
      const up = request({ host: target.hostname, port: target.port || 80, path: target.pathname + target.search, method: req.method, headers: req.headers }, (ur: IncomingMessage) => {
        res.writeHead(ur.statusCode ?? 502, ur.headers);
        ur.on('data', (d: Buffer) => (e.received += d.length));
        ur.pipe(res);
      });
      up.on('error', () => res.writeHead(502).end());
      req.on('data', (d: Buffer) => (e.sent += d.length));
      req.pipe(up);
    });
    server.on('connect', (req: IncomingMessage, client: Socket, head: Buffer) => {
      const [host, port] = (req.url ?? '').split(':');
      const e: ProxyEntry = { method: 'CONNECT', host: req.url ?? '', sent: 0, received: 0 };
      this.entries.push(e);
      const up = connect(Number(port) || 443, host!, () => {
        client.write('HTTP/1.1 200 Connection Established\r\n\r\n');
        if (head.length > 0) {
          e.sent += head.length;
          up.write(head);
        }
        client.on('data', (d: Buffer) => (e.sent += d.length));
        up.on('data', (d: Buffer) => (e.received += d.length));
        client.pipe(up);
        up.pipe(client);
      });
      up.on('error', () => client.destroy());
      client.on('error', () => up.destroy());
    });
    this.#server = server;
    await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
    const a = server.address();
    this.port = typeof a === 'object' && a !== null ? a.port : 0;
  }

  /** ホストごとの件数と受信の合計。 */
  summary(): { hosts: Record<string, { n: number; received: number; sent: number }>; received: number; sent: number } {
    const hosts: Record<string, { n: number; received: number; sent: number }> = {};
    let received = 0;
    let sent = 0;
    for (const e of this.entries) {
      const h = (hosts[`${e.method} ${e.host}`] ??= { n: 0, received: 0, sent: 0 });
      h.n++;
      h.received += e.received;
      h.sent += e.sent;
      received += e.received;
      sent += e.sent;
    }
    return { hosts, received, sent };
  }

  reset(): void {
    this.entries.length = 0;
  }

  async stop(): Promise<void> {
    const s = this.#server;
    this.#server = null;
    if (s === null) return;
    s.closeAllConnections();
    await new Promise<void>((resolve) => s.close(() => resolve()));
  }
}
