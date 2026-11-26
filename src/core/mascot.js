// Lens Hub mascot: a pig wearing a bamboo copter, hugging a gold nugget (pure strings — used by the
// floating button and by scripts/make-icons.mjs). Animations: two quick sniffs (nostrils flare) every
// --sniff, copter spin, curly tail wag, gold glints + shine, gentle float, blink. Class "excited" =
// faster (hover); "static" = still frame (toolbar icons); prefers-reduced-motion stops everything.

export const PIG_CSS = `
.hg { --sniff: 3.4s; overflow: visible; }
.hg.excited { --sniff: 1.1s; }
.hg .float { animation: hg-float 3.2s ease-in-out infinite; }
.hg .prop { transform-box: view-box; transform-origin: 60px 6px; animation: hg-spin .32s linear infinite; }
.hg .blur { animation: hg-blur .32s linear infinite; }
.hg.excited .prop, .hg.excited .blur { animation-duration: .14s; }
.hg .tail { transform-box: view-box; transform-origin: 87px 86px; animation: hg-wag .9s ease-in-out infinite alternate; }
.hg.excited .tail { animation-duration: .35s; }
.hg .snout { transform-box: fill-box; transform-origin: 50% 60%; animation: hg-snout var(--sniff) ease-in-out infinite; }
.hg .nos { transform-box: fill-box; transform-origin: center; animation: hg-nos var(--sniff) ease-in-out infinite; }
.hg .air { animation: hg-air var(--sniff) ease-out infinite; opacity: 0; }
.hg .air.r { animation-name: hg-air-r; }
.hg .ears { transform-box: view-box; transform-origin: 60px 30px; animation: hg-ears var(--sniff) ease-in-out infinite; }
.hg .eyes { transform-box: fill-box; transform-origin: center; animation: hg-blink 5s infinite; }
.hg .spark { transform-box: fill-box; transform-origin: center; animation: hg-spark 2.4s ease-in-out infinite; transform: scale(0); }
.hg .spark.s2 { animation-delay: .6s; } .hg .spark.s3 { animation-delay: 1.2s; } .hg .spark.s4 { animation-delay: 1.7s; } .hg .spark.s5 { animation-delay: .3s; animation-duration: 3s; }
.hg .shine { animation: hg-shine 2.8s ease-in-out infinite; }
/* pose "thinking" (class on the svg): one hoof raised to the chin, scratching; eyes look up */
.hg .arm-t, .hg .sclera { display: none; }
.hg.thinking .arm-r { display: none; }
.hg.thinking .arm-t, .hg.thinking .sclera { display: inline; }
.hg.thinking .arm-t { transform-box: view-box; transform-origin: 77px 90px; animation: hg-scratch .55s ease-in-out infinite alternate; }
.hg .pupil { transition: transform .15s; }
.hg.thinking .pupil { transform: translate(.6px, -2.2px); }
.hg.thinking .pupil ellipse { rx: 2.8px; ry: 3.4px; }
@keyframes hg-scratch { from { transform: rotate(-5deg); } to { transform: rotate(4deg); } }
.hg.static *, .hg.paused * { animation-play-state: paused !important; }
.hg.static .spark { animation: none; transform: scale(.85); }
.hg.static .air { animation: none; opacity: 0; }
.hg.static .shine { animation: none; opacity: 0; }
.hg.static .prop { animation: none; transform: scaleX(1); }
.hg.static .blur { animation: none; opacity: 0; }
.hg.static .tail { animation: none; }

@keyframes hg-float { 0%, 100% { transform: translateY(0); } 50% { transform: translateY(-4px); } }
/* bamboo copter seen from the side: the blade's width follows |cos| of its turn */
@keyframes hg-spin { 0%, 100% { transform: scaleX(1); } 25% { transform: scaleX(.08); } 50% { transform: scaleX(-1); } 75% { transform: scaleX(-.08); } }
@keyframes hg-blur { 0%, 100% { opacity: .55; } 25%, 75% { opacity: .15; } 50% { opacity: .55; } }
/* curly tail: wags around its root, with a little curl */
@keyframes hg-wag { from { transform: rotate(-20deg) scale(1); } 50% { transform: rotate(0deg) scale(1.08); } to { transform: rotate(16deg) scale(1); } }
/* two quick sniffs ("hít hít"), then a pause */
@keyframes hg-snout { 0%, 18%, 100% { transform: translateY(0) scale(1); } 4%, 12% { transform: translateY(-1.2px) scale(1.07, 1.04); } 8% { transform: translateY(0) scale(.98); } }
@keyframes hg-nos { 0%, 18%, 100% { transform: scale(1); } 4%, 12% { transform: scale(1.6, 1.3); } 8% { transform: scale(.9, .95); } }
@keyframes hg-ears { 0%, 10%, 18%, 100% { transform: rotate(0); } 13% { transform: rotate(-2deg); } 15% { transform: rotate(1.5deg); } }
@keyframes hg-air { 0% { opacity: 0; transform: translateX(-5px); } 2% { opacity: .9; } 5% { opacity: 0; transform: translateX(3px); } 8% { opacity: 0; transform: translateX(-5px); } 10% { opacity: .9; } 13%, 100% { opacity: 0; transform: translateX(3px); } }
@keyframes hg-air-r { 0% { opacity: 0; transform: translateX(5px); } 2% { opacity: .9; } 5% { opacity: 0; transform: translateX(-3px); } 8% { opacity: 0; transform: translateX(5px); } 10% { opacity: .9; } 13%, 100% { opacity: 0; transform: translateX(-3px); } }
@keyframes hg-blink { 0%, 93%, 97%, 100% { transform: scaleY(1); } 95% { transform: scaleY(.1); } }
@keyframes hg-spark { 0%, 55%, 100% { transform: scale(0) rotate(0); opacity: 0; } 72% { transform: scale(1) rotate(45deg); opacity: 1; } 88% { transform: scale(.25) rotate(90deg); opacity: .6; } }
@keyframes hg-shine { 0% { transform: translateX(-28px); opacity: 0; } 8% { opacity: .85; } 38% { transform: translateX(36px); opacity: 0; } 100% { transform: translateX(36px); opacity: 0; } }

@media (prefers-reduced-motion: reduce) {
  .hg * { animation: none !important; }
  .hg .spark { transform: scale(.85); }
}
`;

