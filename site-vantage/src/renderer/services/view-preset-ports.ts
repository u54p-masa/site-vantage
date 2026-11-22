// ビュープリセットのビューの口(詳細設計 §70.6)。他の機能のサービスから ViewPresetViewPort を組む。各サービスは必要な口だけを Pick で受ける(試験で偽にする)。
// 再現の順は 表示の種類(パノラマ / 点群)→ 投影とカメラの種類 → 視点 → クロップ(移植元 mmview2 の 表示の種類 → クロップ → 投影 → カメラ を、SiteVantage の視点の置き方に合わせて並べ替えた)。
import type { CloudProjection } from '../../shared/cloud-display.ts';
import type { CropBox } from '../../shared/crop.ts';
import type { CameraKind } from '../../shared/dollhouse.ts';
import type { Vec3 } from '../../shared/node-box.ts';
import type { ViewPresetState } from '../../shared/view-preset-api.ts';
import type { CloudCamera } from '../view/cloud-camera.ts';
import type { PanoLook } from '../view/pano-look.ts';
import { savedViewMpp } from './project-ports.ts';
import type { LookPort } from './site.service.ts';
import type { RestoreOutcome, ViewPresetViewPort } from './view-preset.service.ts';

/** キャプチャの一辺(px)と JPEG の品質(詳細設計 §70.6.2)。 */
export const PRESET_THUMB_PX = 256;
export const PRESET_THUMB_QUALITY = 0.85;

export interface ViewPresetPortDeps {
  readonly site: { readonly lookPort: LookPort | null };
  readonly pano: {
    kind(): string;
    current(): { readonly imageId: number; readonly position: Vec3 } | null;
    currentLook(): PanoLook | null;
    has(imageId: number): boolean;
    open(imageId: number, opts: { readonly look: PanoLook }): Promise<boolean>;
    back(): void;
  };
  readonly settings: {
    settings(): { readonly projection: CloudProjection };
    patch(patch: { readonly projection: CloudProjection }): Promise<boolean>;
  };
  readonly dollhouse: { camera(): { readonly value: CameraKind }; setCamera(kind: CameraKind): void };
  readonly crop: { box(): CropBox | null; restore(box: CropBox): boolean; disable(): void };
  /** 3D 表示の描画面(無ければ null)。 */
  canvas(): HTMLCanvasElement | null;
  /** 写すための 2D の描画面を作る(試験で偽にする)。 */
  createCanvas(width: number, height: number): HTMLCanvasElement | null;
  /** 投影とカメラの種類の切り替えが当たるのを待つ(既定は 2 フレーム)。 */
  settle(): Promise<void>;
}

/** 描画面の中央を短辺の正方形で切り抜き、一辺 PRESET_THUMB_PX の JPEG の data URL にする。描画面が無い・空・失敗なら null。 */
export function captureSquare(source: HTMLCanvasElement | null, create: (w: number, h: number) => HTMLCanvasElement | null): string | null {
  if (source === null || !(source.width > 0) || !(source.height > 0)) return null;
  try {
    const out = create(PRESET_THUMB_PX, PRESET_THUMB_PX);
    const ctx = out?.getContext('2d') ?? null;
    if (out === null || ctx === null) return null;
    const side = Math.min(source.width, source.height);
    const sx = (source.width - side) / 2;
    const sy = (source.height - side) / 2;
    ctx.drawImage(source, sx, sy, side, side, 0, 0, PRESET_THUMB_PX, PRESET_THUMB_PX);
    const url = out.toDataURL('image/jpeg', PRESET_THUMB_QUALITY);
    return url.startsWith('data:image/jpeg;base64,') ? url : null;
  } catch {
    return null;
  }
}

export function viewPresetPort(d: ViewPresetPortDeps): ViewPresetViewPort {
  return {
    read: (): ViewPresetState | null => {
      if (d.pano.kind() === 'pano') {
        const pano = d.pano.current();
        const look = d.pano.currentLook();
        if (pano === null || look === null) return null;
        return { display: 'pano', pano: { imageId: pano.imageId, position: [pano.position[0], pano.position[1], pano.position[2]], yaw: look.yaw, pitch: look.pitch, fov: look.fov } };
      }
      const cam = d.site.lookPort?.navigator.camera ?? null;
      if (cam === null) return null;
      const projection = d.settings.settings().projection;
      return {
        display: 'cloud',
        view: {
          position: [cam.position[0], cam.position[1], cam.position[2]],
          yaw: cam.yaw,
          pitch: cam.pitch,
          fov: cam.fov,
          ...(projection === 'ortho' && cam.orthoMpp !== undefined && cam.orthoMpp > 0 ? { orthoMpp: cam.orthoMpp } : {}),
          projection,
          nav: d.dollhouse.camera().value,
        },
        crop: d.crop.box(),
      };
    },
    capture: () => captureSquare(d.canvas(), d.createCanvas),
    apply: async (state, alive): Promise<RestoreOutcome> => {
      if (state.display === 'pano') {
        const p = state.pano;
        if (!d.pano.has(p.imageId)) return 'panoMissing';
        const ok = await d.pano.open(p.imageId, { look: { yaw: p.yaw, pitch: p.pitch, fov: p.fov } });
        if (!alive()) return 'stale';
        return ok ? 'ok' : 'failed';
      }
      const view = state.view;
      if (d.pano.kind() === 'pano') d.pano.back();
      if (d.settings.settings().projection !== view.projection) await d.settings.patch({ projection: view.projection });
      d.dollhouse.setCamera(view.nav);
      await d.settle();
      if (!alive()) return 'stale';
      const look = d.site.lookPort;
      if (look === null) return 'failed';
      const orthoMpp = savedViewMpp(view, look.viewSize?.().height ?? null);
      const cam: CloudCamera = { position: [view.position[0], view.position[1], view.position[2]], yaw: view.yaw, pitch: view.pitch, fov: view.fov, ...(orthoMpp === null ? {} : { orthoMpp }) };
      // setLook はビューの固定を解く(詳細設計 §60.4)。
      look.setLook(cam);
      if (state.crop === null) d.crop.disable();
      else if (state.crop !== undefined && !d.crop.restore(state.crop)) return 'failed';
      return 'ok';
    },
  };
}
