import type { createClient } from '@/lib/supabase/server'

type Db = Awaited<ReturnType<typeof createClient>>

// Staff display names for user ids. RLS on users only lets non-admins read their own row, so this
// goes through get_user_display_names, which returns names only for staff in the caller's scope.
// Ids it does not return (out of scope, unknown) are simply missing from the map.
export async function userDisplayNames(db: Db, ids: (string | null | undefined)[]): Promise<Map<string, string>> {
  const unique = [...new Set(ids.filter((id): id is string => Boolean(id)))]
  const chunks: string[][] = []
  for (let i = 0; i < unique.length; i += 200) chunks.push(unique.slice(i, i + 200)) // the RPC takes at most 200 ids
  const names = new Map<string, string>()
  const results = await Promise.all(chunks.map((chunk) => db.rpc('get_user_display_names', { p_user_ids: chunk })))
  for (const { data, error } of results) {
    if (error) console.error('User name lookup failed:', error)
    for (const u of (data ?? []) as { user_id: string; full_name: string }[]) names.set(u.user_id, u.full_name)
  }
  return names
}
