/**
 * 정적 이미지 에셋 import 선언 — Vite 가 번들·해시 경로로 변환한다.
 * tsconfig.json 이 `types: []` 이므로 최소 모듈 타입만 여기에 둔다.
 */
declare module '*.webp' {
  const src: string
  export default src
}