// Full mascot, viewBox 120×120. uid keeps gradient / clip ids unique per copy.
export function pigSvg(uid, cls = "") {
  const star = "M0 -6 C1 -1.6 1.6 -1 6 0 C1.6 1 1 1.6 0 6 C-1 1.6 -1.6 1 -6 0 C-1.6 -1 -1 -1.6 0 -6Z";
  // rounded pig ear (left); the right one is its mirror
  const ear = `<path d="M38.5 33.5 C31 27 28.5 17 32 11.5 C35.5 7 45 14.5 52 25.5 Z" fill="#f7a3b7" stroke="#f08ba5" stroke-width="1.2" stroke-linejoin="round"/>
      <path d="M40.5 29.5 C35.5 24.5 34 18 36 15.2 C38.5 13 43.5 18.5 47.5 24.5 Z" fill="#ef7f9b"/>`;
  return `<svg class="hg ${cls}" viewBox="0 0 120 120" role="img" aria-label="Heo đội chong chóng tre ôm cục vàng">
  <defs>
    <radialGradient id="pk-${uid}" cx=".42" cy=".36" r=".75"><stop offset="0" stop-color="#ffe0e7"/><stop offset=".55" stop-color="#ffb6c6"/><stop offset="1" stop-color="#f28ea8"/></radialGradient>
    <linearGradient id="au-${uid}" x1="0" y1="0" x2="1" y2="1"><stop offset="0" stop-color="#fff3b0"/><stop offset=".35" stop-color="#ffd23f"/><stop offset=".72" stop-color="#f2a10c"/><stop offset="1" stop-color="#c47508"/></linearGradient>
    <clipPath id="cl-${uid}"><polygon points="42,84 48,74 60,71 72,74 79,83 76,94 64,99 50,98 43,92"/></clipPath>
  </defs>
  <g class="float">
    <g class="tail"><path d="M85 86 c9 -3 12 6 6.5 8 c-5.5 2 -7 -5 -0.5 -7 c4 -1 6 1.5 7.5 0" fill="none" stroke="#e57a93" stroke-width="2.4" stroke-linecap="round" stroke-linejoin="round"/></g>
    <ellipse cx="60" cy="83" rx="30" ry="24" fill="url(#pk-${uid})"/>
    <ellipse cx="47" cy="104" rx="7" ry="4.6" fill="#f7a3b7"/><ellipse cx="73" cy="104" rx="7" ry="4.6" fill="#f7a3b7"/>
    <ellipse cx="47" cy="106.5" rx="5" ry="2" fill="#d9718c"/><ellipse cx="73" cy="106.5" rx="5" ry="2" fill="#d9718c"/>
    <g class="copter">
      <rect x="58.7" y="7" width="2.6" height="18" rx="1.3" fill="#c9a25a" stroke="#9b7631" stroke-width=".8"/>
      <path d="M58.9 14.5 h2.2 M58.9 20 h2.2" stroke="#8a6a2a" stroke-width="1"/>
      <ellipse class="blur" cx="60" cy="6" rx="27" ry="2.6" fill="none" stroke="#c9a25a" stroke-width="1" stroke-dasharray="3 3" opacity=".4"/>
      <g class="prop">
        <path d="M60 5 C52 2.4 41 2.6 33.5 5.2 C33 6 33.6 6.8 34.2 7 C42 8.4 52 8 60 7 Z" fill="#e6c77f" stroke="#a8823c" stroke-width=".9" stroke-linejoin="round"/>
        <path d="M60 5 C68 2.4 79 2.6 86.5 5.2 C87 6 86.4 6.8 85.8 7 C78 8.4 68 8 60 7 Z" fill="#d9b468" stroke="#a8823c" stroke-width=".9" stroke-linejoin="round"/>
      </g>
      <ellipse cx="60" cy="6" rx="2.6" ry="2" fill="#b88d42" stroke="#8a6a2a" stroke-width=".8"/>
    </g>
    <g class="ears">
      ${ear}
      <g transform="translate(120 0) scale(-1 1)">${ear}</g>
    </g>
    <ellipse cx="60" cy="50" rx="31" ry="27" fill="url(#pk-${uid})"/>
    <ellipse cx="39" cy="57" rx="5.5" ry="3.2" fill="#ff8fab" opacity=".55"/><ellipse cx="81" cy="57" rx="5.5" ry="3.2" fill="#ff8fab" opacity=".55"/>
    <g class="eyes">
      <g class="sclera" fill="#fff" stroke="#3a2230" stroke-width=".9"><ellipse cx="47" cy="45" rx="5.2" ry="6.2"/><ellipse cx="73" cy="45" rx="5.2" ry="6.2"/></g>
      <g class="pupil"><ellipse cx="47" cy="45" rx="3.3" ry="4.1" fill="#3a2230"/><ellipse cx="73" cy="45" rx="3.3" ry="4.1" fill="#3a2230"/>
      <circle cx="48.3" cy="43.4" r="1.25" fill="#fff"/><circle cx="74.3" cy="43.4" r="1.25" fill="#fff"/></g></g>
    <path class="air" d="M36 52 q-4 4 0 8 M31 54 q-3 2.5 0 5" fill="none" stroke="#9fc4e8" stroke-width="1.6" stroke-linecap="round"/>
    <path class="air r" d="M84 52 q4 4 0 8 M89 54 q3 2.5 0 5" fill="none" stroke="#9fc4e8" stroke-width="1.6" stroke-linecap="round"/>
    <g class="snout">
      <ellipse cx="60" cy="57" rx="13" ry="9.5" fill="#ffb0c0" stroke="#e57a93" stroke-width="1.6"/>
      <ellipse class="nos" cx="55" cy="57" rx="2.3" ry="3.5" fill="#b8456a"/>
      <ellipse class="nos" cx="65" cy="57" rx="2.3" ry="3.5" fill="#b8456a"/>
    </g>
    <path d="M55.5 68.5 q4.5 3.2 9 0" fill="none" stroke="#b8456a" stroke-width="1.6" stroke-linecap="round"/>
    <g class="gold">
      <polygon points="42,84 48,74 60,71 72,74 79,83 76,94 64,99 50,98 43,92" fill="url(#au-${uid})" stroke="#b06a06" stroke-width="1.3" stroke-linejoin="round"/>
      <polygon points="48,74 60,71 58,82 47,83" fill="#fff6c4" opacity=".75"/>
      <polygon points="60,71 72,74 70,84 58,82" fill="#ffd84d" opacity=".9"/>
      <polygon points="58,82 70,84 64,99 50,98" fill="#e89800" opacity=".55"/>
      <polygon points="70,84 79,83 76,94 64,99" fill="#c97c00" opacity=".45"/>
      <g clip-path="url(#cl-${uid})"><polygon class="shine" points="44,104 51,104 61,64 54,64" fill="#fff"/></g>
    </g>
    <ellipse cx="42" cy="86" rx="6.5" ry="9.5" transform="rotate(-28 42 86)" fill="#ffb6c6" stroke="#f08ba5" stroke-width="1.2"/>
    <ellipse cx="46.5" cy="91.5" rx="3.2" ry="2.4" fill="#d9718c"/>
    <g class="arm-r"><ellipse cx="78" cy="86" rx="6.5" ry="9.5" transform="rotate(28 78 86)" fill="#ffb6c6" stroke="#f08ba5" stroke-width="1.2"/>
      <ellipse cx="73.5" cy="91.5" rx="3.2" ry="2.4" fill="#d9718c"/></g>
    <g class="arm-t"><path d="M77 91 L68.5 76" fill="none" stroke="#f08ba5" stroke-width="13" stroke-linecap="round"/>
      <path d="M77 91 L68.5 76" fill="none" stroke="#ffb6c6" stroke-width="10.6" stroke-linecap="round"/>
      <ellipse cx="66.2" cy="73.6" rx="3.6" ry="2.7" transform="rotate(-30 66.2 73.6)" fill="#d9718c"/></g>
    <g fill="#fff7cf" stroke="#e7a400" stroke-width=".8">
      <g transform="translate(84 71)"><path class="spark" d="${star}"/></g>
      <g transform="translate(37 101) scale(.7)"><path class="spark s2" d="${star}"/></g>
      <g transform="translate(66 106) scale(.6)"><path class="spark s3" d="${star}"/></g>
      <g transform="translate(53 79) scale(.55)"><path class="spark s4" d="${star}"/></g>
      <g transform="translate(90 96) scale(.8)"><path class="spark s5" d="${star}"/></g>
    </g>
  </g>
</svg>`;
}

