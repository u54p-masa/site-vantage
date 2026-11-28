// プロジェクトファイル(詳細設計 §2.6・§2.7・§4.7。test-unit/project.yml の UT-110〜UT-117・UT-W35)。
// UT-118(initProject・defaultProjectPath)・UT-880・UT-881・UT-884(点群の 4 つの処理と読み替えの結果)。
// test-unit/per-volume-settings.yml の UT-1102(版 2 のボリュームの処理の検査)。test-unit/mask-plan.yml の UT-230・UT-231(書き出し設定の検査と保存)。
// test-unit/core-vertical-volume.yml の UT-1168・UT-1169(垂直のボリュームの向きと面)。
import { promises as fsp } from 'node:fs';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { BundleEditorError } from '../src/errors.ts';
import { MaskProject, defaultProjectPath, initProject } from '../src/project/mask-project.ts';
import { validateProject, type Volume } from '../src/project/schema.ts';
import { normalizeVolume } from '../src/mask/normalize.ts';
import { H1, V1 } from './synth/vertical.ts';
import { makeBundle } from './synth/bundle.ts';
import { makeTempDir, type TempDir } from './synth/util.ts';

let dir: TempDir;

beforeEach(async () => {
  dir = await makeTempDir('be-project-');
});

afterEach(async () => {
  vi.restoreAllMocks();
  await dir.dispose();
});

type Json = Record<string, unknown>;

function minimalProject(): Json {
  return { version: 3, source: { fileName: 'a.bundle', size: 10, serial: '123' }, volumes: [], masks2d: [], export: {} };
}

/** 版 1 のプロジェクト(ボリューム 1 件。処理は方式の文字列)。 */
function v1Project(exportValue: Json = {}): Json {
  return {
    version: 1,
    source: { fileName: 'a.bundle', size: 10, serial: '123' },
    volumes: [
      { id: 'v1', name: '柱', shape: { type: 'polygon', points: [[0, 0], [1, 0], [1, 1], [0, 1]] }, zBottom: -1, zTop: 2, pointCloud: 'cut', panorama: 'blur' },
    ],
    masks2d: [],
    export: exportValue,
  };
}

function fullProject(): Json {
  return {
    ...minimalProject(),
    volumes: [
      {
        id: 'v1',
        name: '多角形',
        shape: { type: 'polygon', points: [[0, 0], [1, 0], [1, 1], [0, 1]] },
        zBottom: -1,
        zTop: 2,
        pointCloud: { method: 'cut', strengthCm: 5, fillColor: '#808080' },
        panorama: { method: 'gaussian', strengthDeg: 1, fillColor: '#808080' },
      },
      {
        id: 'v2',
        name: '矩形',
        shape: { type: 'rect', center: [5, 6], width: 2, depth: 3, rotationDeg: 45 },
        zBottom: 0,
        zTop: 1,
        pointCloud: { method: 'fill', fillColor: 'average' },
        panorama: { method: 'none' },
      },
    ],
    masks2d: [
      { id: 'm1', target: { dataset: 'ds0', index: 2 }, shape: { type: 'rect', latMin: -10, latMax: 20, lonMin: -30, lonMax: 40 }, panorama: { method: 'gaussian' } },
      { id: 'm2', target: { dataset: 'ds1', index: 0 }, shape: { type: 'polygon', points: [[0, 0], [10, 0], [0, 10]] }, panorama: { method: 'fill', fillColor: 'average' } },
    ],
  };
}

/** 値の一部を書き換える(path は . 区切り、数字は配列の位置)。value が undefined なら消す。 */
function setAt(obj: Json, path: string, value: unknown): Json {
  const keys = path.split('.');
  let cur = obj as Record<string, unknown>;
  for (const k of keys.slice(0, -1)) cur = cur[k] as Record<string, unknown>;
  const last = keys.at(-1) as string;
  if (value === undefined) delete cur[last];
  else cur[last] = value;
  return obj;
}

async function writeJson(name: string, value: unknown): Promise<string> {
  return dir.write(name, JSON.stringify(value, null, 2));
}

async function loadError(path: string): Promise<BundleEditorError> {
  try {
    await MaskProject.load(path);
  } catch (e) {
    expect(e).toBeInstanceOf(BundleEditorError);
    return e as BundleEditorError;
  }
  return expect.unreachable('例外にならなかった');
}

async function tmpFiles(): Promise<string[]> {
  return (await fsp.readdir(dir.path)).filter((n) => n.endsWith('.tmp'));
}

describe('UT-110 createEmpty と save は UTF-8・BOM なし・2 字下げ・LF・末尾の改行 1 つで書き、load で同じ値に戻る', () => {
  it('UT-110 書いた中身・値・読み戻した値', async () => {
    const project = MaskProject.createEmpty({ fileName: 'a.bundle', size: 10, serial: '123' });
    expect(project.data).toEqual(minimalProject());
    expect(project.source).toEqual({ fileName: 'a.bundle', size: 10, serial: '123' });
    const path = join(dir.path, 'a.mask.json');
    await project.save(path);

    const bytes = await fsp.readFile(path);
    expect(bytes.toString('utf8')).toBe(JSON.stringify(project.data, null, 2) + '\n');
    expect(project.toText()).toBe(bytes.toString('utf8'));
    expect([...bytes.subarray(0, 3)]).not.toEqual([0xef, 0xbb, 0xbf]);
    expect(bytes.includes(0x0d)).toBe(false);
    expect(bytes.toString('utf8').endsWith('}\n')).toBe(true);
    expect(bytes.toString('utf8').endsWith('\n\n')).toBe(false);

    const loaded = await MaskProject.load(path);
    expect(loaded.data).toEqual(project.data);
  });
});

