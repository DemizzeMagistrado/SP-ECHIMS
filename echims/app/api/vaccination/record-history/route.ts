import { NextResponse } from 'next/server'
import { createClient } from '@/lib/supabase/server'
import { userDisplayNames } from '@/lib/user-names'

// NIP-REV01 — review history of one vaccination record: returns for correction (with the PHN's
// note), resubmissions and approval. GET /api/vaccination/record-history?record_id=123
// RLS: visible to whoever can see the record.

const json = (body: unknown, status = 200) => NextResponse.json(body, { status, headers: { 'Cache-Control': 'private, no-store' } })

export async function GET(request: Request) {
  const db = await createClient()
  const { data: { user } } = await db.auth.getUser()
  if (!user) return json({ error: 'Please sign in.' }, 401)
  const recordId = Number(new URL(request.url).searchParams.get('record_id'))
  if (!Number.isSafeInteger(recordId) || recordId <= 0) return json({ error: 'A valid record_id is required.' }, 400)

  const { data, error } = await db.from('vaccination_record_review_event')
    .select('event_id, action, from_status, to_status, note, actor_id, created_at')
    .eq('vaccination_record_id', recordId)
    .order('created_at', { ascending: false })
    .limit(100)
  if (error) {
    // Before migration 07 the history table does not exist yet: show an empty history.
    if (error.code === '42P01' || error.code === 'PGRST205') return json({ record_id: recordId, rows: [], unavailable: true })
    console.error('Record history GET:', error)
    return json({ error: 'Unable to load the record history.' }, 500)
  }
  // The first entry is the original save: who recorded the dose and when (from the record itself).
  const { data: record } = await db.from('vaccination_record').select('recorded_by, created_at, is_prior').eq('vaccination_record_id', recordId).maybeSingle()
  const rows = [
    ...((data ?? []) as { event_id: number | string; actor_id: string | null; created_at: string }[]),
    ...(record ? [{ event_id: `recorded-${recordId}`, action: record.is_prior ? 'RECORDED_PRIOR' : 'RECORDED', from_status: null, to_status: null, note: null, actor_id: record.recorded_by as string | null, created_at: record.created_at as string }] : []),
  ]
  const names = await userDisplayNames(db, rows.map((r) => r.actor_id))
  return json({ record_id: recordId, rows: rows.map((r) => ({ ...r, actor_name: r.actor_id ? names.get(r.actor_id) ?? null : null })) })
}