// Toolbar version, viewBox 32×32: face with round ears, bamboo copter, the nugget, one glint.
export function pigMiniSvg(uid) {
  return `<svg viewBox="0 0 32 32" role="img" aria-label="Icon Lens Hub">
  <defs><linearGradient id="ma-${uid}" x1="0" y1="0" x2="1" y2="1"><stop offset="0" stop-color="#fff0a0"/><stop offset=".45" stop-color="#ffc928"/><stop offset="1" stop-color="#d38a00"/></linearGradient></defs>
  <rect x="15.1" y="2.6" width="1.8" height="6" rx=".9" fill="#c9a25a"/>
  <path d="M16 2 C12 .8 7.5 1 5 2.2 C5 3 5.6 3.4 6 3.4 C9.5 4 13 3.8 16 3.4 Z M16 2 C20 .8 24.5 1 27 2.2 C27 3 26.4 3.4 26 3.4 C22.5 4 19 3.8 16 3.4 Z" fill="#dcb86a" stroke="#a8823c" stroke-width=".6" stroke-linejoin="round"/>
  <path d="M8.6 11 C6 8.6 5.6 5.4 7 4.4 C8.6 3.6 12 6.4 13.8 8.6 Z M23.4 11 C26 8.6 26.4 5.4 25 4.4 C23.4 3.6 20 6.4 18.2 8.6 Z" fill="#f598b0"/>
  <circle cx="16" cy="16.5" r="10.2" fill="#ffb3c4"/>
  <circle cx="12" cy="14" r="1.5" fill="#3a2230"/><circle cx="20" cy="14" r="1.5" fill="#3a2230"/>
  <ellipse cx="16" cy="19" rx="5.4" ry="3.9" fill="#ff98b0" stroke="#d9617f" stroke-width="1"/>
  <ellipse cx="14" cy="19" rx="1.1" ry="1.6" fill="#a83a5e"/><ellipse cx="18" cy="19" rx="1.1" ry="1.6" fill="#a83a5e"/>
  <polygon points="18.5,24.5 21.5,20.5 26.5,19.5 30.8,22.3 30.2,28.2 25,31 19.6,29.2" fill="url(#ma-${uid})" stroke="#a86200" stroke-width="1" stroke-linejoin="round"/>
  <polygon points="21.5,20.5 26.5,19.5 25.6,24.6 20.6,24.8" fill="#fff6c4" opacity=".7"/>
  <path d="M28 12 C28.4 13.6 28.6 13.8 30.2 14.2 C28.6 14.6 28.4 14.8 28 16.4 C27.6 14.8 27.4 14.6 25.8 14.2 C27.4 13.8 27.6 13.6 28 12Z" fill="#fff7cf" stroke="#e7a400" stroke-width=".6"/>
</svg>`;
}
