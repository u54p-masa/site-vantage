// サイトの読み込みの口(詳細設計 §72.1)。開いているサイトの出所(IVION のサイト・手元の bundle)に依らず Backend とビューアが使う関数だけを持つ。
// IVION にしか無い操作(POI の書き込み・POI のグループ・オフラインの切り替え・PIN・AI ラベル・メッシュ・BIM・プレート)は SiteSession にだけ置く。
import type { CloudReadNodeRequest, CloudReadRequest, DatasetOpened, DatasetView, PoiIcon, PoiList, SiteCapabilities, SiteModel } from '../shared/bridge-api.ts';
import type { SiteGeoRef } from '../shared/geo-ref.ts';
import type { PinSource } from './site-session.ts';

export interface SiteSource extends Pick<PinSource, 'readApi' | 'probe' | 'fetchTo' | 'close'> {
  readonly handle: number;
  readonly siteId: number;
  /** 出所で使える機能(IVION_CAPABILITIES か BUNDLE_CAPABILITIES)。 */
  readonly capabilities: SiteCapabilities;
  listDatasets(): Promise<DatasetView[]>;
  datasetViews(): DatasetView[];
  openDataset(datasetId: number): Promise<DatasetOpened>;
  readHierarchy(request: CloudReadRequest): Promise<Uint8Array>;
  readNode(request: CloudReadNodeRequest): Promise<Uint8Array>;
  cancel(requestIds: readonly number[]): void;
  datasetVersionOf(datasetId: number): string | null;
  gridmapPath(datasetId: number): string | null;
  readSiteModel(): Promise<SiteModel>;
  readGeoRef(): Promise<SiteGeoRef | null>;
  listPois(): Promise<PoiList>;
  readPoiIcon(iconId: number): Promise<PoiIcon>;
}
