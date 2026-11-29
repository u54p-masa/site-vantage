// 書き出しの段の並び(shared/mask-api.ts。詳細設計 §73.8。単体試験仕様 test-unit/mask-3.yml の UT-9499)を core の PROGRESS_PHASES と突き合わせる。
// core は相対パスの原文(packages/core/src/pipeline/progress.ts。import の無い定数だけのファイル)から読み、core の dist には頼らない。
import { describe, expect, it } from 'vitest';
import { PROGRESS_PHASES } from '../../../core/src/pipeline/progress.ts';
import { MASK_EXPORT_PHASE_KEYS } from '../../src/renderer/app/mask-ui.ts';
import { MASK_EXPORT_PHASES, isMaskExportPhase } from '../../src/shared/mask-api.ts';

describe('UT-9499 書き出しの段の並びは core の PROGRESS_PHASES と同じ並びで、どの段にも文言の鍵がある', () => {
  it('並び・isMaskExportPhase・文言の鍵', () => {
    expect(MASK_EXPORT_PHASES).toEqual([...PROGRESS_PHASES]);
    for (const phase of PROGRESS_PHASES) expect(isMaskExportPhase(phase), phase).toBe(true);
    expect(isMaskExportPhase('unknown')).toBe(false);
    expect(Object.keys(MASK_EXPORT_PHASE_KEYS).sort()).toEqual([...PROGRESS_PHASES].sort());
  });
});
