// file-validation.ts(詳細設計 §14.1.3)。UT-1493: 移植元 mmview2 `cad/cad-file-validation.spec.ts` の入力と期待値をそのまま流し、
// 結果が移植元と同じであることを見る(検体の File は形式ごとに別の中身で作る。文字列の検体は 1 文字 = 1 バイト)。
import { afterEach, describe, expect, it, vi } from 'vitest';
import { Group, Line, Mesh, Object3D, Points } from 'three';

import {
  CAD_DAE_TRIAL_LOAD_TIMEOUT_MS,
  type CadFileValidationInput,
  type CadHeaderState,
  CadDaeNoSceneError,
  type CadTrialLoadFailureCause,
  type CadTrialLoadState,
  type CadValidationDetail,
  type CadValidationMessage,
  type CadValidationSwitchState,
  cadTrialLoadFailureOf,
  cadValidationDescriptionParams,
  checkCadFileHeader,
  isCadDaeNoSceneError,
  judgeCadFileValidation,
  startCadTrialLoadTimer,
} from '../../../../src/renderer/view/model3d/file-validation.ts';

/** 1文字 = 1バイトでバイト列にする(0x00〜0xFF の文字だけを使う)。 */
function bytesOf(content: string): Uint8Array {
  const bytes = new Uint8Array(content.length);
  for (let i = 0; i < content.length; i++) {
    bytes[i] = content.charCodeAt(i) & 0xff;
  }
  return bytes;
}

function fileOf(name: string, content: string | Uint8Array): File {
  const bytes = typeof content === 'string' ? bytesOf(content) : content;
  return new File([bytes as BlobPart], name);
}

/** IGES の1行(80桁)を作る。`sAt` は 'S' を置く1始まりの桁(null なら置かない)。 */
function igesLine(sAt: number | null, length = 80): string {
  const chars = Array.from({ length }, () => 'x');
  if (sAt !== null) {
    chars[sAt - 1] = 'S';
  }
  return chars.join('');
}

afterEach(() => {
  vi.useRealTimers();
  vi.restoreAllMocks();
});

