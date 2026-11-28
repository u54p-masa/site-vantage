// scripts/merge-i18n.ts と実物の辞書(詳細設計 §3.11・§3.19。test-unit/app-main.yml の UT-537・UT-538、app-package.yml の UT-703、app-floors.yml の UT-764)。
import { mkdirSync, readFileSync, readdirSync, writeFileSync, existsSync, rmSync, mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { ERROR_CODES, WARNING_CODES } from '@bundle-editor/core';
import { mergeDictionaries, mergeI18n } from '../../scripts/merge-i18n.ts';
import { APP_ERROR_KEYS, APP_WARNING_CODES } from '../../src/shared/protocol.ts';

describe('UT-537 merge-i18n はアプリの辞書に CLI の辞書の error・warning だけを足し、アプリの辞書が error・warning を持てば止める', () => {
  it('UT-537 a〜e', () => {
    const root = mkdtempSync(join(tmpdir(), 'be-app-i18n-'));
    try {
      const app = join(root, 'app');
      const write = (path: string, value: unknown) => {
        mkdirSync(join(path, '..'), { recursive: true });
        writeFileSync(path, JSON.stringify(value));
      };
      const cli = { error: { E: 'e' }, warning: { W: 'w' }, inspect: { x: 1 } };
      write(join(root, 'cli', 'src', 'i18n', 'ja.json'), cli);
      write(join(app, 'src', 'renderer', 'i18n', 'ja.json'), { app: { a: 1 }, topBar: { b: 2 } });
      const out = mergeI18n(app);
      const merged = JSON.parse(readFileSync(out, 'utf8')) as Record<string, unknown>;
      expect(new Set(Object.keys(merged))).toEqual(new Set(['app', 'topBar', 'error', 'warning']));
      expect(merged['error']).toEqual(cli.error);
      expect(merged['warning']).toEqual(cli.warning);
      for (const ns of ['error', 'warning']) {
        rmSync(out, { force: true });
        write(join(app, 'src', 'renderer', 'i18n', 'ja.json'), { app: {}, [ns]: {} });
        expect(() => mergeI18n(app)).toThrow();
        expect(existsSync(out)).toBe(false);
      }
      // d・e: CLI の辞書に error か warning が無ければ止める。
      write(join(app, 'src', 'renderer', 'i18n', 'ja.json'), { app: {} });
      for (const missing of ['error', 'warning']) {
        write(join(root, 'cli', 'src', 'i18n', 'ja.json'), Object.fromEntries(Object.entries(cli).filter(([k]) => k !== missing)));
        expect(() => mergeI18n(app)).toThrow(missing);
        expect(existsSync(out)).toBe(false);
      }
    } finally {
      rmSync(root, { recursive: true, force: true });
    }
  });
});

function files(dir: string, ext: RegExp): string[] {
  return readdirSync(dir, { withFileTypes: true }).flatMap((d) => (d.isDirectory() ? files(join(dir, d.name), ext) : ext.test(d.name) ? [join(dir, d.name)] : []));
}

describe('UT-538 実物の辞書: アプリの名前空間が設計どおりで、合成した辞書に core とアプリの全コードのキーがあり、コードが引くキーは辞書にある', () => {
  it('UT-538 名前空間・コードのキー・コードが引くキー', () => {
    const app = JSON.parse(readFileSync(join(process.cwd(), 'packages/bundle-editor-app/src/renderer/i18n/ja.json'), 'utf8')) as Record<string, unknown>;
    const cli = JSON.parse(readFileSync(join(process.cwd(), 'packages/cli/src/i18n/ja.json'), 'utf8')) as Record<string, unknown>;
    expect(new Set(Object.keys(app))).toEqual(
      new Set(['app', 'topBar', 'list', 'panoThumb', 'view', 'cloud', 'background', 'map', 'status', 'project', 'confirm', 'appError', 'appWarning', 'edit', 'maskList', 'maskAttr', 'export']),
    );
    const merged = mergeDictionaries(app, cli);
    const has = (key: string): boolean => typeof key.split('.').reduce<unknown>((o, k) => (o as Record<string, unknown> | undefined)?.[k], merged) === 'string';
    const required = [
      ...Object.values(ERROR_CODES).map((c) => `error.${c}`),
      ...Object.values(WARNING_CODES).map((c) => `warning.${c}`),
      // 読み取りプロセスのコード(MASK_SERVICE_UNAVAILABLE・MASK_SERVICE_EXITED を含む)と書き出しの EXPORT_PROCESS_EXITED。
      ...APP_ERROR_KEYS.map((c) => `appError.${c}`),
      ...Object.keys(APP_WARNING_CODES).map((c) => `appWarning.${c}`),
    ];
    expect(required).toEqual(expect.arrayContaining(['appError.MASK_SERVICE_UNAVAILABLE', 'appError.MASK_SERVICE_EXITED', 'appError.EXPORT_PROCESS_EXITED', 'appWarning.MASK_PANO_UNREADABLE']));
    expect(required.filter((k) => !has(k))).toEqual([]);
    const ns = Object.keys(app).concat(['error', 'warning']).join('|');
    const literal = new RegExp(`['"\`]((?:${ns})\\.[A-Za-z0-9_]+)['"\`]`, 'g');
    const sources = [...files(join(process.cwd(), 'packages/bundle-editor-app/src/renderer'), /\.(ts|html)$/), join(process.cwd(), 'packages/bundle-editor-app/src/main/strings.ts'), join(process.cwd(), 'packages/bundle-editor-app/src/main/dialogs.ts')];
    const keys = new Set(sources.flatMap((f) => [...readFileSync(f, 'utf8').matchAll(literal)].map((m) => m[1]!)));
    expect(keys.size).toBeGreaterThan(0);
    expect([...keys].filter((k) => !has(k))).toEqual([]);
  });
});

describe('UT-703 実物の辞書に配布物の 4 つのキーが在り、版の文言は差し込みの名前を持つ', () => {
  it('UT-703', () => {
    const dict = JSON.parse(readFileSync(join(process.cwd(), 'packages/bundle-editor-app/src/renderer/i18n/ja.json'), 'utf8')) as Record<string, Record<string, unknown>>;
    const names = (text: unknown): Set<string> => new Set([...String(text).matchAll(/\{(\w+)\}/g)].map((m) => m[1] as string));
    const values = { appVersion: dict['view']?.['appVersion'], appBuild: dict['view']?.['appBuild'], bundledUnusable: dict['edit']?.['nodeBundledUnusable'], bundledShort: dict['edit']?.['nodeBundledShort'] };
    for (const v of Object.values(values)) expect(typeof v === 'string' && v !== '').toBe(true);
    expect(names(values.appVersion)).toEqual(new Set(['version']));
    expect(names(values.appBuild)).toEqual(new Set(['version', 'commit', 'date']));
    expect(names(values.bundledUnusable).size).toBe(0);
    expect(names(values.bundledShort).size).toBe(0);
  });
});

describe('UT-764 フロアセレクタと点の大きさの語は topBar と cloud に、サイト地図のコードの文言は appError・appWarning にあり、地図の階のタブの語は無い', () => {
  it('UT-764 1〜3', () => {
    const dict = JSON.parse(readFileSync(join(process.cwd(), 'packages/bundle-editor-app/src/renderer/i18n/ja.json'), 'utf8')) as Record<string, Record<string, unknown>>;
    const has = (ns: string, key: string) => typeof dict[ns]?.[key] === 'string' && dict[ns]?.[key] !== '';
    expect([has('topBar', 'floor'), has('topBar', 'allFloors'), has('cloud', 'sizeFixed'), has('cloud', 'sizeAttenuated')]).toEqual([true, true, true, true]);
    expect([has('appError', 'SITE_MAP_MISMATCH'), has('appWarning', 'SITE_MAP_INFO_UNREADABLE'), has('appWarning', 'SITE_MAP_UNREADABLE')]).toEqual([true, true, true]);
    expect(new Set(Object.keys(dict['map'] ?? {}))).toEqual(new Set(['title', 'empty', 'compass', 'topViewBuilding', 'topViewColorGray', 'topViewColorReal', 'loading']));
  });
});

describe('UT-917 辞書は点群への処理の 4 つ、パノラマへの処理の 4 つ、読み替えの知らせ 1 つ(保存の案内を含む)、段階名「色の集計」を持ち、blurColor の語を持たない', () => {
  it('UT-917 1〜4', () => {
    const dict = JSON.parse(readFileSync(join(process.cwd(), 'packages/bundle-editor-app/src/renderer/i18n/ja.json'), 'utf8')) as Record<string, Record<string, unknown>>;
    const pointCloud = (dict['maskList'] as Record<string, Record<string, string>>)['pointCloud']!;
    expect(new Set(Object.keys(pointCloud))).toEqual(new Set(['cut', 'blur', 'mosaic', 'fill']));
    expect(['cut', 'blur', 'mosaic', 'fill'].map((k) => pointCloud[k])).toEqual(['切り取り', 'ぼかす', 'モザイク', 'べた塗り']);
    const panorama = (dict['maskList'] as Record<string, Record<string, string>>)['panorama']!;
    expect(Object.entries(panorama)).toEqual([
      ['gaussian', 'ぼかす'],
      ['mosaic', 'モザイク'],
      ['fill', 'べた塗り'],
      ['none', '無し'],
    ]);
    expect(Object.keys(dict['appWarning']!).filter((k) => k.startsWith('PROJECT_MIGRATED'))).toEqual(['PROJECT_MIGRATED']);
    for (const code of ['PROJECT_MIGRATED']) {
      const text = dict['appWarning']![code] as string;
      expect(text, code).toContain('{volumes}');
      expect(text, code).toContain('保存すると新しい形で書きます');
    }
    expect(dict['export']!['phaseAggregate']).toBe('色の集計');
    const keys: string[] = [];
    const walk = (o: unknown): void => {
      if (typeof o !== 'object' || o === null) return;
      for (const [k, v] of Object.entries(o)) {
        keys.push(k);
        walk(v);
      }
    };
    walk(dict);
    expect(keys.filter((k) => k.includes('blurColor'))).toEqual([]);
  });
});

describe('UT-848 list の名前空間に色の見本と「#」の題、「その他の色…」と「既定に戻す」の語がある', () => {
  it('UT-848 1・2', () => {
    const dict = JSON.parse(readFileSync(join(process.cwd(), 'packages/bundle-editor-app/src/renderer/i18n/ja.json'), 'utf8')) as Record<string, Record<string, unknown>>;
    const read = (name: string) => readFileSync(join(process.cwd(), 'packages/bundle-editor-app/src/renderer/app', name), 'utf8');
    // DatasetList の上の枠の行(点群の目・色の見本・「#」。目は §4.45)と DatasetColorPicker のテンプレートが引く list のキー(選ぶボタンは除く)。
    const list = read('dataset-list.ts');
    const row = list.slice(list.indexOf('<div\n        class="ds-row"'), list.lastIndexOf('</div>', list.indexOf('@if (picker()')));
    const keysIn = (text: string) => [...text.matchAll(/i18n\.t\('list\.(\w+)'/g)].map((m) => m[1]!);
    const pick = row.slice(row.indexOf('<button class="pick"'), row.indexOf('</button>') + '</button>'.length);
    const collected = new Set([...keysIn(row.replace(pick, '')), ...keysIn(read('dataset-color-picker.ts'))]);
    expect(collected).toEqual(new Set(['cloudTitle', 'colorTitle', 'numbersTitle', 'colorOther', 'colorReset']));
    for (const k of collected) expect(typeof dict['list']![k] === 'string' && dict['list']![k] !== '', k).toBe(true);
    expect([dict['list']!['colorOther'], dict['list']!['colorReset']]).toEqual(['その他の色…', '既定に戻す']);
  });
});

describe('UT-1018 list の名前空間に下の枠の見出しと今いる印の題があり、見出しは表示名を差し込む', () => {
  it('UT-1018 1・2', () => {
    const dict = JSON.parse(readFileSync(join(process.cwd(), 'packages/bundle-editor-app/src/renderer/i18n/ja.json'), 'utf8')) as Record<string, Record<string, unknown>>;
    const read = (name: string) => readFileSync(join(process.cwd(), 'packages/bundle-editor-app/src/renderer/app', name), 'utf8');
    // 上の枠の選ぶボタンと下の枠のテンプレートが引く list のキー。
    const list = read('dataset-list.ts');
    const pick = list.slice(list.indexOf('<button class="pick"'), list.indexOf('</button>', list.indexOf('<button class="pick"')));
    const keysIn = (text: string) => [...text.matchAll(/i18n\.t\('list\.(\w+)'/g)].map((m) => m[1]!);
    const collected = new Set([...keysIn(pick), ...keysIn(read('panorama-list.ts'))]);
    expect(collected).toEqual(new Set(['currentTitle', 'count', 'panoramasOf', 'hidden', 'noImage']));
    for (const k of collected) expect(typeof dict['list']![k] === 'string' && dict['list']![k] !== '', k).toBe(true);
    expect([dict['list']!['panoramasOf'], dict['list']!['currentTitle']]).toEqual(['{name} のパノラマ', '今いる地点のデータセット']);
  });
});
