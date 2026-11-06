// user-name.ts(詳細設計 §59.4)。トップバーの利用者の表示名の純関数。
import { describe, expect, it } from 'vitest';
import type { UserProfile } from '../../../src/shared/bridge-api.ts';
import { displayName, userOf, userSubline } from '../../../src/renderer/app/user-name.ts';

const u = (o: Partial<UserProfile>): UserProfile => ({ username: null, firstName: null, lastName: null, email: null, ...o });

describe('UT-6604 displayName', () => {
  it('氏名(ja は姓 名、en は名 姓、片方だけならその値)→ email → username の順で、どれも無ければ null', () => {
    const full = u({ firstName: '正', lastName: '梅田', email: 'umeda@example.jp', username: 'umeda' });
    expect(displayName(full, 'ja')).toBe('梅田 正');
    expect(displayName(full, 'en')).toBe('正 梅田');
    expect(displayName(u({ firstName: '正', email: 'e' }), 'ja')).toBe('正');
    expect(displayName(u({ lastName: '梅田', email: 'e' }), 'en')).toBe('梅田');
    expect(displayName(u({ email: 'umeda@example.jp', username: 'umeda' }), 'ja')).toBe('umeda@example.jp');
    expect(displayName(u({ username: 'umeda' }), 'en')).toBe('umeda');
    expect(displayName(u({}), 'ja')).toBeNull();
    expect(displayName(null, 'ja')).toBeNull();
  });
});

describe('UT-6605 userOf と userSubline', () => {
  it('userOf は user を返し、無ければ username だけの形。userSubline は email か username を表示名と違うときだけ', () => {
    const U = u({ firstName: '正', lastName: '梅田', email: 'umeda@example.jp', username: 'umeda' });
    expect(userOf(null)).toBeNull();
    expect(userOf({ state: 'loggedIn', username: 'p' })).toEqual(u({ username: 'p' }));
    expect(userOf({ state: 'loggedIn', username: 'umeda', user: U })).toBe(U);
    expect(userSubline(U, '梅田 正')).toBe('umeda@example.jp');
    expect(userSubline(u({ email: 'umeda@example.jp', username: 'umeda' }), 'umeda@example.jp')).toBeNull();
    expect(userSubline(u({ username: 'umeda' }), 'umeda')).toBeNull();
    expect(userSubline(null, null)).toBeNull();
  });
});
