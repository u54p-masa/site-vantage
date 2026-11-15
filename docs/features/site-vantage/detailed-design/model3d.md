<!-- detailed-design.md の分割パーツ(14. 3D モデルの配置とライブラリのうち 14.1〜14.4。ファイル・保存先の口・ローカルの保存先・IPC)。節番号(§)は本体の続き。§14.5〜§14.13 は model3d-2.md。目次: ../detailed-design.md -->

## 14. 3D モデルの配置とライブラリ

上位は機能設計 §13(functional-design/model3d.md〜model3d-3.md)。略号は MM = `ng-apps/projects/mmview2/src/app/cad/`。移植元の振る舞いの正は mmview2 の model3d-cad・model3d-library の詳細設計で、ここには SiteVantage で形が変わる所と、移植元に無い保存先の口の契約だけを書く。

### 14.1. ファイルの構成

#### 14.1.1. メイン `src/main/model3d/`

| ファイル | 責務 |
|---|---|
| `storage-provider.ts` | 保存先の口の型(§14.2)と `StorageError`。実装を 1 つも import しない |
| `storage-registry.ts` | 種類 → 実装の表(機能設計 §13.4)。今は `local` の 1 行。表に無い・作れないときは `UnavailableStorage`(どの操作も `storageUnavailable`)を返す |
| `local-storage.ts` | `LocalStorageProvider`。置き場の並び・記録・目録・ファイルの操作を組み合わせる(§14.3) |
| `local-paths.ts` | インスタンスの鍵、ID・サイト ID・ファイル名の検証、置き場の中のパスの組み立てと実体の照合(§14.3.4) |
| `local-files.ts` | 一時ファイルからの置き換え、ファイルの版、書き込みの手、置き場ごとの消去、同じパスへの操作の直列化 |
| `local-staging.ts` | 準備の置き場・操作の控え(照会と冪等)・移しの控え・回収(§14.3.5) |
| `local-catalog.ts` | 目録の読み・アイテムとカテゴリの操作を当てる純関数。原文の残し方(§14.3.3) |
| `local-watch.ts` | `fs.watch` と 5 秒の版の照合による変更の知らせ、自分の書き込みの抑止 |
| `model3d-backend.ts` | IPC の受け手。取り回し番号 → 範囲、書き込みの手の表と時間切れ、写しの取り消しと進み、変更の知らせの 500 ms のまとめ、回収の時機(§14.4) |
| `app-close.ts` | アプリの終了の要求済みの状態を持つ純粋なモジュール(§14.8.4)。electron を import しない |
| `storage-credentials.ts` | 保存先の資格情報の置き場(§14.3.7)。今はローカルだけなので空の実装で、規則と試験だけを持つ |
| `memory-storage.ts`・`faulty-storage.ts` | 偽の保存先(段 A と段 B を切り替えられる)と、失敗を差し込む包み。共通の試験(§14.11.2)と試験の口(§14.10)が使う。本番の束には `__SV_TEST_HOOKS__` の分岐の中からだけ入る |

既存の変更:

| ファイル | 変更 |
|---|---|
| `ipc.ts` | 受け口の登録(送り手の検査・`Result` への写し・記録)を `createRegistrar` に切り出し、`registerIpc` と `registerModel3dIpc` が共有する。例外の写しは `IvionError` 専用をやめ、`toResultError()` を持つ例外を受ける。`Backend` に `placementScope(handle)` と、サイトを閉じた・選択が変わったことの聞き手を足す |
| `main.ts` | 保存先を作って `Model3dBackend` を配線する。ウィンドウの `close` を止めて `app:close-requested` を送る(§14.8.4) |
| `app-protocol.ts`・`renderer/index.html` | CSP に `'wasm-unsafe-eval'` と `connect-src blob:` を足し、`.wasm` を `application/wasm` で配る(§14.5.3) |
| `settings-store.ts` | 3D モデルの設定(§14.8.5)と、レンダラへ出さない `storage` の項目を読み書きする |
| `test-hooks.ts` | 保存先の口(§14.10) |
| `token-store.ts` | IVION のトークンを書くときに `storageCredentials` の項目を読んだまま残す(§14.3.7。ログアウト・インスタンスの削除で保存先の資格情報を消さないため) |
| `safe-log.ts` | 回収・監視の失敗のログの名前 `storageFailed` |

#### 14.1.2. 共有・プリロード

