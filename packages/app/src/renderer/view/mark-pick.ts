// ロケーションマーカーの見えている画素の当たり(詳細設計 §21.4.17、機能設計 §20.5.10・§20.5.12)。遮蔽 ON の間、カーソルの 1 画素だけを
// 1 × 1 の描画先へ、描画と同じ深度(パノラマの表示は奥行きの球、点群の表示は合成の描画先の寄せた深度)で深度の比較付きで描き、
// 円盤ごとの ID の色を読み戻す。隠れた画素の円盤は当たらない(見た目と当たりが一致する)。ID の色の式は純関数(encodeMarkId・decodeMarkId)。
import { Color, type Camera, Mesh, MeshBasicMaterial, type Material, type Object3D, type OrthographicCamera, type PerspectiveCamera, type Scene, WebGLRenderTarget, type WebGLRenderer } from 'three';

/** 当たりの ID(0 以上の整数)を色の [R, G, B](0〜255)にする。0 は「何も無い」(消した色)と分けるため ID + 1 を 24 bit で持つ。 */
export function encodeMarkId(id: number): [number, number, number] {
  const v = id + 1;
  return [v & 0xff, (v >> 8) & 0xff, (v >> 16) & 0xff];
}

/** 読み戻した RGBA から ID(不透明でない・0 なら null)。 */
export function decodeMarkId(rgba: ArrayLike<number>): number | null {
  if (rgba[3] !== 255) return null;
  const v = rgba[0]! + 256 * rgba[1]! + 65536 * rgba[2]!;
  return v === 0 ? null : v - 1;
}

/** 当たりに描く円盤と、その ID。 */
export interface MarkPickItem {
  readonly mesh: Mesh;
  readonly id: number;
}

/** MarkIdPass が使う renderer の口。 */
export type MarkPickRenderer = Pick<WebGLRenderer, 'render' | 'setRenderTarget' | 'getRenderTarget' | 'autoClear' | 'clear' | 'readRenderTargetPixels' | 'getClearColor' | 'getClearAlpha' | 'setClearColor'>;

export class MarkIdPass {
  readonly #target = new WebGLRenderTarget(1, 1, { depthBuffer: true });
  readonly #pixel = new Uint8Array(4);
  readonly #clear = new Color();

  /**
   * CSS の px の位置 (x, y)(画面 width × height)の画素で見えている円盤の ID。scene の中で items と keep が真のもの(奥行きの球)だけを描き、
   * depth は先に深度だけを書く関数(点群の表示の合成の深度。パノラマの表示は奥行きの球が scene にあるので省く)。
   */
  pick(
    renderer: MarkPickRenderer,
    scene: Scene,
    camera: PerspectiveCamera | OrthographicCamera,
    width: number,
    height: number,
    x: number,
    y: number,
    items: readonly MarkPickItem[],
    keep: (o: Object3D) => boolean,
    depth?: (renderer: MarkPickRenderer, target: WebGLRenderTarget) => void,
  ): number | null {
    if (items.length === 0) return null;
    const ids = new Map<Object3D, MeshBasicMaterial>();
    for (const it of items) {
      const [r, g, b] = encodeMarkId(it.id);
      ids.set(it.mesh, new MeshBasicMaterial({ color: new Color(r / 255, g / 255, b / 255), depthTest: true, depthWrite: true, transparent: false }));
    }
    const saved: { o: Object3D; visible: boolean; material?: Material | Material[] }[] = [];
    scene.traverse((o) => {
      if (o === scene) return;
      const id = ids.get(o);
      if (id !== undefined) {
        const m = o as Mesh;
        saved.push({ o, visible: o.visible, material: m.material });
        m.material = id;
        o.visible = true;
      } else if (!(o.type === 'Group' || keep(o))) {
        saved.push({ o, visible: o.visible });
        o.visible = false;
      }
    });
    const before = renderer.getRenderTarget();
    const autoClear = renderer.autoClear;
    renderer.getClearColor(this.#clear);
    const alpha = renderer.getClearAlpha();
    const background = scene.background;
    // three の PerspectiveCamera.setViewOffset は aspect を fullWidth / fullHeight に書き換えるので、元へ戻す。
    const aspect = (camera as PerspectiveCamera).aspect;
    let out: number | null = null;
    try {
      renderer.setRenderTarget(this.#target);
      renderer.setClearColor(0x000000, 0);
      renderer.clear(true, true, true);
      renderer.autoClear = false;
      depth?.(renderer, this.#target);
      renderer.setRenderTarget(this.#target);
      camera.setViewOffset(Math.max(1, width), Math.max(1, height), x, y, 1, 1);
      camera.updateProjectionMatrix();
      scene.background = null;
      renderer.render(scene, camera as Camera as PerspectiveCamera);
      renderer.readRenderTargetPixels(this.#target, 0, 0, 1, 1, this.#pixel);
      out = decodeMarkId(this.#pixel);
    } finally {
      camera.clearViewOffset();
      if (aspect !== undefined) (camera as PerspectiveCamera).aspect = aspect;
      camera.updateProjectionMatrix();
      scene.background = background;
      renderer.autoClear = autoClear;
      renderer.setClearColor(this.#clear, alpha);
      renderer.setRenderTarget(before);
      for (const s of saved) {
        s.o.visible = s.visible;
        if (s.material !== undefined) {
          const m = s.o as Mesh;
          (m.material as Material).dispose();
          m.material = s.material;
        }
      }
    }
    return out;
  }

  dispose(): void {
    this.#target.dispose();
  }
}
