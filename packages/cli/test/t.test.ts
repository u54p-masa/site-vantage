import { readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { ERROR_CODES, WARNING_CODES } from '@bundle-editor/core';
import { PROGRESS_PHASES } from '../../core/src/pipeline/progress.ts';
import { t } from '../src/i18n/t.ts';

// 原文を読む起点は process.cwd()(ワークスペースの bundle-editor/)。
const dictionaryPath = join(process.cwd(), 'packages/cli/src/i18n/ja.json');
const sourceRoot = join(process.cwd(), 'packages/cli/src');

type Dictionary = { readonly [key: string]: string | Dictionary };
const dictionary = JSON.parse(readFileSync(dictionaryPath, 'utf8')) as Dictionary;

const keysOf = (namespace: string): string[] => Object.keys(dictionary[namespace] as Dictionary).sort();

/** src の下の *.ts を全部集める。 */
const sourceFiles = (dir: string): string[] =>
  readdirSync(dir, { withFileTypes: true }).flatMap((entry) => {
    const full = join(dir, entry.name);
    if (entry.isDirectory()) return sourceFiles(full);
    return entry.isFile() && entry.name.endsWith('.ts') ? [full] : [];
  });

/** t('<キー>' の文字列リテラル(単引用符・二重引用符)を拾う。テンプレートで組むキーは拾わない。 */
const literalKeys = (): string[] => {
  const keys = new Set<string>();
  for (const file of sourceFiles(sourceRoot)) {
    for (const match of readFileSync(file, 'utf8').matchAll(/\bt\(\s*(['"])([^'"]+)\1/g)) keys.add(match[2]!);
  }
  return [...keys].sort();
};

describe('UT-187 辞書は全エラーと全警告のコードのキーを持ち、余分なキーが無く、コードが引くキーはすべて在る', () => {
  it('UT-187 error のキー = ERROR_CODES ∪ { interrupted }、warning のキー = WARNING_CODES', () => {
    expect(keysOf('error')).toEqual([...Object.values(ERROR_CODES), 'interrupted'].sort());
    expect(keysOf('warning')).toEqual([...Object.values(WARNING_CODES)].sort());
  });

  it('UT-187 原文から拾った t() のキーが 1 件以上あり、全部辞書に在る', () => {
    const keys = literalKeys();
    expect(keys.length).toBeGreaterThan(0);
    const missing = keys.filter((key) => {
      try {
        t(key);
        return false;
      } catch {
        return true;
      }
    });
    expect(missing).toEqual([]);
  });

  it('UT-187 名前空間は cli・help・usage・inspect・roundtrip・export・init・progress・warning・error だけ', () => {
    expect(Object.keys(dictionary).sort()).toEqual(
      ['cli', 'help', 'usage', 'inspect', 'roundtrip', 'export', 'init', 'progress', 'warning', 'error'].sort(),
    );
  });
});

describe('UT-187 進捗の段と export の名前空間', () => {
  it('UT-187 PROGRESS_PHASES の各段階(aggregate を含む 5 つ)に progress.<段階> のキーが在り、export の下に kinds のキーが無い', () => {
    expect([...PROGRESS_PHASES]).toHaveLength(5);
    expect(PROGRESS_PHASES).toContain('aggregate');
    for (const phase of PROGRESS_PHASES) expect(() => t(`progress.${phase}`)).not.toThrow();
    expect(Object.keys(dictionary['export'] as Dictionary)).not.toContain('kinds');
  });
});

describe('UT-W57 t() は {name} の差し込みをし、辞書に無いキーは例外にする', () => {
  it('UT-W57 a. error.INPUT_NOT_FOUND に path を差し込み、{ } の形が残らない', () => {
    const text = t('error.INPUT_NOT_FOUND', { path: '/x/y.bundle' });
    expect(text).toContain('/x/y.bundle');
    expect(text).not.toMatch(/\{\w+\}/);
  });

  it('UT-W57 b. 辞書に無い t(\'error.NOPE\') は例外', () => {
    expect(() => t('error.NOPE')).toThrow();
  });

  it('UT-W57 c. 名前空間だけの t(\'error\') は例外', () => {
    expect(() => t('error')).toThrow();
  });

  it('UT-W57 文字列の下をさらにたどるキーは例外、params に無い名前はそのまま残す', () => {
    expect(() => t('error.INPUT_NOT_FOUND.x')).toThrow();
    expect(t('error.INPUT_NOT_FOUND')).toContain('{path}');
  });
});