| ファイル | 責務 |
|---|---|
| `shared/model3d-api.ts` | 新規。チャネル名、DTO(記録・アイテム・状態・ファイルの指し方)、上限、引数と中身の検証関数(§14.4)。main・preload・renderer が使う |
| `shared/bridge-api.ts` | `SiteVantageBridge` が `Model3dBridge` を継ぐ。設定の型に `model3d` を足す |
| `shared/result.ts` | 保存先の種別を足す(§14.4.3) |
| `preload/preload.ts` | 口と、`model3d:changed`・`model3d:progress`・`app:close-requested` の聞き手 |
| `shared/test-probe.ts` | レンダラの口に 3D モデルを足す(§14.10) |

#### 14.1.3. レンダラ

| ファイル | 移植元 | 責務 |
|---|---|---|
| `services/model3d-storage.service.ts` | MM `cad-upload.service.ts`・`cad-upload-progress.ts`・`cad-download-progress.ts` | 保存先の窓口。状態の signal、塊の読み書き、写しと取り消し、知らせの受け口 |
| `services/placement-catalog.service.ts` | MM `cad-site-models.service.ts`・`cad-placement-catalog.service.ts`・`cad-model-list-order.ts` | 配置の目録。一覧と突き合わせ、置く・複製・削除・保存・キャンセル・属性編集(§14.9) |
| `services/library-catalog.service.ts` | MM `cad-library.service.ts`・`library-category-delete.ts` | ライブラリの目録 |
| `services/model3d-scene.service.ts` | MM `cad-scene.service.ts` の状態の部分 | 表示中のモデル・選択・操作モード・未保存・基準の signal。three を知らない(§14.8.1) |
| `services/model-load.service.ts` | MM `cad-cached-model-loader.service.ts` | 表示の読み込みの入口。重ねない・読む元の順・変換結果の再利用・サイトの世代 |
| `services/unsaved-guard.service.ts` | MM の離脱確認(`UnsavedChangesRegistry`) | 未保存の確認と下書き(§14.8.3) |
| `services/model3d-busy.service.ts` | MM `cad-load-feedback.ts` | 処理中の表示と読み込みの札の状態 |
| `view/model3d/model-loader.ts` | MM `cad-model-file-loader.service.ts` | 拡張子とバイト列から three のオブジェクト(§14.5) |
| `view/model3d/{ifc,occt,urdf}-loader.ts`・`occt.worker.ts`・`occt-result-json.ts`・`urdf-extract.ts` | MM の同名 | 形式別の解析 |
| `view/model3d/file-types.ts`・`file-validation.ts`・`load-corrections.ts`・`origin-correction.ts`・`urdf-attributes.ts` | MM の同名 | 拡張子の表、ヘッダ検査、補正、属性の読み書き。そのまま写す |
| `view/model3d/urdf-joints.ts` | MM `cad-scene.service.ts` の関節と寸法の処理、`cad-model-panel-base.ts` の関節の行 | 可動モデルの関節と寸法の純関数(§14.8.6) |
| `view/model3d/model-transform.ts` | MM `cad-scene.service.ts` の `scaleAttributesOf`・`withoutBaselineAttributes`、`cad-number-value.ts`・`cad-scale-text.ts` | 記録 ⇄ 変形の純関数 |
| `view/model3d/model3d-layer.ts` | MM `cad-dispose.ts`・`cad-scene-lights.ts`・`cad-axes-helper.ts`・`cad-tight-bbox.ts` | シーンの中の層・光源・補助の表示・解放(§14.6) |
| `view/model3d/gizmo.ts` | MM `cad-transform-gizmo.ts` | ギズモ。IVION のビュー・カメラの抑止・`touch-action` を除く |
| `view/model3d/mesh-pick.ts`・`plane-fit.ts` | 新規 | メッシュの拾う源と、点群の近くの点からの面の向き(§14.6.3) |
| `view/model3d/relocation.ts` | MM `cad-relocation-offset.ts` と `cad-scene.service.ts` の再配置 | 再配置の位置と姿勢の純関数 |
| `view/model3d/input-arbiter.ts` | 新規 | 入力の調停の状態機械(§14.7) |
| `view/model3d/model3d-controller.ts` | 新規 | 調停・ギズモ・拾う口・層の配線。Angular を知らない |
| `view/model3d/drafts.ts` | 新規 | 下書きの純関数(§14.8.3) |
| `view/model3d/preview-engine.ts` | MM `cad-model-preview.ts` の描画 | プレビューの WebGL とカメラ |
| `app/model3d/*.ts` | MM `right-panel/model3d-view.ts`・`model3d-library-view.ts`・`load-cad-model-dialog.ts`・`add-cad-item-dialog.ts`・`cad-model-panel-base.ts`・`cad-load-error-dialog.ts` | タブ・一覧・操作パネル・設定・ダイアログ・プレビュー・処理中・メニュー・札(§14.8.2) |

