// レンダラの定数(詳細設計 §4.1・§4.4)。
import { describe, expect, it } from 'vitest';
import {
  MAX_DATASET_OPENS,
  MAX_NODE_DEPTH,
  MAX_NODE_LOADS,
  MAX_NODE_UPLOADS,
  MIN_NODE_PIXELS,
  NODE_RETRY_AFTER_MS,
  POI_ATLAS_CELL_PX,
  POI_ATLAS_GRID,
  POI_CLICK_SLOP_PX,
  POI_FOCUS_DISTANCE_M,
  POI_FOCUS_MS,
  POI_ICON_PX,
  POI_LIST_ICON_PX,
  POI_MARKER_PX,
  POI_SELECTED_PX,
  RESELECT_INTERVAL_MS,
} from '../../../src/renderer/view/constants.ts';
import { MAX_ICON_LOADS } from '../../../src/renderer/services/poi.service.ts';
import { MAX_POI_ICON_BYTES } from '../../../src/shared/bridge-api.ts';

describe('constants', () => {
  it('UT-264 定数の値', () => {
    expect(MAX_NODE_LOADS).toBe(32);
    expect(MAX_NODE_UPLOADS).toBe(20);
    expect(RESELECT_INTERVAL_MS).toBe(100);
    expect(MIN_NODE_PIXELS).toBe(50);
    expect(MAX_NODE_DEPTH).toBe(8);
    expect(NODE_RETRY_AFTER_MS).toBe(30000);
    expect(MAX_DATASET_OPENS).toBe(4);
  });

  it('UT-686 POI の定数の値', () => {
    expect([POI_MARKER_PX, POI_SELECTED_PX, POI_ICON_PX, POI_LIST_ICON_PX]).toEqual([28, 36, 20, 16]);
    expect([POI_ATLAS_CELL_PX, POI_ATLAS_GRID]).toEqual([64, 16]);
    expect(POI_CLICK_SLOP_PX).toBe(4);
    expect([POI_FOCUS_DISTANCE_M, POI_FOCUS_MS]).toEqual([8, 500]);
    expect(MAX_ICON_LOADS).toBe(4);
    expect(MAX_POI_ICON_BYTES).toBe(1024 * 1024);
  });
});
