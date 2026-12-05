import { NextResponse } from 'next/server'
import { getAuthorizationContext } from '@/lib/auth/authorization'
import { hasPermission } from '@/lib/auth/permissions'
import { createClient } from '@/lib/supabase/server'
import type { MasterlistLocation } from '@/lib/masterlist-roster'

// 'manage' (upload, staging, import, profile edits): PHN, RHM, BHW. 'view' (saved batch results):
// also the Administrator, read-only.
export async function masterlistAccess(mode: 'manage' | 'view' = 'manage') {
  const context = await getAuthorizationContext()
  if (!context) {
    return { error: NextResponse.json({ error: 'Please sign in.' }, { status: 401 }) }
  }
  const permission = mode === 'view' ? 'masterlist.view' : 'masterlist.import'
  if (context.accountStatus !== 'ACTIVE' || !context.role || !hasPermission(context.role, permission)) {
    return { error: NextResponse.json({ error: mode === 'view'
      ? 'Only active PHN, RHM, BHW or Administrator accounts can view masterlist uploads.'
      : 'Only active PHN, RHM or BHW accounts can upload and import masterlists.' }, { status: 403 }) }
  }
  return { userId: context.authUser.id, supabase: await createClient() }
}

export async function masterlistLocations(supabase: Awaited<ReturnType<typeof createClient>>) {
  const { data, error } = await supabase.rpc('mlu_locations')
  if (error) throw new Error('Could not load masterlist locations. Try again.')
  return data as MasterlistLocation[]
}
