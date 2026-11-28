// port を世代で受ける(詳細設計 §3.9)。送り手が自分の window でオリジンが app://bundle-editor、型の印と世代が合うものだけ。
import { APP_ORIGIN, READER_PORT_MESSAGE } from '../../shared/bridge-api.ts';

export interface PortMessageEvent {
  readonly source: unknown;
  readonly origin: string;
  readonly data: unknown;
  readonly ports: readonly MessagePort[];
}

export interface PortWindow {
  addEventListener(type: 'message', listener: (event: PortMessageEvent) => void): void;
}

export class ReaderPortReceiver {
  readonly #window: PortWindow;
  readonly #waiting = new Map<number, (port: MessagePort) => void>();
  readonly #arrived = new Map<number, MessagePort>();

  constructor(win: PortWindow) {
    this.#window = win;
    win.addEventListener('message', (event) => this.#receive(event));
  }

  /** 世代 generation の port を待つ。 */
  waitFor(generation: number): Promise<MessagePort> {
    const arrived = this.#arrived.get(generation);
    if (arrived !== undefined) {
      this.#arrived.delete(generation);
      return Promise.resolve(arrived);
    }
    return new Promise((resolve) => this.#waiting.set(generation, resolve));
  }

  #receive(event: PortMessageEvent): void {
    if (event.source !== this.#window || event.origin !== APP_ORIGIN) return;
    const data = event.data;
    if (typeof data !== 'object' || data === null) return;
    const { type, generation } = data as { type?: unknown; generation?: unknown };
    if (type !== READER_PORT_MESSAGE || typeof generation !== 'number' || !Number.isInteger(generation)) return;
    const port = event.ports[0];
    if (port === undefined) return;
    const waiter = this.#waiting.get(generation);
    if (waiter !== undefined) {
      this.#waiting.delete(generation);
      waiter(port);
    } else {
      this.#arrived.set(generation, port);
    }
  }
}
