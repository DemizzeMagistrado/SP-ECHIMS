'use client'
// Last good response of pages that load without SWR, per account, kept for this browser tab only.
// A revisit starts from it (no loader) while the page's own loader refreshes it in the background.
// Everything is dropped when a different account reads or writes, and on sign-out.
let account: string | null = null
let scopeKey: string | null = null
const store = new Map<string, unknown>()

/** Called while rendering with "user id:scope"; a new account or scope drops every cached page. */
export function setPageCacheScope(key: string) {
  if (key !== scopeKey) { store.clear(); scopeKey = key }
}

function adopt(owner: string) {
  if (owner !== account) { store.clear(); account = owner }
}

export function readPageCache<T>(owner: string | null | undefined, key: string): T | undefined {
  if (!owner) return undefined
  adopt(owner)
  return store.get(key) as T | undefined
}

export function writePageCache<T>(owner: string | null | undefined, key: string, value: T) {
  if (!owner) return
  adopt(owner)
  store.set(key, value)
}

export function clearPageCache() {
  store.clear()
  account = null
  scopeKey = null
  clearStoredUnreadCounts()
}

// Last notification-bell count per account (top-nav.tsx), in sessionStorage so a full page load
// shows it at once. The key carries the user id, so another account never reads it; sign-out removes all.
export const UNREAD_COUNT_PREFIX = 'echims-unread-count:'
export function clearStoredUnreadCounts() {
  try {
    for (const key of Object.keys(sessionStorage)) if (key.startsWith(UNREAD_COUNT_PREFIX)) sessionStorage.removeItem(key)
  } catch { /* storage unavailable: nothing was stored */ }
}
