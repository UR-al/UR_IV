export interface SettingSearchEntry { id: string; tab: string; title: string; keywords?: string }

export function normalizeSettingSearch(value: string): string {
  return value.normalize('NFKC').toLocaleLowerCase().replace(/[\s·_./-]+/g, '')
}

export function searchSettings(entries: SettingSearchEntry[], query: string): SettingSearchEntry[] {
  const key = normalizeSettingSearch(query)
  if (!key) return []
  function score(entry: SettingSearchEntry) {
    const title = normalizeSettingSearch(entry.title)
    if (title === key) return 3
    if (title.startsWith(key)) return 2
    return normalizeSettingSearch(entry.keywords || '').startsWith(key) ? 1 : 0
  }
  return entries.filter(entry => normalizeSettingSearch(`${entry.title} ${entry.keywords || ''}`).includes(key))
    .sort((a, b) => score(b) - score(a))
}