既存の変更: `app-shell.ts`(右パネルのタブ)、`viewport.ts`(メニュー・ドロップ・札・コントローラの配線)、`confirm-dialog.ts`(入力の一致で押せる確認)、`site-view-controller.ts`(層・遠平面・持ち手の列・拾う源)、`cloud-navigator.ts`(持ち手の口の一般化。§14.7)、`site.service.ts`(閉じる時機の聞き手)、`instance.service.ts`(確認を挟む)、`settings.service.ts`、`i18n/*.json`。

#### 14.1.4. ビルドと依存

- `package.json` の dependencies に `fflate`・`urdf-loader`・`web-ifc`・`occt-import-js` を足す。版は mmview2 の `package-lock.json` の解決済みの値に固定し、`occt-import-js` は `file:../ng-apps/occt-import-js-0.0.23-4gb.3.tgz` を指す(私家版を 2 つ持たない)。`three` は既に同じ版である。
- `angular.json` の assets に `web-ifc.wasm` を `wasm/web-ifc/`、`occt-import-js.wasm` を `wasm/occt/` へ写す 2 行を足す。
- `angular.json` の `externalDependencies` に `fs`・`path` を足す(occt-import-js の `require` を束に入れない。mmview2 と同じ設定)。
- 試験の DAE・URDF の解析に Node に無い DOMParser の代わりとして `@xmldom/xmldom` を devDependencies に固定する(試験だけが使う)。
- `scripts/package/verify.ts` に、展開済みフォルダに 2 つの `.wasm` があることと、試験の口の文字列(§14.10)が束に無いことを足す。


### 14.2. 保存先の口の型

`storage-provider.ts` の契約。保存先の実装はこの形を満たし、メインの他の部品は実装の型を知らない。実装の後はコードが正で、ここには契約の要点だけを残す。

