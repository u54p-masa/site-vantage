<!-- detailed-design.md のパーツ(§59 トップバーの利用者名とユーザーメニュー)。節番号(§)は通し番号。目次: ../detailed-design.md -->

## 59. トップバーの利用者名とユーザーメニュー

機能設計 §59 を実装の単位へ落とす。要件は §3.59(REQ-960〜REQ-962)。利用者の情報はメインの `IvionClient` が `GET /api/user` で読んで `AuthView.user` に載せ、レンダラは純関数で表示名を決めてトップバーのユーザーメニューに出す。

### 59.1. ファイル構成

| ファイル | 新規 / 変更 | 中身 |
|---|---|---|
| `src/shared/bridge-api.ts` | 変更 | 型 `UserProfile`、`AuthView.user`、検証 `isUserProfile`(`isAuthChanged` から呼ぶ。§59.2) |
| `src/main/ivion-client.ts` | 変更 | `parseUserProfile`、`IvionClientDeps.loadUser`、利用者の情報の読み込みと `setView` での重ね(§59.3) |
| `src/main/ipc.ts` | 変更 | `#connect` で `IvionClient` に `loadUser: true` を渡す |
| `src/renderer/services/theme.service.ts` | 変更 | `set(theme)`(§59.5) |
| `src/renderer/app/user-name.ts` | 新規 | Angular に依存しない純関数 `userOf`・`displayName`・`userSubline`(§59.4) |
| `src/renderer/app/top-bar.ts` | 変更 | 名前のボタンとユーザーメニュー、ログインしていない間だけの `language`・`theme` のボタン(§59.5) |
| `src/renderer/i18n/ja.json`・`en.json` | 変更 | `top.userMenu`・`top.menuLanguage`・`top.menuTheme`・`top.themeLight`・`top.themeDark` を足す |
| `e2e/fake-ivion/server.ts` | 変更 | `/api/user` に `first_name`・`last_name`・`email` などを足し、`setUser` で入れ替える(§59.6) |
| `e2e/support/app.ts` | 変更 | `AppHandle` の `language`・`languageLabel`・`setLanguage`・`toggleLanguage`・`setTheme`・`toggleTheme`(§59.6) |

### 59.2. 型

- `UserProfile`: `{ username: string | null; firstName: string | null; lastName: string | null; email: string | null }`。
- `AuthView.user?: UserProfile`。`loggedIn` の間で、利用者の情報を読めたときだけ載る。トークンと同じく秘密ではないが、ファイルとログ(`safeLog`)には渡さない。
- `isUserProfile(v)`: 4 つの項目がどれも文字列か null のときだけ真。`isAuthChanged` は `user` が undefined か `isUserProfile` を満たすことを足して確かめる。

### 59.3. メイン(`ivion-client.ts`)

- `parseUserProfile(body)`: `body` がオブジェクトでなければ null。`username`・`first_name`・`last_name`・`email` を、文字列なら前後の空白を除き、空なら null、文字列でなければ null にして `UserProfile` を返す。
- `IvionClientDeps.loadUser?: boolean`: 真のときだけ利用者の情報を読む(既定は偽。単体試験の既存の通信の並びを変えないため)。`ipc.ts` の `#connect` だけが真を渡す。
- 状態: `#user: UserProfile | null`(読めた値)と `#userFor: number | null`(読み込みを始めた認証の世代)。
- `setView(view)`: `view.state` が `loggedIn` で `#user` があれば、`user: #user` と、`#user.username` があれば `username: #user.username` を重ねてから `#view` に置いて知らせる。`loggedIn` 以外ではそのまま置く。重ねた後の値が `loggedIn` の `fresh` で、`loadUser` が真で、`#userFor` が今の世代でなければ、`#userFor` に今の世代を置いて `#loadUser(世代)` を始める(完了を待たない)。
- `#loadUser(世代)`: `authorizedFetch('/api/user')` を `readJson` で読み、`parseUserProfile` が null でなければ、世代が同じときだけ `#user` に置いて `setView(#view)` で知らせ直す。失敗(例外・null)は記録だけして(`safeLog('userFailed', { kind })`)、世代が同じなら `#userFor` を null に戻す(次の `fresh` で読み直す)。
- `completeLogin` と `#clearTokens`(ログアウト・更新の拒否)と `dispose` は、世代を進めるのに合わせて `#user` と `#userFor` を null にする。
- ログインの応答の `principal` から取る名前(`principalName`)はこれまでどおりで、利用者の情報を読むまでと読めないときの `username` になる。

### 59.4. 表示名(`user-name.ts`)

