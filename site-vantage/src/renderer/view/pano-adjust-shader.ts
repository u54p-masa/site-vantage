// パノラマの画質調整の GLSL(詳細設計 §68.5、機能設計 §68.3)。写真の球(pano-sphere.ts の PanoSphere)の断片シェーダに組み込む。
// PANO_ADJUST_DECLS(uniform の宣言と補助関数 rvcRelight)と PANO_ADJUST_SNIPPET(補正の本体)は mmview2 の pano-adjust-shader.ts
// (移植元 rvc-app2 の PanoAdjustService の DECLS / SNIPPET)の写しで、1 文字も変えていない(要件 REQ-1044。照合は UT-7318)。
// 本体が前提にする名前(map・vUv・color・blurStrength・rvcDepthAt)は、PanoSphere が組み込む側で用意する(PANO_ADJUST_ADAPTER と pano-sphere.ts の FRAGMENT)。
// IVION の素材への差し込み・目印 ANCHOR・自己点検(REQ_SHADER_TOKENS)は使わない(SiteVantage は写真を自前のシェーダで描くため)。

/** 補正の本体の先頭行(移植元の目印)。 */
export const PANO_ADJUST_TAG = '// rvc-pano-adjust';

/**
 * 補正の本体(移植元の SNIPPET)。断片シェーダの中で、正距円筒の写真 map の位置 vUv から引いた色 color(vec4)を補正して color.rgb へ書き戻す。
 */
