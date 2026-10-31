// 点群表示の投影・クロップの箱・回り込みの行(詳細設計 §2.16・§4.33・§4.34)。ViewController だけが書き、部品(ViewBar・MapPanel・AppShell)は読んで描く。
// どれもプロジェクトファイルに書かず、取り消しの履歴にも入れない。bundle を閉じる・開き直す・読み取りプロセスが止まると既定へ戻す。
import { signal } from '@angular/core';
import type { CloudProjection } from '../view/cloud-camera.ts';
import type { OrbitRow } from '../view/cloud-preset.ts';
import type { CropBox } from '../view/crop-box.ts';

export class CloudViewService {
  readonly projection = signal<CloudProjection>('perspective');
  /** クロップの箱(無ければ null)。 */
  readonly crop = signal<CropBox | null>(null);
  /** 回り込みの行(閉じていれば null)。 */
  readonly orbitRow = signal<OrbitRow | null>(null);

  /** 既定(パースペクティブ・箱なし・行なし)へ戻す。 */
  reset(): void {
    this.projection.set('perspective');
    this.crop.set(null);
    this.orbitRow.set(null);
  }
}