describe('UT-111 どの階層の知らない項目も load → save で保持して書き戻す', () => {
  it('UT-111 最上位・source・volumes[0]・shape・masks2d[0]・target・shape・export の知らない項目が全部残る', async () => {
    const value = fullProject();
    const extra = (tag: string) => ({ [`x_${tag}`]: { n: 1, s: tag, o: { deep: [1, 'a', { z: null }] }, a: [true, 2] } });
    Object.assign(value, extra('root'));
    Object.assign(value['source'] as Json, extra('source'));
    const volumes = value['volumes'] as Json[];
    Object.assign(volumes[0] as Json, extra('volume'));
    Object.assign((volumes[0] as Json)['shape'] as Json, extra('volumeShape'));
    Object.assign((volumes[0] as Json)['panorama'] as Json, extra('volumePanorama'));
    Object.assign((volumes[0] as Json)['pointCloud'] as Json, extra('volumePointCloud'));
    Object.assign((volumes[1] as Json)['shape'] as Json, extra('rectShape'));
    const masks = value['masks2d'] as Json[];
    Object.assign(masks[0] as Json, extra('mask'));
    Object.assign((masks[0] as Json)['target'] as Json, extra('target'));
    Object.assign((masks[0] as Json)['shape'] as Json, extra('maskShape'));
    Object.assign((masks[1] as Json)['shape'] as Json, extra('maskPolygon'));
    Object.assign(value['export'] as Json, extra('export'));

    const path = await writeJson('p.mask.json', value);
    const project = await MaskProject.load(path);
    const out = join(dir.path, 'out.mask.json');
    await project.save(out);
    expect(JSON.parse(await fsp.readFile(out, 'utf8'))).toEqual(value);
  });
});

describe('UT-112 先頭の BOM を許して読む', () => {
  it('UT-112 EF BB BF を付けたファイルが BOM なしと同じ値で読める', async () => {
    const text = JSON.stringify(minimalProject());
    const plain = await dir.write('plain.json', text);
    const bom = await dir.write('bom.json', Buffer.concat([Buffer.from([0xef, 0xbb, 0xbf]), Buffer.from(text)]));
    expect((await MaskProject.load(bom)).data).toEqual((await MaskProject.load(plain)).data);
  });
});

describe('UT-113 version が無い・整数でないときと 4 以上のときは PROJECT_VERSION で、他の検査より先に見る', () => {
  const variants: readonly (readonly [string, (v: Json) => Json, 'missing' | 'newer', string])[] = [
    ['a 消す', (v) => setAt(v, 'version', undefined), 'missing', ''],
    ['b "1"', (v) => setAt(v, 'version', '1'), 'missing', '"1"'],
    ['c 1.5', (v) => setAt(v, 'version', 1.5), 'missing', '1.5'],
    ['d 4', (v) => setAt(v, 'version', 4), 'newer', '4'],
    ['e 4 で volumes も壊す', (v) => setAt(setAt(v, 'version', 4), 'volumes', 'x'), 'newer', '4'],
    ['f null', (v) => setAt(v, 'version', null), 'missing', 'null'],
    ['0(1 未満の整数)', (v) => setAt(v, 'version', 0), 'missing', '0'],
  ];
  for (const [name, mutate, kind, version] of variants) {
    it(`UT-113 ${name}`, async () => {
      const path = await writeJson('p.json', mutate(minimalProject()));
      const err = await loadError(path);
      expect(err.code).toBe('PROJECT_VERSION');
      expect(err.params).toEqual({ path, kind, version });
    });
  }
});