describe('UT-1493 ヘッダの検査は形式ごとの規則で読めないファイルを拒む(移植元の試験の入力と期待値)', () => {
// ============================================================================
// 移植元 90: 8形式の署名の合う / 合わない
// ============================================================================
describe('移植元 model3d-library の 90 ヘッダ検査が規則を持つ8形式それぞれで、署名の合うファイルを合格、合わないファイルをその形式の不合格にする', () => {
  const step = '\n\nISO-10303-21;\nHEADER;';
  const iges = `${igesLine(73)}\n${igesLine(null)}`;
  const brep = 'DBRep_DrawableShape\nCASCADE Topology V1';
  const glb = 'glTF\x02\x00\x00\x00\x10\x00\x00\x00';

  const matching: [string, string][] = [
    ['a.glb', glb],
    ['a.fbx', 'Kaydara FBX Binary  \x00\x1a\x00'],
    ['b.fbx', '; FBX 7.4.0 project file'],
    ['a.dae', '<?xml version="1.0"?><COLLADA>'],
    ['a.ifc', 'ISO-10303-21;HEADER;'],
    ['b.ifc', "FILE_DESCRIPTION(('ViewDefinition'))"],
    ['a.step', step],
    ['a.iges', iges],
    ['a.brep', brep],
    ['a.zip', 'PK\x03\x04\x14\x00\x00\x00'],
    ['b.zip', 'PK\x05\x06\x00\x00\x00\x00'],
    ['a.stp', step],
    ['a.igs', iges],
    ['a.brp', brep],
    ['A.GLB', glb],
  ];

  const mismatching: [string, string, string][] = [
    ['x.glb', 'GLTF\x02\x00\x00\x00', 'GLB'],
    ['x.fbx', 'Kaydara FBX Ascii', 'FBX'],
    ['x.dae', '<COLLADA', 'DAE'],
    ['y.dae', 'COLLADA>', 'DAE'],
    ['x.ifc', 'ISO-10303-22;HEADER;', 'IFC'],
    ['x.step', "FILE_DESCRIPTION(('x'))", 'STEP'],
    ['x.iges', `${igesLine(null).slice(0, 72)}G0000001`, 'IGES'],
    ['x.brep', 'DBRep_Drawable', 'BREP'],
    ['x.zip', 'PK\x04\x03\x14\x00\x00\x00', 'ZIP'],
    ['x.stp', "FILE_DESCRIPTION(('x'))", 'STEP'],
    ['x.igs', `${igesLine(null).slice(0, 72)}G0000001`, 'IGES'],
    ['x.brp', 'DBRep_Drawable', 'BREP'],
    ['X.ZIP', 'PK\x04\x03\x14\x00\x00\x00', 'ZIP'],
  ];

  it('1. 合う15件がすべて合格', async () => {
    expect(matching).toHaveLength(15);
    for (const [name, content] of matching) {
      expect(await checkCadFileHeader(fileOf(name, content)), name).toEqual({ ok: true });
    }
  });

  it('2. 合わない13件がすべて不合格で、形式が拡張子の区分になる', async () => {
    expect(mismatching).toHaveLength(13);
    for (const [name, content, format] of mismatching) {
      expect(await checkCadFileHeader(fileOf(name, content)), name).toEqual({ ok: false, format });
    }
  });

  it('3. どの呼び出しも reject しない', async () => {
    const all = [...matching, ...mismatching].map(([name, content]) =>
      checkCadFileHeader(fileOf(name, content)),
    );
    await expect(Promise.all(all)).resolves.toHaveLength(28);
  });
});

// ============================================================================
// 移植元 91: 読む長さ・IGES の73文字目・ZIP の3バイト目・規則なし・読み出し失敗
// ============================================================================
describe('移植元 model3d-library の 91 ヘッダ検査が読む長さ・IGES の73文字目・ZIP の3バイト目の境界を守り、検査しない形式は読まずに合格、読めないときは不合格にする', () => {
  /** 署名の末尾が `end` バイト目(1始まり)になる検体 */
  const endingAt = (signature: string, end: number): string =>
    ' '.repeat(end - signature.length) + signature;

  it('1. 系列A: 3形式とも1024バイト目で終わる検体は合格、1バイトずらすと不合格', async () => {
    for (const [name, signature] of [
      ['a.step', 'ISO-10303-21'],
      ['a.brep', 'DBRep_DrawableShape'],
      ['a.fbx', '; FBX'],
    ] as const) {
      expect(await checkCadFileHeader(fileOf(name, endingAt(signature, 1024))), name).toEqual({
        ok: true,
      });
      expect((await checkCadFileHeader(fileOf(name, endingAt(signature, 1025)))).ok, name).toBe(
        false,
      );
    }
  });

  it('2. 系列B: DAE は `<` が8192バイト目なら合格、8193バイト目なら不合格', async () => {
    const at8192 = `>${'a'.repeat(8190)}<`;
    const at8193 = `>${'a'.repeat(8191)}<`;
    expect(at8192).toHaveLength(8192);
    expect(await checkCadFileHeader(fileOf('a.dae', at8192))).toEqual({ ok: true });
    expect(await checkCadFileHeader(fileOf('a.dae', at8193))).toEqual({ ok: false, format: 'DAE' });
  });

  it('3. 系列C: 73文字目だけ S と CRLF の2件が合格、ほかの3件は不合格', async () => {
    const cases: [string, boolean][] = [
      [`${igesLine(73)}\n${igesLine(null)}`, true],
      [`${igesLine(72)}\n${igesLine(null)}`, false],
      [`${igesLine(74)}\n${igesLine(null)}`, false],
      [`${igesLine(null, 72)}\n${igesLine(73)}`, false],
      [`${igesLine(73)}\r\n${igesLine(null)}\r\n`, true],
    ];
    for (const [index, [content, ok]] of cases.entries()) {
      expect((await checkCadFileHeader(fileOf('a.iges', content))).ok, `C${index + 1}`).toBe(ok);
    }
  });

  it('4. 系列D: PK\\x03 / PK\\x05 と先頭の glTF が合格、ほかの3件は不合格', async () => {
    const pad = '\x00\x00\x00\x00';
    const cases: [string, string, boolean][] = [
      ['a.zip', `PK\x03${pad}`, true],
      ['a.zip', `PK\x05${pad}`, true],
      ['a.zip', `PK\x00${pad}`, false],
      ['a.zip', `\x00PK\x03${pad}`, false],
      ['a.glb', `glTF${pad}`, true],
      ['a.glb', `\x00\x00\x00glTF${pad}`, false],
    ];
    for (const [index, [name, content, ok]] of cases.entries()) {
      expect((await checkCadFileHeader(fileOf(name, content))).ok, `D${index + 1}`).toBe(ok);
    }
  });

  it('5. 系列E: 先頭に UTF-8 として不正なバイトがあっても合格で例外なし', async () => {
    const content = new Uint8Array([0xff, 0xfe, 0xc3, ...bytesOf('ISO-10303-21;')]);
    expect(await checkCadFileHeader(fileOf('a.step', content))).toEqual({ ok: true });
  });

  it('6. 系列F: OBJ / PLY / glTF は合格で、読み出しが0回', async () => {
    for (const name of ['a.obj', 'a.ply', 'a.gltf']) {
      const file = fileOf(name, '');
      const slice = vi.spyOn(file, 'slice');
      expect(await checkCadFileHeader(file), name).toEqual({ ok: true });
      expect(slice, name).not.toHaveBeenCalled();
    }
  });

  it('7. 系列G: 読み出しが reject する GLB / IFC は不合格で、Promise は reject しない', async () => {
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => undefined);
    for (const [name, format] of [
      ['a.glb', 'GLB'],
      ['a.ifc', 'IFC'],
    ] as const) {
      const file = fileOf(name, 'glTF ISO-10303-21');
      Object.defineProperty(file, 'slice', {
        value: () => ({
          arrayBuffer: () => Promise.reject(new Error('read failed')),
          text: () => Promise.reject(new Error('read failed')),
        }),
      });
      await expect(checkCadFileHeader(file)).resolves.toEqual({ ok: false, format });
    }
    expect(warn).toHaveBeenCalled();
  });
});

// ============================================================================
// 判定(92〜94)の組み立て
// ============================================================================

const ALL_ON: CadValidationSwitchState = {
  headerCheck: true,
  trialLoadBlock: { glb: true, fbx: true, dae: true, other: true },
};

function switches(
  overrides: { headerCheck?: boolean } & Partial<CadValidationSwitchState['trialLoadBlock']> = {},
): CadValidationSwitchState {
  const { headerCheck = true, ...blocks } = overrides;
  return { headerCheck, trialLoadBlock: { ...ALL_ON.trialLoadBlock, ...blocks } };
}

const CHECKING: CadHeaderState = { status: 'checking' };
const PASSED: CadHeaderState = { status: 'passed' };
const PENDING: CadTrialLoadState = { status: 'pending' };
const LOADING: CadTrialLoadState = { status: 'loading' };
const TIMEOUT: CadTrialLoadState = { status: 'timeout' };

function loaded(model: Object3D): CadTrialLoadState {
  return { status: 'loaded', model };
}
function failed(detail: string, cause: CadTrialLoadFailureCause = 'loader'): CadTrialLoadState {
  return { status: 'failed', detail, cause };
}

/** 既定の見出しと説明(「<EXT>ファイルの解析に失敗しました。」。g-dialog-wording.yml の書き方) */
function parseFailed(format: string, fileName: string, detail: CadValidationDetail): CadValidationMessage {
  return {
    key: 'cadAdd.validationParseFailed',
    params: { format },
    description: { key: 'cadAdd.validationParseFailedDesc', fileName, detail },
  };
}
function withMeshes(count: number): Object3D {
  const group = new Group();
  for (let i = 0; i < count; i++) {
    group.add(new Mesh());
  }
  return group;
}

function judge(
  fileName: string | null,
  header: CadHeaderState,
  trialLoad: CadTrialLoadState,
  switchState: CadValidationSwitchState = ALL_ON,
) {
  const input: CadFileValidationInput = { fileName, header, trialLoad, switches: switchState };
  return judgeCadFileValidation(input);
}

// ============================================================================
// 移植元 92: 段階の表の各行
// ============================================================================
describe('移植元 model3d-library の 92 検証の判定が段階の表の各行どおりに段階・メッセージ・プレビューへ渡すか・止めるかを返す', () => {
  it('1. R1: 対象なしは段階が対象なし・メッセージなし・止めない', () => {
    const result = judge(null, CHECKING, PENDING);
    expect(result.stage).toBe('none');
    expect(result.message).toBeNull();
    expect(result.blocksSubmit).toBe(false);
  });

  it('2. R2: ヘッダ検査中は検証中・validationLoading・渡さない・止める', () => {
    expect(judge('p.step', CHECKING, PENDING)).toEqual({
      stage: 'validating',
      message: { key: 'cadAdd.validationLoading' },
      blocksSubmit: true,
      passToPreview: false,
    });
  });

  it('3. R3: ヘッダ不合格は11拡張子ともヘッダ不正で渡さない・止める(キーは区分ごと)', () => {
    const cases: [string, CadHeaderState & { status: 'failed' }, string][] = [
      ['h.glb', { status: 'failed', format: 'GLB' }, 'cadAdd.validationHeaderGlb'],
      ['h.fbx', { status: 'failed', format: 'FBX' }, 'cadAdd.validationHeaderFbx'],
      ['h.dae', { status: 'failed', format: 'DAE' }, 'cadAdd.validationHeaderDae'],
      ['h.ifc', { status: 'failed', format: 'IFC' }, 'cadAdd.validationHeaderIfc'],
      ['h.step', { status: 'failed', format: 'STEP' }, 'cadAdd.validationHeaderStep'],
      ['h.stp', { status: 'failed', format: 'STEP' }, 'cadAdd.validationHeaderStep'],
      ['h.iges', { status: 'failed', format: 'IGES' }, 'cadAdd.validationHeaderIges'],
      ['h.igs', { status: 'failed', format: 'IGES' }, 'cadAdd.validationHeaderIges'],
      ['h.brep', { status: 'failed', format: 'BREP' }, 'cadAdd.validationHeaderBrep'],
      ['h.brp', { status: 'failed', format: 'BREP' }, 'cadAdd.validationHeaderBrep'],
      ['h.zip', { status: 'failed', format: 'ZIP' }, 'cadAdd.validationHeaderZip'],
    ];
    expect(cases).toHaveLength(11);
    for (const [name, header, key] of cases) {
      expect(judge(name, header, PENDING), name).toEqual({
        stage: 'headerInvalid',
        message: { key },
        blocksSubmit: true,
        passToPreview: false,
      });
    }
  });

  it('4. R4: ヘッダ合格で試し読みが未着 / 読込中なら検証中・validationLoading・渡す・止める', () => {
    for (const [name, trial] of [
      ['q.ifc', PENDING],
      ['q2.ifc', LOADING],
    ] as const) {
      expect(judge(name, PASSED, trial), name).toEqual({
        stage: 'validating',
        message: { key: 'cadAdd.validationLoading' },
        blocksSubmit: true,
        passToPreview: true,
      });
    }
  });

  it('5. R5: 成功は合格・メッセージなし・渡す・止めない(メッシュを数えない形式 / 数える形式)', () => {
    for (const [name, model] of [
      ['r.obj', withMeshes(0)],
      ['s.glb', withMeshes(2)],
    ] as const) {
      expect(judge(name, PASSED, loaded(model)), name).toEqual({
        stage: 'passed',
        message: null,
        blocksSubmit: false,
        passToPreview: true,
      });
    }
  });
});

// ============================================================================
// 移植元 93: 試し読みの失敗・メッシュ0件・時間切れ
// ============================================================================
describe('移植元 model3d-library の 93 試し読みの失敗・メッシュ0件(GLB・FBX・DAE だけ)・DAE の時間切れを判定し、文言のパラメータを付ける', () => {
  const lineOnly = (): Object3D => new Group().add(new Line());
  const pointsOnly = (): Object3D => new Group().add(new Points());

  it('1. 系列A: GLB / FBX / DAE のメッシュ0件は試し読み失敗・止める・既定の見出しで、詳細は validationNoMesh / validationNoMeshDae のキー', () => {
    const cases: [string, Object3D, string, CadValidationDetail][] = [
      ['a.glb', new Group(), 'GLB', { key: 'cadAdd.validationNoMesh', params: { format: 'GLB' } }],
      ['b.FBX', lineOnly(), 'FBX', { key: 'cadAdd.validationNoMesh', params: { format: 'FBX' } }],
      ['c.dae', pointsOnly(), 'DAE', { key: 'cadAdd.validationNoMeshDae' }],
    ];
    for (const [name, model, format, detail] of cases) {
      expect(judge(name, PASSED, loaded(model)), name).toEqual({
        stage: 'trialLoadFailed',
        message: parseFailed(format, name, detail),
        blocksSubmit: true,
        passToPreview: true,
      });
    }
  });

  it('2. 系列B: 受け付けうるほかの10拡張子はメッシュ0件でも合格・止めない', () => {
    const names = ['obj', 'ply', 'ifc', 'step', 'stp', 'iges', 'igs', 'brep', 'brp', 'zip'];
    expect(names).toHaveLength(10);
    for (const extension of names) {
      const result = judge(`m.${extension}`, PASSED, loaded(new Group()));
      expect(result.stage, extension).toBe('passed');
      expect(result.blocksSubmit, extension).toBe(false);
    }
  });

  it('3. 系列C: ローダの失敗(どの語にも当たらない)は既定の見出しに format(拡張子の大文字)、説明に fileName と detail を付ける', () => {
    for (const [name, detail, format] of [
      ['t.glb', 'glb: bad chunk', 'GLB'],
      ['u.stp', 'occt: read failed', 'STP'],
      ['v.zip', '.urdf が見つかりません', 'ZIP'],
    ] as const) {
      expect(judge(name, PASSED, failed(detail)), name).toEqual({
        stage: 'trialLoadFailed',
        message: parseFailed(format, name, detail),
        blocksSubmit: true,
        passToPreview: true,
      });
    }
  });

  it('4. 系列D: DAE の時間切れは試し読み失敗・止める・既定の見出しで、詳細は validationDaeTimeout のキー', () => {
    expect(judge('w.dae', PASSED, TIMEOUT)).toEqual({
      stage: 'trialLoadFailed',
      message: parseFailed('DAE', 'w.dae', { key: 'cadAdd.validationDaeTimeout' }),
      blocksSubmit: true,
      passToPreview: true,
    });
  });
});

// ============================================================================
// 移植元 94: スイッチが判定に効く範囲
// ============================================================================
describe('移植元 model3d-library の 94 ヘッダ検査の無効と形式別の試し読みの止めの無効が判定に効く範囲', () => {
  it('1. 系列A: ヘッダ検査だけ無効なら、検査中・不合格でもプレビューへ渡し、検証中で止める', () => {
    const headerOff = switches({ headerCheck: false });
    const a = judge('a.glb', CHECKING, PENDING, headerOff);
    const b = judge('b.igs', { status: 'failed', format: 'IGES' }, PENDING, headerOff);
    for (const result of [a, b]) {
      expect(result.passToPreview).toBe(true);
      expect(result.stage).toBe('validating');
      expect(result.blocksSubmit).toBe(true);
    }
  });

  it('2. 系列B: GLB の止めだけ無効なら GLB の読込中 / 失敗 / メッシュ0件は止めず、メッセージはそのまま', () => {
    const glbOff = switches({ glb: false });
    const results = [
      judge('c.glb', PASSED, LOADING, glbOff),
      judge('c.glb', PASSED, failed('glb: x'), glbOff),
      judge('c.glb', PASSED, loaded(new Group()), glbOff),
    ];
    expect(results.map((r) => r.blocksSubmit)).toEqual([false, false, false]);
    expect(results.map((r) => r.message)).toEqual([
      { key: 'cadAdd.validationLoading' },
      parseFailed('GLB', 'c.glb', 'glb: x'),
      parseFailed('GLB', 'c.glb', { key: 'cadAdd.validationNoMesh', params: { format: 'GLB' } }),
    ]);
  });

  it('3. 系列C: GLB の止めだけ無効でも FBX の失敗・DAE の時間切れ・STEP の読込中は止める', () => {
    const glbOff = switches({ glb: false });
    expect(judge('d.fbx', PASSED, failed('fbx: x'), glbOff).blocksSubmit).toBe(true);
    expect(judge('e.dae', PASSED, TIMEOUT, glbOff).blocksSubmit).toBe(true);
    expect(judge('f.step', PASSED, LOADING, glbOff).blocksSubmit).toBe(true);
  });

  it('4. 系列D: その他の止めだけ無効なら OBJ / BRP は止めず、FBX は止める', () => {
    const otherOff = switches({ other: false });
    expect(judge('g.obj', PASSED, failed('obj: x'), otherOff).blocksSubmit).toBe(false);
    expect(judge('h.brp', PASSED, LOADING, otherOff).blocksSubmit).toBe(false);
    expect(judge('i.fbx', PASSED, failed('fbx: x'), otherOff).blocksSubmit).toBe(true);
  });

  it('5. 系列E: 止めがすべて無効でもヘッダ不正はプレビューへ渡さず止める', () => {
    const allOff = switches({ glb: false, fbx: false, dae: false, other: false });
    expect(judge('j.zip', { status: 'failed', format: 'ZIP' }, PENDING, allOff)).toEqual({
      stage: 'headerInvalid',
      message: { key: 'cadAdd.validationHeaderZip' },
      blocksSubmit: true,
      passToPreview: false,
    });
  });

  it('6. 系列F: 止めがすべて無効なら DAE の時間切れは文言を出したまま止めない', () => {
    const allOff = switches({ glb: false, fbx: false, dae: false, other: false });
    const result = judge('k.dae', PASSED, TIMEOUT, allOff);
    expect(result.message).toEqual(parseFailed('DAE', 'k.dae', { key: 'cadAdd.validationDaeTimeout' }));
    expect(result.blocksSubmit).toBe(false);
  });
});

// ============================================================================
// 移植元 95: DAE の30秒
// ============================================================================
describe('移植元 model3d-library の 95 DAE だけ30秒のタイマーを張り、直前では呼ばず、取消のあとは呼ばない', () => {
  it('0. 上限の定数が 30,000 ms', () => {
    expect(CAD_DAE_TRIAL_LOAD_TIMEOUT_MS).toBe(30_000);
  });

  it('1. 系列A: 29,999 ms では0回、30,000 ms で1回', () => {
    vi.useFakeTimers();
    const onTimeout = vi.fn();
    startCadTrialLoadTimer('scene.dae', onTimeout);
    vi.advanceTimersByTime(29_999);
    expect(onTimeout).toHaveBeenCalledTimes(0);
    vi.advanceTimersByTime(1);
    expect(onTimeout).toHaveBeenCalledTimes(1);
  });

  it('2. 系列B: 大文字の SCENE.DAE も30,000 ms で1回', () => {
    vi.useFakeTimers();
    const onTimeout = vi.fn();
    startCadTrialLoadTimer('SCENE.DAE', onTimeout);
    vi.advanceTimersByTime(30_000);
    expect(onTimeout).toHaveBeenCalledTimes(1);
  });

  it('3. 系列C: 15,000 ms で取り消すと、そのあと30,000 ms 進めても0回', () => {
    vi.useFakeTimers();
    const onTimeout = vi.fn();
    const cancel = startCadTrialLoadTimer('x.dae', onTimeout);
    vi.advanceTimersByTime(15_000);
    cancel();
    vi.advanceTimersByTime(30_000);
    expect(onTimeout).toHaveBeenCalledTimes(0);
  });

  it('4. 系列D: DAE 以外はタイマーを張らず、60,000 ms 進めても0回、取消関数は例外にならない', () => {
    vi.useFakeTimers();
    for (const name of ['a.glb', 'b.fbx', 'c.step', 'd.obj']) {
      const onTimeout = vi.fn();
      const cancel = startCadTrialLoadTimer(name, onTimeout);
      expect(vi.getTimerCount(), name).toBe(0);
      vi.advanceTimersByTime(60_000);
      expect(onTimeout, name).toHaveBeenCalledTimes(0);
      expect(() => cancel()).not.toThrow();
    }
  });

  it('5. 系列E: 発火のあとに取り消しても例外にならず、呼び出しは1回のまま', () => {
    vi.useFakeTimers();
    const onTimeout = vi.fn();
    const cancel = startCadTrialLoadTimer('scene.dae', onTimeout);
    vi.advanceTimersByTime(30_000);
    expect(() => cancel()).not.toThrow();
    vi.advanceTimersByTime(30_000);
    expect(onTimeout).toHaveBeenCalledTimes(1);
  });
});

// ============================================================================
// 移植元 W31: 3関数の分岐(90〜95 で通した枝の数え上げ)
// ============================================================================
describe('移植元 model3d-library の W31 登録前の検証の部品3関数の分岐を両側とも通す', () => {
  it('1.-3. 規則の選択の全枝・読む長さの両側・「または」の左右・読み出し失敗を通す', async () => {
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => undefined);
    const cases: [string, string, boolean][] = [
      // 8規則(別名を含む)と規則なし
      ['a.glb', 'glTF\x00\x00\x00\x00', true],
      ['a.fbx', 'Kaydara FBX Binary', true], // FBX 左真
      ['b.fbx', '; FBX', true], // FBX 右真
      ['c.fbx', 'nothing', false], // FBX 両偽
      ['a.dae', '<a>', true],
      ['b.dae', '<a', false], // `>` 欠け
      ['c.dae', 'a>', false], // `<` 欠け
      ['a.ifc', 'ISO-10303-21', true], // IFC 左真
      ['b.ifc', 'FILE_DESCRIPTION', true], // IFC 右真
      ['c.ifc', 'nothing', false], // IFC 両偽
      ['a.step', 'ISO-10303-21', true],
      ['a.stp', 'nothing', false],
      ['a.iges', igesLine(73), true],
      ['a.igs', igesLine(1), false],
      ['a.brep', 'DBRep_DrawableShape', true],
      ['a.brp', 'nothing', false],
      ['a.zip', 'PK\x03\x04', true], // ZIP 3バイト目 0x03
      ['b.zip', 'PK\x05\x06', true], // ZIP 3バイト目 0x05
      ['c.zip', 'PK\x07\x08', false], // ZIP 両偽
      ['a.obj', 'anything', true], // 規則なし
    ];
    for (const [name, content, ok] of cases) {
      expect((await checkCadFileHeader(fileOf(name, content))).ok, name).toBe(ok);
    }
    // 読む長さ: DAE(8KB)/ それ以外(1KB)
    const daeFile = fileOf('long.dae', `${' '.repeat(2000)}<a>`);
    const stepFile = fileOf('long.step', `${' '.repeat(2000)}ISO-10303-21`);
    expect((await checkCadFileHeader(daeFile)).ok).toBe(true);
    expect((await checkCadFileHeader(stepFile)).ok).toBe(false);
    // 読み出しの失敗を不合格へ丸める
    const broken = fileOf('broken.zip', 'PK\x03\x04');
    Object.defineProperty(broken, 'slice', {
      value: () => ({ arrayBuffer: () => Promise.reject(new Error('x')) }),
    });
    expect(await checkCadFileHeader(broken)).toEqual({ ok: false, format: 'ZIP' });
    expect(warn).toHaveBeenCalledTimes(1);
  });

  it('4. startCadTrialLoadTimer の DAE / それ以外の両側を通す', () => {
    vi.useFakeTimers();
    startCadTrialLoadTimer('a.dae', vi.fn());
    expect(vi.getTimerCount()).toBe(1);
    startCadTrialLoadTimer('a.glb', vi.fn());
    expect(vi.getTimerCount()).toBe(1);
  });

  it('5. judgeCadFileValidation の各条件を両側とも通す', () => {
    const headerOff = switches({ headerCheck: false });
    const stages = [
      judge(null, CHECKING, PENDING).stage, // 対象なし
      judge('a.step', CHECKING, PENDING).stage, // ヘッダ有効・検査中
      judge('a.step', { status: 'failed', format: 'STEP' }, PENDING).stage, // 不合格
      judge('a.step', CHECKING, PENDING, headerOff).stage, // ヘッダ無効
      judge('a.step', PASSED, PENDING).stage, // 未着
      judge('a.step', PASSED, LOADING).stage, // 読込中
      judge('a.step', PASSED, failed('x')).stage, // 失敗
      judge('a.dae', PASSED, TIMEOUT).stage, // 時間切れ
      judge('a.glb', PASSED, loaded(withMeshes(0))).stage, // 数える形式・0件
      judge('a.glb', PASSED, loaded(withMeshes(1))).stage, // 数える形式・1件以上
      judge('a.step', PASSED, loaded(withMeshes(0))).stage, // 数えない形式
    ];
    expect(stages).toEqual([
      'none',
      'validating',
      'headerInvalid',
      'validating',
      'validating',
      'validating',
      'trialLoadFailed',
      'trialLoadFailed',
      'trialLoadFailed',
      'passed',
      'passed',
    ]);
    // 形式別の止めの有効 / 無効(4区分)
    for (const kind of ['glb', 'fbx', 'dae', 'other'] as const) {
      const name = kind === 'other' ? 'x.ply' : `x.${kind}`;
      expect(judge(name, PASSED, LOADING).blocksSubmit, kind).toBe(true);
      expect(judge(name, PASSED, LOADING, switches({ [kind]: false })).blocksSubmit, kind).toBe(
        false,
      );
    }
  });
});

