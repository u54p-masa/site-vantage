// レンダラの定数(詳細設計 §4.1・§4.4)。
import { describe, expect, it } from 'vitest';
import { MAX_DATASET_OPENS, MAX_NODE_DEPTH, MAX_NODE_LOADS, MAX_NODE_UPLOADS, MIN_NODE_PIXELS, NODE_RETRY_AFTER_MS, RESELECT_INTERVAL_MS } from '../../../src/renderer/view/constants.ts';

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
});
