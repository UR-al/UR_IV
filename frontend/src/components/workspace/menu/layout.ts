import type { ThemeSurface } from '../../../theme/presets'
import type { NavSection } from '../../../utils/navSections'

export type Skin = Exclude<ThemeSurface, 'flat'>
export type Cluster = 't2i' | 'tools' | 'batch'
export type Point = [number, number]
export interface MenuTab { name: string; title: string; icon: string }
export interface MenuEntry { key: string; code: string; subtitle: string; active: boolean }
export interface Shortcut extends MenuTab {
  route: string
  section?: NavSection
  hint: string
}

// Coordinates in the original 244 × 748 rail. Each group has its own viewport,
// so rearranging tabs and extra space on tall screens never stretch the artwork.
type Places = { t2i: [Point, Point, Point]; tools: [Point, Point, Point, Point]; batch: [Point, Point, Point, Point, Point, Point] }
export const layouts: Record<Skin, Places> = {
  cosmos: {
    t2i: [[66, 76], [77, 131], [178, 109]],
    tools: [[122, 313], [201, 284], [118, 375], [47, 280]],
    batch: [[73, 502], [132, 428], [183, 452], [203, 502], [183, 552], [132, 571]],
  },
  botanical: {
    t2i: [[67, 76], [78, 129], [176, 108]],
    tools: [[69, 282], [67, 345], [139, 323], [204, 285]],
    batch: [[68, 485], [116, 401], [199, 439], [157, 495], [206, 551], [101, 571]],
  },
  abyssal: {
    t2i: [[65, 75], [75, 127], [178, 122]],
    tools: [[69, 320], [146, 287], [205, 323], [148, 365]],
    batch: [[65, 420], [133, 453], [203, 432], [65, 514], [148, 525], [205, 569]],
  },
  ember: {
    t2i: [[67, 76], [84, 126], [182, 112]],
    tools: [[70, 287], [64, 337], [131, 354], [201, 319]],
    batch: [[69, 413], [64, 478], [139, 447], [202, 420], [109, 555], [187, 530]],
  },
  washi: {
    t2i: [[65, 77], [74, 128], [177, 102]],
    tools: [[67, 290], [65, 351], [139, 328], [202, 288]],
    batch: [[68, 449], [156, 400], [207, 463], [110, 507], [195, 551], [76, 569]],
  },
  glacier: {
    t2i: [[67, 76], [84, 130], [176, 103]],
    tools: [[70, 287], [64, 344], [134, 307], [202, 348]],
    batch: [[71, 433], [151, 399], [205, 464], [120, 484], [69, 553], [173, 563]],
  },
}

export function isCluster(key: string): key is Cluster {
  return key === 't2i' || key === 'tools' || key === 'batch'
}

export function placement(skin: Skin, key: Cluster) {
  const orbit = skin === 'cosmos'
  const [top, height] = {
    t2i: [48, 121],
    tools: orbit ? [223, 181] : [257, 131],
    batch: orbit ? [404, 204] : [388, 220],
  }[key]
  const [center, ...points] = layouts[skin][key]
  return { top, height, center, points }
}

const descriptions: Record<string, string> = {
  prompt: '텍스트 입력', params: '생성 설정', event: '이벤트 생성', search: '태그 검색', xyz: '생성값 비교',
  batch: '일괄 처리', upscale: '해상도 확대', adetailer: '얼굴·손 보정', sam3: '영역 선택', caption: '태그·설명 생성',
}

const glyphs: Record<string, string> = {
  prompt: 'prompt-input', params: 'panel-controls', upscale: 'enlarge',
  adetailer: 'face-detail', sam3: 'mask-select', caption: 'captions',
}
export function modeAction(route: string, section: NavSection): Shortcut {
  return {
    route, section, name: section.id, icon: glyphs[section.mode] || section.icon,
    title: section.label, hint: descriptions[section.mode] || section.label
  }
}
export function toolAction(tab: MenuTab): Shortcut {
  return { ...tab, route: tab.name, hint: descriptions[tab.name] || tab.title }
}