describe('UT-114 スキーマの違反は PROJECT_INVALID にまとめ、issue ごとに項目の位置と種類を引数に入れる', () => {
  const variants: readonly (readonly [string, (v: Json) => Json, string])[] = [
    ['a source.size −1', (v) => setAt(v, 'source.size', -1), 'source.size'],
    ['b source.size 1.5', (v) => setAt(v, 'source.size', 1.5), 'source.size'],
    ['c source.serial 数', (v) => setAt(v, 'source.serial', 123), 'source.serial'],
    ['d volumes の id 重複', (v) => setAt(v, 'volumes.1.id', 'v1'), 'volumes.1.id'],
    ['e volumes[0].id ""', (v) => setAt(v, 'volumes.0.id', ''), 'volumes.0.id'],
    ['f polygon の points 2 点', (v) => setAt(v, 'volumes.0.shape.points', [[0, 0], [1, 1]]), 'volumes.0.shape.points'],
    ['g rect の width 0', (v) => setAt(v, 'volumes.1.shape.width', 0), 'volumes.1.shape.width'],
    ['h rect の depth −1', (v) => setAt(v, 'volumes.1.shape.depth', -1), 'volumes.1.shape.depth'],
    ['i zBottom = zTop', (v) => setAt(v, 'volumes.0.zBottom', 2), 'volumes.0.zTop'],
    ['j pointCloud "delete"', (v) => setAt(v, 'volumes.0.pointCloud', 'delete'), 'volumes.0.pointCloud'],
    ['k panorama "x"', (v) => setAt(v, 'volumes.0.panorama', 'x'), 'volumes.0.panorama'],
    ['l shape.type "circle"', (v) => setAt(v, 'volumes.0.shape.type', 'circle'), 'volumes.0.shape.type'],
    ['m masks2d の id 重複', (v) => setAt(v, 'masks2d.1.id', 'm1'), 'masks2d.1.id'],
    ['n target.index −1', (v) => setAt(v, 'masks2d.0.target.index', -1), 'masks2d.0.target.index'],
    ['o target.index 1.5', (v) => setAt(v, 'masks2d.0.target.index', 1.5), 'masks2d.0.target.index'],
    ['p latMin = latMax', (v) => setAt(v, 'masks2d.0.shape.latMin', 20), 'masks2d.0.shape.latMax'],
    ['q latMax 90.1', (v) => setAt(v, 'masks2d.0.shape.latMax', 90.1), 'masks2d.0.shape.latMax'],
    ['r lonMin −180.1', (v) => setAt(v, 'masks2d.0.shape.lonMin', -180.1), 'masks2d.0.shape.lonMin'],
    ['s masks2d の polygon 2 点', (v) => setAt(v, 'masks2d.1.shape.points', [[0, 0], [1, 1]]), 'masks2d.1.shape.points'],
  ];
  for (const [name, mutate, issuePath] of variants) {
    it(`UT-114 ${name}`, async () => {
      const path = await writeJson('p.json', mutate(fullProject()));
      const err = await loadError(path);
      expect(err.code).toBe('PROJECT_INVALID');
      const issues = err.params['issues'] as { path: string; kind: string }[];
      expect(issues.map((i) => i.path)).toEqual([issuePath]);
      expect(typeof issues[0]?.kind).toBe('string');
      expect(err.params['path']).toBe(path);
      expect(err.params['detail']).toContain(issuePath);
    });
  }

  it('UT-114 重複と順序の違反は種類 duplicate・order で区別できる', async () => {
    const dup = await loadError(await writeJson('d.json', setAt(fullProject(), 'volumes.1.id', 'v1')));
    expect(dup.params['issues']).toEqual([{ path: 'volumes.1.id', kind: 'duplicate' }]);
    const order = await loadError(await writeJson('o.json', setAt(fullProject(), 'volumes.0.zBottom', 3)));
    expect(order.params['issues']).toEqual([{ path: 'volumes.0.zTop', kind: 'order' }]);
    const width = await loadError(await writeJson('w.json', setAt(fullProject(), 'volumes.1.shape.width', 0)));
    expect(width.params['issues']).toEqual([{ path: 'volumes.1.shape.width', kind: 'too_small' }]);
  });

  it('UT-114 t g と n を同時に壊すと 2 件の issue', async () => {
    const value = setAt(setAt(fullProject(), 'volumes.1.shape.width', 0), 'masks2d.0.target.index', -1);
    const err = await loadError(await writeJson('p.json', value));
    expect(err.code).toBe('PROJECT_INVALID');
    const issues = err.params['issues'] as { path: string }[];
    expect(issues.map((i) => i.path).sort()).toEqual(['masks2d.0.target.index', 'volumes.1.shape.width']);
  });
});

describe('UT-115 境界の値と ±180 をまたぐ経度の範囲は正しいプロジェクトとして読める', () => {
  it('UT-115 境界の値をまとめて持つプロジェクトがエラーにならず、値が書いたとおり読める', async () => {
    const value = fullProject();
    setAt(value, 'source.size', 0);
    setAt(value, 'volumes.0.shape.points', [[0, 0], [1, 0], [0, 1]]);
    setAt(value, 'volumes.1.shape.rotationDeg', -720);
    setAt(value, 'masks2d.0.shape', { type: 'rect', latMin: -90, latMax: 90, lonMin: 170, lonMax: -170 });
    setAt(value, 'masks2d.1.target.index', 0);
    (value['masks2d'] as Json[]).push({
      id: 'm3',
      target: { dataset: 'ds0', index: 0 },
      shape: { type: 'rect', latMin: 0, latMax: 1, lonMin: -180, lonMax: 180 },
      panorama: { method: 'gaussian' },
    });
    const project = await MaskProject.load(await writeJson('p.json', value));
    expect(project.data).toEqual(value);
  });
});

describe('UT-116 ファイルが無ければ PROJECT_NOT_FOUND、JSON として読めなければ PROJECT_INVALID', () => {
  it('UT-116 a 無いパスは PROJECT_NOT_FOUND で params にパス', async () => {
    const path = join(dir.path, 'none.json');
    const err = await loadError(path);
    expect(err.code).toBe('PROJECT_NOT_FOUND');
    expect(err.params).toEqual({ path });
  });

  it('UT-116 a フォルダを指したときも PROJECT_NOT_FOUND', async () => {
    const err = await loadError(dir.path);
    expect(err.code).toBe('PROJECT_NOT_FOUND');
  });

  it('UT-116 b "{ version: 1" は PROJECT_INVALID', async () => {
    const err = await loadError(await dir.write('b.json', '{ version: 1'));
    expect(err.code).toBe('PROJECT_INVALID');
    expect(err.params['issues']).toEqual([{ path: '', kind: 'json' }]);
  });

  it('UT-116 c 0 バイトは PROJECT_INVALID', async () => {
    const err = await loadError(await dir.write('c.json', ''));
    expect(err.code).toBe('PROJECT_INVALID');
  });

  it('UT-116 d "[]" は version が無いので PROJECT_VERSION', async () => {
    const err = await loadError(await dir.write('d.json', '[]'));
    expect(err.code).toBe('PROJECT_VERSION');
    expect(err.params['kind']).toBe('missing');
  });

  it('UT-116 読めないその他の I/O エラーは INTERNAL に包む', async () => {
    const cause = Object.assign(new Error('denied'), { code: 'EACCES' });
    vi.spyOn(fsp, 'readFile').mockRejectedValueOnce(cause);
    const err = await loadError(join(dir.path, 'x.json'));
    expect(err.code).toBe('INTERNAL');
    expect(err.cause).toBe(cause);
  });
});

