// トップバーの利用者の表示名(詳細設計 §59.4、機能設計 §59.3)。Angular に依存しない純関数。
import type { AuthView, Language, UserProfile } from '../../shared/bridge-api.ts';

/** AuthView の利用者の情報。無ければ username だけの形(ログインの応答の principal の名前)。 */
export function userOf(auth: AuthView | null): UserProfile | null {
  if (auth === null) return null;
  return auth.user ?? { username: auth.username ?? null, firstName: null, lastName: null, email: null };
}

/** 表示名: 氏名(ja は「姓 名」、en は「名 姓」)→ email → username。どれも無ければ null。 */
export function displayName(user: UserProfile | null, lang: Language): string | null {
  if (user === null) return null;
  const { firstName, lastName } = user;
  if (firstName !== null && lastName !== null) return lang === 'ja' ? `${lastName} ${firstName}` : `${firstName} ${lastName}`;
  return firstName ?? lastName ?? user.email ?? user.username;
}

/** メニューの先頭の 2 行目: email、無ければ username。表示名と同じなら null。 */
export function userSubline(user: UserProfile | null, name: string | null): string | null {
  if (user === null) return null;
  const sub = user.email ?? user.username;
  return sub === null || sub === name ? null : sub;
}
