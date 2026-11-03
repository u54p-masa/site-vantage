// 部品のテンプレートと辞書・CSP の原文照合(詳細設計 §1.4・機能設計 §2.11)。
import { readFileSync, readdirSync, statSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { ERROR_KINDS } from '../../../src/shared/result.ts';
import { AUTH_REASONS } from '../../../src/shared/bridge-api.ts';

const ROOT = join(process.cwd(), 'src/renderer');
const read = (p: string): string => readFileSync(join(ROOT, p), 'utf8');
const dict = (lang: string): Record<string, unknown> => JSON.parse(read(`i18n/${lang}.json`)) as Record<string, unknown>;

function flat(o: Record<string, unknown>, prefix = ''): string[] {
  return Object.entries(o).flatMap(([k, v]) => (typeof v === 'object' && v !== null ? flat(v as Record<string, unknown>, `${prefix}${k}.`) : [`${prefix}${k}`]));
}

function sources(dir: string): string[] {
  return readdirSync(dir).flatMap((f) => {
    const p = join(dir, f);
    return statSync(p).isDirectory() ? sources(p) : p.endsWith('.ts') ? [p] : [];
  });
}

describe('辞書', () => {
  const ja = flat(dict('ja'));
  const en = flat(dict('en'));

  it('ja と en のキーが一致する', () => {
    expect([...ja].sort()).toEqual([...en].sort());
  });

  it('コードが固定のキーで引く文言がすべて辞書にある', () => {
    const missing: string[] = [];
    for (const file of sources(ROOT)) {
      for (const m of readFileSync(file, 'utf8').matchAll(/i18n\.t\('([a-zA-Z.]+)'/g)) if (!ja.includes(m[1]!) && !m[1]!.endsWith('.')) missing.push(m[1]!);
    }
    expect(missing).toEqual([]);
  });

  it('動的に引くキーがすべてある', () => {
    for (const k of ERROR_KINDS) expect(ja).toContain(`errors.${k}`);
    for (const r of AUTH_REASONS) expect(ja).toContain(`login.reason.${r}`);
    for (const r of ['oldVersion', 'notPotree2', 'noReferenceSystem', 'encoding', 'noPosition', 'noRgb', 'metadata']) expect(ja).toContain(`datasets.reason.${r}`);
    for (const k of ['settingsReset', 'gpuBudgetLowered']) expect(ja).toContain(`notice.${k}`);
  });
});

describe('原文', () => {
  it('CSP の meta は app-protocol.ts と同じ値', () => {
    const html = /content="(default-src[^"]+)"/.exec(read('index.html'))![1]!;
    expect(readFileSync(join(process.cwd(), 'src/main/app-protocol.ts'), 'utf8')).toContain(html);
  });

  it('シェーダは modelViewMatrix を使い、modelMatrix を別に掛けない', () => {
    const s = read('view/cloud-material.ts');
    expect(s).toContain('modelViewMatrix');
    expect(s).not.toContain('modelMatrix');
  });
});