// ============================================================================
// 移植元 143: 形式 × 原因の表の各行(model3d-library 詳細設計 §4.12.3)
// ============================================================================
describe('移植元 model3d-library の 143 試し読みの失敗の見出しと説明が形式 × 原因の表の各行どおりに決まる', () => {
  /** 形式ごとの見出しと説明(説明は detail だけを取る) */
  const described = (key: string, detail: string): CadValidationMessage => ({
    key,
    description: { key: `${key}Desc`, detail },
  });

  it('1. どの行も段階は試し読みの失敗で止める', () => {
    const results = [
      judge('p.glb', PASSED, failed('blob: denied', 'prepare')),
      judge('s.dae', PASSED, failed('Failed to parse COLLADA file', 'daeNoScene')),
      judge('a.fbx', PASSED, failed('Invalid FBX header')),
      judge('g.obj', PASSED, failed('network error')),
      judge('h.stp', PASSED, failed('occt: read failed')),
    ];
    for (const result of results) {
      expect(result.stage).toBe('trialLoadFailed');
      expect(result.blocksSubmit).toBe(true);
      expect(result.passToPreview).toBe(true);
    }
  });

  it('2. R1: 準備の失敗は validationPrepareFailed と説明 {detail}', () => {
    expect(judge('p.glb', PASSED, failed('blob: denied', 'prepare')).message).toEqual({
      key: 'cadAdd.validationPrepareFailed',
      description: { key: 'cadAdd.validationPrepareFailedDesc', detail: 'blob: denied' },
    });
  });

  it('3. R2: DAE のシーン無しは既定の見出しで、説明の detail がキー validationDaeNoScene', () => {
    expect(
      judge('s.dae', PASSED, failed('Failed to parse COLLADA file', 'daeNoScene')).message,
    ).toEqual(parseFailed('DAE', 's.dae', { key: 'cadAdd.validationDaeNoScene' }));
  });

  it('4. R3〜R9: 形式ごとの行の見出しと同名の Desc(detail は与えた詳細そのもの)', () => {
    const cases: [string, string, string][] = [
      ['a.fbx', 'Invalid FBX header', 'cadAdd.validationFbxCorrupt'],
      ['a.fbx', 'cannot parse node', 'cadAdd.validationFbxCorrupt'],
      ['a.fbx', 'Unexpected end', 'cadAdd.validationFbxCorrupt'],
      ['b.fbx', 'FBX version 6100 not supported', 'cadAdd.validationFbxVersion'],
      ['c.dae', 'XML error', 'cadAdd.validationDaeXml'],
      ['c.dae', 'parse failed', 'cadAdd.validationDaeXml'],
      ['d.dae', 'not a COLLADA document', 'cadAdd.validationDaeCollada'],
      ['e.glb', 'bad JSON chunk', 'cadAdd.validationGlbJson'],
      ['e.glb', 'parse error', 'cadAdd.validationGlbJson'],
      ['f.glb', 'buffer out of range', 'cadAdd.validationGlbData'],
      ['f.glb', 'accessor missing', 'cadAdd.validationGlbData'],
      ['g.obj', 'network error', 'cadAdd.validationNetwork'],
      ['g.obj', 'fetch aborted', 'cadAdd.validationNetwork'],
    ];
    for (const [name, detail, key] of cases) {
      expect(judge(name, PASSED, failed(detail)).message, `${name} ${detail}`).toEqual(
        described(key, detail),
      );
    }
  });

  it('5. R10: どの行にも当たらないローダの失敗は既定の見出し{format}・説明{fileName, detail}', () => {
    expect(judge('h.stp', PASSED, failed('occt: read failed')).message).toEqual(
      parseFailed('STP', 'h.stp', 'occt: read failed'),
    );
  });
});

