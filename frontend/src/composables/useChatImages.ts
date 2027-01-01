import { getCurrentScope, onScopeDispose, ref } from 'vue'
import { requestAction } from '../stores/widgetStore.js'
import { MAX_CHAT_IMAGES } from '../utils/chatGeneration'

const MAX_IMAGE_BYTES = 20_000_000
const RASTER_EXTENSIONS: Record<string, string> = {
  png: 'image/png', jpg: 'image/jpeg', jpeg: 'image/jpeg', webp: 'image/webp',
  bmp: 'image/bmp', gif: 'image/gif', avif: 'image/avif', tif: 'image/tiff', tiff: 'image/tiff',
}
function rasterMime(file: File) {
  if (file.type) return /^image\/(?:png|jpe?g|webp|bmp|x-ms-bmp|gif|avif|tiff)$/i.test(file.type) ? file.type : ''
  const ext = /\.([a-z0-9]+)$/i.exec(file.name)?.[1]?.toLowerCase()
  return ext && Object.prototype.hasOwnProperty.call(RASTER_EXTENSIONS, ext) ? RASTER_EXTENSIONS[ext] : ''
}

async function prepareImage(file: File): Promise<string> {
  const source = await new Promise<string>((resolve, reject) => {
    const reader = new FileReader()
    reader.onload = () => resolve(String(reader.result))
    reader.onerror = () => reject(new Error('파일을 읽을 수 없습니다.'))
    reader.onabort = reader.onerror
    // Empty-MIME OS drops need a raster media type for the browser's image decoder.
    reader.readAsDataURL(file.type ? file : file.slice(0, file.size, rasterMime(file)))
  })
  const image = new Image()
  await new Promise<void>((resolve, reject) => {
    image.onload = () => resolve()
    image.onerror = () => reject(new Error('지원하는 이미지 형식인지 확인하세요.'))
    image.src = source
  })
  const scale = Math.min(1, 1024 / Math.max(image.width, image.height))
  if (scale === 1 && /^image\/(png|jpeg|webp|bmp)$/i.test(file.type)) return source
  const canvas = document.createElement('canvas')
  canvas.width = Math.max(1, Math.round(image.width * scale))
  canvas.height = Math.max(1, Math.round(image.height * scale))
  const context = canvas.getContext('2d')
  if (!context) throw new Error('이미지를 변환할 수 없습니다.')
  context.drawImage(image, 0, 0, canvas.width, canvas.height)
  return canvas.toDataURL(file.type === 'image/jpeg' ? 'image/jpeg' : 'image/png', 0.9)
}

/** Reserve slots before reading, so overlapping drop/paste operations keep order and stay within the same cap. */
export function useChatImages() {
  const attachments = ref<string[]>([])
  const preparingImages = ref(0)
  let revision = 0
  let queue = Promise.resolve()
  function warn(msg: string) { requestAction('show_toast', { type: 'warning', msg }) }
  function available() { return MAX_CHAT_IMAGES - attachments.value.length - preparingImages.value }
  function notifyLimit() { warn(`이미지는 최대 ${MAX_CHAT_IMAGES}장까지 첨부할 수 있습니다.`) }
  function enqueue(load: () => Promise<string> | string) {
    const current = revision
    preparingImages.value++
    queue = queue.then(async () => {
      if (current !== revision) return
      try {
        const image = await load()
        if (current === revision) attachments.value.push(image)
      } catch {
        if (current === revision) warn('이미지를 읽을 수 없습니다. 파일 형식을 확인하세요.')
      } finally {
        if (current === revision) preparingImages.value--
      }
    })
    return queue
  }
  function addImageFiles(files: readonly File[]) {
    const images = files.filter(rasterMime)
    if (images.length !== files.length) warn('첨부할 수 없는 이미지 형식이 있습니다.')
    const fitting = images.filter(file => (file.size ?? 0) <= MAX_IMAGE_BYTES)
    if (fitting.length !== images.length) warn('이미지 한 장의 크기는 최대 20MB입니다.')
    const accepted = fitting.slice(0, Math.max(0, available()))
    if (accepted.length !== fitting.length) notifyLimit()
    for (const file of accepted) enqueue(() => prepareImage(file))
    return queue
  }
  function addImagePath(path: string) {
    const normalized = path.replace(/\\/g, '/')
    if (!/^(?:[a-z]:\/|\/)/i.test(normalized) || !/\.(?:png|jpe?g|webp|bmp|tiff?)$/i.test(normalized)) return
    if (available() <= 0) { notifyLimit(); return }
    if (preparingImages.value) enqueue(() => normalized)
    else attachments.value.push(normalized)
  }
  function pasteImages(event: ClipboardEvent) {
    const items = Array.from(event.clipboardData?.items || []).filter(item => item.type.startsWith('image/'))
    if (!items.length) return
    event.preventDefault()
    void addImageFiles(items.map(item => item.getAsFile()).filter((file): file is File => !!file))
  }
  function clearImages() {
    revision++
    attachments.value = []
    preparingImages.value = 0
    queue = Promise.resolve()
  }
  if (getCurrentScope()) onScopeDispose(clearImages)
  return { attachments, preparingImages, addImageFiles, addImagePath, pasteImages, clearImages }
}
