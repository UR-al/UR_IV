import { afterEach, describe, expect, it, vi } from 'vitest'
import { droppedImagePaths, importDroppedImage, newPaths } from './dropPaths'
import { getBackend } from '../bridge.js'

vi.mock('../bridge.js', () => ({ getBackend: vi.fn() }))
afterEach(() => vi.unstubAllGlobals())

describe('droppedImagePaths', () => {
  it('reads a same-origin Web media URL and preserves literal percent signs', () => {
    vi.stubGlobal('window', { location: new URL('https://studio.test/app') })
    const url = '/file?path=' + encodeURIComponent('D:/art%20/샘플#1.png') + '&t=1'
    expect(droppedImagePaths({ getData: () => url }).paths).toEqual(['D:/art%20/샘플#1.png'])
    expect(droppedImagePaths({ getData: () => 'https://another.test' + url }).paths).toEqual([])
  })

  it('imports original browser file bytes without re-encoding alpha', async () => {
    const editorPasteImage = vi.fn((_data, _mime, reply) => reply('{"path":"C:/temp/ref.png"}'))
    vi.mocked(getBackend).mockResolvedValue({ editorPasteImage } as any)
    const file = new File([new Uint8Array([0, 27, 255])], 'ref.png', { type: 'image/png' })
    expect(await importDroppedImage(file)).toBe('C:/temp/ref.png')
    expect(editorPasteImage).toHaveBeenCalledWith('ABv/', 'image/png', expect.any(Function))
  })
  it('QtWebEngine File 에는 path 가 없다 — undefined 를 넣지 않고 건너뛴 수를 센다', () => {
    const result = droppedImagePaths({
      files: [{ name: 'a.png', type: 'image/png' }, { name: 'b.jpg', type: 'image/jpeg' }],
      getData: () => '',
    })
    expect(result.paths).toEqual([])
    expect(result.unresolved).toBe(2)
  })

  it('path 가 있는 환경(Electron 류)이면 그 경로를 슬래시로 정규화해 쓴다', () => {
    const result = droppedImagePaths({
      files: [{ name: 'a.png', type: 'image/png', path: 'C:\\img\\a.png' }, { name: 'note.txt', type: 'text/plain', path: 'C:\\n.txt' }],
    })
    expect(result).toEqual({ paths: ['C:/img/a.png'], unresolved: 0 })
  })

  it('앱 안 히스토리·갤러리 카드의 text/plain 경로를 받는다 (file:/// 접두사 포함)', () => {
    expect(droppedImagePaths({ files: [], getData: () => 'C:/out/generated_1.png' }).paths)
      .toEqual(['C:/out/generated_1.png'])
    expect(droppedImagePaths({ files: [], getData: () => 'file:///D:/%ED%95%9C%EA%B8%80/x.webp' }).paths)
      .toEqual(['D:/한글/x.webp'])
  })

  it('이미지 경로가 아닌 텍스트는 무시하고 중복은 한 번만', () => {
    const text = 'hello world\nC:/a.png\nC:/a.png\nC:/doc.txt'
    expect(droppedImagePaths({ files: [], getData: () => text })).toEqual({ paths: ['C:/a.png'], unresolved: 0 })
  })

  it('dataTransfer 가 없거나 getData 가 던져도 빈 결과', () => {
    expect(droppedImagePaths(null)).toEqual({ paths: [], unresolved: 0 })
    expect(droppedImagePaths({ files: [], getData: () => { throw new Error('denied') } }))
      .toEqual({ paths: [], unresolved: 0 })
  })

  it('files 에 path 가 없으면 text/uri-list · text/plain 으로 폴백한다 (B-30)', () => {
    const result = droppedImagePaths({
      files: [{ name: 'a.png', type: 'image/png' }],
      getData: (mime: string) => mime === 'text/uri-list' ? 'file:///C:/img/a.png\n' : '',
    })
    expect(result).toEqual({ paths: ['C:/img/a.png'], unresolved: 0 })
  })

  it('확장자 뒤 ?query · #hash 를 제거하되 경로 내부 # 은 유지한다 (B-30)', () => {
    const result = droppedImagePaths({
      files: [],
      getData: () => 'file:///C:/art%231/a.png?v=3#top\nC:/art#2/b.webp?t=99',
    })
    expect(result).toEqual({ paths: ['C:/art#1/a.png', 'C:/art#2/b.webp'], unresolved: 0 })
  })
})

describe('newPaths', () => {
  it('이미 목록에 있는 경로와 빈 값을 뺀다', () => {
    expect(newPaths(['C:/a.png'], ['C:/a.png', '', 'C:/b.png', 'C:/b.png'])).toEqual(['C:/b.png'])
  })
})