```ts
/** 保存先が決める不透明な値。比べず、受けて返すだけ。 */
export type Version = string & { readonly __brand: 'StorageVersion' };
export type RecordId = string & { readonly __brand: 'StorageRecordId' };
/** レンダラが決める操作 ID(UUID)。保存先は 24 時間覚える。 */
export type OperationId = string;

/** 配置の範囲。instanceUrl は正規化の後(機能設計 §2.4.1)、siteId は IVION のサイト ID。 */
export interface PlacementScope { readonly instanceUrl: string; readonly siteId: number }
export type Area = { readonly kind: 'placements'; readonly scope: PlacementScope } | { readonly kind: 'library' };

export type FileRef =
  | { readonly area: 'placementModel'; readonly scope: PlacementScope; readonly id: RecordId; readonly name: string }
  | { readonly area: 'placementIcon'; readonly scope: PlacementScope; readonly id: RecordId }
  | { readonly area: 'library'; readonly itemId: RecordId; readonly name: string };
export type FileRole = 'model' | 'icon' | 'thumbnail';
export type WriteCondition = { readonly kind: 'absent' } | { readonly kind: 'match'; readonly version: Version };

export type StorageErrorKind =
  | 'notFound' | 'readOnly' | 'forbidden' | 'conflict' | 'network' | 'outcomeUnknown' | 'rateLimited'
  | 'noSpace' | 'authRequired' | 'reauthResumable' | 'corrupt' | 'aborted' | 'storageUnavailable';
export class StorageError extends Error {
  constructor(readonly kind: StorageErrorKind, readonly retryAfterMs?: number) { super(kind); }
}

export interface StorageStatus {
  readonly type: string;
  readonly state: 'ready' | 'authRequired' | 'unavailable';
  readonly placementsWritable: boolean;
  readonly libraryWritable: boolean;
  readonly maxFileBytes: number;
  readonly freeBytes: number | null;
  readonly cachesLocally: boolean;
  /** 機能設計 §13.3.4 の保証の段。 */
  readonly guarantee: 'A' | 'B';
}

export interface Versioned<T> { readonly id: RecordId; readonly version: Version; readonly content: T; readonly writable: boolean }
export interface Unreadable { readonly id: RecordId; readonly kind: 'corrupt' | 'newerFormat' }

export interface FileWriter {
  /** 先頭から順に送る。1 回 16 MiB まで。同じ offset の再送は冪等。 */
  write(offset: number, chunk: Uint8Array): Promise<void>;
  /** 送った量が全体と一致するときだけ終える。準備なら準備の確定、変換結果なら条件を確かめて置き換え、版を返す。 */
  finish(): Promise<Version | null>;
  abort(): Promise<void>;
}

export type OperationState =
  | { readonly state: 'done'; readonly id: RecordId; readonly version: Version }
  | { readonly state: 'prepared' }
  | { readonly state: 'none' };

export type StorageChange =
  | { readonly area: 'placements'; readonly scope: PlacementScope; readonly ids: readonly RecordId[] | null }
  | { readonly area: 'library'; readonly ids: readonly RecordId[] | null };

export interface StorageProvider {
  status(): Promise<StorageStatus>;
  startAuth(): Promise<void>;
  onStatusChanged(listener: () => void): () => void;
  /** 保存先の形の検証。IPC は長さだけを見て、ここで形を見る。 */
  isRecordId(value: string): value is RecordId;

  listPlacements(scope: PlacementScope): Promise<{ readonly records: Versioned<PlacementRecord>[]; readonly unreadable: Unreadable[] }>;
  getPlacement(scope: PlacementScope, id: RecordId): Promise<Versioned<PlacementRecord>>;
  putPlacement(scope: PlacementScope, id: RecordId | null, content: PlacementInput, expected: Version | null, op: OperationId | null): Promise<{ readonly id: RecordId; readonly version: Version }>;
  removePlacement(scope: PlacementScope, id: RecordId, expected: Version): Promise<{ readonly filesLeft: boolean }>;

  listLibrary(): Promise<LibraryListing>;
  putItem(id: RecordId | null, content: LibraryItemInput, expected: Version | null, createCategory: string | null, op: OperationId | null): Promise<{ readonly id: RecordId; readonly version: Version; readonly catalogVersion: Version; readonly categoryCreated: boolean }>;
  removeItem(id: RecordId, expected: Version): Promise<{ readonly filesLeft: boolean }>;
  addCategory(name: string): Promise<Version>;
  renameCategory(from: string, to: string): Promise<Version>;
  removeCategory(name: string): Promise<Version>;

  statFile(ref: FileRef): Promise<{ readonly size: number; readonly version: Version }>;
  /** expected と今の版が違えば conflict(読む途中で変わったファイルを継ぎ合わせない)。 */
  readFile(ref: FileRef, offset: number, size: number, expected: Version): Promise<Uint8Array>;
  prepare(op: OperationId, area: Area, role: FileRole, name: string, totalBytes: number): Promise<FileWriter>;
  /** 写す先の置き場の区分は受けず、その操作の他の準備か公開で決まる(ライブラリから配置へ写すため)。 */
  prepareCopy(op: OperationId, from: FileRef, role: FileRole, name: string, onProgress: (done: number, total: number) => void, signal: AbortSignal): Promise<void>;
  /** 変換結果(機能設計 §13.23)だけ。準備を通さない。 */
  writeConverted(ref: FileRef, totalBytes: number, condition: WriteCondition): Promise<FileWriter>;

  queryOperation(op: OperationId): Promise<OperationState>;
  abortOperation(op: OperationId): Promise<void>;
  recover(): Promise<{ readonly removed: number; readonly completed: number }>;

  /** 自分の書き込みは知らせない。ids が null は全件の照合。戻りの関数で止める。 */
  watch(target: PlacementScope | 'library', listener: (change: StorageChange) => void): () => void;
  dispose(): Promise<void>;
}
```

- 失敗は `StorageError(kind)` を投げる。種別の意味は機能設計 §13.3.3。実装の原文(OS のエラー・HTTP の本文・パス)を載せない。
- `PlacementRecord`・`PlacementInput`・`LibraryListing`・`LibraryItemInput` は `shared/model3d-api.ts` の DTO(§14.4.2)。置き場の形(JSON のファイル・POI)への写しは実装の中で行う。
- 操作 ID は 1 回の利用者の操作(置く・複製の 1 件・登録・編集)に 1 つで、その操作の準備と公開に同じ値を使う。保存先は `(操作 ID, 段)` ごとに結果を覚え、同じ要求の 2 回目に前の結果を返す。段は準備の各ファイル(役割と名前)と公開である。
- 書き込みの手は口の外へ出さない。IPC の手(§14.4.1)は `Model3dBackend` が発番して `FileWriter` に引き当てる。

採らなかった形:

| 案 | 採らなかった理由 |
|---|---|
| 口を IPC のチャネルと 1 対 1 にし、範囲を取り回し番号で受ける | 保存先がサイトの開閉を知ることになる。番号 → 範囲の引き当ては `Model3dBackend` だけが持つ |
| 記録を先に作り、ファイルを書き、失敗したら記録を消す | 消す前に終わると、公開された記録が欠けたファイルを指す。準備 → 公開なら成立点が 1 つになる |
| 記録の ID を先に予約してから記録の置き場へ直接書く | IVION の POI のように作るまで ID が決まらない保存先で使えない。準備は操作 ID で分ける |
| `readFile` を全体の 1 回にする | 1 GiB を 1 つの Buffer にしてから IPC へ載せることになる。範囲で読めば分割の取得(S3 の Range、Box の範囲)にそのまま写せる |
| 版を数で持ち、レンダラが大小を比べる | ETag・ハッシュの保存先で順序を作れない。版は等しいかだけを保存先が見る |

