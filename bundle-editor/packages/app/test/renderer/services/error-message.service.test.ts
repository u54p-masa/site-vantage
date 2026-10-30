// renderer/services/error-message.service.ts(詳細設計 §4.22。test-unit/app-renderer.yml の UT-503)。
import { describe, expect, it } from 'vitest';
import { ERROR_CODES, WARNING_CODES } from '@bundle-editor/core';
import { ErrorMessageService } from '../../../src/renderer/services/error-message.service.ts';
import { APP_ERROR_CODES, APP_ERROR_KEYS, APP_WARNING_CODES } from '../../../src/shared/protocol.ts';

describe('UT-503 文言のキーは core のコードなら error・warning、アプリのコードなら appError・appWarning の名前空間で引き、params を渡す', () => {
  it('UT-503 全コード', () => {
    const seen: { key: string; params: unknown }[] = [];
    const service = new ErrorMessageService((key, params) => {
      seen.push({ key, params });
      return key;
    });
    const params = { dataset: 'd' };
    const expected: string[] = [];
    for (const code of Object.values(ERROR_CODES)) {
      service.error({ code, params });
      expected.push(`error.${code}`);
    }
    for (const code of Object.values(WARNING_CODES)) {
      service.warning({ code, params });
      expected.push(`warning.${code}`);
    }
    for (const code of Object.values(APP_ERROR_CODES)) {
      service.error({ code, params });
      expected.push(`appError.${code}`);
    }
    for (const code of Object.values(APP_WARNING_CODES)) {
      service.warning({ code, params });
      expected.push(`appWarning.${code}`);
    }
    expect(seen.map((s) => s.key)).toEqual(expected);
    expect(seen.every((s) => s.params === params)).toBe(true);
  });
});

describe('UT-668 書き出しのアプリのコード EXPORT_PROCESS_EXITED も appError の名前空間で引く(FT-97 の回帰)', () => {
  it('UT-668 APP_ERROR_KEYS の全コード', () => {
    const keys: string[] = [];
    const service = new ErrorMessageService((key) => {
      keys.push(key);
      return key;
    });
    for (const code of APP_ERROR_KEYS) service.error({ code, params: {} });
    expect(keys).toEqual(APP_ERROR_KEYS.map((code) => `appError.${code}`));
    expect(keys).toContain('appError.EXPORT_PROCESS_EXITED');
  });
});
