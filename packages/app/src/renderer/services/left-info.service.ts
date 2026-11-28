// 左パネルの情報のサブパネルの開閉の状態(詳細設計 §57.10、機能設計 §57.7)。アプリを閉じるまで覚え、設定のファイルには書かない。
// 部品が作り直されても(左パネルの節の切り替え)残るよう、部品ではなくここに置く。
import { Injectable, signal } from '@angular/core';

@Injectable({ providedIn: 'root' })
export class LeftInfoService {
  /** インスタンスの情報が開いているか(既定は開)。 */
  readonly instanceOpen = signal(true);
  /** サイトの情報が開いているか(既定は開)。 */
  readonly siteOpen = signal(true);
}