### 14.3. ローカルの保存先

置き場の並びの正は機能設計 §13.5.1。根は `<userData>/model3d/`。

#### 14.3.1. 原子的な書き込み

- 記録・目録・変換結果は `.tmp/` に一意の名前(UUID)で書き、`fsync` して閉じてから目的のパスへ `rename` する。`.tmp/` と `.staging/` は同じ根の下なので同じボリュームにあり、`rename` は置き換えを 1 回で行う。
- 一時ファイルを目的のパスの隣に置かないのは、一覧の走査と監視に書きかけが見えないためと、利用者のファイル名と衝突しうる名前を作らないためである(本体の `json-file.ts` は隣に置く)。
- 起動時に `.tmp/` の中身を全部消す。消せないもの(他のプロセスが開いている)は次の起動で消す。
- 置き場ごとの消去(記録の削除に続くファイルの置き場の消去)は、フォルダを `.tmp/trash-<UUID>` へ `rename` してから再帰で消す。`rename` に失敗したら元の場所で再帰で消し、途中で失敗したら「ファイルが残った」を返して回収に任せる。
- 同じ記録・目録・ファイル 1 つへの操作は `local-files.ts` の直列化の表で 1 本ずつ並べ、版の照合から `rename` までを並びの中で続けて行う(段 A)。表の鍵は検証済みの相対パスで、終わった鍵は表から消す。

#### 14.3.2. 版

| 対象 | 版 |
|---|---|
| 配置の記録 | ファイルのバイト列の SHA-256(16 進 64 桁) |
| ライブラリのアイテム | 目録の中のそのアイテムの原文のオブジェクトを `JSON.stringify` した UTF-8 の SHA-256。他のアイテムの変更では変わらない |
| 目録 | ファイルのバイト列の SHA-256 |
| ファイル | `stat` の大きさと `mtimeNs`(bigint)の組の文字列 |

- ファイルを中身で版にしないのは、1 GiB を表示のたびに読み切ることになるためである。同期のツールが中身を変えずに時刻だけを替えると、変換結果を作り直す(害は時間だけ)。
- 自分の書き込みの後の版を `local-watch.ts` に渡し、監視と照合が同じ版を見たら知らせない。

#### 14.3.3. 記録と目録

- 記録の一覧は `records/<サイト ID>/` の `<UUID>.json` だけを読む。名前の形が違うファイルは無視し、読めない・形が合わないものは `unreadable`(`corrupt`)、形式の版が 1 より大きいものは読める項目だけで返して `writable: false` にする。どちらもファイルに触れない。
- 記録の保存は、メインが ID・サイト ID・作った時刻・変えた時刻を決め、レンダラの値を使わない。更新では預かりの欄(機能設計 §13.5.2)を保存先の今の値で置き換え、レンダラが送った値を捨てる。新規では受けた値を使う(複製が元の預かりの欄を写すため)。
- 目録は `{version: 1, categories: string[], items: object[]}`。形の合うアイテムを `LibraryItem` にし、合わないものを `unreadable` にし、どちらも原文のオブジェクトを手元に持つ。書き直すときは対象のアイテムだけを入れ替え、他は原文のまま並べ直さずに書く。
- 目録への操作(アイテムの保存・削除・カテゴリの操作)は、直列化の中で目録を読み、アイテムの版を確かめて当て、読んだ目録の版を条件に置き換える。ローカルは直列化の中で読むので目録の版の不一致は外の書き手のときだけ起き、そのときは読み直して同じ確かめから当て直す。当て直しは 3 回までで、外の書き手の割り込みが 3 回までなら成功し、4 回目の割り込みで `conflict` を返す。
- 目録が読めないときはライブラリを書けない扱い(`libraryWritable` が偽)にし、一覧は空と `corrupt`(`unreadable` に `{id: 'catalog', kind: 'corrupt'}`、`catalogVersion` は null)を返し、ファイルに触れない。目録が無いときは空の目録として扱い、最初の書き込みで作る。
- グループのアイテム(`fileName` が `group_manifest.json`)は記録として持ち、一覧の `items` に入れず、`hiddenCount` だけを返す(REQ-121)。
- カテゴリ名の変更は目録の 1 回の書き込みで、該当するアイテムの `categoryName` を一緒に替える。アイテムを含むカテゴリの削除は `conflict` で拒む。新しいカテゴリを作るアイテムの保存は、カテゴリの追加とアイテムの公開を同じ 1 回の書き込みで行う。

