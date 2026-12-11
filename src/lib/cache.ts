// A tiny memory cache for lists that rarely change (categories, brands, units, taxes, payment types), so opening a form
// does not wait for the server again every time. Entries last 2 minutes and are cleared whenever such a list is edited.
const store = new Map<string, { at: number; value: Promise<unknown> }>()
const TTL = 120_000

export function cached<T>(key: string, load: () => Promise<T>, ttl = TTL): Promise<T> {
  const hit = store.get(key)
  if (hit && Date.now() - hit.at < ttl) return hit.value as Promise<T>
  const value = load().catch((e) => { store.delete(key); throw e })
  store.set(key, { at: Date.now(), value })
  return value
}

/** Forget everything (call after any edit to a cached list). */
export const clearCache = () => store.clear()
