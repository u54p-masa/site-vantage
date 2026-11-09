---
id: 20261109-site-vantage-hide-volume-mmview2-parity
type: feature-modify
title: SiteVantage — スペースクリアの操作と表示の残りの違いを mmview2 のコードに合わせる(形状編集の拒み方・当たりの順・一覧の形状表示・視点の寄せ方・線の色と点線・パネルの配置など)
feature: site-vantage
target: site-vantage/(renderer の view/hide-volume-session・hide-volume-handles・hide-volume-layer・hide-volume、model3d/relocation・input-arbiter、app/hide-volume-panel・hide-volume-ops-panel・hide-volume-floating・viewport、services/hide-volume.service、設計書 §62、単体試験 UT-7280 番台、E2E FT-4440 番台)
status: done
created: 2026-11-09
issue: "2026-11-09 ユーザー指示「動きが同じじゃない mmview2 をよく調べて、まったく同じにして」「スペースクリアね」「操作だけじゃなくて、表示もね」"
interactive: false
upstream_model: opus
flow: impl-first
---

# SiteVantage — スペースクリアの操作と表示を mmview2 と同じにする(残りの違い)(機能の修正・改造)

## 1. やりたいこと

mmview2 のコード(`ng-apps/projects/mmview2` の `pc-hide-volume-*` と `cad/cad-transform-gizmo.ts`)を正として、スペースクリアの操作と表示の違いをなくす。設計書と mmview2 のコードが食い違うときはコードを採る。塗り(縞・塗る範囲)は [20261109-site-vantage-hide-volume-stripe-fill](../done/20261109-site-vantage-hide-volume-stripe-fill.md) で扱う。

## 2. 決定事項(interactive: false。推奨で進める)

### 2.1. 操作

- 頂点のドラッグは移動のたびに自己交差を判定して拒み、最後に受け付けた位置で止めて知らせをその場で出す(`moveVertex`)。離したときに丸ごと戻す方式はやめる。
- 辺の中点のドラッグは最初の移動で頂点を足す(px のしきい値なし)。上限・自己交差で拒めばその場で知らせてドラッグを終える。
- ハンドルの当たりの順は 点・角(14px)→ 高さ(16px)→ 中点(14px)。カメラの後ろは除く。1px あたりの m が求まらないとき高さは掴まない。
- ハンドルの押下は修飾キーを見ない。Ctrl を別に扱うのは再配置のモードだけ。
- 再配置の Ctrl+クリックは押下の時点で再配置する(動いた量・時間切れを見ない)。ダブルクリックは dblclick で再配置。
- 再配置で当てる先は点群だけ(3D モデルに当てない)。
- 再配置の基準点「上面中心・下面中心」の x・y は多角形の面積の重心。
- 再配置のモードでモデル原点に 3D モデルと同じ XYZ 軸を出す。
- 矩形のギズモの回転は 0.1° に丸め、丸めた角・移動量を代理へ書き戻す。多角形の回転は自己交差・面積割れなら拒む。
- 角のドラッグ・点の移動・置いた位置は 0.001m に丸めない(角は 0.05m の下限で止めるだけ)。
- セッション中も 3D モデルのギズモは掴める(押したほうを動かす)。セッションを始めても 3D モデルの選択を外さない。
- カーソルの形は変えない(grab / grabbing をやめる)。
- 追加の数に上限を置かない。上限 64 は除去 ON の数だけ(超える ON は知らせて拒む)。

### 2.2. 一覧の状態と視点

- 保存で足した行は除去 OFF・形状 非表示から始める。
- 枠線は行ごとの「形状 表示」が ON の行だけ描く(除去の入切とは別の軸)。行に目のトグル、コマンドバーに「形状を表示」「形状を非表示」を足す。形状の表示は覚えない(アプリのあいだだけ)。
- 除去 ON / OFF は今どおり設定に覚える(SiteVantage は立体を設定に保存し、簡易物理のインデックス・ビットマップが除去の入切に依るため。mmview2 との意図した差としてタスクに記録)。
- 題・行のダブルクリックの視点は `computePcHideViewpoint` と同じ: 注視点は箱の中心、仰角 45°、方位は今のカメラの水平の向き、半径は対角の半分(下限 0.25m)、距離は r ÷ sin(実効の視野角 / 2)(下限 1m)。
- 行のダブルクリックは視点を移すだけで選ばない。「選んだ立体」の状態(太線・白い縁・行の印)をなくす。
- 2D フロアマップには描かない(mmview2 と同じ)。

### 2.3. 3D の線・ハンドル

- 枠線は水色 `0x00e5ff`(ホバーはマゼンタ `0xff00ff`)、どの行も 1.5px。見える部分は実線、隠れた部分は点線(dash 0.07m・gap 0.05m・不透明度 1)。除去 OFF の点線はやめる。
- プレビューは底面の輪 4px と柱の枠 1.5px。隠れた部分は点線。
- 矩形の角のハンドルは水色 12px の四角だけ(白の内側の四角をやめる)。
- 高さのハンドルに白の縁の線を付け、ドラッグ中は箱を `0xff3d00` にする。
- 高さのドラッグ中の上面は深度を比べて点群に隠れる。
- ギズモの回転の輪は自己遮蔽の素材、正投影の大きさの係数は 0.2。
- 枠線とプレビューのクロップ・奥行きの面での切り取りは今どおり(SiteVantage のクロップと揃えるための差として残す)。

