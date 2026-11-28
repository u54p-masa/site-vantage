// ビュープリセットのビューの口(詳細設計 §70.6)。偽のサービスで試す。
import { describe, expect, it, vi } from 'vitest';
import type { ViewPresetState } from '../../../src/shared/view-preset-api.ts';
import { PRESET_THUMB_PX, captureSquare, type ViewPresetPortDeps, viewPresetPort } from '../../../src/renderer/services/view-preset-ports.ts';

const box = { center: [1, 2, 3], size: [4, 5, 6], yaw: 0 } as const;

function make() {
  const calls: string[] = [];
  const state = { pano: 'cloud', projection: 'perspective' as 'perspective' | 'ortho', nav: 'firstPerson' as 'firstPerson' | 'orbit', box: box as typeof box | null, has: true, open: true, restore: true, current: { imageId: 5, position: [7, 8, 9] as const } as { imageId: number; position: readonly [number, number, number] } | null, look: { yaw: 10, pitch: 5, fov: 70 } as { yaw: number; pitch: number; fov: number } | null };
  const look = { navigator: { camera: { position: [1, 2, 3] as const, yaw: 30, pitch: -10, fov: 60, orthoMpp: 0.05 } as { position: readonly [number, number, number]; yaw: number; pitch: number; fov: number; orthoMpp?: number } | null }, viewSize: () => ({ width: 800, height: 400 }), setLook: vi.fn((cam: unknown) => void calls.push(`setLook:${JSON.stringify(cam)}`)) };
  const d: ViewPresetPortDeps = {
    site: { lookPort: look as never },
    pano: {
      kind: () => state.pano,
      current: () => state.current,
      currentLook: () => state.look,
      has: () => state.has,
      open: async (id, opts) => {
        calls.push(`pano.open:${id}:${JSON.stringify(opts.look)}`);
        return state.open;
      },
      back: () => void calls.push('pano.back'),
    },
    settings: {
      settings: () => ({ projection: state.projection }),
      patch: async (p) => {
        calls.push(`patch:${JSON.stringify(p)}`);
        state.projection = p.projection;
        return true;
      },
    },
    dollhouse: { camera: () => ({ value: state.nav }), setCamera: (k) => void calls.push(`setCamera:${k}`) },
    crop: {
      box: () => state.box,
      restore: (b) => {
        calls.push(`crop.restore:${JSON.stringify(b)}`);
        return state.restore;
      },
      disable: () => void calls.push('crop.disable'),
    },
    canvas: () => null,
    createCanvas: () => null,
    settle: async () => void calls.push('settle'),
  };
  return { d, calls, state, look };
}

