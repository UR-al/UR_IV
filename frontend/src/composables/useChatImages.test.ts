import { afterEach, expect, it, vi } from 'vitest'
import { useChatImages } from './useChatImages'

const { actions } = vi.hoisted(() => ({ actions: vi.fn() }))
vi.mock('../stores/widgetStore.js', () => ({ requestAction: actions }))
afterEach(() => { vi.unstubAllGlobals(); actions.mockReset() })

it('reserves slots across picker/paste events and appends files and gallery paths in order', async () => {
  vi.stubGlobal('FileReader', class {
    result = ''
    onload = () => {}
    readAsDataURL(file: File) {
      this.result = 'data:image/png;base64,' + file.name
      this.onload()
    }
  })
  vi.stubGlobal('Image', class {
    width = 10
    height = 10
    onload = () => {}
    set src(_src: string) { this.onload() }
  })
  const images = useChatImages()
  const file = (name: string) => ({ name, type: 'image/png' }) as File
  void images.addImageFiles([file('first'), file('second')])
  images.addImagePath('C:/gallery/third.png')
  const done = images.addImageFiles([file('fourth'), file('fifth')])
  expect(images.preparingImages.value).toBe(4)
  expect(images.attachments.value).toEqual([])
  await done
  expect(images.attachments.value).toEqual([
    'data:image/png;base64,first', 'data:image/png;base64,second', 'C:/gallery/third.png', 'data:image/png;base64,fourth',
  ])
  expect(images.preparingImages.value).toBe(0)
  expect(actions).toHaveBeenCalledWith('show_toast', expect.objectContaining({ type: 'warning' }))
})

it('clears queued images without overwriting the next draft and rejects remote URLs', async () => {
  const images = useChatImages()
  const pending = images.addImageFiles([{ name: 'old', type: 'image/png' } as File])
  images.clearImages()
  images.addImagePath('https://example.test/remote.png')
  images.addImagePath('C:/gallery/new.png')
  await pending
  expect(images.attachments.value).toEqual(['C:/gallery/new.png'])
  expect(images.preparingImages.value).toBe(0)
})

it('decodes extension-only OS drops and excludes unknown MIME types and oversized sources before reading', async () => {
  const read = vi.fn()
  vi.stubGlobal('FileReader', class {
    result = ''
    onload = () => {}
    readAsDataURL(blob: Blob) {
      read(blob)
      this.result = 'data:' + blob.type + ';base64,' + (blob.size === 3 ? 'bad' : 'good')
      this.onload()
    }
  })
  vi.stubGlobal('Image', class {
    width = 20
    height = 20
    onload = () => {}
    onerror = () => {}
    set src(value: string) { value.endsWith('good') ? this.onload() : this.onerror() }
  })
  vi.stubGlobal('document', { createElement: () => ({
    getContext: () => ({ drawImage() {} }), toDataURL: () => 'data:image/png;base64,decoded',
  }) })
  const untyped = (name: string, size: number) => ({ name, size, type: '',
    slice: (_from: number, _to: number, type: string) => ({ size, type }) }) as File
  const images = useChatImages()
  await images.addImageFiles([
    untyped('portrait.JPG', 4), untyped('unreadable.png', 3), untyped('other.svg', 10),
    { name: 'unknown.png', type: 'image/unknown-raster', size: 10 } as File,
    { name: 'spoofed.jpg', type: 'image/svg+xml', size: 10 } as File,
    { name: 'too-large.png', type: 'image/png', size: 20_000_001 } as File,
    { name: '', type: 'image/webp', size: 20_000_000 } as File,
  ])
  expect(read.mock.calls.map(([blob]) => blob.type)).toEqual(['image/jpeg', 'image/png', 'image/webp'])
  expect(images.attachments.value).toEqual(['data:image/png;base64,decoded', 'data:image/webp;base64,good'])
  const warnings = actions.mock.calls.map(([, payload]) => payload.msg)
  expect(warnings).toEqual(expect.arrayContaining([
    expect.stringContaining('형식'), expect.stringContaining('20MB'), expect.stringContaining('읽을 수 없습니다'),
  ]))
})
