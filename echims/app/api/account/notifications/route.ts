import { NextResponse } from 'next/server'
import { createClient } from '@/lib/supabase/server'
import { NOTIFICATION_MODULES } from '@/lib/notification-preferences'

export const dynamic = 'force-dynamic'
const json = (body: unknown, status = 200) => NextResponse.json(body, { status, headers: { 'Cache-Control': 'private, no-store' } })

// The signed-in user's bell preferences (RLS: own row only). No row = nothing muted.
export async function GET() {
  const supabase = await createClient()
  const { data: { user } } = await supabase.auth.getUser()
  if (!user) return json({ error: 'Please sign in.' }, 401)
  const { data, error } = await supabase.from('user_notification_preference').select('muted_modules').eq('user_id', user.id).maybeSingle()
  if (error) return json({ error: 'Unable to load notification settings.' }, 500)
  return json({ mutedModules: data?.muted_modules ?? [] })
}

export async function PUT(request: Request) {
  const supabase = await createClient()
  const { data: { user } } = await supabase.auth.getUser()
  if (!user) return json({ error: 'Please sign in.' }, 401)
  const body = await request.json().catch(() => null)
  const muted = body?.mutedModules
  if (!Array.isArray(muted) || muted.length > NOTIFICATION_MODULES.length || !muted.every((m) => typeof m === 'string' && NOTIFICATION_MODULES.includes(m))) {
    return json({ error: 'Choose valid notification types.' }, 400)
  }
  const { error } = await supabase.from('user_notification_preference')
    .upsert({ user_id: user.id, muted_modules: [...new Set(muted)], updated_at: new Date().toISOString() }, { onConflict: 'user_id' })
  if (error) return json({ error: error.code === '42501' ? 'You can only change your own settings.' : 'Unable to save notification settings.' }, error.code === '42501' ? 403 : 500)
  return json({ ok: true, mutedModules: [...new Set(muted)] })
}