#### 14.3.4. 置き場の外へ出ない守り

`local-paths.ts` の関数を通さずにパスを組まない。

1. ID は小文字の UUID(`isRecordId`)、サイト ID は 0 以上の安全な整数、操作 ID は UUID だけを受ける。インスタンスの鍵は正規化の後の URL の SHA-256 の先頭 32 桁で、レンダラから受けない。
2. ファイル名は Unicode の NFC にそろえてから、機能設計 §13.5.4 の規則で拒む。Windows の予約名は拡張子付き(`CON.txt`)と大小の違いも拒む。比べ・保存・版はそろえた後の名前で行う。
3. 組み立てたパスを `path.resolve` し、根からの相対が `..` で始まらず絶対でないことを確かめる。
4. 開く前に、根から目的の親までの各段を `lstat` し、シンボリックリンク・ジャンクションがあれば拒む(`readOnly`)。根そのものの実体は起動時に `realpath` で決め、以後はその値を使う。

拒んだら `invalidArgument`(形の誤り)か `readOnly`(置き場の中のリンク)を返し、どちらもパスを返さない。形の誤りは保存先の誤りではなく入力の誤りなので `StorageErrorKind` に足さず、保存先の口の中では `storage-provider.ts` の `InvalidArgumentError`(`StorageError` ではない。`toResultError()` が `invalidArgument` を返す)を投げ、IPC の層(`createRegistrar`)が `Result` の `invalidArgument` に写す。IPC の層は保存先へ渡す前に同じ規則(§14.4.2)で拒むので、保存先の中の拒みは守りの二重目である。

#### 14.3.5. 準備・公開・照会・回収

`.staging/<操作 ID>/` に準備したファイルと控え `op.json` を置く。

| 段 | 行うこと | 控えの状態 |
|---|---|---|
| 準備 | ファイルを `.staging/<op>/<役割>-<名前>.part` へ書き、終えたら `.part` を外す。同じ名前の準備は置き換える | `preparing`(範囲・役割と名前の列) |
| 公開(新規) | 新しい ID を採番し、準備のファイルを記録の置き場(`models/…/<ID>/`・`icons/`・`cadlib/<ID>/`)へ `rename` し、記録か目録を書く | 書く前に `publishing`(ID と移しの列)、書いた後に `done`(ID・版) |
| 公開(更新) | 記録か目録を条件付きで書き、その後に準備のファイルを置き換え、参照されなくなった旧ファイルとその変換結果を消す | 書く前に `publishing`、書いた後に `moving`、移し終えたら `done` |
| 照会 | 控えを読み、`done` と `moving` なら結果(ID・版。`moving` は記録が成立済みで、移しは回収が前へ進める)、`preparing`・`publishing` なら `prepared`、無ければ `none` | |
| 取りやめ | `.staging/<op>/` を消す。`done` と `moving` は消さない | |

- 新規で記録を後に書くのは、記録が見えた時点でファイルがそろっているためである。記録を書く前に終わった新規は、どの記録からも参照されない置き場が残り、回収が消す。
- 更新で記録を先に書くのは、同じ名前の差し替えで新しいファイルを先に置くと、公開の前に旧い記録が新しいファイルを指すためである。記録を書いた後に終わった更新は `moving` の控えが残り、回収が移しを前へ進める。
- `done` の控えは 24 時間残し、同じ操作 ID の公開の 2 回目に同じ結果を返す。
- 回収(`recover()`)は次を行う。時機は機能設計 §13.3.8 で、`Model3dBackend` が起動の後に裏で 1 回呼ぶ。
  1. `moving` の控えの移しを終えて `done` にする。
  2. 24 時間より古い `preparing`・`publishing` の準備を消す。`publishing` で記録が書かれていれば(記録の版が控えの版と一致すれば)`done` にする。
  3. 24 時間より古い `done` の控えを消す。
  4. `models/<サイト ID>/` と `cadlib/` の下で、24 時間より古く、どの記録・アイテムからも参照されない置き場を消す。参照は、記録の属性のファイル名、アイテムの `fileName`・`thumbnailFileName`、それらの `<名前>.json`(変換結果)とする。置き場の中の参照されないファイルも同じく消す。
- 記録が参照するファイル名は、記録の属性の値のうちファイル名の規則(§14.3.4 の 2)を通るものと、値の最後の `/` の後ろの部分で規則を通るもの、とする(どの属性の名前かを問わない)。更新の公開で消す旧ファイルは、前の記録が参照し新しい記録が参照しない名前とその変換結果だけで、他の参照されないファイルは回収に任せる。
- 写しだけの準備の控えは置き場の区分を持たず(`null`)、同じ操作の準備か公開で決める。
- 回収の戻りの `removed` は、消した準備・控え・置き場・個々のファイルをそれぞれ 1 件と数える。
- 回収はファイル数に比例して読むので、1 回の走査を 1,000 項目ごとに区切って `setImmediate` で譲る。