describe('UT-117 save は同じフォルダの一時ファイルに書いて改名し、既存のファイルを置き換える', () => {
  it('UT-117 a 既にあるファイルを新しい中身で置き換え、.tmp が残らない', async () => {
    const path = await dir.write('a.mask.json', 'old');
    const project = MaskProject.createEmpty({ fileName: 'a.bundle', size: 10, serial: '123' });
    await project.save(path);
    expect(await fsp.readFile(path, 'utf8')).toBe(project.toText());
    expect(await tmpFiles()).toEqual([]);
  });

  it('UT-117 b 改名の元は書き先と同じフォルダの .<名前>.<pid>-<乱数>.tmp', async () => {
    const rename = vi.spyOn(fsp, 'rename');
    const path = join(dir.path, 'a.mask.json');
    await MaskProject.createEmpty({ fileName: 'a.bundle', size: 10, serial: '123' }).save(path);
    expect(rename).toHaveBeenCalledTimes(1);
    const [from, to] = rename.mock.calls[0] as [string, string];
    expect(to).toBe(path);
    const prefix = join(dir.path, `.a.mask.json.${process.pid}-`);
    expect(from.startsWith(prefix)).toBe(true);
    expect(from.slice(prefix.length)).toMatch(/^[0-9a-f]+\.tmp$/);
  });
});

describe('UT-W35 save の書き込みや改名に失敗したら一時ファイルを消し、元のファイルを残す', () => {
  it('UT-W35 a 改名が EACCES で失敗すると例外になり、元の中身が変わらず .tmp が残らない', async () => {
    const path = await dir.write('a.mask.json', 'old');
    const cause = Object.assign(new Error('denied'), { code: 'EACCES' });
    vi.spyOn(fsp, 'rename').mockRejectedValueOnce(cause);
    const project = MaskProject.createEmpty({ fileName: 'a.bundle', size: 10, serial: '123' });
    const err = await project.save(path).then(
      () => expect.unreachable('例外にならなかった'),
      (e: unknown) => e as BundleEditorError,
    );
    expect(err).toBeInstanceOf(BundleEditorError);
    expect(err.code).toBe('INTERNAL');
    expect(err.cause).toBe(cause);
    expect(await fsp.readFile(path, 'utf8')).toBe('old');
    expect(await tmpFiles()).toEqual([]);
  });

  it('UT-W35 b 書き先のフォルダが無いと例外になり、何もファイルが作られない', async () => {
    const path = join(dir.path, 'missing', 'a.mask.json');
    const project = MaskProject.createEmpty({ fileName: 'a.bundle', size: 10, serial: '123' });
    const err = await project.save(path).then(
      () => expect.unreachable('例外にならなかった'),
      (e: unknown) => e as BundleEditorError,
    );
    expect(err).toBeInstanceOf(BundleEditorError);
    expect(err.code).toBe('OUTPUT_DIR_NOT_FOUND');
    expect(err.params).toEqual({ path });
    expect(await fsp.readdir(dir.path)).toEqual([]);
  });
});

describe('UT-118 initProject は bundle の名前・大きさ・serial で空のプロジェクトを作り、既定の書き先は <bundle 名>.mask.json', () => {
  const bundleBytes = (): Buffer => makeBundle({ serial: '123' }).bytes;

  for (const [title, name, expected] of [
    ['a', 'site.bundle', 'site.mask.json'],
    ['b', 'SITE.BUNDLE', 'SITE.mask.json'],
    ['c', 'site.zip', 'site.zip.mask.json'],
    ['d', 'site.bundle.bak', 'site.bundle.bak.mask.json'],
  ] as const) {
    it(`UT-118 ${title} ${name} は書き先を省くと ${expected} に書く`, async () => {
      const bytes = bundleBytes();
      const bundlePath = await dir.write(name, bytes);
      expect(defaultProjectPath(bundlePath)).toBe(join(dir.path, expected));
      const result = await initProject(bundlePath);
      expect(result.path).toBe(join(dir.path, expected));
      const text = await fsp.readFile(join(dir.path, expected), 'utf8');
      expect(JSON.parse(text)).toEqual({
        version: 3,
        source: { fileName: name, size: bytes.length, serial: '123' },
        volumes: [],
        masks2d: [],
        export: {},
      });
      expect(result.project.toText()).toBe(text);
      expect((await fsp.readdir(dir.path)).sort()).toEqual([expected, name].sort());
    });
  }

  it('UT-118 e 書き先に bundle 自身を指定すると OUTPUT_SAME_AS_INPUT で、ファイルを作らず bundle を変えない', async () => {
    const bytes = bundleBytes();
    const bundlePath = await dir.write('site.bundle', bytes);
    const err = await initProject(bundlePath, bundlePath, { force: true }).then(
      () => expect.unreachable('例外にならなかった'),
      (e: unknown) => e as BundleEditorError,
    );
    expect(err).toBeInstanceOf(BundleEditorError);
    expect(err.code).toBe('OUTPUT_SAME_AS_INPUT');
    expect(await fsp.readdir(dir.path)).toEqual(['site.bundle']);
    expect((await fsp.readFile(bundlePath)).equals(bytes)).toBe(true);
  });

  it('UT-118 f 既にある書き先へ force なしは OUTPUT_EXISTS で、既存の中身を変えない。force なら置き換える', async () => {
    const bundlePath = await dir.write('site.bundle', bundleBytes());
    const out = await dir.write('site.mask.json', 'old');
    const err = await initProject(bundlePath, null).then(
      () => expect.unreachable('例外にならなかった'),
      (e: unknown) => e as BundleEditorError,
    );
    expect(err).toBeInstanceOf(BundleEditorError);
    expect(err.code).toBe('OUTPUT_EXISTS');
    expect(await fsp.readFile(out, 'utf8')).toBe('old');
    expect(await tmpFiles()).toEqual([]);

    await initProject(bundlePath, out, { force: true });
    expect(JSON.parse(await fsp.readFile(out, 'utf8'))).toMatchObject({ source: { serial: '123' } });
  });

  it('UT-118 g bundle_<serial>.json の無い bundle は STRUCTURE_MISSING で、ファイルを作らない', async () => {
    const bundlePath = await dir.write('site.bundle', makeBundle({ bundleJson: 'absent' }).bytes);
    const err = await initProject(bundlePath).then(
      () => expect.unreachable('例外にならなかった'),
      (e: unknown) => e as BundleEditorError,
    );
    expect(err).toBeInstanceOf(BundleEditorError);
    expect(err.code).toBe('STRUCTURE_MISSING');
    expect(await fsp.readdir(dir.path)).toEqual(['site.bundle']);
  });

  it('UT-118 補 bundle が無い・フォルダなら INPUT_NOT_FOUND', async () => {
    for (const path of [join(dir.path, 'none.bundle'), dir.path]) {
      const err = await initProject(path).then(
        () => expect.unreachable('例外にならなかった'),
        (e: unknown) => e as BundleEditorError,
      );
      expect(err.code).toBe('INPUT_NOT_FOUND');
    }
    expect(await fsp.readdir(dir.path)).toEqual([]);
  });
});

