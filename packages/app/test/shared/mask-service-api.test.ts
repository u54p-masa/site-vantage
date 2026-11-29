// shared/mask-service-api.ts isMaskServiceEvent(詳細設計 §73.12.5。単体試験仕様 test-unit/mask-4.yml の UT-9522)。
import { describe, expect, it } from 'vitest';
import { MASK_SERVICE_STATES, isMaskServiceEvent } from '../../src/shared/mask-service-api.ts';

const row = { id: 'v1', done: 2, total: 5, found: [1_000_000], unreadable: 1 };

describe('UT-9522 isMaskServiceEvent は状態の知らせと数え上げの知らせの形だけを通す', () => {
  it('UT-9522 a. 5 つの状態と、full の真偽の数え上げ(行が空も)を通す', () => {
    expect(MASK_SERVICE_STATES).toEqual(['idle', 'starting', 'ready', 'stopped', 'unavailable']);
    for (const state of MASK_SERVICE_STATES) expect(isMaskServiceEvent({ kind: 'state', state })).toBe(true);
    expect(isMaskServiceEvent({ kind: 'count', request: 0, full: true, rows: [row, { ...row, id: 'v2', found: [], unreadable: 0 }] })).toBe(true);
    expect(isMaskServiceEvent({ kind: 'count', request: 7, full: false, rows: [] })).toBe(true);
  });
  it.each<[string, unknown]>([
    ['null', null],
    ['文字列', 'state'],
    ['知らない kind', { kind: 'progress' }],
    ['知らない状態', { kind: 'state', state: 'running' }],
    ['request が負', { kind: 'count', request: -1, full: true, rows: [] }],
    ['request が整数でない', { kind: 'count', request: 1.5, full: true, rows: [] }],
    ['full が真偽でない', { kind: 'count', request: 1, full: 1, rows: [] }],
    ['rows が配列でない', { kind: 'count', request: 1, full: true, rows: {} }],
    ['行の id が文字列でない', { kind: 'count', request: 1, full: true, rows: [{ ...row, id: 1 }] }],
    ['行の done が負', { kind: 'count', request: 1, full: true, rows: [{ ...row, done: -1 }] }],
    ['行の total が無い', { kind: 'count', request: 1, full: true, rows: [{ id: 'v1', done: 0, found: [], unreadable: 0 }] }],
    ['行の found が配列でない', { kind: 'count', request: 1, full: true, rows: [{ ...row, found: 1 }] }],
    ['行の found に文字列', { kind: 'count', request: 1, full: true, rows: [{ ...row, found: ['ds/1'] }] }],
    ['行の unreadable が無い', { kind: 'count', request: 1, full: true, rows: [{ id: 'v1', done: 0, total: 1, found: [] }] }],
    ['行の unreadable が整数でない', { kind: 'count', request: 1, full: true, rows: [{ ...row, unreadable: 0.5 }] }],
  ])('UT-9522 b. 形の違う値は通さない(%s)', (_name, value) => {
    expect(isMaskServiceEvent(value)).toBe(false);
  });
});
