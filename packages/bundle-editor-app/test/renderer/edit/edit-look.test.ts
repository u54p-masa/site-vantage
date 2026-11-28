// renderer/edit/edit-look.ts(詳細設計 §1.8・§3.16・§4.26。test-unit/app-edit-draft.yml の UT-713・UT-714・UT-W222、app-volume-occlusion.yml の UT-940、app-vertical-volume.yml の UT-1191)。
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import type { Volume } from '@bundle-editor/core/geometry';
import { CLOUD_HIDE, DRAFT_LOOK, EDIT_COLORS, FRAME_LOOK, GUIDE_LOOK, HANDLE_LOOKS, VOLUME_LOOK, dragValueLabel } from '../../../src/renderer/edit/edit-look.ts';
import type { Handle } from '../../../src/renderer/edit/handles.ts';
import { A, M, t } from './fixtures.ts';
import { horizontal, V1, withPlane } from './vertical-fixtures.ts';

const ORANGE = 0xff9a2e;

describe('UT-713 ハンドルの見た目の表: 角・辺・頂点は橙の四角 10 px、中点は同じ四角の半透明、高さは水色の縦の矢印、回転は紫の円弧で他より大きく、色の値は機能設計の値と完全一致', () => {
  it('UT-713 1. ハンドルの種類ごとの形・色・大きさ・不透明度', () => {
    const drawn = Object.entries(HANDLE_LOOKS).filter(([, v]) => v !== null);
    expect(new Set(drawn.map(([k]) => k))).toEqual(new Set(['vertex', 'midpoint', 'corner', 'edge', 'rotate', 'height']));
    expect(HANDLE_LOOKS.body).toBeNull();
    for (const k of ['corner', 'edge', 'vertex'] as const) expect(HANDLE_LOOKS[k]).toMatchObject({ shape: 'square', color: ORANGE, width: 10, height: 10, opacity: 1 });
    expect(HANDLE_LOOKS.midpoint).toMatchObject({ shape: 'square', color: ORANGE, width: 10, height: 10, opacity: 0.5 });
    expect(HANDLE_LOOKS.height).toMatchObject({ shape: 'heightArrow', color: 0x29b6f6, width: 20, height: 32 });
    expect(HANDLE_LOOKS.rotate).toMatchObject({ shape: 'rotateArc', color: 0xb26cff, width: 32, height: 32 });
    const others = drawn.filter(([k]) => k !== 'rotate').map(([, v]) => v!.width);
    expect(HANDLE_LOOKS.rotate!.width).toBeGreaterThan(Math.max(...others));
  });

  it('UT-713 2. 名前付きの 5 色', () => {
    expect([EDIT_COLORS.accent, EDIT_COLORS.other, EDIT_COLORS.invalid, EDIT_COLORS.height, EDIT_COLORS.rotate]).toEqual([0xff9a2e, 0x8fa3bf, 0xff4040, 0x29b6f6, 0xb26cff]);
  });

  it('UT-713 3. 置いている途中の点・閉じられる印・置いた辺・仮の辺・案内の円', () => {
    expect(DRAFT_LOOK.point).toEqual(HANDLE_LOOKS.vertex);
    expect(DRAFT_LOOK.closable).toMatchObject({ color: ORANGE, width: 14, height: 14, outline: 0xffffff });
    expect([DRAFT_LOOK.solidWidth, DRAFT_LOOK.dashedWidth]).toEqual([3, 2]);
    expect([GUIDE_LOOK.color, GUIDE_LOOK.width]).toEqual([0xb26cff, 2]);
  });
});

describe('UT-714 値の札は高さのドラッグで底面・上面を 0.001 m の桁、回転で −180〜180 に畳んだ角度を 0.1° の桁で返し、ほかのハンドルとドラッグなしは無し', () => {
  const rect = A.shape as Extract<Volume['shape'], { type: 'rect' }>;
  const top: Handle = { kind: 'height', which: 'top' };
  const bottom: Handle = { kind: 'height', which: 'bottom' };
  const rotate: Handle = { kind: 'rotate' };

  it('UT-714 1. 高さ', () => {
    for (const handle of [top, bottom]) {
      expect(dragValueLabel({ handle, current: { ...A, zBottom: 1.2, zTop: 3.456 } })).toEqual({ key: 'edit.dragHeight', params: { bottom: '1.200', top: '3.456' } });
      expect(dragValueLabel({ handle, current: { ...A, zBottom: -0.05, zTop: 3.456 } })?.params['bottom']).toBe('-0.050');
    }
  });

  it('UT-714 2. 回転', () => {
    const degs = [12, 12.06, 180, -180, 181, -181, 540, -540].map((rotationDeg) => dragValueLabel({ handle: rotate, current: { ...A, shape: { ...rect, rotationDeg } } })?.params['deg']);
    expect(degs).toEqual(['12.0', '12.1', '180.0', '-180.0', '-179.0', '179.0', '180.0', '-180.0']);
  });

  it('UT-714 3. ほかのハンドル・ドラッグなし', () => {
    const handles: Handle[] = [{ kind: 'corner', index: 0 }, { kind: 'edge', index: 0 }, { kind: 'vertex', index: 0 }, { kind: 'midpoint', index: 0 }, { kind: 'body' }, top, rotate];
    const labeled = new Set(handles.filter((handle) => dragValueLabel({ handle, current: A }) !== null).map((h) => h.kind));
    expect(labeled).toEqual(new Set(['height', 'rotate']));
    expect(dragValueLabel(null)).toBeNull();
    expect(dragValueLabel({ handle: top, current: M })).toBeNull();
  });

  it('UT-714 4. 辞書の文言へ差し込む', () => {
    const dict = JSON.parse(readFileSync(join(process.cwd(), 'packages/bundle-editor-app/src/renderer/i18n/ja.json'), 'utf8')) as { edit: Record<string, string> };
    const h = dragValueLabel({ handle: top, current: { ...A, zBottom: 1.2, zTop: 3.456 } })!;
    const r = dragValueLabel({ handle: rotate, current: { ...A, shape: { ...rect, rotationDeg: 12 } } })!;
    const text = (key: string): string => dict.edit[key.replace('edit.', '')] as string;
    expect(t(h.key, h.params)).toBe('底面 1.200 m / 上面 3.456 m');
    expect(t(r.key, r.params)).toBe('回転 12.0°');
    const names = (t: string): Set<string> => new Set([...t.matchAll(/\{(\w+)\}/g)].map((m) => m[1] as string));
    expect(new Set(Object.keys(h.params))).toEqual(names(text(h.key)));
    expect(new Set(Object.keys(r.params))).toEqual(names(text(r.key)));
  });
});

