import { describe, expect, it } from 'vitest'
import {
  applySnapshotToWidgets,
  createPromptHistory,
  extractSnapshotFromWidgets,
  PROMPT_HISTORY_MAX,
  PROMPT_HISTORY_STORAGE_KEY,
} from './usePromptHistory'

function createMemoryStorage(initial: Record<string, string> = {}) {
  const map = new Map<string, string>(Object.entries(initial))
  return {
    map,
    getItem: (key: string) => map.get(key) ?? null,
    setItem: (key: string, value: string) => { map.set(key, value) },
  }
}

describe('usePromptHistory', () => {
  it('records snapshots, auto-dedupes consecutive identical entries, and ignores empty prompts', () => {
    const storage = createMemoryStorage()
    let tick = 1000
    let seq = 0
    const history = createPromptHistory({
      storage,
      now: () => (tick += 1000),
      idFactory: () => `s${++seq}`,
    })

    // Empty snapshot ignored
    expect(history.recordSnapshot({ positive: '   ', negative: '' })).toBeNull()
    expect(history.snapshots.value).toHaveLength(0)

    const first = history.recordSnapshot({
      positive: '1girl, solo, blue sky',
      negative: 'lowres',
      steps: '28',
      cfg: '7',
      seed: '42',
      width: '832',
      height: '1216',
      model: 'anima.safetensors',
    })
    expect(first).not.toBeNull()
    expect(first!.id).toBe('s1')

    // Consecutive identical snapshot is auto-deduped
    expect(history.recordSnapshot({
      positive: '1girl, solo, blue sky',
      negative: 'lowres',
      steps: 28,
      cfg: 7,
      seed: 42,
      width: 832,
      height: 1216,
      model: 'anima.safetensors',
    })).toBeNull()
    expect(history.snapshots.value).toHaveLength(1)

    // Different parameter creates a new entry
    const second = history.recordSnapshot({
      positive: '1girl, solo, blue sky',
      negative: 'lowres',
      steps: 32,
      cfg: 7,
      seed: 42,
      width: 832,
      height: 1216,
      model: 'anima.safetensors',
    })
    expect(second!.id).toBe('s2')
    expect(history.snapshots.value.map((s) => s.id)).toEqual(['s2', 's1'])

    // Going back to first state after a different entry IS recorded (only consecutive deduped)
    const third = history.recordSnapshot({
      positive: '1girl, solo, blue sky',
      negative: 'lowres',
      steps: 28,
      cfg: 7,
      seed: 42,
      width: 832,
      height: 1216,
      model: 'anima.safetensors',
    })
    expect(third!.id).toBe('s3')
    expect(history.snapshots.value).toHaveLength(3)
  })

  it('caps storage at 60 snapshots and preserves pinned items before evicting them', () => {
    const storage = createMemoryStorage()
    let tick = 1000
    let seq = 0
    const history = createPromptHistory({
      storage,
      now: () => (tick += 100),
      idFactory: () => `id_${++seq}`,
    })

    const pinnedFirst = history.recordSnapshot({ positive: 'pinned favorite' })!
    history.togglePin(pinnedFirst.id)

    for (let i = 1; i <= PROMPT_HISTORY_MAX + 5; i++) {
      history.recordSnapshot({ positive: `prompt item ${i}` })
    }

    expect(history.snapshots.value).toHaveLength(PROMPT_HISTORY_MAX)
    expect(history.snapshots.value.some((s) => s.id === pinnedFirst.id)).toBe(true)
    expect(history.sortedSnapshots.value[0].id).toBe(pinnedFirst.id)
  })

  it('supports pin, rename, remove, clearUnpinned, and localStorage reload', () => {
    const storage = createMemoryStorage()
    let seq = 0
    const history = createPromptHistory({
      storage,
      now: () => 5000 + seq * 100,
      idFactory: () => `n${++seq}`,
    })

    const a = history.recordSnapshot({ positive: 'alpha' })!
    const b = history.recordSnapshot({ positive: 'beta' })!
    const c = history.recordSnapshot({ positive: 'gamma' })!

    expect(history.togglePin(a.id)).toBe(true)
    expect(history.renameSnapshot(a.id, '  메인 프리셋  ')).toBe(true)
    expect(history.snapshots.value.find((s) => s.id === a.id)?.label).toBe('메인 프리셋')
    expect(history.removeSnapshot(b.id)).toBe(true)
    expect(history.removeSnapshot('missing')).toBe(false)
    expect(history.clearUnpinned()).toBe(1) // removes c, keeps pinned a
    expect(history.snapshots.value.map((s) => s.id)).toEqual([a.id])

    // Reload from persisted storage
    const reloaded = createPromptHistory({ storage })
    expect(reloaded.snapshots.value).toHaveLength(1)
    expect(reloaded.snapshots.value[0]).toMatchObject({
      id: a.id,
      pinned: true,
      label: '메인 프리셋',
      positive: 'alpha',
    })

    // Corrupted storage falls back cleanly
    const broken = createPromptHistory({
      storage: createMemoryStorage({ [PROMPT_HISTORY_STORAGE_KEY]: 'not json[' }),
    })
    expect(broken.snapshots.value).toEqual([])
  })

  it('extracts from and restores into widgets for prompt-only and prompt+params modes', () => {
    const sourceWidgets: Record<string, any> = {
      char_count_input: '1girl',
      character_input: 'hatsune miku',
      copyright_input: 'vocaloid',
      artist_input: 'artist:example',
      prefix_prompt_text: 'masterpiece',
      main_prompt_text: 'blue dress, smile',
      suffix_prompt_text: 'detailed background',
      exclude_prompt_local_input: 'short hair',
      neg_prompt_text: 'lowres, bad anatomy',
      total_prompt_display: '  (blue dress:1.25), 1girl,\n// custom order\nhatsune miku, <lora:Harbor:0.8:0.5>  ',
      model_combo: 'anima_v2.safetensors',
      seed_input: '777',
      steps_input: '30',
      cfg_input: '6.5',
      width_input: '832',
      height_input: '1216',
    }

    const extracted = extractSnapshotFromWidgets(sourceWidgets)
    const history = createPromptHistory({ storage: createMemoryStorage() })
    const snap = history.recordSnapshot(extracted)!

    const targetWidgets: Record<string, any> = {
      main_prompt_text: 'old',
      neg_prompt_text: 'old neg',
      steps_input: '20',
      cfg_input: '5',
      seed_input: '-1',
      width_input: '512',
      height_input: '512',
      model_combo: 'other.safetensors',
    }

    // Prompt-only restore leaves params untouched
    applySnapshotToWidgets(targetWidgets, snap, false)
    expect(targetWidgets.total_prompt_display).toBe(sourceWidgets.total_prompt_display)
    expect(targetWidgets.main_prompt_text).toBe('blue dress, smile')
    expect(targetWidgets.character_input).toBe('hatsune miku')
    expect(targetWidgets.neg_prompt_text).toBe('lowres, bad anatomy')
    expect(targetWidgets.steps_input).toBe('20')
    expect(targetWidgets.model_combo).toBe('other.safetensors')

    // Prompt + params restore updates both
    targetWidgets.total_prompt_display = 'unrelated edit'
    applySnapshotToWidgets(targetWidgets, snap, true, patch => Object.assign(targetWidgets, patch))
    expect(targetWidgets.total_prompt_display).toBe(sourceWidgets.total_prompt_display)
    expect(targetWidgets.steps_input).toBe('30')
    expect(targetWidgets.cfg_input).toBe('6.5')
    expect(targetWidgets.seed_input).toBe('777')
    expect(targetWidgets.width_input).toBe('832')
    expect(targetWidgets.height_input).toBe('1216')
    expect(targetWidgets.model_combo).toBe('anima_v2.safetensors')
  })
})
