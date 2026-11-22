// プロジェクトエクスプローラーの行の操作のボタンと「⋮」のメニューの並び(詳細設計 §63.5.3、機能設計 §63.3.2・§63.3.4)。
// 純関数と型だけを置く(DOM・Angular・各機能のサービスを知らない)。状態は ProjectRowPort(project-ports.ts)が各機能から読んで渡し、
// 部品はここが返す並びをそのまま描く。移植元は mmview2 の project-explorer-row-ops.ts(⋯ の並びの純関数)と、パネルのテンプレートの種類ごとの操作。

/** 行の操作の状態(種類ごと。実体が一覧に無ければ ProjectRowPort は null を返す)。 */
export type ProjectRowState =
  | {
      readonly kind: 'model3d';
      readonly visible: boolean;
      readonly locked: boolean;
      /** 書ける配置(保存先に書けて、知っている版の記録)。 */
      readonly writable: boolean;
      /** 読み込み中か競合のあいだ(表示・ロック・属性編集を押せない)。 */
      readonly blocked: boolean;
      /** 書き込みの操作が途中でない(属性編集を押せる)。 */
      readonly canWrite: boolean;
    }
  | {
      readonly kind: 'hideVolume';
      readonly enabled: boolean;
      readonly outlined: boolean;
      /** この立体を直しているセッションのあいだ。 */
      readonly editing: boolean;
      /** 編集のセッションを始められる(HideVolumeService.canStart)。 */
      readonly canStart: boolean;
    }
  | { readonly kind: 'viewPreset'; readonly saving: boolean }
  | { readonly kind: 'measure'; readonly visible: boolean }
  /** POI のピンを出しているか(利用者が隠していない。詳細設計 §63.5.4)。 */
  | { readonly kind: 'poi'; readonly shown: boolean };

/** 行のボタンの ID(テスト ID は project-op-<ID>)。 */
export type ProjectOpId = 'visible' | 'lock' | 'jump' | 'hide' | 'outline' | 'restore' | 'edit' | 'pin';

/** 行のボタンの絵の名前(project-icons.ts の PROJECT_ICONS の鍵)。 */
export type ProjectIconName =
  | 'eye'
  | 'eyeOff'
  | 'lock'
  | 'unlock'
  | 'jump'
  | 'hideOn'
  | 'hideOff'
  | 'restore'
  | 'edit'
  | 'open'
  | 'addFolder'
  | 'addItems'
  | 'addView'
  | 'setIntake'
  | 'up'
  | 'down'
  | 'unlink'
  | 'remove';

/** 行のボタン 1 つ。 */
export interface ProjectRowOp {
  readonly id: ProjectOpId;
  readonly icon: ProjectIconName;
  /** ツールチップと読み上げ名の辞書キー。 */
  readonly labelKey: string;
  /** トグルの aria-pressed(トグルでなければ null)。 */
  readonly pressed: boolean | null;
  /** アクセント色で描く(トグルの入・アンロック中)。 */
  readonly on: boolean;
  readonly enabled: boolean;
}

const op = (id: ProjectOpId, icon: ProjectIconName, labelKey: string, o: { pressed?: boolean; on?: boolean; enabled?: boolean } = {}): ProjectRowOp => ({
  id,
  icon,
  labelKey,
  pressed: o.pressed ?? null,
  on: o.on ?? o.pressed ?? false,
  enabled: o.enabled ?? true,
});

/** 行のボタンの並び(機能設計 §63.3.4 の表の左から)。状態が null(参照切れ・実体が無い・操作を持たない種類)なら空。 */
export function projectRowOps(s: ProjectRowState | null): readonly ProjectRowOp[] {
  if (s === null) return [];
  switch (s.kind) {
    case 'model3d': {
      const ops: ProjectRowOp[] = [op('visible', s.visible ? 'eye' : 'eyeOff', s.visible ? 'model3d.row.hide' : 'model3d.row.show', { pressed: s.visible, enabled: !s.blocked })];
      // ロックは表示中で書ける配置にだけ出す(3D モデルの一覧の行と同じ。アンロック中はアクセント色)。
      if (s.visible && s.writable) ops.push(op('lock', s.locked ? 'lock' : 'unlock', s.locked ? 'model3d.row.unlock' : 'model3d.row.lock', { on: !s.locked, enabled: !s.blocked }));
      ops.push(op('jump', 'jump', 'project.op.jump'));
      return ops;
    }
    case 'hideVolume':
      return [
        op('hide', s.enabled ? 'hideOn' : 'hideOff', s.enabled ? 'hideVolume.row.hideOff' : 'hideVolume.row.hideOn', { pressed: s.enabled, enabled: !s.editing }),
        op('outline', s.outlined ? 'eye' : 'eyeOff', s.outlined ? 'hideVolume.row.hideOutline' : 'hideVolume.row.showOutline', { pressed: s.outlined, enabled: !s.editing }),
        op('jump', 'jump', 'project.op.jump'),
      ];
    case 'viewPreset':
      return [op('restore', 'restore', 'project.op.restore'), op('edit', 'edit', 'viewPreset.edit', { enabled: !s.saving })];
    case 'measure':
      return [op('visible', s.visible ? 'eye' : 'eyeOff', 'project.op.show', { pressed: s.visible }), op('jump', 'jump', 'project.op.jump')];
    case 'poi':
      // ピンの表示のトグル(表示中が押している状態。mmview2 の POI の行の目)。
      return [op('pin', s.shown ? 'eye' : 'eyeOff', s.shown ? 'project.op.hidePin' : 'project.op.showPin', { pressed: s.shown })];
  }
}

