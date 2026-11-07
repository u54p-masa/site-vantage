---
id: 20261107-site-vantage-pano-adjust
type: feature-add
title: SiteVantage — 帯の切り替えに設定の副ボタンを添え、パノラマの画質調整(mmview2 の pano-adjust)を移植する
feature: site-vantage
target: site-vantage/src/shared/pano-adjust.ts、src/renderer/view/pano-adjust-{math,shader,sampler}.ts・pano-sphere.ts・pano-view-controller.ts、src/renderer/services/pano-adjust.service.ts、src/renderer/app/{pano-adjust-panel,pano-adjust-popover,viewport,view-toolbar,pane-3d}.ts、設定の口、i18n、docs/features/site-vantage の §68 ほか
status: done
created: 2026-11-07
issue: "2026-11-07 ユーザー指示「点群とパノラマの切り替えボタンは、それぞれ横に小さなアイコンをつけて設定パネルを開いて設定できるようにしたい。点群のほうはいまの三点リーダーから開くパネル。パノラマのほうは、パノラマの画質調整のパネルを開くようにしたい(この画質調整の機能は追加、ブランチ origin/moha-devel-main に実装されている機能をそのまま持ってきたい)」"
interactive: false
flow: design-first
---

# SiteVantage — 切り替えの設定の副ボタンとパノラマの画質調整

## 1. 要望

- 3D 表示の上部の帯の「点群 / パノラマ」の切り替えのそれぞれの右隣に小さな副ボタン(▾。参考の絵は「3D ▾ | 2D ▾」)を付け、設定のパネルを開けるようにする。
- 点群の副ボタンは今の「⋯」から開く表示設定のパネルを開く。
- パノラマの副ボタンはパノラマの画質調整のパネルを開く。画質調整は `origin/moha-devel-main` の mmview2 の明るさ調整モード(pano-adjust)をそのまま持ってくる。
- 追加のユーザー指示(2026-11-07、原文):「パノラマの設定を開いているときに設定の外をクリックしても設定が閉じない。閉じるようにして。あと「明るさ調整モード」ではなく「画像の調整」として、説明は不要。あと囲いも不要。調整を ON にしたら、プリセットが現れるようにして。プリセットのラベルは不要。4 つのプリセットはアイコン + 文字(明るくする、文字読みやすく、逆光の補正、ノイズの補正)で横に並べる。その下の詳細な各項目のスライダは、詳細設定で開いたり閉じたりできるようにする。「調整前を見る」は不要(調整を OFF すればいいので)、リセットは詳細設定を開いた中に置く」

## 2. 前提・判断

- 追加のユーザー指示(2026-11-07、帯のスクリーンショット付き「ON の時だけ設定が開くようにして。あと設定の部分もアイコンと同じ色にして」): 副ボタンは主ボタンが ON のときだけ押せる(パノラマの ▾ はパノラマの表示の間だけ)ようにし、色を主ボタンと同じ(ON はアクセント色、OFF は淡い。開いている間は少し暗く)にした。それまではパノラマの ▾ をパノラマの表示に入っていなくても開けていた。
- 追加のユーザー指示(同日「パノラマと点群の順番入れ替えて」「あとこの 2 つはグループボタンにして」): 帯の並びをパノラマ → 点群にし、2 つの塊を隙間なく 1 つのグループボタンにつないだ(枠を 1 px 重ね、外側の角だけ丸める)。

