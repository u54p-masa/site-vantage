// 点群表示の入力の割り当て(詳細設計 §1.5・§12.4.2)。一人称は 左 = 見回し、オービットは 左 = 回す。どちらも右・Shift + 左 = 平行移動。中ボタンと Ctrl は割り当てない。
// ドラッグの始めの閾値と、キーを受けるかの判定(オービットの間は移動のキーを受けない)。

export type DragKind = 'look' | 'pan' | 'orbit';

/** カメラの操作の種類(一人称・ドールハウスのオービット)。 */
export type ViewKind = 'firstPerson' | 'orbit';

export interface DragModifiers {
  readonly shift?: boolean;
  readonly ctrl?: boolean;
}

/** 視点の操作の種類(割り当てが無ければ null)。 */
export function dragKind(button: number, mods: DragModifiers, kind: ViewKind = 'firstPerson'): DragKind | null {
  if (mods.ctrl === true) return null;
  if (button === 2) return 'pan';
  if (button !== 0) return null;
  if (mods.shift === true) return 'pan';
  return kind === 'orbit' ? 'orbit' : 'look';
}

/** 右のドラッグの始めの閾値(px)。 */
export const RIGHT_BUTTON_START_PX = 3;

/** ドラッグの始めの閾値: 右は 3 px、左は 0。 */
export function dragStartPx(button: number): number {
  return button === 2 ? RIGHT_BUTTON_START_PX : 0;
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
  /** 点群を表示していて、ダイアログが開いていないか。 */
  readonly active: boolean;
  readonly alt: boolean;
  readonly ctrl: boolean;
  readonly focus: FocusKind;
  /** カメラの操作の種類(省くと一人称)。 */
  readonly view?: ViewKind;
}

/** 移動のキーを受けるか: 一人称で点群を表示中・Alt と Ctrl なし・入力欄と選択欄とスライダにフォーカスなし。 */
export function keyAccepted(c: KeyContext): boolean {
  return c.active && c.view !== 'orbit' && !c.alt && !c.ctrl && c.focus !== 'text' && c.focus !== 'select' && c.focus !== 'slider';
}