describe('UT-230 書き出し設定の値の検査は強さ 0 < s ≤ 5 の両端・方式と色の値・余裕の整数・許容の非負を見て、違反の位置を列挙する', () => {
  /** 違反の位置の集合(通れば null)。 */
  const issuePaths = (exportValue: Json): string[] | null => {
    try {
      validateProject({ ...minimalProject(), export: exportValue });
      return null;
    } catch (e) {
      expect(e).toBeInstanceOf(BundleEditorError);
      expect((e as BundleEditorError).code).toBe('PROJECT_INVALID');
      return ((e as BundleEditorError).params['issues'] as { path: string }[]).map((i) => i.path).sort();
    }
  };
  const strength = ['export.panorama.strengthDeg'];

  it('UT-230 1. 通るのは a {}・b gaussian 5・i 余裕 0 と許容 0 だけ', () => {
    expect(issuePaths({})).toBeNull();
    expect(issuePaths({ panorama: { method: 'gaussian', strengthDeg: 5 } })).toBeNull();
    expect(issuePaths({ occlusion: { marginPx: 0, toleranceM: 0 } })).toBeNull();
  });

  it('UT-230 2. c 5.000001・d 0・e −1・f fill の 6 は strengthDeg の違反', () => {
    expect(issuePaths({ panorama: { strengthDeg: 5.000001 } })).toEqual(strength);
    expect(issuePaths({ panorama: { strengthDeg: 0 } })).toEqual(strength);
    expect(issuePaths({ panorama: { strengthDeg: -1 } })).toEqual(strength);
    expect(issuePaths({ panorama: { method: 'fill', strengthDeg: 6 } })).toEqual(strength);
  });

  it('UT-230 2. g 方式 blur・h 色 red・j 余裕 1.5・k 余裕 −1・l 許容 −0.1 はそれぞれの位置、m は 4 つの位置', () => {
    expect(issuePaths({ panorama: { method: 'blur' } })).toEqual(['export.panorama.method']);
    expect(issuePaths({ pointCloud: { fillColor: 'red' } })).toEqual(['export.pointCloud.fillColor']);
    expect(issuePaths({ occlusion: { marginPx: 1.5 } })).toEqual(['export.occlusion.marginPx']);
    expect(issuePaths({ occlusion: { marginPx: -1 } })).toEqual(['export.occlusion.marginPx']);
    expect(issuePaths({ occlusion: { toleranceM: -0.1 } })).toEqual(['export.occlusion.toleranceM']);
    expect(
      issuePaths({ panorama: { method: 'blur' }, pointCloud: { fillColor: 'red' }, occlusion: { marginPx: 1.5, toleranceM: -0.1 } }),
    ).toEqual(['export.occlusion.marginPx', 'export.occlusion.toleranceM', 'export.panorama.method', 'export.pointCloud.fillColor']);
  });
});

describe('UT-231 書き出し設定は省いた項目を保存で埋めず、知らない項目を書き戻す', () => {
  const roundTrip = async (exportValue: Json): Promise<unknown> => {
    const path = await writeJson('p.mask.json', { ...minimalProject(), export: exportValue });
    const project = await MaskProject.load(path);
    const out = join(dir.path, 'saved.mask.json');
    await project.save(out);
    return (JSON.parse(await fsp.readFile(out, 'utf8')) as Json)['export'];
  };

  it('UT-231 a. {} は {} のまま(既定値のキーが現れない)', async () => {
    expect(await roundTrip({})).toEqual({});
  });

  it('UT-231 b. 省いた項目は現れず、知らない項目 x_p・x_o が残る', async () => {
    const value = { panorama: { method: 'mosaic', x_p: 1 }, occlusion: { x_o: 'k' } };
    expect(await roundTrip(value)).toEqual(value);
  });
});