export const PANO_ADJUST_SNIPPET = `${PANO_ADJUST_TAG}
	{
		vec3 c = clamp(color.rgb, 0.0, 1.0);
		const vec3 W = vec3(0.299, 0.587, 0.114);

		// (0) ノイズ除去。
		//
		// 明るさと色を分けて扱う。目は色の細かさをほとんど見分けられないので、
		// 暗部の赤や青の斑（JPEGが色を間引いて保存するために元から乗っている）は
		// 広く強く均してよい。明るさの方は輪郭や文字そのものなので、
		// **明るさが近い画素だけ**を選んで均す。
		//
		// 近い／遠いの尺度には、このパノラマで実測したノイズの大きさを使う。
		// 半径を変えた3重のリングを見るので、1画素ぶんの平均では消えない
		// 大きめの斑（低い周波数のムラ）にも届く。
		if (rvcDenoise > 0.0) {
			float lc = dot(c, W);
			float sN = max(rvcNoise, 0.004);

			// --- 色。半径を大きく取って広く均す。
			// JPEG は色を間引いて保存するため、色の斑は1画素ではなく十数画素にわたる
			// 低い周波数のムラになる。半径が小さいと、その斑の中で平均するだけで消えない。
			// 目は色の細かさを見分けられないので、ここは大きく取ってよい。
			float sC2 = 2.0 * (sN * 6.0) * (sN * 6.0);   // 強い輪郭だけ避ける（色がにじまないように）
			vec3 accC = c; float accCW = 1.0;
			for (int r = 0; r < 4; r++) {
				float rad = (r == 0) ? 2.0 : ((r == 1) ? 5.0 : ((r == 2) ? 9.0 : 14.0));
				for (int k = 0; k < 8; k++) {
					// リングごとに角度をずらし、放射状の筋が出ないようにする
					float a = float(k) * 0.7853981634 + float(r) * 0.3926990817;
					vec2 o = vec2(cos(a), sin(a)) * rad * rvcTexel;
					vec3 sc = texture2D(map, vUv + o).rgb;
					float dl = dot(sc, W) - lc;
					float wc = 1.0 / (1.0 + (dl * dl) / sC2);
					accC += sc * wc; accCW += wc;
				}
			}
			vec3 cSm = accC / accCW;

			// --- 明るさ。
			// 「面」か「輪郭・模様」かを、近所のばらつきで見分ける。
			// 面の上ではばらつきは実測ノイズと同じ程度になり、輪郭や模様の上では
			// それを大きく超える。面なら思い切って均し、輪郭なら元を残す。
			// 均すときは半径を広く取り（5テクセル）、明るさが近い画素だけを平均する。
			// 深度：同じ面（距離がほぼ同じ）の画素だけを仲間にする。
			// 扉と壁のように距離が違う所は、明るさが似ていても混ぜない。
			float dC = rvcDepthAt(vUv);
			float dTol = max(0.06, dC * 0.04);   // 距離の4%（最低6cm）まで同じ面とみなす
			float sL = sN * 2.5;
			float sL2 = 2.0 * sL * sL;
			float accL = lc; float accLW = 1.0;
			float sum1 = lc; float sum2 = lc * lc; float cnt = 1.0;
			for (int r = 0; r < 4; r++) {
				float rad = (r == 0) ? 1.0 : ((r == 1) ? 2.0 : ((r == 2) ? 3.5 : 5.0));
				float ws  = (r == 0) ? 1.0 : ((r == 1) ? 0.9 : ((r == 2) ? 0.7 : 0.5));
				for (int k = 0; k < 8; k++) {
					float a = float(k) * 0.7853981634 + float(r) * 0.3926990817;
					vec2 o = vec2(cos(a), sin(a)) * rad * rvcTexel;
					float sl = dot(texture2D(map, vUv + o).rgb, W);
					float dl = sl - lc;
					float wl = ws / (1.0 + (dl * dl) / sL2);
					if (dC > 0.0) { float dd = rvcDepthAt(vUv + o); if (dd > 0.0) wl *= 1.0 - smoothstep(dTol, dTol * 3.0, abs(dd - dC)); }
					accL += sl * wl; accLW += wl;
					if (r < 2) { sum1 += sl; sum2 += sl * sl; cnt += 1.0; }
				}
			}
			float lSm = accL / accLW;
			float lMean = sum1 / cnt;
			float lVar = max(0.0, sum2 / cnt - lMean * lMean);
			float ratio = lVar / (sN * sN + 1e-6);
			float flatness = 1.0 - smoothstep(2.0, 8.0, ratio);

			// 色だけを入れ替える。**明るさは元の画素の値に戻す**ので、輪郭も文字も動かない。
			vec3 chromaFixed = rvcRelight(cSm, dot(cSm, W), lc);
			c = mix(c, chromaFixed, rvcDenoise);

			// 面の上では強さのぶんだけ均し、輪郭の上ではほとんど触らない。
			float lOut = mix(lc, lSm, rvcDenoise * mix(0.15, 1.0, flatness));
			c = rvcRelight(c, dot(c, W), lOut);
		}

		// (1) シャープネス（アンシャープマスク）。
		// 元テクスチャから採り直すため、以降の階調処理の影響を受けない。
		if (rvcSharpen > 0.0) {
			vec3 b = (texture2D(map, vUv + vec2(rvcTexel.x, 0.0), blurStrength).rgb
			        + texture2D(map, vUv - vec2(rvcTexel.x, 0.0), blurStrength).rgb
			        + texture2D(map, vUv + vec2(0.0, rvcTexel.y), blurStrength).rgb
			        + texture2D(map, vUv - vec2(0.0, rvcTexel.y), blurStrength).rgb) * 0.25;
			// 中心はノイズ除去後の色を使う。生のテクスチャから採るとノイズを足し戻してしまう。
			c = clamp(c + (c - b) * rvcSharpen, 0.0, 1.0);
		}

		// (1c) 色かぶりの補正。写真ごとに測った各色の平均が灰色になるように掛ける（プリセットが入れる）。
		if (rvcWbGain != vec3(1.0)) {
			float lw = dot(c, W);
			vec3 cw = c * rvcWbGain;
			c = rvcRelight(cw, dot(cw, W), lw);   // 明るさは変えず、色だけ直す
		}

		// (2) 黒レベル・白レベル。写真が実際に使っている明るさの幅へ引き伸ばす。
		if (rvcBlack > 0.0 || rvcWhite < 1.0) {
			float span = max(1e-4, rvcWhite - rvcBlack);
			c = clamp((c - vec3(rvcBlack)) / span, 0.0, 1.0);
		}

		// (2b) 明暗の差を縮める。
		// 画素ごとではなく**周りの平均の明るさ**（縮小版から取る）を見て、暗い一帯は持ち上げ、
		// 明るい一帯は下げる。
		//
		// 注意が2つ。
		//  1. パノラマは32枚のタイルで、縮小版はタイルの中だけで平均される。タイルの縁で
		//     両側の平均が食い違い、線になって見える（実際に天井に線が出た）。縁に近づくほど
		//     平均の半径を小さくして、境目で両側が一致するようにする。
		//  2. 暗い一帯に明るさを**足す**と、黒が浮いて中の模様が平らになり、霧がかかったように
		//     見える（扉がそうなった）。一帯を**倍率で**動かし、中の模様の明暗比をそのまま保つ。
		if (rvcCompress > 0.0) {
			float lum = dot(c, W);
			vec2 edge = min(vUv, 1.0 - vUv);
			float edgeT = smoothstep(0.0, 0.18, min(edge.x, edge.y));   // 0=縁, 1=内側
			float bias = mix(1.0, 4.5, edgeT);
			// 周りの平均は、粗い段を1点で読むと段の格子がまだらに見える（実機で柱に斑が出た）。
			// 半テクセルずらした4点と、さらに粗い段を混ぜてなめらかにする。
			float lodW = exp2(bias) * rvcTexel.x;   // その段の1テクセル幅（元の座標で）
			vec2 ob = vec2(lodW * 0.5);
			float b4 = 0.25 * (dot(texture2D(map, vUv + vec2( ob.x,  ob.y), bias).rgb, W) + dot(texture2D(map, vUv + vec2(-ob.x,  ob.y), bias).rgb, W)
			                 + dot(texture2D(map, vUv + vec2( ob.x, -ob.y), bias).rgb, W) + dot(texture2D(map, vUv + vec2(-ob.x, -ob.y), bias).rgb, W));
			float base = 0.5 * (b4 + dot(texture2D(map, vUv, bias + 1.5).rgb, W));
			// 目標は「端だけ」動かす。明るい一帯（0.62 超）は下げ、暗い一帯（0.30 未満）は上げ、
			// 中間はそのまま。以前は全部を 0.45 へ寄せていたので、柱や壁の陰影まで平らになり
			// 白っぽく霞んだ（屋外の実機で確認）。
			float target = base;
			if (base > 0.62) target = base - (base - 0.62) * rvcCompress * 0.75;
			if (base < 0.30) target = base + (0.30 - base) * rvcCompress * 0.85;
			// 真っ黒（情報が無い）と真っ白は動かしすぎない
			float guard = smoothstep(0.0, 0.05, base) * (1.0 - smoothstep(0.94, 1.0, base));
			// 深度：周りの平均は面をまたいで取っているので、面の境目（距離が急に変わる所）では
			// 隣の面の明るさに引きずられて光が滲む。境目では効きを弱める。
			{
				float d0 = rvcDepthAt(vUv);
				if (d0 > 0.0) {
					float dv = 0.0;
					for (int k = 0; k < 4; k++) {
						vec2 o = (k == 0 ? vec2(1.0, 0.0) : (k == 1 ? vec2(-1.0, 0.0) : (k == 2 ? vec2(0.0, 1.0) : vec2(0.0, -1.0)))) * 8.0 * rvcTexel;
						float dk = rvcDepthAt(vUv + o);
						if (dk > 0.0) dv = max(dv, abs(dk - d0));
					}
					float tol = max(0.15, d0 * 0.10);
					guard *= 1.0 - 0.7 * smoothstep(tol, tol * 3.0, dv);
				}
			}
			// 下げる向きは 0.6 倍まで。それ以上下げると、明るい壁が灰色に沈む。
			float ratio = mix(1.0, clamp(target / max(base, 1e-3), 0.6, 3.5), guard);
			// 白く飛んでいる画素は下げない。中に模様が無いので、下げても灰色の板になるだけで
			// 白のままの方がまし。0.85 から効きを落とし 0.98 で止める。
			// 明暗の差を強く効かせているとき（屋外の日なた）は、白に近い所ももっと下げる。
			// 完全に飛んだ画素（0.995 以上）だけはそのまま。
			float gHi = smoothstep(0.5, 1.0, rvcCompress);
			if (ratio < 1.0) ratio = 1.0 + (ratio - 1.0) * (1.0 - smoothstep(mix(0.85, 0.93, gHi), mix(0.98, 0.995, gHi), lum));
			// 持ち上げは**その画素自身の明るさ**でも抑える。暗い一帯の中の明るい物（非常口の
			// 表示灯など）は、周りの平均が暗いために一帯ごと持ち上がって白く飛んでいた。
			// 下げる向きはそのまま（明るい一帯を下げるのが目的）。
			if (ratio > 1.0) ratio = 1.0 + (ratio - 1.0) * (1.0 - smoothstep(0.45, 0.80, lum));
			c = rvcRelight(c, lum, clamp(lum * ratio, 0.0, 1.0));

			// 深度：遠い面は光が弱く届くぶんだけ暗く写る（距離の二乗で弱まる）。
			// 明暗の差の一部として、遠い面をその分だけ持ち上げる。明るい画素は持ち上げない
			// （窓が白飛びする）。実測：窓のある向きで白飛び 0 のまま、遠い壁だけが上がる。
			// 遠い面の持ち上げは**暗い画素だけ**。明るい廊下では遠い壁まで持ち上がり、
			// 全体が白っぽく霞んだ（実機で確認）。基準 2m、上限 1.8 倍、0.25 から効きを落とす。
			float dz2 = rvcDepthAt(vUv);
			if (dz2 > 0.0) {
				float ld = dot(c, W);
				float gainD = clamp(pow(dz2 / 2.0, 0.6 * rvcCompress), 1.0, 1.8);
				gainD = 1.0 + (gainD - 1.0) * (1.0 - smoothstep(0.25, 0.50, ld));
				c = rvcRelight(c, ld, clamp(ld * gainD, 0.0, 1.0));
			}
		}

		// (3) シャドウ／ハイライト。明るさに応じた重みを掛け、暗い所・明るい所だけを動かす。
		// 各チャンネルを直接白へ寄せると色があせるため、**明るさ成分だけ**を動かし、
		// 元の色味の比率を保って戻す。
		if (rvcShadows > 0.0 || rvcHighlights > 0.0) {
			float lum = dot(c, W);
			float lum2 = lum;
			if (rvcShadows > 0.0) {
				// 最暗部は持ち上げない。そこには情報が無く、持ち上げると黒が浮いて
				// 画面全体が霞んだように見える（黒レベルが上がる）。
				// 効きの山を低中間調に置き、真っ黒付近は 0 にする。
				float m = pow(1.0 - lum, 2.0) * smoothstep(0.0, 0.10, lum);
				lum2 += rvcShadows * m * (1.0 - lum);
			}
			if (rvcHighlights > 0.0) {
				float m = pow(lum, 2.0);
				lum2 -= rvcHighlights * m * lum;
			}
			c = rvcRelight(c, lum, lum2);
		}

		// (4) 露出・中間調・コントラストは**明るさ成分だけ**に掛ける。
		// RGB それぞれに掛けると色が濁る（特にガンマ）。明るさを動かしてから
		// 元の色味の比率を保って戻すことで、色を変えずに階調だけを動かせる。
		float l0 = dot(c, W);
		float l = l0;

		// (4a) 自動補正。パノラマ自身の分布から作った単調な曲線を引く。
		// 単調なので階調の順序は入れ替わらず、色が破綻しない。
		if (rvcCurveStrength > 0.0) {
			float mapped = texture2D(rvcCurve, vec2(clamp(l, 0.0, 1.0), 0.5)).r;
			l = mix(l, mapped, rvcCurveStrength);
		}

		// 露出は**リニア空間**で掛ける。sRGB のまま掛けると中間調だけが不自然に伸びる。
		if (rvcBrightness != 1.0) {
			float lin = pow(max(l, 0.0), 2.2) * rvcBrightness;
			l = pow(max(lin, 0.0), 1.0 / 2.2);
		}

		// 中間調。白は白、黒は黒のまま、中間だけが動く。
		if (rvcGamma != 1.0) {
			l = pow(clamp(l, 0.0, 1.0), 1.0 / rvcGamma);
		}

		// コントラストは S 字カーブ。直線だと端がすぐ潰れる／飛ぶ。
		// 上げる側は smoothstep へ寄せ、下げる側は中間へ寄せる。どちらも 0 と 1 を保つ。
		if (rvcContrast != 1.0) {
			float x = clamp(l, 0.0, 1.0);
			if (rvcContrast > 1.0) {
				float sc = x * x * (3.0 - 2.0 * x);
				l = mix(x, sc, clamp(rvcContrast - 1.0, 0.0, 1.0));
			} else {
				l = mix(x, 0.5, clamp(1.0 - rvcContrast, 0.0, 1.0) * 0.6);
			}
		}

		// 明るさの変化ぶんだけ色を戻す（暗部で色が浮かないよう加算に寄せる）
		c = rvcRelight(c, l0, l);

		// (5) 彩度。明るさを保ったまま、色の付き方だけを変える。
		if (rvcSaturation != 1.0) {
			float lum = dot(c, W);
			c = mix(vec3(lum), c, rvcSaturation);
		}

		// (6) 黒の締め直し。ここまでの処理で黒が浮くと画面が霞んで見えるため、
		// 元画像で最も暗かったあたり(rvcBlackFloor)を黒へ戻す。
		if (rvcBlackFloor > 0.0) {
			float lf = dot(c, W);
			float lf2 = max(0.0, lf - rvcBlackFloor) / max(1e-4, 1.0 - rvcBlackFloor);
			c = rvcRelight(c, lf, lf2);
		}

		color.rgb = clamp(c, 0.0, 1.0);
	}
`;

