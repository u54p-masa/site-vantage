// POI のダブルクリックで見えるパノラマへ移る段取り(詳細設計 §39.3、機能設計 §39.2)。依存は deps で受け、three と Angular を持たない。
// 見えるパノラマを選べればそのパノラマを POI を向いて開き、選べなければ今までのダブルクリックの動き(視点を POI へ寄せる)へ落として知らせる。
import type { Vec3 } from '../../shared/node-box.ts';
import type { ViewPano } from '../../shared/viewer-api.ts';
import { type SightVerdict, choosePoiPano } from '../view/poi-sight.ts';
import { APP_TARGET_PREFIX, type NoticeService } from './notice.service.ts';

/** 知らせの対象(上端の帯)。 */
export const POI_JUMP_NOTICE = `${APP_TARGET_PREFIX}poi-jump`;

/** pano はパノラマへ移った、focus は視点を寄せた(または今のパノラマに留まった)、none は位置が無く何もしなかった。 */
export type PoiJumpOutcome = 'pano' | 'focus' | 'none';

export interface PoiJumpDeps {
  /** POI の位置(一覧に無い・位置未登録なら null)。 */
  location(id: number): Vec3 | null;
  /** 表示するパノラマ(PanoViewService.panos)。 */
  panos(): readonly ViewPano[];
  /** パノラマの表示へ入れる(PanoViewService.canEnter)。 */
  canEnter(): boolean;
  /** 今パノラマの表示か。 */
  inPano(): boolean;
  /** target を向いて開く(PanoViewService.open)。 */
  open(imageId: number, target: Vec3): Promise<boolean>;
  /** 点群の表示へ戻る。 */
  back(): void;
  /** 視点を POI へ寄せる(PoiService.focus)。 */
  focus(id: number): void;
  /** 線分の遮り(sightLine を描いている点群で)。 */
  judge(from: Vec3, to: Vec3): SightVerdict;
  readonly notices: Pick<NoticeService, 'report' | 'clear'>;
}

export async function jumpToPoi(deps: PoiJumpDeps, id: number): Promise<PoiJumpOutcome> {
  const loc = deps.location(id);
  if (loc === null) return 'none';
  if (!deps.canEnter()) {
    if (deps.panos().length === 0) deps.notices.report(POI_JUMP_NOTICE, 'poiJumpNoPano');
    deps.focus(id);
    return 'focus';
  }
  const choice = choosePoiPano(deps.panos(), loc, (a, b) => deps.judge(a, b));
  if (choice === null) {
    deps.notices.report(POI_JUMP_NOTICE, 'poiJumpNotVisible');
    if (deps.inPano()) deps.back();
    deps.focus(id);
    return 'focus';
  }
  if (await deps.open(choice.pano.imageId, loc)) {
    deps.notices.clear(POI_JUMP_NOTICE);
    return 'pano';
  }
  // 写真を読めなかった(知らせは PanoViewService が出す)。パノラマの表示のまま別のパノラマを開けなかったときは今のパノラマに留まる。
  if (!deps.inPano()) deps.focus(id);
  return 'focus';
}