describe('UT-402 MaskProject.fromValue は validateProject を通した値でインスタンスを作り、知らない項目も残す', () => {
  const base = (): Json => JSON.parse(JSON.stringify(MaskProject.createEmpty({ fileName: 'site.bundle', size: 10, serial: '123' }).data)) as Json;
  const withExtra = (): Json => {
    const v = base();
    v['extra'] = { k: 1 };
    const volume = (fullProject()['volumes'] as Json[])[0] as Json;
    v['volumes'] = [{ ...volume, note: 'x' }];
    return v;
  };

  it('UT-402 a・b は値と深く等しく、toText は JSON.stringify(値, null, 2) + 改行', () => {
    for (const project of [MaskProject.fromValue(withExtra()), MaskProject.fromValue(withExtra(), '/p/site.mask.json')]) {
      expect(project.data).toEqual(withExtra());
      expect(project.toText()).toBe(JSON.stringify(withExtra(), null, 2) + '\n');
    }
  });

  it('UT-402 c は PROJECT_VERSION、d は PROJECT_INVALID で params.path を持つ', () => {
    const error = (fn: () => unknown): BundleEditorError => {
      try {
        fn();
      } catch (e) {
        expect(e).toBeInstanceOf(BundleEditorError);
        return e as BundleEditorError;
      }
      return expect.unreachable('例外にならなかった');
    };
    expect(error(() => MaskProject.fromValue({ ...base(), version: 4 })).code).toBe('PROJECT_VERSION');
    const d = error(() => MaskProject.fromValue({ ...base(), volumes: {} }, '/p/site.mask.json'));
    expect(d.code).toBe('PROJECT_INVALID');
    expect(d.params['path']).toBe('/p/site.mask.json');
  });
});

describe('UT-403 MaskProject.save は options.inputPath と同じ書き先(§4.10 の判定)なら書かずに OUTPUT_SAME_AS_INPUT', () => {
  it('UT-403 a〜c は失敗して何も書かず、d・e は書く', async () => {
    const bundleBytes = Buffer.from('bundle-bytes');
    const input = await dir.write('site.bundle', bundleBytes);
    await fsp.symlink(input, join(dir.path, 'link.bundle'));
    await fsp.mkdir(join(dir.path, 'sub'));
    const project = MaskProject.createEmpty({ fileName: 'site.bundle', size: 10, serial: '123' });
    const listing = async () => ({ top: (await fsp.readdir(dir.path)).sort(), sub: (await fsp.readdir(join(dir.path, 'sub'))).sort() });
    const before = await listing();

    const targets = { a: input, b: join(dir.path, 'link.bundle'), c: `${dir.path}/sub/../site.bundle`, d: join(dir.path, 'site.mask.json') };
    const failed: string[] = [];
    for (const [key, target] of Object.entries(targets)) {
      try {
        await project.save(target, { inputPath: input });
      } catch (e) {
        expect(e).toBeInstanceOf(BundleEditorError);
        expect((e as BundleEditorError).code).toBe('OUTPUT_SAME_AS_INPUT');
        failed.push(key);
      }
      if (key === 'c') {
        expect(await fsp.readFile(input)).toEqual(bundleBytes);
        expect(await listing()).toEqual(before);
      }
    }
    expect(failed).toEqual(['a', 'b', 'c']);
    expect(await fsp.readFile(targets.d, 'utf8')).toBe(project.toText());
    await fsp.rm(targets.d);
    await project.save(targets.d);
    expect(await fsp.readFile(targets.d, 'utf8')).toBe(project.toText());
    expect(await tmpFiles()).toEqual([]);
  });
});

describe('UT-W100 save は inputPath があっても既にある別のファイルは置き換える(OUTPUT_EXISTS にしない)', () => {
  it('UT-W100 既にある site.mask.json を toText() に置き換える', async () => {
    const input = await dir.write('site.bundle', 'x');
    const target = await dir.write('site.mask.json', 'old');
    const project = MaskProject.createEmpty({ fileName: 'site.bundle', size: 10, serial: '123' });
    await project.save(target, { inputPath: input });
    expect(await fsp.readFile(target, 'utf8')).toBe(project.toText());
  });
});

// ---- 点群への処理の 4 つ・塗りつぶしの色・点群のぼかしの強さと読み替えの結果(test-unit/project.yml の UT-880・UT-881・UT-884) ----

describe('UT-880 点群への処理の 4 つ、fillColor の #rrggbb(大文字・小文字)と average、strengthCm 1・30 は検査を通り、版 1 の blurColor は読み替えて読む', () => {
  const withExport = (exportValue: Json): Json => ({ ...fullProject(), export: exportValue });

  it('UT-880 1・2. a〜c は誤りにならず、返した値は入力と深く等しい', () => {
    for (const method of ['cut', 'blur', 'mosaic', 'fill']) {
      const value = setAt(fullProject(), 'volumes.0.pointCloud', { method });
      expect(validateProject(structuredClone(value))).toEqual(value);
    }
    for (const fillColor of ['#000000', '#FFFFFF', '#AbCdEf', 'average']) {
      const value = withExport({ panorama: { fillColor }, pointCloud: { fillColor } });
      expect(validateProject(structuredClone(value))).toEqual(value);
    }
    for (const strengthCm of [1, 30]) {
      const value = withExport({ pointCloud: { strengthCm } });
      expect(validateProject(structuredClone(value))).toEqual(value);
    }
  });

  it('UT-880 1・3. d(版 1 の blurColor・color gray)は誤りにならず、volumes[0].pointCloud は fill・#808080', () => {
    const value = setAt(v1Project({ pointCloud: { color: 'gray' } }), 'volumes.0.pointCloud', 'blurColor');
    expect(validateProject(value).volumes[0]?.pointCloud).toEqual({ method: 'fill', strengthCm: 5, fillColor: '#808080' });
  });
});