// ============================================================================
// 移植元 144: 順の優先・形式の外の語・大小と空(model3d-library 詳細設計 §4.12.3 / model3d-library 詳細設計 §5.13.3)
// ============================================================================
describe('移植元 model3d-library の 144 試し読みの失敗の判定は上の行が勝ち、形式の外の語を見ず、語は小文字にして部分一致で照合する', () => {
  it('1. 系列A: 上の行が勝つ', () => {
    const keys = [
      judge('x.fbx', PASSED, failed('invalid version')),
      judge('x.dae', PASSED, failed('xml collada')),
      judge('x.glb', PASSED, failed('invalid json buffer')),
      judge('x.glb', PASSED, failed('network json')),
      judge('x.dae', PASSED, failed('parse error', 'daeNoScene')),
      judge('x.glb', PASSED, failed('network down', 'prepare')),
    ].map((r) => r.message?.key);
    expect(keys).toEqual([
      'cadAdd.validationFbxCorrupt',
      'cadAdd.validationDaeXml',
      'cadAdd.validationGlbJson',
      'cadAdd.validationGlbJson',
      'cadAdd.validationParseFailed',
      'cadAdd.validationPrepareFailed',
    ]);
    expect(judge('x.dae', PASSED, failed('parse error', 'daeNoScene')).message?.description).toEqual({
      key: 'cadAdd.validationParseFailedDesc',
      fileName: 'x.dae',
      detail: { key: 'cadAdd.validationDaeNoScene' },
    });
  });

  it('2. 系列B: 形式の外の語は見ず、既定の見出しになる', () => {
    const cases: [string, string, string][] = [
      ['x.fbx', 'json buffer', 'FBX'],
      ['x.glb', 'version xml collada', 'GLB'],
      ['x.dae', 'json accessor invalid', 'DAE'],
      ['x.gltf', 'json parse', 'GLTF'],
      ['x.obj', 'xml parse unexpected', 'OBJ'],
    ];
    for (const [name, detail, format] of cases) {
      expect(judge(name, PASSED, failed(detail)).message, name).toEqual(
        parseFailed(format, name, detail),
      );
    }
  });

  it('3. 系列C: 大文字の拡張子・語は小文字にして見て、詳細は大小そのまま。空の詳細は既定', () => {
    expect(judge('X.GLB', PASSED, failed('JSON Parse')).message).toEqual({
      key: 'cadAdd.validationGlbJson',
      description: { key: 'cadAdd.validationGlbJsonDesc', detail: 'JSON Parse' },
    });
    expect(judge('x.fbx', PASSED, failed('NETWORK')).message).toEqual({
      key: 'cadAdd.validationNetwork',
      description: { key: 'cadAdd.validationNetworkDesc', detail: 'NETWORK' },
    });
    expect(judge('x.dae', PASSED, failed('')).message).toEqual(parseFailed('DAE', 'x.dae', ''));
  });
});

