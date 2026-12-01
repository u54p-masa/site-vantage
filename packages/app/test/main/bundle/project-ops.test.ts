// bundle の隣のプロジェクトのファイルの読み書き(詳細設計 §73.2・§75.1。単体試験仕様 test-unit/mask.yml の UT-9384〜UT-9395、test-unit/nvd.yml の UT-9799)。
// 一時フォルダに bundle の代わりのファイルと .mask.json を置き、ProjectFile を直に動かす。誤りは BundleReader の toReaderError で応答の形にして見る。
import { chmodSync, existsSync, readFileSync, readdirSync, statSync, writeFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { build } from 'esbuild';
import { describe, expect, it } from 'vitest';
import { reportPathFor } from '../../../../core/src/mask/report.ts';
import { validateProject } from '../../../../core/src/project/schema.ts';
import { SAMPLE_NVD_UUID, makeSampleNvd } from '../../../e2e/fake-ivion/sample-bundle.ts';
import { BundleReaderClient } from '../../../src/main/bundle/reader-client.ts';
import type { ReaderError } from '../../../src/main/bundle/reader-protocol.ts';
import { toReaderError } from '../../../src/main/bundle/reader/bundle-reader.ts';
import { PROJECT_NOT_LOADED, ProjectFile, type BundleIdentity } from '../../../src/main/bundle/reader/project-ops.ts';
import { BUNDLE_WORK_LIMIT_BYTES } from '../../../src/main/bundle/reader/work-store.ts';
import { useTmp } from '../helpers.ts';
import { ReaderBackedChild, placeSample } from './reader-harness.ts';

const tmp = useTmp();

const BYTES = 'bundle-bytes';
const SERIAL = 'S1';

/** 一時フォルダに site.bundle を置いた同一性。 */
function place(dir: string = tmp()): BundleIdentity {
  const path = join(dir, 'site.bundle');
  writeFileSync(path, BYTES);
  return { path, fileName: 'site.bundle', size: BYTES.length, serial: SERIAL };
}
const sourceOf = (b: BundleIdentity) => ({ fileName: b.fileName, size: b.size, serial: b.serial });
const projectPath = (b: BundleIdentity): string => join(b.path, '..', 'site.mask.json');

const VOLUME = {
  id: 'v1',
  name: '区画 1',
  'x-in-volume': { a: 1 },
  shape: { type: 'rect', center: [0, 0], width: 1, depth: 1, rotationDeg: 0 },
  zBottom: 0,
  zTop: 1,
  pointCloud: { method: 'cut' },
  panorama: { method: 'none' },
};
const MASK2D = { id: 'm1', target: { dataset: 'd', index: 0 }, shape: { type: 'rect', latMin: -10, latMax: 10, lonMin: 0, lonMax: 20 }, panorama: { method: 'gaussian' }, 'x-in-mask': true };
const project = (source: object, extra: Record<string, unknown> = {}) => ({ version: 3, source, volumes: [VOLUME], masks2d: [MASK2D], export: { occlusion: { marginPx: 2 } }, 'x-top': 'keep', ...extra });
const write = (b: BundleIdentity, value: unknown): string => {
  const text = typeof value === 'string' ? value : JSON.stringify(value, null, 2) + '\n';
  writeFileSync(projectPath(b), text);
  return text;
};
const readJson = (b: BundleIdentity): Record<string, unknown> => JSON.parse(readFileSync(projectPath(b), 'utf8')) as Record<string, unknown>;

/** 失敗した Promise の応答の誤り。 */
async function failure(p: Promise<unknown>): Promise<ReaderError> {
  const e = await p.then(
    () => null,
    (error: unknown) => error,
  );
  if (e === null) throw new Error('失敗しなかった');
  return toReaderError(e);
}

describe('UT-9384 ファイルが無ければ none。path は <名前>.mask.json', () => {
  it('none と隣のパス', async () => {
    const b = place();
    const file = new ProjectFile(b);
    expect(file.path).toBe(projectPath(b));
    expect(file.path.endsWith('site.mask.json')).toBe(true);
    expect(await file.load()).toEqual({ kind: 'none', extras: { masks2d: [], export: {} } });
  });
});

describe('UT-9385 同一性の 3 つが合う版 3 は ready で migrated 偽。版 2 は読み替えて ready で migrated 真', () => {
  it('版 3', async () => {
    const b = place();
    write(b, project(sourceOf(b)));
    expect(await new ProjectFile(b).load()).toEqual({ kind: 'ready', data: project(sourceOf(b)), migrated: false, extras: { masks2d: [MASK2D], export: { occlusion: { marginPx: 2 } } } });
  });
  it('版 2', async () => {
    const b = place();
    write(b, { version: 2, source: sourceOf(b), volumes: [VOLUME], masks2d: [{ id: 'm1', target: { dataset: 'd', index: 0 }, shape: MASK2D.shape }], export: {} });
    const state = await new ProjectFile(b).load();
    expect(state.kind).toBe('ready');
    if (state.kind !== 'ready') return;
    expect(state.migrated).toBe(true);
    expect((state.data as { version: number }).version).toBe(3);
    expect(() => validateProject(state.data)).not.toThrow();
  });
});

describe('UT-9386 serial・大きさ・ファイル名のどれかが違えば mismatch で、fields がその項目', () => {
  it.each<[string, object, readonly string[]]>([
    ['serial', { serial: 'S2' }, ['serial']],
    ['size', { size: BYTES.length + 1 }, ['size']],
    ['fileName', { fileName: 'other.bundle' }, ['fileName']],
    ['全部', { fileName: 'x', size: 1, serial: 'x' }, ['fileName', 'size', 'serial']],
  ])('%s', async (_label, patch, fields) => {
    const b = place();
    write(b, project({ ...sourceOf(b), ...patch }));
    expect(await new ProjectFile(b).load()).toEqual({ kind: 'mismatch', fields });
  });
});

describe('UT-9387 JSON でない・版 99 は invalid(code は core の符号)。投げない', () => {
  it.each([
    ['JSON でない', '{', 'PROJECT_INVALID'],
    ['版 99', JSON.stringify({ ...project({}), version: 99 }), 'PROJECT_VERSION'],
    ['形が違う', JSON.stringify({ version: 3, source: {}, volumes: {}, masks2d: [], export: {} }), 'PROJECT_INVALID'],
  ])('%s', async (_label, text, code) => {
    const b = place();
    write(b, text);
    expect(await new ProjectFile(b).load()).toEqual({ kind: 'invalid', code });
  });
});

describe('UT-9388 projectSave(none から): ファイルができ、source が同一性の 3 つ、volumes が渡した値で、validateProject を通る', () => {
  it('読む前の save も先に読んでから書く', async () => {
    for (const loadFirst of [true, false]) {
      const b = place();
      const file = new ProjectFile(b);
      if (loadFirst) expect((await file.load()).kind).toBe('none');
      await file.save([VOLUME]);
      const saved = readJson(b);
      expect(saved).toEqual({ version: 3, source: sourceOf(b), volumes: [VOLUME], masks2d: [], export: {} });
      expect(() => validateProject(saved)).not.toThrow();
      // 書いた後は土台が今のファイル。続けての保存は同じファイルを書き替える。
      await file.save([]);
      expect(readJson(b)['volumes']).toEqual([]);
    }
  });
});

describe('UT-9389 projectSave(ready から): masks2d・export・知らない項目(トップ・区画の中)は元のまま、volumes だけが替わる', () => {
  it('読んだ区画を持ち続けて 1 つを足す', async () => {
    const b = place();
    write(b, project(sourceOf(b)));
    const file = new ProjectFile(b);
    const state = await file.load();
    if (state.kind !== 'ready') throw new Error('ready でない');
    const read = (state.data as { volumes: unknown[] }).volumes;
    const { 'x-in-volume': _x, ...rest } = VOLUME;
    const added = { ...rest, id: 'v2', name: '区画 2' };
    await file.save([...read, added]);
    const saved = readJson(b);
    expect(saved).toEqual(project(sourceOf(b), { volumes: [VOLUME, added] }));
    expect(Object.keys(saved)).toEqual(['version', 'source', 'volumes', 'masks2d', 'export', 'x-top']);
  });
});

describe('UT-9645 projectSave(volumes, masks2d): masks2d を渡せばそれに替え、渡さなければ土台のまま。export・知らない項目は土台のまま。検査を通らない masks2d は PROJECT_INVALID でファイルは元のまま(詳細設計 §73.18.3)', () => {
  it('替える・替えない', async () => {
    const b = place();
    write(b, project(sourceOf(b)));
    const file = new ProjectFile(b);
    await file.load();
    const added = { id: 'm2', target: { dataset: 'd', index: 1 }, shape: { type: 'polygon', points: [[0, 0], [10, 0], [10, 10]] }, panorama: { method: 'fill' } };
    await file.save([VOLUME], [MASK2D, added]);
    expect(readJson(b)).toEqual(project(sourceOf(b), { masks2d: [MASK2D, added] }));
    // 渡さない保存は、前に書いた masks2d のまま。
    await file.save([]);
    expect(readJson(b)).toEqual(project(sourceOf(b), { volumes: [], masks2d: [MASK2D, added] }));
    await file.save([], []);
    expect(readJson(b)['masks2d']).toEqual([]);
  });
  it('検査を通らない masks2d', async () => {
    const b = place();
    const text = write(b, project(sourceOf(b)));
    const file = new ProjectFile(b);
    await file.load();
    const bad = { ...MASK2D, shape: { type: 'polygon', points: [[0, 0], [1, 0]] } };
    expect(await failure(file.save([VOLUME], [bad]))).toEqual({ kind: 'invalid', code: 'PROJECT_INVALID' });
    expect(readFileSync(projectPath(b), 'utf8')).toBe(text);
  });
});

describe('UT-9390 projectSave: 検査を通らない volumes(頂点 2 つ)は failed invalid で、ファイルは元のまま', () => {
  it('PROJECT_INVALID', async () => {
    const b = place();
    const text = write(b, project(sourceOf(b)));
    const file = new ProjectFile(b);
    await file.load();
    const bad = { ...VOLUME, shape: { type: 'polygon', points: [[0, 0], [1, 0]] } };
    expect(await failure(file.save([bad]))).toEqual({ kind: 'invalid', code: 'PROJECT_INVALID' });
    expect(readFileSync(projectPath(b), 'utf8')).toBe(text);
    expect(await failure(file.save({}))).toEqual({ kind: 'invalid', code: 'PROJECT_INVALID' });
  });
});

describe('UT-9391 projectSave: mismatch・invalid の状態では書かずに failed(code PROJECT_NOT_LOADED)。ファイルは元のまま', () => {
  it.each([
    ['mismatch', (b: BundleIdentity) => project({ ...sourceOf(b), serial: 'S2' })],
    ['invalid', () => '{'],
  ])('%s(読んでから・読む前)', async (_label, make) => {
    for (const loadFirst of [true, false]) {
      const b = place();
      const text = write(b, make(b));
      const file = new ProjectFile(b);
      if (loadFirst) await file.load();
      expect(await failure(file.save([VOLUME]))).toEqual({ kind: 'invalid', code: PROJECT_NOT_LOADED });
      expect(readFileSync(projectPath(b), 'utf8')).toBe(text);
    }
  });
});

describe('UT-9392 projectSave: 書けないフォルダは failed denied で、書きかけ(.tmp)が残らない', () => {
  it.skipIf(process.getuid?.() === 0)('chmod 0o555 のフォルダ', async () => {
    const dir = tmp();
    const b = place(dir);
    const file = new ProjectFile(b);
    chmodSync(dir, 0o555);
    try {
      expect(await failure(file.save([VOLUME]))).toEqual({ kind: 'denied' });
      expect(await failure(file.reset())).toEqual({ kind: 'denied' });
      expect(readdirSync(dir)).toEqual(['site.bundle']);
    } finally {
      chmodSync(dir, 0o755);
    }
  });
});

describe('UT-9393 projectReset: mismatch のファイルを、volumes・masks2d が空で source が同一性のプロジェクトで置き換える', () => {
  it('置き換えた後は保存できる', async () => {
    const b = place();
    write(b, project({ ...sourceOf(b), serial: 'S2' }));
    const file = new ProjectFile(b);
    expect((await file.load()).kind).toBe('mismatch');
    await file.reset();
    expect(readJson(b)).toEqual({ version: 3, source: sourceOf(b), volumes: [], masks2d: [], export: {} });
    expect(await file.load()).toMatchObject({ kind: 'ready', migrated: false });
    await file.save([VOLUME]);
    expect(readJson(b)['volumes']).toEqual([VOLUME]);
  });
});

describe('UT-9394 checkOutput: 出力もレポートも無ければ existing が空、両方在れば bundle・report。入力・プロジェクトと同じ・フォルダが無いは failed invalid', () => {
  it('在るものと誤り', async () => {
    const b = place();
    const file = new ProjectFile(b);
    const dir = join(b.path, '..');
    const output = join(dir, 'out.bundle');
    expect(await file.checkOutput(output)).toEqual({ output: resolve(output), report: resolve(reportPathFor(output)), existing: [] });
    writeFileSync(output, 'x');
    writeFileSync(reportPathFor(output), '{}');
    expect((await file.checkOutput(output)).existing).toEqual(['bundle', 'report']);
    expect(await failure(file.checkOutput(b.path))).toEqual({ kind: 'invalid', code: 'OUTPUT_SAME_AS_INPUT' });
    write(b, project(sourceOf(b)));
    expect(await failure(file.checkOutput(file.path))).toEqual({ kind: 'invalid', code: 'OUTPUT_SAME_AS_PROJECT' });
    expect(await failure(file.checkOutput(join(dir, 'none', 'out.bundle')))).toEqual({ kind: 'invalid', code: 'OUTPUT_DIR_NOT_FOUND' });
    expect(existsSync(join(dir, 'none'))).toBe(false);
  });
});

describe('UT-9395 be-project.ts から値の import で辿れるモジュールは sharp を import しない', () => {
  it('束ねた入力に sharp が無く、zod は直下の node_modules から来る', { timeout: 60_000 }, async () => {
    const r = await build({ entryPoints: [join(process.cwd(), 'src/main/bundle/reader/be-project.ts')], bundle: true, write: false, metafile: true, platform: 'node', target: 'node24', format: 'esm', logLevel: 'silent' });
    expect(r.errors).toEqual([]);
    const inputs = Object.keys(r.metafile.inputs).map((p) => resolve(process.cwd(), p).replaceAll('\\', '/'));
    expect(inputs.filter((p) => p.includes('node_modules/sharp'))).toEqual([]);
    expect(inputs.some((p) => p.endsWith('/packages/core/src/project/mask-project.ts'))).toBe(true);
    expect(inputs.some((p) => p.endsWith('/packages/core/src/pipeline/output-guard.ts'))).toBe(true);
    const root = resolve(process.cwd(), '../..').replaceAll('\\', '/');
    expect(inputs.some((p) => p.startsWith(`${root}/node_modules/zod/`))).toBe(true);
    expect(inputs.filter((p) => p.includes('/packages/app/node_modules/'))).toEqual([]);
  });
});

describe('UT-9418 在るかの確かめが ENOENT のほかで失敗したら none にせず誤りを返す(EACCES は denied、ほかは internal)', () => {
  it.skipIf(process.getuid?.() === 0)('a. 調べられないフォルダ(chmod 0o600)は load・save とも failed denied で、ファイルに触らない', async () => {
    const dir = tmp();
    const b = place(dir);
    write(b, project(sourceOf(b)));
    const before = readFileSync(projectPath(b), 'utf8');
    const file = new ProjectFile(b);
    chmodSync(dir, 0o600);
    try {
      expect(await failure(file.load())).toEqual({ kind: 'denied' });
      expect(await failure(file.save([VOLUME]))).toEqual({ kind: 'denied' });
    } finally {
      chmodSync(dir, 0o755);
    }
    expect(readFileSync(projectPath(b), 'utf8')).toBe(before);
  });
  it('b. パスの途中がファイル(ENOTDIR)は failed internal', async () => {
    const dir = tmp();
    writeFileSync(join(dir, 'not-a-dir'), 'x');
    const path = join(dir, 'not-a-dir', 'site.bundle');
    const file = new ProjectFile({ path, fileName: 'site.bundle', size: BYTES.length, serial: SERIAL });
    expect(await failure(file.load())).toEqual({ kind: 'internal' });
  });
});

describe('UT-9519 load の ready・none は区画のほかの中身(extras)を添える: ready はファイルの masks2d と export をそのまま、none は空のプロジェクトのもの(詳細設計 §73.12.4)', () => {
  it('知らない項目を持つ masks2d・export はそのまま。mismatch・invalid は extras を持たない。reset の後の load は空', async () => {
    const b = place();
    const exportValue = { occlusion: { marginPx: 3, toleranceM: 0.2 }, panorama: { method: 'mosaic' }, 'x-in-export': [1] };
    write(b, project(sourceOf(b), { export: exportValue }));
    const file = new ProjectFile(b);
    const state = await file.load();
    if (state.kind !== 'ready') throw new Error('ready でない');
    expect(state.extras).toEqual({ masks2d: [MASK2D], export: exportValue });
    expect(state.extras.masks2d).toBe((state.data as { masks2d: unknown }).masks2d);
    write(b, project({ ...sourceOf(b), serial: 'other' }));
    expect(await file.load()).not.toHaveProperty('extras');
    write(b, 'not json');
    expect(await file.load()).not.toHaveProperty('extras');
    await file.reset();
    const after = await file.load();
    expect(after.kind === 'ready' ? after.extras : null).toEqual({ masks2d: [], export: {} });
  });
});

describe('UT-9799 site.nvd を開いた projectLoad: 無ければ同じフォルダの site.mask.json で none。bundle-editor の形(serial が dataset_uuid)を置けば ready(詳細設計 §75.1)', () => {
  it('none → bundle-editor のプロジェクトを置いて ready で区画 1 つ', { timeout: 120_000 }, async () => {
    const nvd = await makeSampleNvd();
    const where = placeSample(tmp(), nvd, 'site.nvd');
    const child = new ReaderBackedChild();
    const client = new BundleReaderClient(child, () => undefined);
    try {
      expect((await client.open(where.path, where.workRoot, BUNDLE_WORK_LIMIT_BYTES)).kind).toBe('nvd');
      const path = join(where.path, '..', 'site.mask.json');
      expect(await client.projectLoad()).toEqual({ path, state: { kind: 'none', extras: { masks2d: [], export: {} } } });
      const source = { fileName: 'site.nvd', size: statSync(where.path).size, serial: SAMPLE_NVD_UUID };
      writeFileSync(path, JSON.stringify({ version: 3, source, volumes: [VOLUME], masks2d: [], export: {} }, null, 2) + '\n');
      const loaded = await client.projectLoad();
      expect(loaded.path).toBe(path);
      if (loaded.state.kind !== 'ready') throw new Error(`ready でない: ${loaded.state.kind}`);
      expect((loaded.state.data as { volumes: unknown[] }).volumes).toEqual([VOLUME]);
    } finally {
      client.close();
      await child.closed;
    }
  });
});
