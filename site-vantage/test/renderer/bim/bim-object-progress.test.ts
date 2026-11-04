// renderer/bim/bim-object-progress.ts(機能設計 §19.11.1)。期待値は重み 3 : 1 : 1 : 5 の手計算。
import { describe, expect, it } from 'vitest';
import { objectProgress } from '../../../src/renderer/bim/bim-object-progress.ts';

describe('UT-2697 進み具合は読み取り・除去・分割・面張りを 3 : 1 : 1 : 5 で全体の棒へ写す', () => {
  it('UT-2697 a reading 0・1 は 0・0.3', () => {
    expect(objectProgress('read', 0)).toEqual({ stage: 'read', overall: 0 });
    expect(objectProgress('read', 1).overall).toBeCloseTo(0.3, 12);
  });
  it('UT-2697 b remove 0.5 は 0.35', () => {
    expect(objectProgress('remove', 0.5)).toEqual({ stage: 'remove', overall: expect.closeTo(0.35, 12) as unknown as number });
  });
  it('UT-2697 c cluster 1 は 0.5', () => {
    expect(objectProgress('cluster', 1).overall).toBeCloseTo(0.5, 12);
  });
  it('UT-2697 d mesh の done 5・total 10 と done 10・total 10 は 0.75・1、段の名前を返す', () => {
    expect(objectProgress('mesh', 0, { done: 5, total: 10 })).toEqual({ stage: 'mesh', overall: 0.75 });
    expect(objectProgress('mesh', 0, { done: 10, total: 10 }).overall).toBe(1);
  });
});

describe('UT-W1432 bim-object-progress の段の分岐(段の境で同じ値)', () => {
  it('UT-W1432 c reading の 1 と remove の 0、cluster の 1 と mesh の done 0・total 4 は同じ値で棒が戻らない', () => {
    expect(objectProgress('read', 1).overall).toBeCloseTo(objectProgress('remove', 0).overall, 12);
    expect(objectProgress('read', 1).overall).toBeCloseTo(0.3, 12);
    expect(objectProgress('cluster', 1).overall).toBeCloseTo(objectProgress('mesh', 0, { done: 0, total: 4 }).overall, 12);
    expect(objectProgress('cluster', 1).overall).toBeCloseTo(0.5, 12);
    expect(objectProgress('mesh', 0, { done: 0, total: 0 }).overall).toBeCloseTo(0.5, 12);
    expect(objectProgress('remove', Number.NaN).overall).toBeCloseTo(0.3, 12);
  });
});
