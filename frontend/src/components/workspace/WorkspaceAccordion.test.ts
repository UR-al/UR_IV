import { expect, it } from 'vitest'
import { nextTick } from 'vue'
import source from './WorkspaceAccordion.vue?raw'
import { compileSfc } from '../../testing/compileSfc'
import { byClass, byTag, mountFake } from '../../testing/fakeDomRenderer'

it('keeps the header visible outside the animated body and releases its controls when opened', async () => {
  const view = mountFake(compileSfc(source, 'workspace-accordion', {}), {
    id: 'references', title: '레퍼런스 · 합성', icon: 'sparkles', detail: '0 / 4장',
  })
  try {
    const header = byTag(view.root, 'button')[0]
    const body = byClass(view.root, 'ur-accordion')[0]
    expect(header.parent).toBe(body.parent)
    expect(header.props['aria-controls']).toBe(body.props.id)
    expect(body.props.inert).toBe(true)
    header.props.onClick()
    await nextTick()
    expect(header.props['aria-expanded']).toBe(true)
    expect(body.props['data-open']).toBe(true)
    expect(body.props.inert).toBe(false)
  } finally { view.unmount() }
})
