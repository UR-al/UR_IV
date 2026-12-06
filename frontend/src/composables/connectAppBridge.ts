import { initBridge, isWebAuthRejected } from '../bridge.js'

// 첫 1008은 initBridge()가 실패하기 직전에 온다. 연결 뒤에는 평소처럼 showNotification이 받는다.
export async function connectAppBridge(signal: AbortSignal, notify: (type: string, msg: string) => void) {
  const onAuthRejected = (event?: Event) => {
    const message = (event as CustomEvent<{ message?: string }> | undefined)?.detail?.message
    notify('error', message || '웹 세션 인증이 거부되었습니다. 인증 토큰이 포함된 주소로 다시 열어 주세요.')
  }
  if (isWebAuthRejected()) {
    onAuthRejected()
    return false
  }
  window.addEventListener('aistudio:bridge-auth-rejected', onAuthRejected, { signal })
  try {
    await initBridge()
    return !signal.aborted
  } catch (e) {
    console.error('[App] bridge init failed:', e)
    return false
  } finally {
    window.removeEventListener('aistudio:bridge-auth-rejected', onAuthRejected)
  }
}
