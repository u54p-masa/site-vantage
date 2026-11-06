// プロジェクトエクスプローラーの保存(詳細設計 §63.3.1)。
import { existsSync, mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { ProjectStore } from '../../src/main/project-store.ts';
import { EMPTY_PROJECT_DOC, type ProjectDoc } from '../../src/shared/project-api.ts';
import { useTmp } from './helpers.ts';

const tmp = useTmp();
beforeEach(() => void vi.spyOn(console, 'error').mockImplementation(() => undefined));
afterEach(() => void vi.restoreAllMocks());

const doc: ProjectDoc = {
  nodes: [
    { id: 'p1', parentId: null, name: '本館', createdAt: 1 },
    { id: 'f1', parentId: 'p1', name: '2F', createdAt: 2 },
  ],
  items: [{ id: 'i1', nodeId: 'f1', kind: 'measure', ref: 'm1', name: '距離 1', createdAt: 3 }],
  selectedProjectId: 'p1',
  intakeId: 'f1',
  expanded: ['f1'],
};

describe('ProjectStore', () => {
  it('UT-6915 projects/<インスタンス>/<サイト>.json へ版 1 で書いて読み、peek が要約を返す', () => {
    const dir = tmp();
    const s = new ProjectStore(dir);
    expect(s.get('inst-1', 7)).toEqual({ doc: EMPTY_PROJECT_DOC, loadFailed: false });
    expect(s.put('inst-1', 7, doc)).toEqual({ saved: true });
    const file = join(dir, 'projects', 'inst-1', '7.json');
    expect(JSON.parse(readFileSync(file, 'utf8'))).toEqual({ version: 1, ...doc });
    expect(new ProjectStore(dir).get('inst-1', 7)).toEqual({ doc, loadFailed: false });
    expect(new ProjectStore(dir).peek('inst-1', 7)).toEqual([{ id: 'p1', name: '本館' }]);
  });

  it('UT-6916 読めないファイルは .broken へ退避して最初の 1 回だけ loadFailed、書けなければ saved 偽でメモリは新しい', () => {
    for (const body of ['{x', JSON.stringify({ version: 2, ...doc }), JSON.stringify({ version: 1, ...doc, intakeId: 'none' })]) {
      const dir = tmp();
      const file = join(dir, 'projects', 'i', '7.json');
      mkdirSync(join(dir, 'projects', 'i'), { recursive: true });
      writeFileSync(file, body);
      const s = new ProjectStore(dir);
      expect(s.get('i', 7)).toEqual({ doc: EMPTY_PROJECT_DOC, loadFailed: true });
      expect(s.get('i', 7).loadFailed).toBe(false);
      expect(existsSync(`${file}.broken`)).toBe(true);
    }
    const dir = tmp();
    const s = new ProjectStore(dir);
    mkdirSync(join(dir, 'projects'), { recursive: true });
    writeFileSync(join(dir, 'projects', 'i'), 'x');
    expect(s.put('i', 7, doc)).toEqual({ saved: false });
    expect(s.get('i', 7).doc).toEqual(doc);
  });

  it('UT-6917 removeInstance はそのインスタンスのフォルダと写しを消し、形の違う ID は投げる', () => {
    const dir = tmp();
    const s = new ProjectStore(dir);
    s.put('a', 1, doc);
    s.put('b', 1, doc);
    s.removeInstance('a');
    expect(existsSync(join(dir, 'projects', 'a'))).toBe(false);
    expect(s.get('a', 1).doc).toEqual(EMPTY_PROJECT_DOC);
    expect(s.get('b', 1).doc).toEqual(doc);
    expect(() => s.get('../x', 1)).toThrow();
    expect(() => s.get('a', -1)).toThrow();
    expect(() => s.get('a', 1.5)).toThrow();
    rmSync(join(dir, 'projects'), { recursive: true, force: true });
  });
});