#### 14.3.6. 状態・容量・監視

- 書けるかは、起動時と `status()` のたびに `.tmp/` へ小さなファイルを書いて消して確かめる。目録が読めないときだけライブラリを偽にする。
- 空きは `fs.statfs` の `bavail × bsize`。準備の開始で `空き − 全体 < 64 MiB` なら `noSpace`、書いている途中の `ENOSPC` も `noSpace` にして準備を消す。
- 監視は開いているサイトの `records/<サイト ID>/` と `library/` だけに、再帰なしの `fs.watch` を掛け、加えて 5 秒ごとに記録の一覧と目録の版を前回と照合する。監視が `error` を出したら掛け直し、全件の照合(`ids: null`)を知らせる。スリープからの復帰(`powerMonitor` の `resume`)でも全件の照合を知らせる。
- 版の照合は記録のファイルの大きさと `mtimeNs` で先に絞り、変わったものだけを読んでハッシュを求める。
- `cachesLocally` は偽、`state` はいつも `ready`、`guarantee` は `A`。

#### 14.3.7. 資格情報

`storage-credentials.ts` は保存先の資格情報を `tokens.json` の `storageCredentials`(接続の鍵 → 暗号化した値)に置く。規則は本体 §2.2 と同じで、暗号化できない環境ではメモリにだけ持ってファイルへ書かず、復号できない値は捨てて状態を `authRequired` にする。設定の保存先の種類か接続の情報が変わったら、前の接続の値を消す。IVION のログアウト・インスタンスの削除では触らない。ローカルは資格情報を持たないので、今は読み書きの口と規則の試験だけがある。

### 14.4. IPC のチャネルと検証

口の一覧と役割の正は機能設計 §13.7。すべて `ipcRenderer.invoke` で、戻りは §3.3 の `Result`。送り手の検査は本体の `isTrustedSender` を共有する。

#### 14.4.1. 引数の形

| チャネル | 引数 | 成功の値 |
|---|---|---|
| `model3d:status` | なし | `StorageStatus` |
| `model3d:auth-start` | なし | なし |
| `model3d:placements-list` | `handle` | `{records, unreadable}` |
| `model3d:placement-get` | `handle`・`id` | `Versioned<PlacementRecord>` |
| `model3d:placement-put` | `handle`・`id \| null`・`PlacementInput`・`version \| null`・`opId \| null` | `{id, version}` |
| `model3d:placement-remove` | `handle`・`id`・`version` | `{filesLeft}` |
| `model3d:library-list` | なし | `LibraryListing`(`categories`・`items`・`unreadable`・`hiddenCount`・`catalogVersion`) |
| `model3d:library-put` | `id \| null`・`LibraryItemInput`・`version \| null`・`createCategory \| null`・`opId \| null` | `{id, version, catalogVersion, categoryCreated}` |
| `model3d:library-remove` | `itemId`・`version` | `{filesLeft}` |
| `model3d:category-add`・`-remove` | `name` | `catalogVersion` |
| `model3d:category-rename` | `from`・`to` | `catalogVersion` |
| `model3d:file-stat` | `FileRefDto` | `{size, version}` |
| `model3d:file-read` | `FileRefDto`・`offset`・`size`・`version` | `Uint8Array` |
| `model3d:prepare-begin` | `opId`・`AreaDto`・`role`・`name`・`totalBytes` | `writeId` |
| `model3d:converted-begin` | `FileRefDto`・`totalBytes`・`WriteCondition` | `writeId` |
| `model3d:write-chunk` | `writeId`・`offset`・`Uint8Array` | なし |
| `model3d:write-finish`・`-abort` | `writeId` | `version \| null` / なし |
| `model3d:prepare-copy` | `opId`・`FileRefDto`・`role`・`name` | なし |
| `model3d:op-query`・`-abort` | `opId` | `OperationState` / なし |
| `model3d:cancel` | `opId` | なし |
| `app:close` | なし | なし |

`FileRefDto` は `{area: 'placementModel', handle, id, name}`・`{area: 'placementIcon', handle, id}`・`{area: 'library', itemId, name}` のどれか、`AreaDto` は `{kind: 'placements', handle}` か `{kind: 'library'}` で、知らないキーを持つものを拒む。メインは `handle` を `placementScope` で範囲へ引き、閉じたサイトの番号は `aborted`。