describe('UT-881 fillColor の短縮・色の名前・# の無い値・桁の違い、strengthCm の範囲外・整数でない値、pointCloud の知らない値は PROJECT_INVALID で位置を列挙する', () => {
  /** 違反の位置の集合。 */
  const issuePaths = (value: Json): string[] => {
    try {
      validateProject(value);
    } catch (e) {
      expect(e).toBeInstanceOf(BundleEditorError);
      expect((e as BundleEditorError).code).toBe('PROJECT_INVALID');
      return ((e as BundleEditorError).params['issues'] as { path: string }[]).map((i) => i.path).sort();
    }
    throw new Error('誤りにならなかった');
  };
  const fill = (fillColor: unknown): Json => setAt(fullProject(), 'export', { panorama: { fillColor } });
  const cm = (strengthCm: unknown): Json => setAt(fullProject(), 'export', { pointCloud: { strengthCm } });

  it('UT-881 a〜g は export.panorama.fillColor', () => {
    for (const v of ['#abc', 'red', '808080', '#80808', '#8080800', '#ggg000', 128]) expect(issuePaths(fill(v))).toEqual(['export.panorama.fillColor']);
  });
  it('UT-881 h〜l は export.pointCloud.strengthCm', () => {
    for (const v of [0, 31, 1.5, '5', -1]) expect(issuePaths(cm(v))).toEqual(['export.pointCloud.strengthCm']);
  });
  it('UT-881 m は版 1 の export.pointCloud.color、n は volumes.0.pointCloud.method、o は 3 つの位置', () => {
    expect(issuePaths(v1Project({ pointCloud: { color: 'red' } }))).toEqual(['export.pointCloud.color']);
    expect(issuePaths(setAt(fullProject(), 'volumes.0.pointCloud', { method: 'delete' }))).toEqual(['volumes.0.pointCloud.method']);
    const o = setAt(setAt(fullProject(), 'export', { panorama: { fillColor: '#abc' }, pointCloud: { strengthCm: 0 } }), 'volumes.0.pointCloud', { method: 'delete' });
    expect(issuePaths(o)).toEqual(['export.panorama.fillColor', 'export.pointCloud.strengthCm', 'volumes.0.pointCloud.method']);
  });
});

describe('UT-884 MaskProject の load・fromValue は読み替えの結果を migration に持ち、ファイルを書き換えず、save は今の形で書く', () => {
  const legacy = (): Json => setAt(v1Project({ panorama: { method: 'fill' }, pointCloud: { color: 'gray' } }), 'volumes.0.pointCloud', 'blurColor');

  it('UT-884 1〜3. load の migration と値、save の中身、fromValue、今の形と createEmpty の migration', async () => {
    const path = await writeJson('legacy.mask.json', legacy());
    const before = await fsp.readFile(path);
    const a = await MaskProject.load(path);
    expect(a.migration).toEqual({ volumes: 1, masks2d: 0 });
    expect(a.data.volumes[0]?.pointCloud).toEqual({ method: 'fill', strengthCm: 5, fillColor: '#808080' });
    expect((await fsp.readFile(path)).equals(before)).toBe(true);

    const out = join(dir.path, 'saved.mask.json');
    await a.save(out);
    const text = await fsp.readFile(out, 'utf8');
    expect(text).not.toContain('blurColor');
    expect(text).not.toContain('"color":');
    const b = await MaskProject.load(out);
    expect(b.migration).toBeNull();
    expect(b.data).toEqual(a.data);

    const c = MaskProject.fromValue(legacy());
    expect(c.migration).toEqual(a.migration);
    expect(c.data).toEqual(a.data);

    expect((await MaskProject.load(await writeJson('now.mask.json', fullProject()))).migration).toBeNull();
    expect(MaskProject.createEmpty({ fileName: 'a.bundle', size: 1, serial: '1' }).migration).toBeNull();
  });
});

