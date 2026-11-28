// オフラインの判定(詳細設計 §8.10.1)。純関数だけを置く。
import type { AuthState, Connectivity, OfflineReason } from '../shared/bridge-api.ts';
import { IvionError } from './ivion-client.ts';

/** インスタンスのオリジンへの要求が届かなかった(接続・名前解決の失敗と時間切れ)ときだけ真。tls・4xx・5xx は応答があるので偽、署名付き URL の先(CDN)の失敗も偽。 */
export function isUnreachable(error: unknown): boolean {
  return error instanceof IvionError && error.kind === 'network' && error.fromInstance;
}

/** キャッシュ(PIN)から開くか。ログイン済みでないか、接続できなければ理由を返し、オンラインでログイン済みなら null。 */
export function opensFromCache(auth: AuthState, connectivity: Connectivity): OfflineReason | null {
  if (auth !== 'loggedIn') return 'notLoggedIn';
  return connectivity === 'offline' ? 'unreachable' : null;
}