// ============================================================================
// 移植元 145: 例外と段階から失敗の状態を作る関数・シーン無しのエラー(model3d-library 詳細設計 §4.12.1 / model3d-library 詳細設計 §4.12.2)
// ============================================================================
describe('移植元 model3d-library の 145 例外と段階から試し読みの失敗の状態を作り、DAE のシーン無しのエラーは name で見分ける', () => {
  const noScene = new CadDaeNoSceneError('Failed to parse COLLADA file');
  const sameName = Object.assign(new Error('look-alike'), { name: noScene.name });

  it('1. 系列A: 段階が準備なら原因は準備。詳細は message か文字列にしたもの', () => {
    expect(cadTrialLoadFailureOf(new Error('blob: denied'), 'prepare')).toEqual({
      status: 'failed',
      detail: 'blob: denied',
      cause: 'prepare',
    });
    expect(cadTrialLoadFailureOf('boom', 'prepare')).toEqual({
      status: 'failed',
      detail: 'boom',
      cause: 'prepare',
    });
    expect(cadTrialLoadFailureOf(42, 'prepare')).toEqual({
      status: 'failed',
      detail: '42',
      cause: 'prepare',
    });
  });

  it('2. 系列B: 段階がローダなら原因はローダ、シーン無しのエラー(name が同じ素の Error を含む)ならシーン無し', () => {
    expect(cadTrialLoadFailureOf(new Error('fbx: v6'), 'loader')).toEqual({
      status: 'failed',
      detail: 'fbx: v6',
      cause: 'loader',
    });
    expect(cadTrialLoadFailureOf('boom', 'loader')).toEqual({
      status: 'failed',
      detail: 'boom',
      cause: 'loader',
    });
    expect(cadTrialLoadFailureOf(noScene, 'loader')).toEqual({
      status: 'failed',
      detail: 'Failed to parse COLLADA file',
      cause: 'daeNoScene',
    });
    expect(cadTrialLoadFailureOf(sameName, 'loader')).toEqual({
      status: 'failed',
      detail: 'look-alike',
      cause: 'daeNoScene',
    });
  });

  it('3. 系列C: 判別の関数は name で見分け、Error でない値には偽を返す(例外を投げない)', () => {
    expect([noScene, sameName, new Error('x'), 'x', null, undefined].map(isCadDaeNoSceneError)).toEqual(
      [true, true, false, false, false, false],
    );
  });

  it('4. シーン無しのエラーは Error のインスタンスで、name が固有の値', () => {
    expect(noScene).toBeInstanceOf(Error);
    expect(noScene.name).not.toBe('Error');
    expect(noScene.name).not.toBe('');
  });
});