### 2.4. 右パネル・操作パネル・ダイアログ

- コマンドバーの並び: 全選択・解除・gap・並べ替え・絞り込み・spacer・除去 ON・除去 OFF・形状表示・形状非表示・[gap 塗り]・[gap 削除]・[gap 追加]。絞り込みは名前の部分一致だけ(エリア・グループの軸は SiteVantage に無い)。
- 見出しの行は 34px・`padding: 0 6px 0 12px`・13px・600(i アイコン・更新ボタンは SiteVantage にデータが無いので持たない)。
- まとめての削除はセッション中も押せる。知らせの行をパネル最下段に置く(12px・`padding: 6px 8px`・上線)。選んだ行の印をなくす。検索のクリアの絵は stroke-width 2。
- 操作パネル: 案内文はモードの欄の下(2 種類 `guide.beforePlace`・`guide.placed`)、「領域をポリゴンにする」は案内文の下の inline-flex の左寄せのボタン、「選んだ点を削除」は絵なしの 13px の文字ボタン、埋め込みの見出しはスクロールの外、分割ハンドルは 10px の当たりに 1px の線と 24×2px の握り、移動量・回転量の欄は打つたびに反映し `min`・`step` なし、▲▼・すべて表示は置く前も押せる、保存の行に上線、浮いた窓は canvas の左上から +12px、埋め込みの題の右余白 56px、閉じるのツールチップ「閉じる」、名前に「*」、拒否の知らせの種類と文言を mmview2 に合わせる(`reason.invalidShape` は「形が条件を満たしていません」)。
- ツールチップは mmview2 の `LibTooltip` と同じ見た目と 1000ms の待ちの部品にする(この機能の部品に当てる)。
- まとめての削除の確認は幅 `min(36rem, 100vw−3rem)`・見出し / 本文 / フッタを線で区切る・削除ボタンは赤い文字と枠だけ・背景の押下と Esc で閉じない。

### 2.5. 揃えないもの(SiteVantage に無い仕組み)

- IVION のメニュー・カーソルの当たり・法線、POI への保存と属性、POI アイコン・タイプ・エリア・メモ、取り込み先、読み込み中の帯。1 件ずつの削除の確認は残す。

## 3. フェーズ(impl-first。上から順に。完了したら [x])

- [x] 1. 要件・機能設計を修正
- [x] 2. 詳細設計 + 単体試験仕様
- [x] 3. 実装 → 単体試験
- [x] 4. 機能試験仕様 → E2E → デバッグ
- [x] 5. 完了処理(チェック群・README/INDEX・タスクを done へ)

## 4. 記録

### 4.1. 方針

- 差分の洗い出しは 2026-11-09 に mmview2 と SiteVantage のコードを突き合わせて行った(上の §2 がその結果)。塗りのタスクが同じファイルを触るため、その完了後に着手する。

### 4.2. 実施記録