/** 「⋮」のメニューの項目の ID(テスト ID は project-cmd-<ID>)。 */
export type ProjectMenuId = 'attributes' | 'edit' | 'open' | 'rename' | 'addFolder' | 'addItems' | 'addView' | 'setIntake' | 'up' | 'down' | 'showAll' | 'hideAll' | 'unlink' | 'remove';

/** 「⋮」のメニューの項目 1 つ。 */
export interface ProjectMenuEntry {
  readonly id: ProjectMenuId;
  readonly labelKey: string;
  readonly icon: ProjectIconName;
  /** 赤で描く(外す・削除)。 */
  readonly danger: boolean;
  readonly enabled: boolean;
}

/** 項目の ID ごとの文言のキー・絵・赤か。 */
export const PROJECT_MENU_ITEMS: Readonly<Record<ProjectMenuId, { readonly labelKey: string; readonly icon: ProjectIconName; readonly danger: boolean }>> = {
  attributes: { labelKey: 'project.cmd.attributes', icon: 'edit', danger: false },
  edit: { labelKey: 'hideVolume.row.edit', icon: 'edit', danger: false },
  open: { labelKey: 'project.cmd.open', icon: 'open', danger: false },
  rename: { labelKey: 'project.cmd.rename', icon: 'edit', danger: false },
  addFolder: { labelKey: 'project.cmd.addFolder', icon: 'addFolder', danger: false },
  addItems: { labelKey: 'project.cmd.addItems', icon: 'addItems', danger: false },
  addView: { labelKey: 'project.cmd.addView', icon: 'addView', danger: false },
  setIntake: { labelKey: 'project.cmd.setIntake', icon: 'setIntake', danger: false },
  up: { labelKey: 'project.cmd.up', icon: 'up', danger: false },
  down: { labelKey: 'project.cmd.down', icon: 'down', danger: false },
  showAll: { labelKey: 'project.showAll', icon: 'eye', danger: false },
  hideAll: { labelKey: 'project.hideAll', icon: 'eyeOff', danger: false },
  unlink: { labelKey: 'project.cmd.unlink', icon: 'unlink', danger: true },
  remove: { labelKey: 'project.cmd.remove', icon: 'remove', danger: true },
};

const entry = (id: ProjectMenuId, enabled = true): ProjectMenuEntry => ({ id, ...PROJECT_MENU_ITEMS[id], enabled });

/** アイテムの行の「⋮」の先頭の項目(3D モデルは属性編集…を書ける配置にだけ、領域削除は編集)。無ければ null。 */
export function projectMenuHead(s: ProjectRowState | null): ProjectMenuEntry | null {
  if (s?.kind === 'model3d') return s.writable ? entry('attributes', s.canWrite && !s.blocked) : null;
  if (s?.kind === 'hideVolume') return entry('edit', s.canStart && !s.editing);
  return null;
}

/** アイテムの行の並び: 先頭の項目・開く・名前を変える・上へ・下へ・外す(機能設計 §63.3.2)。 */
export function itemMenuEntries(head: ProjectMenuEntry | null, o: { readonly rename: boolean; readonly up: boolean; readonly down: boolean }): readonly ProjectMenuEntry[] {
  return [...(head === null ? [] : [head]), entry('open'), entry('rename', o.rename), entry('up', o.up), entry('down', o.down), entry('unlink')];
}

/**
 * プロジェクトの「⋮」とフォルダの「⋮」の並び。上へ・下へと、すべて表示・すべて非表示(削除の前。bulk は押せるか)はフォルダだけ
 * (プロジェクトのまとめての切り替えはプロジェクトの行のボタン。機能設計 §63.3.5)。
 */
export function nodeMenuEntries(kind: 'project' | 'folder', o: { readonly addFolder: boolean; readonly addView: boolean; readonly up: boolean; readonly down: boolean; readonly bulk: boolean }): readonly ProjectMenuEntry[] {
  const head = [entry('addFolder', o.addFolder), entry('addItems'), entry('addView', o.addView), entry('setIntake'), entry('rename')];
  return kind === 'project' ? [...head, entry('remove')] : [...head, entry('up', o.up), entry('down', o.down), entry('showAll', o.bulk), entry('hideAll', o.bulk), entry('remove')];
}

/** 行のダブルクリックを受けないか: 発生元が行のボタンの欄(.ops)か「⋮」(.more)とその内側なら真(mmview2 isRowDblclickIgnored)。 */
export function isRowDblclickIgnored(target: EventTarget | null): boolean {
  if (typeof Element === 'undefined' || !(target instanceof Element)) return false;
  return target.closest('.ops, .more') !== null;
}
