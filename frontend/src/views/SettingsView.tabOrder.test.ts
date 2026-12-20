import { afterEach, expect, it, vi } from 'vitest'
import { createSSRApp, h } from 'vue'
import { renderToString } from '@vue/server-renderer'
import SettingsView from './SettingsView.vue'

afterEach(() => vi.unstubAllGlobals())

async function renderSettings(saved: string[] = []) {
  const localStorage = { getItem: (key: string) => key === 'tabOrder' ? JSON.stringify(saved) : null }
  vi.stubGlobal('localStorage', localStorage)
  vi.stubGlobal('window', { localStorage })
  const app = createSSRApp(SettingsView)
  app.component('Icon', { render: () => h('span') })
  return renderToString(app)
}

function tabLabels(html: string) {
  return [...html.matchAll(/<span class="name"[^>]*>([^<]*)<\/span>/g)].map(match => match[1])
}

it('includes all SPA tabs in the default order and documents Ctrl+S as saving a copy', async () => {
  const html = await renderSettings()
  expect(tabLabels(html)).toEqual([
    'T2I', 'I2I', 'Inpaint', 'Event Gen', 'Search', 'Batch / Upscale', 'Gallery', 'XYZ Plot',
    'PNG Info', 'Favorites', 'LoRA 조합', 'Settings', 'Editor', 'Creator Studio', '대화 (Chat)',
  ])
  expect(html).toMatch(/편집 사본 저장 \(원본 보존\)<\/span><kbd[^>]*>Ctrl \+ S<\/kbd>/)
})

it('keeps the saved relative order and appends missing tabs exactly once', async () => {
  const labels = tabLabels(await renderSettings(['Favorites', 'Gallery', '대화', 'Gallery']))
  expect(labels.slice(0, 3)).toEqual(['Favorites', 'Gallery', '대화 (Chat)'])
  expect(labels).toContain('Creator Studio')
  expect(labels).toContain('Editor')
  expect(labels).toContain('LoRA 조합')
  expect(labels).toHaveLength(15)
})
