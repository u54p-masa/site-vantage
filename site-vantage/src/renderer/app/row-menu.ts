// 行の「⋮」メニューの置き場(機能設計 §35.3、詳細設計 §35.5)。
// メニューは節のスクロール枠(overflow)に切られないよう position: fixed で置くので、起点を画面の座標で持つ。
// インスタンスの行が 1 つだけのとき、行の下に絶対配置したメニューが節の枠の外へ出て見えなかった(2026-11-05)。

/** メニューの起点(画面の座標)。メニューはこの点を右上にして置く(translateX(-100%))。 */
export interface RowMenuAnchor {
  readonly x: number;
  readonly y: number;
}

/** 要素(「⋮」のボタン)の右下を起点にする。要素が無ければ (0, 0)。 */
export function rowMenuAnchor(target: EventTarget | Element | null): RowMenuAnchor {
  if (!(target instanceof Element)) return { x: 0, y: 0 };
  const r = target.getBoundingClientRect();
  return { x: r.right, y: r.bottom };
}
