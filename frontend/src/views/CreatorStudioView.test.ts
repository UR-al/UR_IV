import { afterEach, expect, it, vi } from 'vitest'
import { createSSRApp, h } from 'vue'
import { renderToString } from '@vue/server-renderer'
import CreatorStudioView from './CreatorStudioView.vue'
import { setViewMode } from '../composables/useViewMode'

afterEach(() => vi.unstubAllGlobals())

async function renderForms(tab: 'krea' | 'video', form: Record<string, unknown>) {
  const store = new Map([['creatorStudioForms.v1', JSON.stringify({ [tab]: form })]])
  const localStorage = { getItem: (key: string) => store.get(key) ?? null,
    setItem: (key: string, value: string) => store.set(key, value) }
  vi.stubGlobal('window', { localStorage })
  vi.stubGlobal('localStorage', localStorage)
  setViewMode('creator', tab)
  const app = createSSRApp(CreatorStudioView)
  app.component('Icon', { render: () => h('span') })
  return renderToString(app)
}

function generateIsDisabled(html: string, label: string) {
  const tag = [...html.matchAll(/(<button\b[^>]*>)([^<]*)<\/button>/g)]
    .find(([, , text]) => text.trim() === label)?.[1]
  expect(tag).toBeDefined()
  return /\bdisabled\b/.test(tag!)
}

it('enables a single-source Krea edit and raises old zero hires denoise to the supported minimum', async () => {
  const html = await renderForms('krea', { prompt: 'blue jacket', sourcePath: 'face.png', hires: true, hiresDenoise: 0 })
  expect(generateIsDisabled(html, 'Krea2 편집 생성')).toBe(false)
  const denoise = [...html.matchAll(/<input\b[^>]*>/g)].map(match => match[0]).find(input => input.includes('min="0.05"'))
  expect(denoise).toContain('value="0.05"')
  expect(generateIsDisabled(await renderForms('krea', { prompt: 'blue jacket' }), 'Krea2 편집 생성')).toBe(true)
})

it('accepts an image-only Ref2VA request and requires both media for PersonSwap', async () => {
  const html = await renderForms('video', { mode: 'ref2va', prompt: 'orbit', identityPath: 'face.png' })
  expect(generateIsDisabled(html, 'GENERATE REF2VA')).toBe(false)
  for (const n of [5, 22, 39, 56, 73, 90, 107, 124]) expect(html).toContain('>' + n + '</option>')
  expect(generateIsDisabled(await renderForms('video', { mode: 'person_swap', motionPath: 'walk.mp4' }), 'GENERATE PERSON_SWAP')).toBe(true)
  expect(generateIsDisabled(await renderForms('video', { mode: 'person_swap', motionPath: 'walk.mp4', identityPath: 'face.png' }), 'GENERATE PERSON_SWAP')).toBe(false)
})
