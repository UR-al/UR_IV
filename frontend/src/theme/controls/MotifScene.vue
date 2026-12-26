<template>
  <svg class="panorama" aria-hidden="true" viewBox="0 0 320 152" preserveAspectRatio="xMaxYMin meet" focusable="false" xmlns="http://www.w3.org/2000/svg">
  <defs>
   <linearGradient :id="id + '-orbit'" x1="0" y1=".5" x2="1" y2=".5">
    <stop stop-color="#9774e0" stop-opacity="0"/><stop offset=".4" stop-color="#a591ef" stop-opacity=".85"/><stop offset=".74" stop-color="#e2dafa"/><stop offset="1" stop-color="#8875ce" stop-opacity=".08"/>
   </linearGradient>
   <radialGradient :id="id + '-luster'">
    <stop stop-color="#fcfcff"/><stop offset=".13" stop-color="#e3d7ff" stop-opacity=".95"/><stop offset=".5" stop-color="#ae94ff" stop-opacity=".34"/><stop offset="1" stop-color="#ae94ff" stop-opacity="0"/>
   </radialGradient>
   <radialGradient :id="id + '-solar'">
    <stop offset=".81" stop-color="#0a0a1e" stop-opacity=".06"/><stop offset=".91" stop-color="#ad98ff" stop-opacity=".19"/><stop offset="1" stop-color="#b4adff" stop-opacity="0"/>
   </radialGradient>
   <linearGradient :id="id + '-surface'" x2=".03" y2="1">
    <stop stop-color="#bff9ee" stop-opacity=".5"/><stop offset=".68" stop-color="#3ccec7" stop-opacity=".08"/><stop offset="1" stop-color="#088d97" stop-opacity="0"/>
   </linearGradient>
   <linearGradient :id="id + '-back'" gradientUnits="userSpaceOnUse" x1="40" y1="-24" x2="43" y2="39">
    <stop stop-color="#599ea7"/><stop offset=".09" stop-color="#246177"/><stop offset=".23" stop-color="#103f53"/><stop offset=".59" stop-color="#041629"/><stop offset="1" stop-color="#0e4c56"/>
   </linearGradient>
   <linearGradient :id="id + '-chin'" x2=".17" y2="1">
    <stop stop-color="#144359"/><stop offset=".31" stop-color="#32627b"/><stop offset=".76" stop-color="#589ea7"/><stop offset="1" stop-color="#90cac4"/>
   </linearGradient>
   <linearGradient :id="id + '-flipper'" x1=".68" y1=".1" x2=".4" y2=".98">
    <stop stop-color="#1c4c5d"/><stop offset=".4" stop-color="#103144"/><stop offset=".9" stop-color="#438797"/><stop offset="1" stop-color="#a2d4d3"/>
   </linearGradient>
   <linearGradient :id="id + '-silver'">
    <stop stop-color="#197588"/><stop offset=".52" stop-color="#7fd7cc"/><stop offset=".78" stop-color="#e5fff4"/><stop offset="1" stop-color="#27899c"/>
   </linearGradient>
   <radialGradient :id="id + '-hearth'">
    <stop stop-color="#ffeab2" stop-opacity=".82"/><stop offset=".23" stop-color="#ffb35c" stop-opacity=".64"/><stop offset=".58" stop-color="#ff7d2a" stop-opacity=".16"/><stop offset="1" stop-color="#ff590c" stop-opacity="0"/>
   </radialGradient>
   <radialGradient :id="id + '-paper'" cx=".46" cy=".52" r=".61">
    <stop stop-color="#fff8bd"/><stop offset=".5" stop-color="#ffc47f"/><stop offset=".8" stop-color="#ed8050"/><stop offset="1" stop-color="#963529"/>
   </radialGradient>
   <linearGradient :id="id + '-russet'" x1=".5" x2=".45" y2="1">
    <stop stop-color="#bc6652"/><stop offset="1" stop-color="#d99581" stop-opacity=".12"/>
   </linearGradient>
   <g :id="id + '-chochin'">
    <circle r="37" :fill="'url(#' + id + '-hearth)'"/>
    <path d="M-8-16C-18-14-18 13-8 16H8C18 13 18-14 8-16Z" :fill="'url(#' + id + '-paper)'" stroke="#ffa968" stroke-width=".7"/>
    <path d="M-10-14Q-14 0-10 14M10-14Q14 0 10 14M-4-15Q-6 1-4 15M4-15Q6 1 4 15" fill="none" stroke="#ae4e32" stroke-width=".58" opacity=".42"/>
    <path d="M-11-11Q0-12 11-11M-13.4-7Q0-8 13.4-7M-14.6-2H14.6M-14.5 2H14.5M-13.5 7Q0 8 13.5 7M-11.5 11Q0 12 11.5 11" fill="none" stroke="#8d3825" stroke-width=".68" opacity=".53"/>
    <path d="M-8-19H8V-15H-8ZM-8 15H8V18H-8Z" fill="#562727" stroke="#ee995e" stroke-width=".72"/>
    <path d="M-5 20H5M0 18v14M-1 24l-.7 9M1.1 24l.8 9" fill="none" stroke="#f5975d" stroke-width=".78"/>
    <circle cy="22.4" r="1.4" fill="#f9bc77"/>
   </g>
   <g :id="id + '-petal'">
    <path d="M.5 4C-5 4-6-2-3-5L-2-6-.7-5 1-6.6Q5-5 4-1T.5 4Z"/>
   </g>
   <g :id="id + '-blossom'">
    <use :href="'#' + id + '-petal'" transform="translate(0 -3.8)"/>
    <use :href="'#' + id + '-petal'" transform="rotate(72) translate(0 -4.5)" opacity=".75"/>
    <use :href="'#' + id + '-petal'" transform="rotate(144) translate(0 -5)" opacity=".94"/>
    <use :href="'#' + id + '-petal'" transform="rotate(216) translate(0 -4.4)" opacity=".78"/>
    <use :href="'#' + id + '-petal'" transform="rotate(288) translate(0 -4.3)" opacity=".9"/>
    <circle r="3.3" fill="#fbddcd" opacity=".75"/>
    <path d="M0 0L2-5 M0 0L-4-2M0 0L4 2M0 0L-1 3M0 0L-2-5" stroke="#692a32" stroke-width=".72" opacity=".66"/>
   </g>
  </defs>
  <g class="world sky" v-if="skin === 'cosmos'">
   <image :href="skyArt" x="0" y="-7" width="320" height="180" opacity=".85"/>
   <image :href="cosmosArt" x="64" y="-21" width="246" height="138.375" style="mix-blend-mode:screen;mask-image:linear-gradient(90deg,transparent,black 30%,black 88%,transparent)" opacity=".86"/>
   <circle cx="237" cy="43" r="36.45" fill="#0b0b1d"/>
   <circle cx="237" cy="43" r="40.7" :fill="'url(#' + id + '-solar)'"/>
   <g class="arc-lines" fill="none" :stroke="'url(#' + id + '-orbit)'">
     <path d="M89 89Q198 99 333 5" stroke-width=".95"/>
     <path d="M162 82Q244 68 325 11M91 96Q162 102 219 75M271 56Q276 53 278 51" stroke-width=".6" opacity=".61"/>
     <path d="M137 64Q165 61 200.8 45.5 M261 15.5Q279 3.5 290-4" stroke-width=".65" opacity=".47"/>
   </g>
   <path d="M201 50A36.7 36.7 0 0 1 269 25" stroke="#f8f3ff" stroke-width="1.25" fill="none" opacity=".87"/>
   <circle cx="217" cy="12.2" r="9" :fill="'url(#' + id + '-luster)'"/>
   <g fill="#f5edff">
    <circle cx="171" cy="32" r="1.25"/><circle cx="146" cy="43" r=".9"/><circle cx="165" cy="71" r=".7"/>
    <circle cx="185" cy="17" r=".8"/><circle cx="285" cy="53" r="1.25"/><circle cx="305" cy="72" r=".88"/>
    <circle cx="258" cy="85" r=".92"/><circle cx="153" cy="21" r=".58"/><circle cx="300" cy="12" r=".8"/>
    <path d="m186 54 .83 3.15L190 58l-3.17.85L186 62l-.85-3.15L182 58l3.15-.85Z"/>
   </g>
   <g class="run-star">
    <path d="M0 0Q-14 6-47 16Q-22 10 0 1Z" :fill="'url(#' + id + '-orbit)'"/>
    <circle r="9" :fill="'url(#' + id + '-luster)'"/><circle r="2.25" fill="#f4f0ff"/>
   </g>
  </g>
  <g class="world garden" v-if="skin === 'botanical'">
   <image :href="botanicalArt" x="16" y="-46" width="340" height="191.25" opacity=".99"/>
   <g fill="#ffdf8f" class="dust">
    <circle cx="201" cy="27" r="1.4"/><circle cx="167" cy="56" r="1"/><circle cx="274" cy="68" r=".82"/>
    <circle cx="183" cy="41" r=".8"/><circle cx="161" cy="14" r=".67"/><circle cx="294" cy="22" r="1.2"/>
    <circle cx="197" cy="70" r=".65"/><circle cx="225" cy="8" r=".77"/>
   </g>
   <g transform="translate(315 76) rotate(-8)">
    <g class="sprig">
     <path d="M27 4Q-49 6-105-11" fill="none" stroke="#9ba75c" stroke-width="1.15"/>
     <path d="M-45 0Q-55-6-47-22Q-36-17-45 0M-66-3Q-79-3-90-22Q-67-20-66-3M-17 3Q-23-16 5-27Q-4-3-17 3" fill="#739056"/>
     <path d="M-46-1Q-55-4-74 13Q-56 15-46-1M-85-9Q-111-24-127-17Q-112-5-85-9" fill="#adc16e"/>
     <path d="M-46 0Q-43-12-47-22M-66-3Q-75-15-90-22M-17 3Q-6-6 5-27M-85-9Q-108-16-127-17M-46-1Q-62 6-74 13" stroke="#f3edb7" stroke-width=".75" opacity=".45" fill="none"/>
    </g>
   </g>
  </g>
  <g class="world deep" v-if="skin === 'abyssal'">
   <image :href="abyssalArt" x="16" y="-15" width="357" height="201" opacity=".85"/>
   <path d="M86-5H320V129H82Z" :fill="'url(#' + id + '-surface)'" opacity=".15"/>
   <path d="M201-9H235L137 116H90ZM248-2H255L166 113H155ZM268-4H301L230 127H181Z" :fill="'url(#' + id + '-surface)'" opacity=".42"/>
   <g class="diver">
    <g transform="translate(236 42) rotate(-12) scale(.344)">
     <path d="M34 22 70 2Q84 24 94 78Q74 75 34 22Z" fill="#0f3c54"/>
     <g class="fluke" transform="translate(-158 18)">
      <path d="M2 3C-7 8-25 21-29 33Q-36 27-39 15Q-36-4-22-7C-32-9-60-24-66-44Q-47-34-32-33Q-13-32-5-20L7-7Z" fill="#09253d"/>
      <path d="M-66-44Q-47-34-32-33Q-13-32-5-20L5-7" :stroke="'url(#' + id + '-silver)'" stroke-width="2" fill="none"/>
     </g>
     <path d="M-165 13C-137 8-128 11-105 4Q-88 0-69-10Q-65-13-67-17Q-60-18-50-13C-19-24 26-25 59-23C103-24 137-16 148-6Q154-1 153 4Q154 24 114 35C77 46 32 40-5 30Q-50 15-105 18C-120 19-137 20-165 23Z" :fill="'url(#' + id + '-back)'"/>
     <path d="M-17 27C32 26 55 12 79 15Q127 19 153 4Q154 24 114 35C77 46 32 40-17 27Z" :fill="'url(#' + id + '-chin)'"/>
     <path d="M-165 13C-137 8-128 11-105 4Q-88 0-69-10Q-65-13-67-17Q-60-18-50-13C-19-24 26-25 59-23C103-24 137-16 148-6Q154-1 153 4" fill="none" :stroke="'url(#' + id + '-silver)'" stroke-width="2.25"/>
     <path d="M85 14Q130 16 152 4M29 24Q113 36 151 9M34 29Q116 40 145 15M41 34Q106 43 138 22" fill="none" stroke="#0a253a" stroke-width="1.35" opacity=".84"/>
     <ellipse cx="83" cy="10" rx="4" ry="2.5" fill="#021823"/><circle cx="84" cy="9" r="1.5" fill="#e6f6fc"/>
     <g transform="translate(57 21) rotate(-7)"><g class="flipper">
      <path d="M7 1C-6 20-47 56-100 69Q-114 72-102 63C-82 52-67 15-26-2Q-14-9 7 1Z" :fill="'url(#' + id + '-flipper)'"/>
      <path d="M7 1C-6 20-47 56-100 69Q-110 70-105 66" stroke="#98d5d8" fill="none" stroke-width="1.8"/>
     </g></g>
    </g>
   </g>
   <g class="bubbles" fill="none" stroke="#c0f5f7" stroke-width=".8" opacity=".8">
    <circle cx="272" cy="19" r="1.8"/><circle cx="258" cy="11" r="1.1"/><circle cx="266" cy="15" r="1.05"/><circle cx="177" cy="79" r="1.4"/><circle cx="171" cy="74" r="2.1"/>
   </g>
   <g fill="#ddffff" opacity=".64"><circle cx="146" cy="33" r=".9"/><circle cx="163" cy="39" r=".8"/><circle cx="204" cy="20" r="1.2"/><circle cx="238" cy="74" r="1"/><circle cx="285" cy="57" r=".86"/><circle cx="142" cy="60" r="1.3"/></g>
  </g>
  <g class="world ember" v-if="skin === 'ember'">
   <image :href="emberArt" x="28" y="-48" width="330" height="186" opacity=".47"/>
   <path d="M85-8Q181 46 325 2" fill="none" stroke="#ce9462" stroke-width="1" opacity=".77"/>
   <g transform="translate(159 16)"><g class="pendant far"><path d="M0 0V18" stroke="#ffbf7d" stroke-width=".86"/><use :href="'#' + id + '-chochin'" transform="translate(0 25) scale(.47)"/></g></g>
   <g transform="translate(224 20.2)"><g class="pendant near"><path d="M0 0V17" stroke="#ffbf7d" stroke-width="1"/><use :href="'#' + id + '-chochin'" transform="translate(0 33) scale(1.06)"/></g></g>
   <g transform="translate(285 12.7)"><g class="pendant mid"><path d="M0 0V16" stroke="#ffbf7d" stroke-width=".9"/><use :href="'#' + id + '-chochin'" transform="translate(0 28) scale(.71)"/></g></g>
   <g fill="#ffd08b" class="sparks"><circle cx="188" cy="55" r=".95"/><circle cx="183" cy="62" r=".72"/><circle cx="195" cy="75" r="1.18"/><circle cx="253" cy="30" r=".95"/><circle cx="303" cy="71" r=".86"/></g>
  </g>
  <g class="world glacier" v-if="skin === 'glacier'">
   <g class="ice-range">
    <image :href="glacierArt" x="-56" y="-12" width="390" height="219.375"/>
   </g>
   <g transform="translate(281 19.7)">
     <g class="flag">
      <path d="M0 1V-13" stroke="#193c67" stroke-width="1.2"/>
      <path d="M0-13 12-10.1 0-6.3Z" fill="#1852a1"/>
     </g>
   </g>
   <g opacity=".94" fill="#fff" class="snow">
     <circle cx="170" cy="26" r="1.55"/><circle cx="209" cy="22" r=".98"/><circle cx="198" cy="53" r=".81"/><circle cx="281" cy="63" r="1.5"/><circle cx="275" cy="35" r="1.3"/><circle cx="232" cy="47" r="1"/>
   </g>
  </g>
  <g class="world washi" v-if="skin === 'washi'">
   <image :href="washiArt" x="20" y="-24" width="327" height="184"/>
   <circle cx="208" cy="42" r="25.2" :fill="'url(#' + id + '-russet)'" opacity=".82"/>
   <g class="branch">
    <path d="M330-22Q307-9 298 18L280 27Q276 36 261 40L246 47 222 51 195 69 223 53 245 51 274 40 289 27 305 19 320 1 334-4Z" fill="#422820"/>
    <path d="M249 49 247 32 228 21 246 29 245 15 250 29 259 36 249 32 253 46M271 37 267 18 285 5 270 20 273 32M222 52 216 42 203 39 219 41 225 52M286 26 285 51 272 69 289 52 292 22" fill="#603733"/>
    <path d="M185 63 202 64 212 60M295 12 280 8 268 9M252 32 262 27M239 49 233 63 225 73M300 14 304 35 312 42" fill="none" stroke="#39251f" stroke-width=".95"/>
    <g class="blossoms" fill="#bb4357">
      <use :href="'#' + id + '-blossom'" transform="translate(244 29) rotate(7) scale(.69)"/>
      <use :href="'#' + id + '-blossom'" transform="translate(253 32) rotate(-8) scale(.39)" fill="#b76261"/>
      <use :href="'#' + id + '-blossom'" transform="translate(273 17) rotate(-6) scale(.54)"/>
      <use :href="'#' + id + '-blossom'" transform="translate(264 40) rotate(12) scale(.87)" fill="#962841"/>
      <use :href="'#' + id + '-blossom'" transform="translate(220 52) rotate(-7) scale(.44)"/>
      <use :href="'#' + id + '-blossom'" transform="translate(209 59) rotate(33) scale(.62)" fill="#ce7972"/>
      <use :href="'#' + id + '-blossom'" transform="translate(201 65) rotate(-7) scale(.39)" fill="#b5575d"/>
      <use :href="'#' + id + '-blossom'" transform="translate(281 54) rotate(-9) scale(.53)"/>
      <use :href="'#' + id + '-blossom'" transform="translate(299 20) rotate(-4) scale(.68)" fill="#9f2e3d"/>
      <use :href="'#' + id + '-blossom'" transform="translate(302 30) rotate(-6) scale(.49)" fill="#be5a5f"/>
      <use :href="'#' + id + '-blossom'" transform="translate(233 61) rotate(-5) scale(.45)" fill="#cd6965"/>
    </g>
    <path d="M286 9q-6-9-6-4t6 4M189 64q-8-6-7-2t7 2M206 40q-5-6-6-3t6 3M246 16q-4-9-1-6t1 6" fill="#ad4854"/>
   </g>
   <g class="petals" fill="#b34f59"><path d="M202 44q-7-4-6 1t6-1M248 63q12-1 6 3t-6-3M184 52q-7-3-5 1t5-1"/></g>
  </g>
  </svg>