describe('view-preset-ports', () => {
  it('UT-8776 read は点群の表示で視点・投影・カメラの種類・クロップの箱(無ければ null)を、パノラマの表示で画像と向きを返し、読めなければ null', () => {
    const { d, state, look } = make();
    const p = viewPresetPort(d);
    expect(p.read()).toEqual({ display: 'cloud', view: { position: [1, 2, 3], yaw: 30, pitch: -10, fov: 60, projection: 'perspective', nav: 'firstPerson' }, crop: box });
    state.projection = 'ortho';
    state.nav = 'orbit';
    state.box = null;
    expect(p.read()).toEqual({ display: 'cloud', view: { position: [1, 2, 3], yaw: 30, pitch: -10, fov: 60, orthoMpp: 0.05, projection: 'ortho', nav: 'orbit' }, crop: null });
    state.pano = 'pano';
    expect(p.read()).toEqual({ display: 'pano', pano: { imageId: 5, position: [7, 8, 9], yaw: 10, pitch: 5, fov: 70 } });
    state.look = null;
    expect(p.read()).toBeNull();
    state.pano = 'cloud';
    look.navigator.camera = null;
    expect(p.read()).toBeNull();
  });

  it('UT-8777 apply は点群をパノラマから戻して投影・カメラの種類・視点・クロップの順に当て(箱は入れ、null は切り、項目なしは触らない)、パノラマは画像があれば向きで開き、無ければ panoMissing', async () => {
    const { d, calls, state } = make();
    const p = viewPresetPort(d);
    state.pano = 'pano';
    const cloud: ViewPresetState = { display: 'cloud', view: { position: [4, 5, 6], yaw: 1, pitch: 2, fov: 50, projection: 'ortho', nav: 'orbit', orthoMpp: 0.2 }, crop: box };
    expect(await p.apply(cloud, () => true)).toBe('ok');
    expect(calls).toEqual(['pano.back', `patch:${JSON.stringify({ projection: 'ortho' })}`, 'setCamera:orbit', 'settle', `setLook:${JSON.stringify({ position: [4, 5, 6], yaw: 1, pitch: 2, fov: 50, orthoMpp: 0.2 })}`, `crop.restore:${JSON.stringify(box)}`]);
    state.pano = 'cloud';
    calls.length = 0;
    expect(await p.apply({ ...cloud, crop: null }, () => true)).toBe('ok');
    expect(calls).toEqual(['setCamera:orbit', 'settle', `setLook:${JSON.stringify({ position: [4, 5, 6], yaw: 1, pitch: 2, fov: 50, orthoMpp: 0.2 })}`, 'crop.disable']);
    calls.length = 0;
    expect(await p.apply({ display: 'cloud', view: cloud.view }, () => true)).toBe('ok');
    expect(calls.some((c) => c.startsWith('crop'))).toBe(false);
    state.restore = false;
    expect(await p.apply(cloud, () => true)).toBe('failed');
    calls.length = 0;
    expect(await p.apply(cloud, () => false)).toBe('stale');
    expect(calls).toEqual(['setCamera:orbit', 'settle']);
    const pano: ViewPresetState = { display: 'pano', pano: { imageId: 3, position: [0, 0, 0], yaw: 11, pitch: 12, fov: 66 } };
    calls.length = 0;
    expect(await p.apply(pano, () => true)).toBe('ok');
    expect(calls).toEqual([`pano.open:3:${JSON.stringify({ yaw: 11, pitch: 12, fov: 66 })}`]);
    state.open = false;
    expect(await p.apply(pano, () => true)).toBe('failed');
    expect(await p.apply(pano, () => false)).toBe('stale');
    state.has = false;
    calls.length = 0;
    expect(await p.apply(pano, () => true)).toBe('panoMissing');
    expect(calls).toEqual([]);
  });

  it('UT-8778 captureSquare は描画面の中央を短辺の正方形で切り抜いて 256 px の JPEG にし、描画面が無い・空・失敗なら null', () => {
    const draw = vi.fn();
    const out = { getContext: () => ({ drawImage: draw }), toDataURL: vi.fn(() => 'data:image/jpeg;base64,QUJD') };
    const create = vi.fn(() => out as unknown as HTMLCanvasElement);
    const src = { width: 800, height: 400 } as HTMLCanvasElement;
    expect(captureSquare(src, create)).toBe('data:image/jpeg;base64,QUJD');
    expect(create).toHaveBeenCalledWith(PRESET_THUMB_PX, PRESET_THUMB_PX);
    expect(draw).toHaveBeenCalledWith(src, 200, 0, 400, 400, 0, 0, 256, 256);
    expect(out.toDataURL).toHaveBeenCalledWith('image/jpeg', 0.85);
    expect(captureSquare(null, create)).toBeNull();
    expect(captureSquare({ width: 0, height: 10 } as HTMLCanvasElement, create)).toBeNull();
    expect(captureSquare(src, () => null)).toBeNull();
    out.toDataURL.mockReturnValueOnce('data:,');
    expect(captureSquare(src, create)).toBeNull();
    out.toDataURL.mockImplementationOnce(() => {
      throw new Error('tainted');
    });
    expect(captureSquare(src, create)).toBeNull();
  });
});