/** uniform の宣言と補助関数(移植元の DECLS)。 */
export const PANO_ADJUST_DECLS = `uniform float rvcBrightness;
uniform float rvcGamma;
uniform float rvcContrast;
uniform float rvcSaturation;
uniform float rvcSharpen;
uniform vec2 rvcTexel;
uniform float rvcShadows;
uniform float rvcHighlights;
uniform float rvcBlack;
uniform float rvcWhite;
uniform sampler2D rvcCurve;
uniform float rvcCurveStrength;
uniform float rvcBlackFloor;
uniform float rvcDenoise;
uniform float rvcNoise;
uniform float rvcCompress;
uniform vec3 rvcWbGain;

/**
 * 明るさを l0 から l1 へ動かした結果を、色味を保ったまま返す。
 *
 * 比率 (l1/l0) で戻すと、ほぼ黒の画素では l0 が極端に小さいため
 * 何十倍にも増幅され、JPEG のわずかな色ノイズが虹色になって浮く。
 * そこで暗いところでは**加算**に寄せ、明るいところでのみ比率を使う。
 * 比率にも上限を設ける。
 */
vec3 rvcRelight(vec3 c, float l0, float l1) {
	float gain = (l0 > 1e-3) ? clamp(l1 / l0, 0.0, 4.0) : 1.0;
	vec3 mulc = c * gain;
	vec3 addc = c + (l1 - l0);
	float w = smoothstep(0.03, 0.15, l0);
	return clamp(mix(addc, mulc, w), 0.0, 1.0);
}
`;