- 要件は `requirements/pano-map.md` の REQ-1043〜REQ-1046 と AC-1490〜AC-1494(AC は別作業と重ならないよう番号をあけた)。機能設計・詳細設計は新しいパーツ §68(`pano-adjust.md`)。
- 計算は移植元と同じ(GLSL の本体と宣言は 1 文字も変えず、単体試験で SHA-256 を照合する。写像・プリセット・つまみの範囲も同じ式と値)。
- SiteVantage は写真を自前のシェーダ(写真の球 `PanoSphere`)で描くので、IVION の素材への差し込みの代わりに、球の断片シェーダで色を引いた直後に補正の関数を呼ぶ。移植元の本体が前提にする IVION の名前は球の側で用意した(`blurStrength` = 0、奥行き `rvcDepthAt` = 0 で深度の分岐は飛ぶ、`texture2D` は段を明示する `rvcSample` へ)。明暗の差が縮小の段を引くので写真に mipmap を作り、色は段 0 から引く(継ぎ目の線を避ける)。
- 写真の統計は、写真(正距円筒)を 512 px 角の区画に分けて移植元のタイルと同じ寸法・閾値で測る。球ごとに自分の写真で 1 回測る(移植元はメインの統計を全ビューに使う。副ペインが別のパノラマでも合った量にするための意図的な差)。
- 値は設定 `panoAdjust`(アプリ全体で 1 組)に 13 項目のまま覚える(画面のつまみ 8 本に加え、プリセットが入れる色かぶりの強さなどの隠れた項目も計算に要るため)。
- 点群の副ボタンはパノラマの表示の間は押せない形で残す(これまでの「⋯」は点群の表示の間だけ出していた。形をそろえるため)。
- 移植しないもの: kepco 限定のゲート(常に出す)、IVION の素材への差し込みと自己点検(移植元の REQ-12。自前のシェーダのため不要)、ブラウザの localStorage への利用者ごとの保存(設定へ)、トップバーのボタン(帯の副ボタンへ)、フローティングの姿(ポップオーバーへ)、説明の吹き出し部品(title へ)。
- `pano-view-controller.ts` は別作業と重なるので、`setPanoAdjust` の 1 メソッドの追加だけにした(型は `import()` で書き、import の行を動かさない)。`viewport.ts` は帯のテンプレートとスタイル・表示設定の配線・クラスの冒頭の注入と constructor の effect だけを触った。
- 後回し(ユーザー指示): E2E の実行、UI 画像の撮り直し、機能試験 / 総合試験の仕様の更新。単体試験の結果の記録(`test-unit-results.yml`)も後でまとめて行う。
- 外クリックで閉じない原因(2026-11-07 の追加指示): パノラマの表示の間は `PanoViewController.attach` が window の捕捉の段で canvas の上の `pointerdown` を `stopImmediatePropagation` で止めるので、ポップオーバーの `document:pointerdown` の受け(`PanoAdjustPopover.outside`)に届かない。パノラマの副ボタンはパノラマの表示の間だけ押せるので、開いている間は 3D 表示の上を押しても必ず閉じなかった(帯や右パネルなど canvas の外を押したときは閉じていた)。Escape も、フォーカスが body・canvas にあると同じく止められ、ポップオーバーは閉じずに点群の表示へ戻っていた(ポップオーバーの中の部品にフォーカスがあるときは届いていた)。
- 直し方: `PanoViewDeps.events` に `pressed?()`(canvas の上の押下を止める直前に呼ぶ。パノラマの表示の押下と点群の表示の印の押下の 2 か所)と `escape?(): boolean`(メニューが閉じているときの Escape。真なら `back` しない)を足し、`Viewport.#startPano` で `pressed` は画質調整と表示設定のポップオーバーを閉じ、`escape` は画質調整が開いていれば閉じて真を返す。押下は止めたまま(見回しのドラッグはそのまま始まる)で、閉じるだけを足した。
- 副ペイン: `Pane3d.#down` も見回し・箱の取っ手のドラッグの押下を canvas で `stopImmediatePropagation` するので同じ症状があった。帯 `ViewToolbar` に `closePopovers()` を足し、`Pane3d` が `viewChild(ViewToolbar)` で止める直前に呼ぶ。`Pane3d` はキーを止めないので Escape は元から届く。
- 題: パネルの中の題(スイッチの名)は「画像の調整」(en: Image adjustment)。帯の副ボタンの title・aria-label とポップオーバーの aria-label(`panelTitle`)は、帯の中で何の調整かが分かるよう「パノラマの画像の調整」(en: Panorama image adjustment)にした(それまでは「パノラマの明るさ調整」)。
- プリセットの文字と移植元の文言の対応(ja / en): 明るくする / Brighten(移植元「明るさ優先」)、文字読みやすく / Clear text(「文字くっきり」)、逆光の補正 / Backlight(「屋外・明るすぎ」)、ノイズの補正 / Denoise(「色・ノイズ補正」)。値の計算(`presetValues`)は変えていない。
- プリセットのタイルは視点の操作のパネル(`view-ops-menu.ts`)の `.shortcut` と同じ値で組み、幅 280 px のパネルに 4 列だと「文字読みやすく」が 10 px で収まらないので、3D モデルの操作パネルと同じ `svFitText` で収まるまで文字を小さくする。アイコンは 18 px の線画(太陽・文字 A・太陽と三日月の影・8 つの点)。
- スイッチの title(`mode.tooltipOn` / `tooltipOff`)は残した(説明文の常時の表示をやめる指示と解し、ホバーの説明は他のボタンと同じく残す)。OFF の間はプリセット・詳細設定を描かないので、移植元の切りの間の `aria-disabled`・`disabled` は外した。リセットの無効の条件は今までどおり(`!modeOn || isNeutral`)。
- 「詳細設定」の開閉は `PanoAdjustService.advancedOpen`(signal)に持ち、パネルを閉じても残す(プライマリと副ペインで 1 つ。設定には保存しないので次の起動では閉じている)。
- 「調整前を見る」の削除に伴い、`PanoAdjustService.previewNeutral` / `setPreviewNeutral` と辞書の `panoAdjust.compare.*` を外した。写真の球の uniform `rvcOn` は `state.on` の入切に今も使うので残す。辞書の `mode.hintOn` / `hintOff`・`preset.heading`・`slidersHeading` も外した。
- 衝突の回避: 同時に進むクロップの作り替えと重ならないよう、`viewport.ts` は `#startPano` の events の行の追加だけ、`view-toolbar.ts` はクラスへの `closePopovers` の追加だけで帯のテンプレートは触らず、辞書は `panoAdjust.*` の中だけを変えた。
- この追加指示でも、E2E の実行・UI 画像の撮り直し・機能試験 / 総合試験の仕様の更新は後回し(ユーザー指示)。`INDEX.md` の要約の作り直しも呼び手の統合に任せる。