describe('UT-W222 ビューの編集の色は edit-look.ts からだけ引き、edit-layer.ts・edit-icons.ts は色の値を直に書かない', () => {
  const read = (p: string): string => readFileSync(join(process.cwd(), 'packages/bundle-editor-app/src/renderer', p), 'utf8');
  const colors = (src: string): string[] => [...src.matchAll(/0x[0-9a-fA-F]{6}\b|['"`][^'"`\n]*#[0-9a-fA-F]{6}\b/g)].map((m) => m[0]);

  it('UT-W222 1・2', () => {
    expect(colors(read('view/edit-layer.ts'))).toEqual([]);
    expect(colors(read('view/edit-icons.ts'))).toEqual([]);
    const look = read('edit/edit-look.ts').toLowerCase();
    for (const c of ['ff9a2e', '29b6f6', 'b26cff']) expect(look.includes(`0x${c}`) || look.includes(`#${c}`)).toBe(true);
  });
});

describe('UT-W307 枠の見た目は edit-look.ts が持ち、黄の 3 px の線と、線より太く暗い縁取り(test-unit/app-pano-equirect.yml)', () => {
  const rgb = (c: number): [number, number, number] => [(c >> 16) & 0xff, (c >> 8) & 0xff, c & 0xff];
  const luma = (c: number): number => {
    const [r, g, b] = rgb(c);
    return 0.2126 * r + 0.7152 * g + 0.0722 * b;
  };
  it('UT-W307 1・2', () => {
    const [r, g, b] = rgb(FRAME_LOOK.color);
    expect(FRAME_LOOK.width).toBe(3);
    expect(r).toBeGreaterThan(b);
    expect(g).toBeGreaterThan(b);
    expect(FRAME_LOOK.outlineWidth).toBeGreaterThan(3);
    expect(luma(FRAME_LOOK.outlineColor)).toBeLessThan(luma(FRAME_LOOK.color));
  });
});

describe('UT-940 ボリュームの見た目の表と点群の裏の判定の値は edit-look.ts が持ち、機能設計 §2.19 と詳細設計 §4.43 の値と完全一致(test-unit/app-volume-occlusion.yml)', () => {
  it('UT-940 1・2', () => {
    expect(VOLUME_LOOK).toEqual({ selectedWidth: 3, otherWidth: 2, boldOpacity: 1, otherOpacity: 0.7, faceOpacity: 0.3, dashPx: 6, gapPx: 4 });
    expect(CLOUD_HIDE).toEqual({ spreadPx: 3, maxSpreadPx: 8, marginRel: 0.015, marginMinM: 0.02 });
  });
});

// ---- 垂直のボリューム(詳細設計 §4.57。単体試験仕様 test-unit/app-vertical-volume.yml の UT-1191) ----

describe('UT-1191 値の札は垂直の厚みで手前・奥(奥は −zBottom)を、垂直の回転で面の向きを出し、水平は今のまま', () => {
  it('UT-1191 1〜3', () => {
    const rotate: Handle = { kind: 'rotate' };
    const top: Handle = { kind: 'height', which: 'top' };
    const bottom: Handle = { kind: 'height', which: 'bottom' };
    expect(dragValueLabel({ handle: top, current: V1 })).toEqual({ key: 'edit.dragThickness', params: { front: '0.125', back: '0.250' } });
    expect(dragValueLabel({ handle: rotate, current: withPlane(V1, { headingDeg: 100 }) })).toEqual({ key: 'edit.dragRotation', params: { deg: '100.0' } });
    const flat = horizontal('H', { type: 'rect', center: [0, 0], width: 1, depth: 1, rotationDeg: 30 }, 0, 1);
    expect(dragValueLabel({ handle: rotate, current: flat })).toEqual({ key: 'edit.dragRotation', params: { deg: '30.0' } });
    expect(dragValueLabel({ handle: bottom, current: flat })).toEqual({ key: 'edit.dragHeight', params: { bottom: '0.000', top: '1.000' } });
  });
});
