// { code, params } を文言にする(詳細設計 §4.22)。core のコードは error・warning、アプリのコードは appError・appWarning。
import { APP_ERROR_CODES, APP_WARNING_CODES } from '../../shared/protocol.ts';
import type { ProtocolError } from '../../shared/summary.ts';

export type Translate = (key: string, params: Readonly<Record<string, unknown>>) => string;

export class ErrorMessageService {
  readonly #t: Translate;

  constructor(t: Translate) {
    this.#t = t;
  }

  error(error: ProtocolError): string {
    const ns = error.code in APP_ERROR_CODES ? 'appError' : 'error';
    return this.#t(`${ns}.${error.code}`, error.params);
  }

  warning(warning: ProtocolError): string {
    const ns = warning.code in APP_WARNING_CODES ? 'appWarning' : 'warning';
    return this.#t(`${ns}.${warning.code}`, warning.params);
  }
}