/**
 * 移植元の本体が IVION の素材に在る前提で読む名前を、SiteVantage の写真の球で用意する(移植元の DEPTH_FN の置き換え)。
 * - rvcDepthAt: 写真の球は奥行きの画像を持たないので、常に 0(「距離なし」。本体は 0 のとき深度の分岐を飛ばす)。
 * - blurStrength: IVION のぼかしの段の上乗せ。写真の球はぼかさないので 0。
 * - rvcSample: texture2D の 2 引数・3 引数を、段を明示して引く形へ替える(写真は段を作って持ち、本体の 3 引数目は段の上乗せとして使う。
 *   2 引数は最も細かい段 0。視線の微分で段を選ばせると、正距円筒の経度の継ぎ目で粗い段を引いて縦の線が出るため)。
 * 本体の直前に `#define texture2D rvcSample` を置き、直後に `#undef` して three の既定(texture)へ戻す(PanoSphere の FRAGMENT)。
 */
export const PANO_ADJUST_ADAPTER = `const float blurStrength = 0.0;
float rvcDepthAt(vec2 uv) { return 0.0; }
vec4 rvcSample(sampler2D s, vec2 uv) { return textureLod(s, uv, 0.0); }
vec4 rvcSample(sampler2D s, vec2 uv, float lod) { return textureLod(s, uv, max(lod, 0.0)); }
`;

/** 補正の uniform の名前(移植元の差し込みが作る 17 個と、モードの入切 rvcOn)。 */
export const PANO_ADJUST_UNIFORMS: readonly string[] = [
  'rvcBrightness',
  'rvcGamma',
  'rvcContrast',
  'rvcSaturation',
  'rvcSharpen',
  'rvcTexel',
  'rvcShadows',
  'rvcHighlights',
  'rvcBlack',
  'rvcWhite',
  'rvcCurve',
  'rvcCurveStrength',
  'rvcBlackFloor',
  'rvcDenoise',
  'rvcNoise',
  'rvcCompress',
  'rvcWbGain',
  'rvcOn',
];