// ============================================================================
// 移植元 W41 の (1)〜(3)(判定の失敗の枝・失敗の状態を作る関数・判別の関数)と、説明の差し込みの組み立て
// ============================================================================
describe('移植元 model3d-library の W41 試し読みの失敗の判定・失敗の状態の作り方・DAE のシーン無しの分岐を両側とも通す(cad-file-validation.ts の分)', () => {
  it('1. 判定の順 1〜10 の真側と、10 へ落ちる偽側・形式の照合の各側・「または」の左真 / 右真 / 両偽を通る', () => {
    const keyOf = (name: string, detail: string, cause: CadTrialLoadFailureCause = 'loader') =>
      judge(name, PASSED, failed(detail, cause)).message?.key;
    // 順 1・2
    expect(keyOf('a.glb', 'x', 'prepare')).toBe('cadAdd.validationPrepareFailed');
    expect(keyOf('a.dae', 'x', 'daeNoScene')).toBe('cadAdd.validationParseFailed');
    // FBX(3: 3語の各真と全偽 / 4: 真と偽)
    expect(['invalid', 'parse', 'unexpected', 'version', 'zzz'].map((d) => keyOf('a.fbx', d))).toEqual([
      'cadAdd.validationFbxCorrupt',
      'cadAdd.validationFbxCorrupt',
      'cadAdd.validationFbxCorrupt',
      'cadAdd.validationFbxVersion',
      'cadAdd.validationParseFailed',
    ]);
    // DAE(5: 左真 / 右真、6: 真、両偽)
    expect(['xml', 'parse', 'collada', 'zzz'].map((d) => keyOf('a.dae', d))).toEqual([
      'cadAdd.validationDaeXml',
      'cadAdd.validationDaeXml',
      'cadAdd.validationDaeCollada',
      'cadAdd.validationParseFailed',
    ]);
    // GLB(7: 左真 / 右真、8: 左真 / 右真、両偽)
    expect(['json', 'parse', 'buffer', 'accessor', 'zzz'].map((d) => keyOf('a.glb', d))).toEqual([
      'cadAdd.validationGlbJson',
      'cadAdd.validationGlbJson',
      'cadAdd.validationGlbData',
      'cadAdd.validationGlbData',
      'cadAdd.validationParseFailed',
    ]);
    // 9: 左真 / 右真 / 両偽(形式の外 = それ以外の拡張子)
    expect(['network', 'fetch', 'zzz'].map((d) => keyOf('a.ply', d))).toEqual([
      'cadAdd.validationNetwork',
      'cadAdd.validationNetwork',
      'cadAdd.validationParseFailed',
    ]);
  });

  it('2. 既定に落ちる3つ(時間切れ・GLB / FBX のメッシュ0件・DAE のメッシュ0件)の説明の detail がキーになる', () => {
    expect(judge('a.dae', PASSED, TIMEOUT).message?.description?.detail).toEqual({
      key: 'cadAdd.validationDaeTimeout',
    });
    expect(judge('a.fbx', PASSED, loaded(withMeshes(0))).message?.description?.detail).toEqual({
      key: 'cadAdd.validationNoMesh',
      params: { format: 'FBX' },
    });
    expect(judge('a.dae', PASSED, loaded(withMeshes(0))).message?.description?.detail).toEqual({
      key: 'cadAdd.validationNoMeshDae',
    });
  });

  it('3. 失敗の状態を作る関数の段階 準備 / ローダ、Error / それ以外、シーン無しの判別の真 / 偽を通る', () => {
    const noScene = new CadDaeNoSceneError('n');
    expect(
      [
        cadTrialLoadFailureOf(new Error('e'), 'prepare'),
        cadTrialLoadFailureOf(7, 'prepare'),
        cadTrialLoadFailureOf(new Error('e'), 'loader'),
        cadTrialLoadFailureOf(7, 'loader'),
        cadTrialLoadFailureOf(noScene, 'loader'),
        cadTrialLoadFailureOf(noScene, 'prepare'),
      ].map((f) => f.cause),
    ).toEqual(['prepare', 'prepare', 'loader', 'loader', 'daeNoScene', 'prepare']);
  });

  it('説明の差し込み: 訳した詳細を detail に入れ、fileName は在るときだけ持つ', () => {
    expect(
      cadValidationDescriptionParams(
        { key: 'cadAdd.validationParseFailedDesc', fileName: 'b.fbx', detail: 'fbx: v6' },
        'fbx: v6',
      ),
    ).toEqual({ fileName: 'b.fbx', detail: 'fbx: v6' });
    expect(
      cadValidationDescriptionParams(
        {
          key: 'cadAdd.validationParseFailedDesc',
          fileName: 'm.glb',
          detail: { key: 'cadAdd.validationNoMesh', params: { format: 'GLB' } },
        },
        '訳した文',
      ),
    ).toEqual({ fileName: 'm.glb', detail: '訳した文' });
    expect(
      cadValidationDescriptionParams({ key: 'cadAdd.validationGlbJsonDesc', detail: 'bad json' }, 'bad json'),
    ).toEqual({ detail: 'bad json' });
  });
});

});