## 3. 変更

- 共有: `src/shared/pano-adjust.ts`(値の形・つまみ・設定の検証と正規化)、`bridge-api.ts`(`AppSettings.panoAdjust`・`SettingsPatch.panoAdjust`・`SETTINGS_LIMITS.panoAdjust`・`parseSettingsPatch`)、`main/settings-store.ts`・`renderer/services/settings.service.ts`(読み込みと重ね方)。
- 描画: `view/pano-adjust-math.ts`・`pano-adjust-shader.ts`・`pano-adjust-sampler.ts`(移植)、`pano-sphere.ts`(補正の組み込み・`setAdjust`・`analyze`・mipmap)、`pano-view-controller.ts`(`setPanoAdjust`)。
- 状態と画面: `services/pano-adjust.service.ts`、`app/pano-adjust-panel.ts`・`pano-adjust-popover.ts`、`viewport.ts`・`view-toolbar.ts`(副ボタン 2 つ、「⋯」を除く)、`pane-3d.ts`、`app.config.ts`、辞書 `panoAdjust.*`(ja / en)。
- 文書: 要件 pano-map(REQ-1043〜1046・AC-1490〜1494)・s03-features・cloud-settings、機能設計 §68(新規)・center-layout・cloud-settings・dollhouse・pano-map §20.2・§20.3.2・§20.3.4、詳細設計 §68(新規)・center-layout・pano-map §21.4.2・right-toolbar、目次、単体試験仕様 `test-unit/pano-adjust.yml`(UT-7300〜UT-7331)と center-layout.yml UT-6537。
- 試験: `test/shared/pano-adjust.test.ts`、`test/renderer/view/pano-adjust-{math,sampler,shader}.test.ts`・`pano-sphere.test.ts`、`test/renderer/services/pano-adjust.service.test.ts`、`test/renderer/app/pano-adjust-sources.test.ts`、`test/main/settings-store.test.ts`・`test/shared/bridge-api.test.ts`・`test/renderer/app/center-layout-sources.test.ts` の追加と修正。
- 追加指示の分(2026-11-07): `app/pano-adjust-panel.ts`(作り直し)・`pano-adjust-popover.ts`(注記)、`services/pano-adjust.service.ts`(`advancedOpen` を足し `previewNeutral` を外す)、`view/pano-view-controller.ts`(`events.pressed`・`events.escape`)・`pano-sphere.ts`(注記)、`app/viewport.ts`(`#startPano` の events)・`view-toolbar.ts`(`closePopovers`)・`pane-3d.ts`(`#down` で閉じる)、辞書 `panoAdjust.*`。文書は要件 REQ-1045・AC-1492・AC-1493、機能設計 §68.1・§68.2・§68.5・§68.6・§68.7・pano-map §20(画質調整の行)、詳細設計 §68.8・§68.9・§68.10・§68.11・pano-map §21.4.3、単体試験仕様 UT-7323・UT-7326〜UT-7329 の改めと UT-7332 の追加・pano-marks の UT-4349 の期待。試験は `test/renderer/app/pano-adjust-sources.test.ts`・`test/renderer/services/pano-adjust.service.test.ts`・`test/renderer/view/pano-cursor.test.ts`。

## 4. 確認

- `npx tsc --noEmit -p tsconfig.renderer.json`・`-p tsconfig.node.json`・`-p tsconfig.test.json`、`node scripts/build.ts`、関係する vitest 11 ファイルが通ること。
- 写真の球の断片シェーダ(three の前置きを付けたもの)が WebGL2 でコンパイル・リンクできることをブラウザで確かめた。
- 文書の検査(`check_docs_yaml`・`check_design_refs`・`check_code_doc_refs`・`check_i18n_key_refs`・`check_spec_source_paths`・`check_unit_test_ids`)。
- 追加指示の分: 同じ型の検査とビルド、関係する vitest(`test/renderer/app` と画質調整・パノラマの表示の試験)が通ること。
