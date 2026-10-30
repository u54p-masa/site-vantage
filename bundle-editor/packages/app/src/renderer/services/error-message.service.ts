// { code, params } を文言にする(詳細設計 §4.22)。core のコードは error・warning、アプリのコードは appError・appWarning。
import { APP_ERROR_KEYS, APP_WARNING_CODES } from '../../shared/protocol.ts';
import type { ProtocolError } from '../../shared/summary.ts';

export type Translate = (key: string, params: Readonly<Record<string, unknown>>) => string;

export class ErrorMessageService {
  readonly #t: Translate;

  constructor(t: Translate) {
    this.#t = t;
  }

  error(error: ProtocolError): string {
    // appError の集合は読み取りプロセスのコードと書き出しのコード(EXPORT_PROCESS_EXITED)を合わせた APP_ERROR_KEYS(詳細設計 §3.16)。
    const ns = APP_ERROR_KEYS.includes(error.code) ? 'appError' : 'error';
    return this.#t(`${ns}.${error.code}`, error.params);
  }

  warning(warning: ProtocolError): string {
    const ns = warning.code in APP_WARNING_CODES ? 'appWarning' : 'warning';
    return this.#t(`${ns}.${warning.code}`, warning.params);
  }
}
