// パノラマの見回し(詳細設計 §4.23・機能設計 §2.9)。向きと画角の制限は DOM なしで呼べる形にし、DOM の配線は attach が持つ。
// 水平の向き yaw は +x から反時計回り(度)、上下 pitch は ±85°、縦の画角は 30°〜100°(既定 75°)。

export const PITCH_LIMIT_DEG = 85;
export const FOV_MIN_DEG = 30;
export const FOV_MAX_DEG = 100;
export const FOV_DEFAULT_DEG = 75;

export class LookState {
  yaw = 0;
  pitch = 0;
  fov = FOV_DEFAULT_DEG;

  setPitch(deg: number): number {
    this.pitch = Math.max(-PITCH_LIMIT_DEG, Math.min(PITCH_LIMIT_DEG, deg));
    return this.pitch;
  }

  setFov(deg: number): number {
    this.fov = Math.max(FOV_MIN_DEG, Math.min(FOV_MAX_DEG, deg));
    return this.fov;
  }

  setYaw(deg: number): number {
    this.yaw = ((deg % 360) + 360) % 360;
    return this.yaw;
  }

  /** ドラッグ(画像をつかんで動かす向き)。dx・dy は画素、height は画面の高さ。 */
  drag(dx: number, dy: number, height: number): void {
    const degPerPixel = this.fov / Math.max(1, height);
    this.setYaw(this.yaw + dx * degPerPixel);
    this.setPitch(this.pitch + dy * degPerPixel);
  }

  /** ホイール(deltaY が正で引く)。 */
  wheel(deltaY: number): void {
    this.setFov(this.fov + deltaY * 0.05);
  }

  /** 見ている向き(サイト座標の単位ベクトル。z が上)。 */
  direction(): [number, number, number] {
    const y = (this.yaw * Math.PI) / 180;
    const p = (this.pitch * Math.PI) / 180;
    return [Math.cos(p) * Math.cos(y), Math.cos(p) * Math.sin(y), Math.sin(p)];
  }
}

/** 要素にドラッグとホイールを配線する。変わったら onChange。解除の関数を返す。 */
export function attachLookControls(element: HTMLElement, state: LookState, isActive: () => boolean, onChange: () => void): () => void {
  let dragging: { x: number; y: number } | null = null;
  const down = (e: PointerEvent): void => {
    if (!isActive() || e.button !== 0) return;
    dragging = { x: e.clientX, y: e.clientY };
  };
  const move = (e: PointerEvent): void => {
    if (dragging === null || !isActive()) return;
    state.drag(e.clientX - dragging.x, e.clientY - dragging.y, element.clientHeight);
    dragging = { x: e.clientX, y: e.clientY };
    onChange();
  };
  const up = (): void => {
    dragging = null;
  };
  const wheel = (e: WheelEvent): void => {
    if (!isActive()) return;
    e.preventDefault();
    state.wheel(e.deltaY);
    onChange();
  };
  element.addEventListener('pointerdown', down);
  window.addEventListener('pointermove', move);
  window.addEventListener('pointerup', up);
  window.addEventListener('pointercancel', up);
  element.addEventListener('wheel', wheel, { passive: false });
  return () => {
    element.removeEventListener('pointerdown', down);
    window.removeEventListener('pointermove', move);
    window.removeEventListener('pointerup', up);
    window.removeEventListener('pointercancel', up);
    element.removeEventListener('wheel', wheel);
  };
}
