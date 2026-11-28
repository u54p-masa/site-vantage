// アプリのロゴ(機能設計 §2.5、詳細設計 §1.4)。白い角丸の板に小さな添え書きと、赤く太い右上がりの「SiteVantage」を重ねたレトロな意匠。
// 縁の荒さは SVG のフィルタ(太らせてから 2 段のノイズでずらす)で出す。ノイズの seed を固定し、毎回同じ形に描く。
// 字形は同梱の OFL のフォント(assets/fonts/Anton-Regular.woff2。OFL.txt を添える)で決め、環境のフォントに依らない。読めないときだけ Impact 系へ落ちる。
import { ChangeDetectionStrategy, Component } from '@angular/core';

@Component({
  selector: 'sv-logo',
  changeDetection: ChangeDetectionStrategy.OnPush,
  template: `
    <svg data-testid="app-logo" viewBox="0 0 600 240" role="img" aria-label="SiteVantage">
      <defs>
        <filter id="sv-logo-rough" x="-10%" y="-20%" width="120%" height="140%">
          <feMorphology in="SourceGraphic" operator="dilate" radius="1.2" result="fat" />
          <feTurbulence type="fractalNoise" baseFrequency="0.03" numOctaves="2" seed="7" result="warpNoise" />
          <feDisplacementMap in="fat" in2="warpNoise" scale="6" xChannelSelector="R" yChannelSelector="G" result="warped" />
          <feTurbulence type="fractalNoise" baseFrequency="0.08" numOctaves="3" seed="11" result="edgeNoise" />
          <feDisplacementMap in="warped" in2="edgeNoise" scale="8" xChannelSelector="R" yChannelSelector="G" />
        </filter>
        <filter id="sv-logo-shadow" x="-5%" y="-10%" width="110%" height="130%">
          <feDropShadow dx="0" dy="2" stdDeviation="3" flood-color="#000000" flood-opacity="0.18" />
        </filter>
      </defs>
      <rect class="board" x="30" y="34" width="540" height="176" rx="28" filter="url(#sv-logo-shadow)" />
      <text class="sub" x="60" y="76">3D SITE VIEWER</text>
      <g transform="rotate(-4 300 150)">
        <text class="main" x="300" y="182" text-anchor="middle" textLength="572" lengthAdjust="spacingAndGlyphs" filter="url(#sv-logo-rough)">SiteVantage</text>
      </g>
    </svg>
  `,
  styles: `
    @font-face { font-family: 'SV Logo Anton'; src: url('/assets/fonts/Anton-Regular.woff2') format('woff2'); font-display: block; }
    :host { display: block; }
    svg { display: block; width: 100%; height: auto; overflow: visible; }
    /* 板は両テーマで白(ロゴの意匠の一部で、テーマの地の色に従わない)。 */
    .board { fill: #ffffff; stroke: #000000; stroke-opacity: 0.12; }
    text { font-family: 'SV Logo Anton', Impact, 'Arial Black', sans-serif; }
    .sub { font-size: 20px; letter-spacing: 5px; fill: #333333; }
    .main { font-size: 112px; fill: #d7261e; }
  `,
})
export class AppLogo {}
