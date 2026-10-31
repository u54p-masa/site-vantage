// エラーと警告のコード(詳細設計 §3.2・§3.3)。
import { describe, expect, it } from 'vitest';
import { BundleEditorError, ERROR_CODES, WARNING_CODES } from '../src/errors.ts';

describe('UT-158 ERROR_CODES は 27 種、WARNING_CODES は 14 種で、BundleEditorError は code・params・cause を持つ', () => {
  it('UT-158 コードの集合が完全一致し、作った例外が code・params・cause を持つ', () => {
    expect(new Set(Object.values(ERROR_CODES))).toEqual(
      new Set([
        'INPUT_NOT_FOUND', 'OUTPUT_DIR_NOT_FOUND', 'OUTPUT_EXISTS', 'OUTPUT_SAME_AS_INPUT', 'OUTPUT_SAME_AS_PROJECT',
        'ZIP_CORRUPT', 'STRUCTURE_MISSING', 'NVR_FORMAT', 'NVR_TYPE', 'NVR_HASH', 'DEPTH_FORMAT', 'POTREE_FORMAT',
        'POTREE_NODE', 'PLY_FORMAT', 'PROJECT_NOT_FOUND', 'PROJECT_VERSION', 'PROJECT_INVALID', 'PROJECT_BUNDLE_NOT_FOUND',
        'PROJECT_SOURCE_MISMATCH', 'TILE_FORMAT', 'VOLUME_SELF_INTERSECT', 'MASK2D_SELF_INTERSECT', 'MASK2D_ENCLOSES_POLE',
        'MASK2D_TARGET_NOT_FOUND', 'VOXEL_LIMIT', 'ABORTED', 'INTERNAL',
      ]),
    );
    expect(Object.values(ERROR_CODES)).toHaveLength(27);
    expect(new Set(Object.values(WARNING_CODES))).toEqual(
      new Set([
        'DUPLICATE_ENTRY_NAME', 'PANO_NVR_MISSING', 'PANO_INFO_MISSING', 'NVR_NOT_LISTED', 'VISIBILITY_MISSING',
        'PROJECT_SOURCE_NAME_DIFFERS', 'PROJECT_SOURCE_SIZE_DIFFERS', 'MASK2D_NVR_MISSING', 'VOLUME_NOT_VISIBLE',
        'PROJECT_LEGACY_MIGRATED', 'PROJECT_LEGACY_MIGRATED_PANO_FILL', 'VOLUME_NO_POINTS', 'VOLUME_NO_POINTS_GRAY', 'MASK2D_NOT_VISIBLE',
      ]),
    );
    expect(Object.values(WARNING_CODES)).toHaveLength(14);

    const cause = new Error('e');
    const error = new BundleEditorError('NVR_HASH', { entry: 'x' }, { cause });
    expect(error).toBeInstanceOf(Error);
    expect(error.code).toBe('NVR_HASH');
    expect(error.params).toEqual({ entry: 'x' });
    expect(error.cause).toBe(cause);
  });
});
