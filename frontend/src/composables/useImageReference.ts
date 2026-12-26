import { computed, ref, shallowRef, watch } from 'vue'
import { isSameImagePath } from '../utils/imageDeleteResult'
import { isImage } from '../utils/mediaKind'
import { mediaVersion } from '../utils/mediaVersions'
import { readGalleryMetadata, type PictureInfo } from '../utils/galleryMetadata'

/** 목록마다 기준을 분리한다. 검색·정렬·페이지 이동은 원본 목록을 바꾸지 않는다. */
export function useImageReference(items: () => readonly string[], current?: () => PictureInfo | null) {
  const referencePath = ref('')
  const referenceInfo = shallowRef<PictureInfo | null>(null)
  const comparePaths = ref<[string, string]>(['', ''])
  const compareOpen = ref(false)

  function pin(path: string) {
    referencePath.value = !isImage(path) || isSameImagePath(path, referencePath.value) ? '' : path
  }
  function compareWith(path: string) {
    if (!referencePath.value || !path || !isImage(path) || isSameImagePath(path, referencePath.value)) return
    comparePaths.value = [referencePath.value, path]
    compareOpen.value = true
  }
  function referenceAction(path: string) {
    if (referencePath.value && !isSameImagePath(path, referencePath.value)) compareWith(path)
    else pin(path)
  }
  const contains = (path: string) => items().some(item => isSameImagePath(item, path))
  watch(() => referencePath.value && contains(referencePath.value), present => {
    if (present === false) referencePath.value = ''
  }, { flush: 'post' })
  watch(() => compareOpen.value && comparePaths.value.every(contains), present => {
    if (!present) compareOpen.value = false
  }, { flush: 'post' })

  // 히스토리는 패널이 없으므로 실제 비교를 열기 전까지 EXIF를 읽을 필요가 없다.
  if (current) {
    watch([referencePath, () => mediaVersion(referencePath.value)], async ([path, version], [previousPath], onCleanup) => {
      let valid = true
      onCleanup(() => { valid = false })
      referenceInfo.value = null
      if (!path) return
      // 같은 경로를 덮어쓴 경우 화면에 남은 이전 버전의 정보는 재사용하지 않는다.
      const known = path !== previousPath ? current() : null
      const value = known && isSameImagePath(known.path, path) && !known.unavailable
        ? { ...known } : await readGalleryMetadata(path, version)
      if (valid) referenceInfo.value = value
    })
  }
  const baseline = computed(() => isSameImagePath(referenceInfo.value?.path, referencePath.value) ? referenceInfo.value : null)
  return { referencePath, baseline, pin, compareOpen, comparePaths, compareWith, referenceAction }
}
