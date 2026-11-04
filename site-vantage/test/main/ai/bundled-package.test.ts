// bundled-package.ts(詳細設計 §15.5.6)。同梱の配布物の見つけ方・置き場・ガイドの開き方。置き場は一時フォルダ。
import { mkdirSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it, vi } from 'vitest';
import { type OpenGuideDeps, bundledPlace, findBundledPackage, openGuide } from '../../../src/main/ai/bundled-package.ts';
import { useTmp } from '../helpers.ts';

const tmp = useTmp();

describe('UT-2003 同梱の配布物を見つける', () => {
  it('a. zip が 1 つなら {path, version}', () => {
    const dir = tmp();
    writeFileSync(join(dir, 'site-vantage-inference-0.2.0.zip'), 'z');
    writeFileSync(join(dir, 'SETUP.md'), '#');
    expect(findBundledPackage(dir)).toEqual({ path: join(dir, 'site-vantage-inference-0.2.0.zip'), version: '0.2.0' });
  });

  it('b〜f. 無い・2 つ・版の形が違う・フォルダだけ・置き場が無いときは null', () => {
    const empty = tmp();
    expect(findBundledPackage(empty)).toBeNull();
    const two = tmp();
    writeFileSync(join(two, 'site-vantage-inference-0.2.0.zip'), 'z');
    writeFileSync(join(two, 'site-vantage-inference-0.3.0.zip'), 'z');
    expect(findBundledPackage(two)).toBeNull();
    const bad = tmp();
    writeFileSync(join(bad, 'site-vantage-inference-0.2.zip'), 'z');
    expect(findBundledPackage(bad)).toBeNull();
    const folder = tmp();
    mkdirSync(join(folder, 'site-vantage-inference-0.2.0.zip'));
    expect(findBundledPackage(folder)).toBeNull();
    expect(findBundledPackage(join(tmp(), 'missing'))).toBeNull();
    expect(findBundledPackage(null)).toBeNull();
  });
});

describe('UT-2004 同梱の置き場とガイドの置き場', () => {
  const base = { resourcesPath: '/r', appRoot: '/app' };

  it('a. 組み立てた exe は resources/inference', () => {
    expect(bundledPlace({ ...base, packaged: true })).toEqual({ dir: join('/r', 'inference'), guide: join('/r', 'inference', 'SETUP.md') });
  });

  it('b. 開発のビルドは置き場なしで site-vantage/inference/SETUP.md', () => {
    expect(bundledPlace({ ...base, packaged: false })).toEqual({ dir: null, guide: join('/app', 'inference', 'SETUP.md') });
  });

  it('c. 試験の置き場があればそれ。d. 渡さない(差し込み口が無効)・空なら b と同じ', () => {
    expect(bundledPlace({ ...base, packaged: true, testDir: '/t' })).toEqual({ dir: '/t', guide: join('/t', 'SETUP.md') });
    expect(bundledPlace({ ...base, packaged: false, testDir: undefined })).toEqual({ dir: null, guide: join('/app', 'inference', 'SETUP.md') });
    expect(bundledPlace({ ...base, packaged: false, testDir: '' })).toEqual({ dir: null, guide: join('/app', 'inference', 'SETUP.md') });
  });
});

describe('UT-2005 ガイドを開く', () => {
  const deps = (over: Partial<OpenGuideDeps> = {}) => {
    const openPath = vi.fn<OpenGuideDeps['openPath']>(async () => '');
    const showItemInFolder = vi.fn<OpenGuideDeps['showItemInFolder']>();
    return { openPath, showItemInFolder, value: { guide: '/g/SETUP.md', openPath, showItemInFolder, exists: () => true, ...over } };
  };

  it('a. ガイドが無ければ notFound で開かない', async () => {
    const d = deps({ exists: () => false });
    expect(await openGuide(d.value)).toEqual({ ok: false, error: { kind: 'notFound' } });
    expect(d.openPath).not.toHaveBeenCalled();
  });

  it('b. 開けたら file', async () => {
    const d = deps();
    expect(await openGuide(d.value)).toEqual({ ok: true, value: { opened: 'file' } });
    expect(d.openPath).toHaveBeenCalledWith('/g/SETUP.md');
    expect(d.showItemInFolder).not.toHaveBeenCalled();
  });

  it('c. 結び付けが無く開けなければ、在るフォルダを開いて folder', async () => {
    const openPath = vi.fn<OpenGuideDeps['openPath']>(async () => 'No application is associated');
    const d = deps({ openPath });
    expect(await openGuide({ ...d.value, openPath })).toEqual({ ok: true, value: { opened: 'folder' } });
    expect(d.showItemInFolder).toHaveBeenCalledWith('/g/SETUP.md');
  });

  it('UT-W1101 exists を渡さなければファイルの在りかを見る', async () => {
    const dir = tmp();
    const guide = join(dir, 'SETUP.md');
    const openPath = vi.fn<OpenGuideDeps['openPath']>(async () => '');
    expect(await openGuide({ guide, openPath, showItemInFolder: () => undefined })).toEqual({ ok: false, error: { kind: 'notFound' } });
    writeFileSync(guide, '#');
    expect(await openGuide({ guide, openPath, showItemInFolder: () => undefined })).toEqual({ ok: true, value: { opened: 'file' } });
  });
});