イベント(メイン → レンダラ):

- `model3d:changed`: `{area: 'placements', handle, ids}` か `{area: 'library', ids}`。`ids` が null なら全件を照合する。配置は開いているサイトの範囲のものだけを、その時点の `handle` を付けて送る。
- `model3d:progress`: `{opId, done, total}`。1 つの操作で 100 ms に 1 回まで。
- `app:close-requested`: なし。

#### 14.4.2. 検証と上限

`shared/model3d-api.ts` の検証関数を main が使い、レンダラも送る前に同じ関数で確かめる。ID の形は IPC では見ず、`Model3dBackend` が保存先の `isRecordId` に問う。

| 対象 | 規則 |
|---|---|
| `id`・`itemId` | 1〜200 字で制御文字を含まない文字列。形は保存先の `isRecordId` |
| `opId` | 小文字の UUID。写しの `opId` は未完了の写しと重なれば拒む |
| `handle` | 正の安全な整数 |
| ファイル名 | §14.3.4 の 2(どの保存先でも同じ規則で拒み、保存先ごとに受ける名前を変えない) |
| `offset`・`size`・`totalBytes` | 0 以上の安全な整数。`size` は 1〜16 MiB、`totalBytes` は 1 バイト〜1 GiB(0 バイトのファイルは CAD のファイルとして成り立たないので `invalidArgument`) |
| `PlacementInput` | タイトル 1〜200 字、説明 2,000 字まで、位置は有限で絶対値 10⁸ 以下、クォータニオンは有限で長さが 1 ± 10⁻³(メインが正規化して書く)、属性は 512 個まで・名前 1〜100 字で重複なし・値は 64 Ki 字まで、預かりの欄は JSON として 256 KiB まで、全体 1 MiB まで |
| `LibraryItemInput` | タイトル 1〜200 字、カテゴリ名(下)、`fileName` はファイル名の規則、`thumbnailFileName` は同じ規則か null、`yUpToZUp` は真偽か無し、原点補正は `none`・`center`・`min`・`bottom-center` |
| カテゴリ名 | 前後の空白を除いた後で 1〜200 字、制御文字を含まない。重複は保存先が `conflict` で返す |
| 書き込みの手 | 開いている手は 8 個まで。`offset` が送り済みの量と一致するか、直前の塊の再送(同じ offset と長さ)で、送り済み + 長さが全体を超えない。前の塊の応答の前に次を受けない。終えるのは送り済みが全体と一致するときだけ |

形の違反はすべて `invalidArgument` で、保存先へ渡さない。

#### 14.4.3. 種別の写し

`StorageErrorKind` は同じ名前で `Result` の `kind` へ写し、`rateLimited` は待つ時間(ミリ秒)を `retryAfterMs` に添える。`notFound`・`network`・`forbidden`・`aborted`・`invalidArgument` は本体の種別をそのまま使い、残り(`readOnly`・`conflict`・`outcomeUnknown`・`rateLimited`・`noSpace`・`authRequired`・`reauthResumable`・`corrupt`・`storageUnavailable`)を `ERROR_KINDS` に足す。名前と機能設計 §13.3.3 の種別は 1 対 1 で、`invalidArgument` だけが内部の失敗である。

- 窓口(`model3d-storage.service.ts`)の再試行の規則: `outcomeUnknown` は `model3d:op-query` で確かめてから結果に従う(§14.9.1)。`network`・`rateLimited` は自分ではやり直さず、利用者の再試行に任せる。`reauthResumable` は準備の手を保ったまま知らせ、認証の後に同じ `opId` で続きを送る。
- 保存先の失敗の知らせは、IVION の失敗と同じ帯の規則に乗るが、対象の名前を `app:model3d-*` に分けて IVION の知らせとまとめない。

#### 14.4.4. 手と操作の寿命

`Model3dBackend` が持つ表は次の 2 つで、どちらもメインのメモリだけにある。

- 書き込みの手: `writeId`(メインが発番する UUID)→ `{writer, area, written, total, timer}`。最後の塊か開始から 60 秒で時間切れにし、`abort` する。配置の手は、その `handle` のサイトを閉じた・選択が変わったときに全部 `abort` する。ライブラリの手はサイトに依らない。ウィンドウの `render-process-gone` とアプリの終了で全部 `abort` する。準備の手を捨てても準備の置き場は消さない(取りやめは `op-abort` か回収)。
- 写しの操作: `opId` → `AbortController`。`model3d:cancel` と、配置の写しはサイトを閉じたときに切る。切った写しは `aborted` で返し、書きかけを消す。

手を UUID にするのは、レンダラの不具合で古い番号が別の手を指さないためである。