| 名前 | 中身 |
|---|---|
| `userOf(auth)` | `auth` が null なら null。`auth` の `user` があればそれ、無ければ `{ username: auth.username ?? null, firstName: null, lastName: null, email: null }` |
| `displayName(user, lang)` | `user` が null なら null。`firstName` と `lastName` の両方があれば `ja` は `${lastName} ${firstName}`、`en` は `${firstName} ${lastName}`。片方だけならその値。無ければ `email`、無ければ `username`、無ければ null |
| `userSubline(user, name)` | `user` が null なら null。`email`、無ければ `username` を取り、それが null か `name` と同じなら null |

値はどれも `UserProfile` の正規化(§59.3)の後なので、ここでは空白を除き直さない。

### 59.5. トップバー(`top-bar.ts`)

- `name` = `displayName(userOf(instances.auth()), i18n.language())`、`label` = `name ?? i18n.t('top.loggedInUnknown')`、`subline` = `userSubline(userOf(…), name)`(どれも computed)。
- `loggedIn` = `instances.selected()?.auth === 'loggedIn'`。偽の間だけ `language`(`toggleLanguage`)と `theme`(`theme.toggle()`)のボタンをこれまでの形で出す。
- 名前のボタン `user-menu`: `<span class="user-name">{{ label() }}</span>` と開閉の印。`[title]="label()"`、`aria-haspopup="menu"`、`aria-expanded`。`.user-name` は `max-width: 14em; overflow: hidden; text-overflow: ellipsis; white-space: nowrap`。
- メニュー `user-menu-panel`(`role="menu"`)。並びと見た目は mmview2 の `.user-menu`・`.user-menu-item`・`.user-menu-sub`・`.user-menu-subitem`・`.user-menu-divider`(`ng-apps/projects/mmview2/src/app/app.scss`)の値を写す(項目 13px・余白 7px 10px・アイコン 16px・下位の項目の字下げ 22px・選択中は太字で `--accent`)。
  - `user-menu-identity`: `.identity-name`(13px・太字・1 行で略す)と、`subline` があれば `.identity-sub`(11px・`--muted`)。
  - `user-menu-language`(`aria-expanded` = `langOpen`)→ `langOpen` が真なら `user-menu-language-ja`・`user-menu-language-en`(`LANGUAGES` = `[{ id: 'ja', label: '日本語' }, { id: 'en', label: 'English' }]`。選択中は `.selected` と印の path、`aria-checked`)。
  - `user-menu-theme`(`aria-expanded` = `themeOpen`)→ `themeOpen` が真なら `user-menu-theme-light`・`user-menu-theme-dark`(題は `top.themeLight`・`top.themeDark`。選択中は `theme.theme()` と比べる)。
  - `logout`。
- `selectLanguage(next)`: `settings.patch({ language: next })` と `i18n.setLanguage(next)` を呼び、メニューを閉じる。`toggleLanguage` は今の言語の他方で `selectLanguage` を呼ぶ。
- `selectTheme(t)`: `theme.set(t)` を呼び、メニューを閉じる。
- `closeMenu()`: `menuOpen`・`langOpen`・`themeOpen` を偽にする。外の押下(`document:pointerdown` でホストの外)と Escape と、ログアウトで呼ぶ。
- `ThemeService.set(theme)`: `settings.patch({ theme })` と `apply()`。`toggle()` は `set` を今のテーマの他方で呼ぶ。

### 59.6. 試験の支え

- 偽 IVION(`e2e/fake-ivion/server.ts`)の `/api/user` は `{ id: 7, username, first_name, last_name, email, groups, site_permissions, … }` を返す。既定は `username: 'user01'`、他の 3 つは null。`setUser(instance, { username?, first_name?, last_name?, email? } | null)` で項目を差し替え、null で既定へ戻す。
- `AppHandle`(`e2e/support/app.ts`): `language()` は `<html lang>`、`languageLabel()` は `日本語` / `English`。`setLanguage(lang)` は名前のボタンがあればメニューの `user-menu-language` → `user-menu-language-<lang>`、無ければ `language` を押し、`<html lang>` が替わるのを待つ。`toggleLanguage()` は他方で `setLanguage`。`setTheme(t)`・`toggleTheme()` も同じ形で、`:root.dark` の有無が替わるのを待つ。既存の E2E の `language`・`theme` の押下と読みはこれらへ置き換える。

### 59.7. 対応関係

| 機能設計 | 本書 | 単体試験 |
|---|---|---|
| §59.2 | §59.2、§59.3 | UT-6600〜UT-6603 |
| §59.3 | §59.4 | UT-6604・UT-6605 |
| §59.4・§59.5 | §59.5 | UT-6606〜UT-6608 |
