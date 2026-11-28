// 点群表示の入力の割り当て(詳細設計 §4.32.2、機能設計 §2.10.1・§2.10.4)。ボタンと修飾キー → 操作の種類、ドラッグの始めの閾値、キーを受けるか。
import { CLICK_PX } from '../edit/placement.ts';
import type { CloudControl } from './cloud-camera.ts';

export type DragKind = 'look' | 'pan' | 'targetOrbit' | 'pointOrbit';

export interface DragModifiers {
  readonly shift?: boolean;
  /** Ctrl(macOS は Cmd も)。 */
  readonly ctrl?: boolean;
  readonly alt?: boolean;
}

/** 視点の操作の種類。左 → 一人称は見回し・オービットは注視点のオービット、Shift + 左と右 → 平行移動、Ctrl + 左と中 → 押した点のオービット。Ctrl が Shift に勝ち、Alt は見ない。 */
export function dragKind(button: number, mods: DragModifiers, control: CloudControl): DragKind {
  if (button === 2) return 'pan';
  if (button === 1) return 'pointOrbit';
  if (mods.ctrl === true) return 'pointOrbit';
  if (mods.shift === true) return 'pan';
  return control === 'orbit' ? 'targetOrbit' : 'look';
}

/** 右・中のドラッグの始めの閾値(px)。 */
export const SIDE_BUTTON_START_PX = 3;

/** ドラッグの始めの閾値: 右・中は 3 px、多角形の道具の行き先の左は CLICK_PX、ほかは 0。 */
export function dragStartPx(button: number, route: string | null): number {
  if (button === 1 || button === 2) return SIDE_BUTTON_START_PX;
  return route === 'polygon' ? CLICK_PX : 0;
}

/** フォーカスのある要素の種類(キーを受けるかの判定に使う)。 */
export type FocusKind = 'none' | 'text' | 'select' | 'slider' | 'other';

export function focusKind(element: { readonly tagName: string; readonly type?: string; readonly isContentEditable?: boolean } | null): FocusKind {
  if (element === null) return 'none';
  const tag = element.tagName.toUpperCase();
  if (tag === 'SELECT') return 'select';
  if (tag === 'INPUT') return (element.type ?? '').toLowerCase() === 'range' ? 'slider' : 'text';
  if (tag === 'TEXTAREA' || element.isContentEditable === true) return 'text';
  return tag === 'BODY' || tag === 'HTML' ? 'none' : 'other';
}

export interface KeyContext {
  readonly cloud: boolean;
  readonly control: CloudControl;
  readonly orbitRow: boolean;
  readonly alt: boolean;
  readonly ctrl: boolean;
  readonly focus: FocusKind;
  readonly bundle: boolean;
}

/** 移動のキーと矢印キーを受けるか: 点群表示・一人称・回り込みの行なし・Alt と Ctrl なし・入力欄と選択欄とスライダにフォーカスなし・bundle を開いている。 */
export function keyAccepted(c: KeyContext): boolean {
  return c.cloud && c.control === 'firstPerson' && !c.orbitRow && !c.alt && !c.ctrl && c.focus !== 'text' && c.focus !== 'select' && c.focus !== 'slider' && c.bundle;
}

export const ARROW_KEYS = ['ArrowUp', 'ArrowLeft', 'ArrowDown', 'ArrowRight'] as const;
export type ArrowKey = (typeof ARROW_KEYS)[number];

export function isArrowKey(code: string): code is ArrowKey {
  return (ARROW_KEYS as readonly string[]).includes(code);
}