describe('UT-1102 版 2 のボリュームの処理は方式と強さ・色を検査し、違反の位置を列挙する', () => {
  /** 違反の位置の集合(通れば null)。 */
  const issuePaths = (value: Json): string[] | null => {
    try {
      validateProject(value);
      return null;
    } catch (e) {
      expect(e).toBeInstanceOf(BundleEditorError);
      expect((e as BundleEditorError).code).toBe('PROJECT_INVALID');
      return ((e as BundleEditorError).params['issues'] as { path: string }[]).map((i) => i.path).sort();
    }
  };
  const withPano = (panorama: unknown): Json => setAt(fullProject(), 'volumes.0.panorama', panorama);
  const withCloud = (pointCloud: unknown): Json => setAt(fullProject(), 'volumes.0.pointCloud', pointCloud);

  it('UT-1102 1. 通る値: 4 つのパノラマの方式・強さ 0.1 と 5・色 average と #AbCdEf、4 つの点群の方式・強さ 1 と 30、強さ・色を省いたもの', () => {
    const ok = [
      ...['gaussian', 'mosaic', 'fill', 'none'].map((method) => withPano({ method })),
      withPano({ method: 'gaussian', strengthDeg: 0.1, fillColor: 'average' }),
      withPano({ method: 'fill', strengthDeg: 5, fillColor: '#AbCdEf' }),
      ...['cut', 'blur', 'mosaic', 'fill'].map((method) => withCloud({ method })),
      withCloud({ method: 'blur', strengthCm: 1, fillColor: 'average' }),
      withCloud({ method: 'fill', strengthCm: 30, fillColor: '#000000' }),
    ];
    for (const value of ok) expect(issuePaths(value), JSON.stringify((value['volumes'] as Json[])[0])).toBeNull();
  });

  it('UT-1102 2. 違反の位置の表', () => {
    expect([
      issuePaths(withPano({ method: 'blur' })),
      issuePaths(withPano({ strengthDeg: 1 })),
      issuePaths(withPano({ method: 'gaussian', strengthDeg: 0 })),
      issuePaths(withPano({ method: 'gaussian', strengthDeg: 5.0001 })),
      issuePaths(withPano({ method: 'fill', fillColor: '#abc' })),
      issuePaths(withPano('blur')),
      issuePaths(withCloud({ method: 'blurColor' })),
      issuePaths(withCloud({ method: 'blur', strengthCm: 1.5 })),
      issuePaths(withCloud({ method: 'blur', strengthCm: 31 })),
      issuePaths(withCloud({ method: 'fill', fillColor: 'red' })),
      issuePaths(withCloud('cut')),
      issuePaths(setAt(fullProject(), 'volumes.0.panorama', undefined)),
    ]).toEqual([
      ['volumes.0.panorama.method'],
      ['volumes.0.panorama.method'],
      ['volumes.0.panorama.strengthDeg'],
      ['volumes.0.panorama.strengthDeg'],
      ['volumes.0.panorama.fillColor'],
      ['volumes.0.panorama'],
      ['volumes.0.pointCloud.method'],
      ['volumes.0.pointCloud.strengthCm'],
      ['volumes.0.pointCloud.strengthCm'],
      ['volumes.0.pointCloud.fillColor'],
      ['volumes.0.pointCloud'],
      ['volumes.0.panorama'],
    ]);
  });

  it('UT-1102 3. 版 1 の処理を持つ版 2 のファイルは読み替えず違反、版 2 の処理を持つ版 1 のファイルも違反', () => {
    expect(issuePaths(setAt(v1Project(), 'version', 2))).toEqual(['volumes.0.panorama', 'volumes.0.pointCloud']);
    expect(issuePaths(setAt(fullProject(), 'version', 1))).toEqual(['volumes.0.panorama', 'volumes.0.pointCloud', 'volumes.1.panorama', 'volumes.1.pointCloud']);
  });
});

// ---- 垂直のボリューム(詳細設計 §2.22。単体試験仕様 test-unit/core-vertical-volume.yml の UT-1168・UT-1169) ----

describe('UT-1168 版 2 のスキーマは垂直のボリュームを受け、面の無い垂直・知らない向き・数でない向きの角を違反にし、水平の面と面の知らない項目は保つ', () => {
  const withVolume = (volume: Json): Json => ({ ...minimalProject(), volumes: [volume] });
  const a = structuredClone(V1) as unknown as Json;
  const issuesOf = (value: Json): unknown => {
    try {
      validateProject(value);
    } catch (e) {
      const err = e as BundleEditorError;
      expect(err.code).toBe('PROJECT_INVALID');
      return err.params['issues'];
    }
    throw new Error('違反になりませんでした');
  };

  it('UT-1168 1. a・e・f は通り、入力と等しくキーの並びも同じ', () => {
    const e: Json = { ...(structuredClone(H1) as unknown as Json), orientation: 'horizontal', plane: { origin: [0, 0], headingDeg: 0, note: 'x' } };
    const f: Json = { ...a, plane: { origin: [2, 1], headingDeg: 90, memo: 1 } };
    for (const volume of [a, e, f]) {
      const out = validateProject(withVolume(volume)).volumes[0] as unknown as Json;
      expect(out).toEqual(volume);
      expect(Object.keys(out)).toEqual(Object.keys(volume));
      expect(Object.keys(out['plane'] as Json)).toEqual(Object.keys(volume['plane'] as Json));
    }
  });

  it('UT-1168 2. b・c・d は PROJECT_INVALID で、issues は 1 件ずつ', () => {
    const { plane: _plane, ...b } = a;
    const c: Json = { ...a, orientation: 'diagonal' };
    const d: Json = { ...a, plane: { origin: [2, 1], headingDeg: '90' } };
    expect(issuesOf(withVolume(b))).toEqual([{ path: 'volumes.0.plane', kind: 'required' }]);
    expect(issuesOf(withVolume(c))).toEqual([{ path: 'volumes.0.orientation', kind: 'invalid_value' }]);
    expect(issuesOf(withVolume(d))).toEqual([{ path: 'volumes.0.plane.headingDeg', kind: 'invalid_type' }]);
  });
});

describe('UT-1169 版 2 で向きを省いたボリュームは、検査で向きを足されずに返り、水平として判定される', () => {
  it('UT-1169 1〜3. 検査の結果に orientation・plane が無く、正規化は水平で、horizontal を書いたものと等しい', () => {
    const data = validateProject({ ...minimalProject(), volumes: [structuredClone(H1)] });
    const volume = data.volumes[0] as Volume;
    expect(Object.keys(volume)).not.toContain('orientation');
    expect(Object.keys(volume)).not.toContain('plane');
    const b = normalizeVolume(volume);
    expect(b.orientation).toBe('horizontal');
    expect(b.frame).toBeNull();
    expect(b).toEqual(normalizeVolume({ ...H1, orientation: 'horizontal' }));
  });
});
