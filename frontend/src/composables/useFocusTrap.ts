import { toValue, watch, type MaybeRefOrGetter, type Ref } from 'vue'

const focusableSelector = 'button, a[href], input, select, textarea, summary, [tabindex], [contenteditable="true"]'

function tabStops(panel: HTMLElement): HTMLElement[] {
  return Array.from(panel.querySelectorAll<HTMLElement>(focusableSelector))
    .filter(el => el.tabIndex >= 0 && !el.matches(':disabled') && !el.closest('[inert]')
      && el.getClientRects().length > 0 && getComputedStyle(el).visibility === 'visible')
    // 양의 tabindex 가 있으면 브라우저는 먼저 숫자 순서로, 그 뒤 0인 요소를 문서 순서로 방문한다.
    .sort((a, b) => (a.tabIndex || Infinity) - (b.tabIndex || Infinity))
}

/** 컨테이너에는 tabindex="-1"을 준다. 조작할 항목이 없는 패널도 키보드 포커스를 받는다. */
export function useFocusTrap(
  containerRef: Readonly<Ref<HTMLElement | null>>,
  isOpen: MaybeRefOrGetter<boolean>,
  { returnFocusTo }: { returnFocusTo?: MaybeRefOrGetter<HTMLElement | null> } = {},
): void {
  watch(() => toValue(isOpen) ? containerRef.value : null, (panel, _prev, onCleanup) => {
    if (!panel) return
    const doc = panel.ownerDocument
    const opener = doc.activeElement as HTMLElement | null
    const first = tabStops(panel)[0] ?? panel
    first.focus()

    const trapTab = (e: KeyboardEvent) => {
      if (e.key !== 'Tab' || e.ctrlKey || e.altKey || e.metaKey || e.defaultPrevented) return
      const stops = tabStops(panel)
      const active = doc.activeElement
      const firstStop = stops[0] ?? panel
      const lastStop = stops[stops.length - 1] ?? panel
      if (!stops.includes(active as HTMLElement) || active === (e.shiftKey ? firstStop : lastStop)) {
        e.preventDefault()
        const target = e.shiftKey ? lastStop : firstStop
        target.focus()
      }
    }

    doc.addEventListener('keydown', trapTab)
    onCleanup(() => {
      doc.removeEventListener('keydown', trapTab)
      const target = toValue(returnFocusTo) ?? opener
      if (target?.isConnected) target.focus()
    })
  }, { immediate: true, flush: 'post' })
}