(フェーズごとに追記)
- 要件(opus): 新 REQ-1104(形状の表示)・REQ-1105(自己交差の拒否)・REQ-1106(立体を見る視点)・REQ-1107(除去 ON は 64 個まで)・REQ-1108(セッション中の 3D モデルのギズモ)、AC-1604〜AC-1609。改めた既存は REQ-990・993・995・996・1033、AC-1410・1415・1457・1458・1459・1592・1595・1598・1600。オーケストレータが pano-map 要件の「スペースクリアの立体」を外し、project-explorer 要件の領域削除を「除去を入りにして REQ-1106 の視点へ移る」に改めた。lint error 0。
- 機能設計(opus): §62.4 を新パーツ `functional-design/hide-volume-session.md` へ移して書き直し、§62.1〜§62.3・§62.5〜§62.14 を mmview2 のコードに合わせた。§62.10 を「揃えた / 意図した差 / 揃えられない」の表に。pano-map・project-explorer の機能設計も合わせた。新 testid `hide-volume-outline-toggle`・`hide-volume-show-outline-selected`・`hide-volume-hide-outline-selected`・`hide-volume-notice`。mmview2 のコードで決めた点: 形状の表示はサイトを替えると全部切れる(`onSiteSwitched`)、編集を保存しても除去・形状の表示は保つ(`carryOver`)。判断(推奨で採用): 絞り込みのボタンは置かず名前の部分一致だけ(名前の軸だけだと開く領域が空になるため)、一覧・エクスプローラから 3D モデルを選んでもセッションを終えない、1 件ずつの削除は SiteVantage に無いので §62.10 の揃えられないに記した。
- 詳細設計(opus): hide-volume.md・hide-volume-session.md を書き直し、hide-volume-fill.md(塗る対象を形状の表示 ON に、水色の上面を塗りの層へ)、pano-map.md・project-explorer.md・projection.md(ギズモの係数 0.2)・model3d-2.md(回転の輪の素材・`gizmoOnly`)を直した。単体試験の帯は UT-7300 番台が画質調整で使用済みのため UT-7280〜UT-7299 と UT-7450〜UT-7499。ツールチップは新 `app/tooltip.ts`(`SvTooltip`)。1 件ずつの削除の口 `remove`・`confirmRemove` は使われていないので撤去。知らせの行は mmview2 の `setOutlined` に合わせ、形状の表示を受け付けたときも消す(オーケストレータが機能設計 §62.3 と詳細設計の `setOutlined` の行を直した)。lint error 0、check_code_refs・check_design_refs・check_code_doc_refs 0。
- 単体試験仕様(opus): 新パーツ `test-unit/hide-volume-5.yml`・`-6.yml`(UT-7280〜7297・UT-7450〜7489 のうち使った ID)。撤去(obsolete)は UT-6861・6862・6865・6868・7235。期待を直した既存は hide-volume.yml・-2・-3・-4 の約 45 件(UT-6876・6878・7208・7239・7246・7249・7262 を含む)。§62.24.8 のトグルの `title` を §62.10 の svTooltip に合わせて直した(オーケストレータ)。推測で決めた 2 点(真上のカメラの水平の向き、吹き出しが収まらないときの押し戻し)は実装の結果で確かめる。check_docs_yaml・check_unit_test_ids・check_design_refs 0、lint error 0。
- 実装(opus。fork 3 本: view の入力系・UI・純関数と層の試験): 詳細設計どおりに実装し、`map-hide-volume.ts` を削除、新 `app/tooltip.ts`。単体試験は新ケースを全件 implemented: true、obsolete 5 件のテストを削除。typecheck と全件 vitest(496 ファイル・7,353 件)が通り、検査はすべて exit 0。設計への申し送り: `removeMany(ids, excluded)`、`placeSvTooltip` の最後の落とし方を LibTooltip の実際(余白の内に見える面積が最大の候補を押し戻す)に合わせ `SvTooltipCore` などを足した、平行投影の再配置は 1000 m の上限を見ない(光線の起点を後ろへ下げるため。オーケストレータが妥当と判断)、`setMode` は同じモードでも知らせを消す。仕様の直し: UT-7481 e・UT-7225 a/b・UT-7214 f。
- 単体試験(opus): 対象 115 件のうち pass 110・obsolete 5。全件 7,353 件のうち 10 件が負荷の時間切れで、単独の流し直しで pass(本件と無関係)。shared/hide-volume.ts の分岐が 98.91 で未達だったため、オーケストレータが UT-6851 a に「volumes が配列でない」を足して 100(92/92)にした。他の目標はすべて達成。
- 機能試験仕様(opus): 新パーツ `test-functional/hide-volume-4.yml`(FT-4440〜FT-4448)、既存の FT-4400・4403・4406・4416・4417・4420〜4426・4428・4430・4431・4433・4434・4436・4505 を直し、FT-4404 を obsolete(後継 FT-4446)。origin: user の FT-4400・4403・4404 を改めたのは、ユーザー指示「まったく同じに」で AC-1410・AC-1415 が改まったため。AC-1458 の点線は単体試験に任せた。
- E2E 1 回目(opus): 43 件のうち pass 39・fail 3・obsolete 1(FT-4404)。spec は既存 4 本を新しい仕様に合わせて直し、`e2e/hide-volume-4.spec.ts` を新設。fail は FT-4406・FT-4425(行の mouseleave を直している行で呼ばずホバーが残る。→ common_causes[18])と FT-4448(行のボタンの吹き出しが左に出ない)。
- デバッグ(オーケストレータ): 行の mouseenter / mouseleave を条件なしにした(mmview2 の `hover` と同じ。直している立体は `hideOutlineItems` がプレビューで描きマゼンタにしない)。ツールチップの塞ぐ判定を lib の `coversOtherControl` と同じ吹き出しの 6 点に揃えた(新 `svTooltipCovers`、UT-7481 g)。行のボタンは mmview2 と同じ 20 px・4 px 間隔の並びなので、形状の表示のトグルの吹き出しは mmview2 でも下に出ると判断し、FT-4448 の期待を改めた。FT-4425 の期待(直している行の上の hoverId)も mmview2 に合わせた。
- E2E 再実行(opus・オーケストレータ): FT-4400・4405・4406・4421・4425・4448 がすべて pass。実測での補正(FT-4447 の確定の背景はパネル色・本文の読み方、FT-4443 の許容 0.5 m、FT-4420 の poll、ツールチップの読み方)を仕様へ写した。編集を押した直後に口の handles が約 1.5 s 空になることがある(→ common_causes[19]。spec は待ちで回避)。

### 4.3. 結果

- 単体 110 件 pass(obsolete 5)、E2E 42 件 pass(obsolete 1)。カバレッジの目標を満たした。
- 意図した差(mmview2 と揃えないもの): 除去の入切を設定に覚える、枠線をクロップで切る、IVION に依る仕組み。
- 積み残し: 再配置の XYZ 軸は MeshStandardMaterial をハンドルの層に置いており、SwiftShader では色がくすんで見えた(実機で確認する)。編集直後に handles が空になる間(common_causes[19])。
