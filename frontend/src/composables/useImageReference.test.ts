import { afterEach, describe, expect, it, vi } from 'vitest'
import { effectScope, nextTick, ref } from 'vue'
import { useImageReference } from './useImageReference'
import { readGalleryMetadata, type PictureInfo } from '../utils/galleryMetadata'
import { bumpMediaVersion, mediaVersion, resetMediaVersionsForTest } from '../utils/mediaVersions'

vi.mock('../utils/galleryMetadata', () => ({ readGalleryMetadata: vi.fn() }))
const read = vi.mocked(readGalleryMetadata)
const a = 'C:/photos/first.png'
const b = 'C:/photos/second.png'
const data = (path: string, prompt = ''): PictureInfo => ({ path, filename: path.split('/').pop()!, prompt })

function setup(current?: () => PictureInfo | null) {
  const scope = effectScope()
  const items = ref([a, b])
  const state = scope.run(() => useImageReference(() => items.value, current))!
  afterEachScope.push(() => scope.stop())
  return { ...state, items }
}
const afterEachScope: Array<() => void> = []
afterEach(() => {
  for (const dispose of afterEachScope.splice(0)) dispose()
  resetMediaVersionsForTest()
  read.mockReset()
})

describe('목록별 기준 이미지', () => {
  it('히스토리는 EXIF 선조회 없이 기준과 다른 이미지로만 비교한다', async () => {
    const history = setup()
    const gallery = setup(() => null)
    history.referenceAction(a)
    await nextTick()
    history.compareWith('c:\\photos\\FIRST.png')
    history.compareWith('C:/photos/sample.mp4')
    expect(history.compareOpen.value).toBe(false)
    history.referenceAction(b)
    await nextTick()
    expect(history.comparePaths.value).toEqual([a, b])
    expect(history.compareOpen.value).toBe(true)
    expect(gallery.referencePath.value).toBe('')
    expect(read).not.toHaveBeenCalled()
    history.items.value = ['c:\\photos\\FIRST.png']
    await nextTick()
    expect(history.compareOpen.value).toBe(false)
    expect(history.referencePath.value).toBe(a)
    history.referenceAction('c:\\photos\\FIRST.png')
    expect(history.referencePath.value).toBe('')
  })

  it('방금 읽은 정보는 재사용하고 같은 경로의 내용 버전이 바뀌면 다시 읽는다', async () => {
    const current = data(a, 'old')
    const { baseline, pin } = setup(() => current)
    pin(a)
    await nextTick()
    expect(baseline.value?.prompt).toBe('old')
    expect(read).not.toHaveBeenCalled()
    read.mockResolvedValueOnce(data(a, 'new'))
    bumpMediaVersion(a)
    await nextTick()
    expect(read).toHaveBeenCalledWith(a, mediaVersion(a))
    expect(baseline.value?.prompt).toBe('new')
  })

  it('늦게 도착한 이전 응답이 새 기준이나 삭제된 항목을 되살리지 않는다', async () => {
    let finish!: (result: PictureInfo) => void
    read.mockReturnValueOnce(new Promise(resolve => { finish = resolve }))
    const { baseline, referencePath, pin, items, compareWith, compareOpen } = setup(() => data(b))
    pin(a)
    await nextTick()
    pin(b)
    await nextTick()
    finish(data(a))
    await nextTick()
    expect(baseline.value?.path).toBe(b)
    compareWith(a)
    await nextTick()
    items.value = [a]
    await nextTick()
    expect(referencePath.value).toBe('')
    expect(baseline.value).toBeNull()
    expect(compareOpen.value).toBe(false)
  })
})