</template>

<script setup lang="ts">
import { useId } from 'vue'
import type { ArtworkSurfaceId } from '../artworkAssets'
import cosmosArt from '../hub/worlds/cosmos_krea2.webp'
import botanicalArt from '../hub/worlds/botanical_anima.webp'
import abyssalArt from '../hub/worlds/abyssal_qwen.webp'
import emberArt from '../hub/worlds/ember_krea2.webp'
import glacierArt from '../hub/worlds/glacier_anima.webp'
import washiArt from '../hub/worlds/washi_moss.webp'
import skyArt from '../hub/worlds/cosmos_anima.webp'

defineProps<{ skin: ArtworkSurfaceId }>()
// Settings can be kept alive while the quick menu is visible. Never share SVG fragment IDs.
const id = useId()
</script>

<style scoped>
.run-star { transform: translate(259px,48px) rotate(-6deg); }
@media (prefers-reduced-motion: no-preference) {
  :global(.motif-land:not(.still) .panorama) { --entrance: cubic-bezier(.18,.65,.23,1); }
  .panorama .world { animation: scene-in 320ms var(--entrance) backwards; }
  .run-star { animation: orbit 690ms var(--entrance) backwards; }
  .sprig { animation: unfurl 530ms var(--entrance) backwards; }
  .dust { animation: lift 660ms var(--entrance) backwards; }
  .diver { animation: dive 1010ms var(--entrance) backwards; }
  .flipper { animation: swim 860ms var(--entrance) backwards; }
  .bubbles { animation: lift 1s 90ms var(--entrance) backwards; }
  .pendant { animation: wind var(--time) var(--delay) ease-in-out backwards; }
  .far { --time: 1020ms; --delay: 0ms; --swing: 4deg; }
  .near { --time: 1170ms; --delay: 59ms; --swing: 6deg; }
  .mid { --time: 930ms; --delay: 118ms; --swing: 5deg; }
  .sparks { animation: lift 700ms var(--entrance) backwards; }
  .ice-range { animation: summit 430ms var(--entrance) backwards; }
  .flag { animation: plant 300ms 205ms var(--entrance) backwards; }
  .snow { animation: fall 760ms var(--entrance) backwards; }
  .branch { animation: ink 670ms var(--entrance) backwards; }
  .blossoms { animation: scene-in 420ms 190ms var(--entrance) backwards; }
  .petals { animation: fall 810ms var(--entrance) backwards; }
  :global(.motif-land.still .panorama g) { animation: none; }
}
@keyframes scene-in { from { opacity: .32; } }
@keyframes orbit {
  0% { transform: translate(145px,86px) rotate(12deg); opacity: 0; }
  33% { transform: translate(185px,78px) rotate(6deg); opacity: .9; }
  65% { transform: translate(221px,66px); }
}
@keyframes unfurl {
  0% { transform: rotate(7deg) scale(.88); opacity: .55; }
  71% { transform: rotate(-1.4deg); }
}
@keyframes lift { from { opacity: 0; transform: translate(-3px,12px); } }
@keyframes dive { from { opacity: .6; transform: translate(-19px,8px); } }
@keyframes swim { 49% { transform: rotate(16deg); } }
@keyframes wind {
  0% { transform: rotate(calc(-1 * var(--swing))); }
  42% { transform: rotate(calc(.69 * var(--swing))); }
  81% { transform: rotate(calc(-.15 * var(--swing))); }
}
@keyframes summit { from { opacity: .48; transform: translateY(13px); } }
@keyframes plant {
  0% { opacity: 0; transform: translateY(-8px); }
  77% { opacity: 1; transform: translateY(1px); }
}
@keyframes fall { from { opacity: 0; transform: translate(8px,-10px); } }
@keyframes ink { from { clip-path: inset(0 0 0 100%); } to { clip-path: inset(0); } }
</style>
