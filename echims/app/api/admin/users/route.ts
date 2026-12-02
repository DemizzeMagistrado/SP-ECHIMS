// echims/app/api/admin/users/route.ts
// Administrator-only user administration endpoint (RLS admin_all_users also refuses everyone else).
//
// PATCH:
//   { userId, accountStatus }                → change account_status (workplace validated)
//   { userId, profile: {...} }               → edit full_name / email / contact_number
//   { userId, workplace: { rhuId } }         → PHN: set or clear the RHU (admin_set_workplace)
//   { userId, workplace: { barangayIds } }   → RHM/BHW/BNS: the complete set of barangays
// DELETE:
//   { userId }                               → delete a deactivated account (admin_delete_account):
//                                              FULL when it has no records, else ANONYMIZED.
// A write that changes no row is reported as an error, never as success.
//
// Accounts with records are anonymized, never removed, so old records keep their author.

import { NextResponse } from 'next/server'
import { createClient } from '@/lib/supabase/server'
import { getAuthorizationContext } from '@/lib/auth/authorization'

const ALLOWED_STATUSES = ['ACTIVE','INACTIVE','SUSPENDED'] as const
type AccountStatus = typeof ALLOWED_STATUSES[number]

type Ctx = NonNullable<Awaited<ReturnType<typeof getAuthorizationContext>>>

const adminOnly = (context: Ctx) => context.role === 'Administrator'
const notSaved = () => NextResponse.json({ error: 'Nothing was saved. Reload the list and try again.' }, { status: 409 })

// admin_set_workplace and the always-assigned checks raise "CODE: message"; the code picks the
// status, the message is shown as is. RHU_TAKEN carries the current PHN's user id for "Move".
function workplaceError(error: { code?: string; message?: string; details?: string | null }) {
  const message = error.message ?? ''
  const code = message.match(/^([A-Z_]+): /)?.[1]
  const text = code ? message.slice(code.length + 2) : ''
  if (error.code === '42501') return NextResponse.json({ error: 'Administrator permission is required.' }, { status: 403 })
  if (code === 'RHU_TAKEN') return NextResponse.json({ error: text, code, holderId: error.details ?? null }, { status: 409 })
  if (code === 'WORKPLACE_REQUIRED') return NextResponse.json({ error: `${text} Deactivate the account first, or keep at least one workplace.`, code }, { status: 400 })
  if (code) return NextResponse.json({ error: text, code }, { status: 400 })
  return null
}
const positiveInt = (v: unknown) => typeof v === 'number' && Number.isInteger(v) && v > 0

// Fetch the target user's role + basic info (used by every write path).
// eslint-disable-next-line @typescript-eslint/no-explicit-any
async function fetchTarget(supabase: any, userId: string) {
  const { data: target } = await supabase
    .from('users')
    .select('user_id, full_name, email, contact_number, account_status')
    .eq('user_id', userId)
    .maybeSingle()
  if (!target) return null
  const [{ data: isAdmin }, { data: isPhn }] = await Promise.all([
    supabase.from('administrator').select('user_id').eq('user_id', userId).maybeSingle(),
    supabase.from('public_health_nurse').select('user_id, rhu_id').eq('user_id', userId).maybeSingle(),
  ])
  return { target, isAdmin: !!isAdmin, isPhn: !!isPhn }
}

/* ------------------------- PATCH ------------------------- */

export async function PATCH(request: Request) {
  try {
    const context = await getAuthorizationContext()
    if (!context) return NextResponse.json({ error: 'Your account is not authorized.' }, { status: 401 })

    if (!adminOnly(context)) return NextResponse.json({ error: 'Administrator permission is required.' }, { status: 403 })

    let payload: unknown
    try { payload = await request.json() } catch { return NextResponse.json({ error: 'Request body must be valid JSON.' }, { status: 400 }) }
    if (!payload || typeof payload !== 'object' || Array.isArray(payload)) return NextResponse.json({ error: 'Invalid request body.' }, { status: 400 })

    const body = payload as Record<string, unknown>
    const userId = typeof body.userId === 'string' ? body.userId.trim() : ''
    if (!/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(userId)) {
      return NextResponse.json({ error: 'A valid user ID is required.' }, { status: 400 })
    }

    const supabase = await createClient()
    const info = await fetchTarget(supabase, userId)
    if (!info) return NextResponse.json({ error: 'User not found.' }, { status: 404 })

    // ─────────── PROFILE EDIT branch ───────────
    if (body.profile && typeof body.profile === 'object') {
      const profile = body.profile as Record<string, unknown>

      const updates: Record<string, string> = {}

      if ('fullName' in profile) {
        const v = String(profile.fullName ?? '').trim()
        if (!v || v.length < 2) return NextResponse.json({ error: 'Full name must be at least 2 characters.' }, { status: 400 })
        if (v.length > 120) return NextResponse.json({ error: 'Full name is too long.' }, { status: 400 })
        updates.full_name = v
      }
      if ('contactNumber' in profile) {
        const v = String(profile.contactNumber ?? '').trim()
        if (v && !/^[0-9+\-\s()]{7,20}$/.test(v)) return NextResponse.json({ error: 'Contact number must be 7–20 digits.' }, { status: 400 })
        updates.contact_number = v
      }
      if ('email' in profile) {
        const v = String(profile.email ?? '').trim().toLowerCase()
        if (!v || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(v)) return NextResponse.json({ error: 'Email must be a valid address.' }, { status: 400 })
        if (v.length > 254) return NextResponse.json({ error: 'Email is too long.' }, { status: 400 })
        updates.email = v
      }

      if (Object.keys(updates).length === 0) {
        return NextResponse.json({ error: 'No profile fields provided.' }, { status: 400 })
      }

      const { data: saved, error } = await supabase.from('users').update(updates).eq('user_id', userId).select('user_id')
      if (error) return NextResponse.json({ error: 'Unable to save profile changes.' }, { status: 500 })
      if (!saved?.length) return notSaved()
      return NextResponse.json({ success: true, userId, updated: Object.keys(updates) })
    }

    // ─────────── WORKPLACE branch ───────────
    if (body.workplace && typeof body.workplace === 'object' && !Array.isArray(body.workplace)) {
      const w = body.workplace as Record<string, unknown>
      const hasRhu = 'rhuId' in w, hasBarangays = 'barangayIds' in w
      if (hasRhu === hasBarangays) return NextResponse.json({ error: 'Send either rhuId or barangayIds.' }, { status: 400 })
      if (hasRhu && w.rhuId !== null && !positiveInt(w.rhuId)) return NextResponse.json({ error: 'Choose a valid RHU.' }, { status: 400 })
      if (hasBarangays && (!Array.isArray(w.barangayIds) || w.barangayIds.length > 200 || !w.barangayIds.every(positiveInt))) {
        return NextResponse.json({ error: 'Choose valid barangays.' }, { status: 400 })
      }
      const { data, error } = await supabase.rpc('admin_set_workplace', {
        p_user_id: userId,
        p_rhu_id: hasRhu ? w.rhuId : null,
        p_barangay_ids: hasBarangays ? w.barangayIds : null,
      })
      if (error) return workplaceError(error) ?? NextResponse.json({ error: 'Unable to save the workplace.' }, { status: 500 })
      return NextResponse.json({ success: true, userId, workplace: data })
    }

    // ─────────── STATUS CHANGE branch (Admin only, with workplace rules) ───────────
    if (body.accountStatus !== undefined) {
      const accountStatus = String(body.accountStatus ?? '').trim().toUpperCase()
      if (!ALLOWED_STATUSES.includes(accountStatus as AccountStatus)) {
        return NextResponse.json({ error: 'Invalid account status.' }, { status: 400 })
      }
      if (userId === context.authUser.id) {
        return NextResponse.json({ error: 'You cannot change your own account status.' }, { status: 400 })
      }

      // Workplace validation for activation (preserved from original implementation)
      if (accountStatus === 'ACTIVE') {
        if (info.isAdmin) {
          // no workplace required
        } else if (info.isPhn) {
          // Refusals name the person and the RHU; code NEEDS_WORKPLACE lets the page offer Assign workplace.
          const name = info.target.full_name ?? 'This Public Health Nurse'
          const needs = (error: string, status = 400) => NextResponse.json({ error, code: 'NEEDS_WORKPLACE' }, { status })
          const { data: phn } = await supabase.from('public_health_nurse').select('rhu_id').eq('user_id', userId).maybeSingle()
          if (!phn?.rhu_id) return needs(`${name} has no RHU assigned. Assign an RHU before approving.`)
          const { data: rhu } = await supabase.from('rhu').select('rhu_name, account_status').eq('rhu_id', phn.rhu_id).maybeSingle()
          if (!rhu) return needs('The assigned RHU no longer exists. Assign another RHU.')
          const { data: otherPhn } = await supabase.from('public_health_nurse').select('user_id').eq('rhu_id', phn.rhu_id).neq('user_id', userId).limit(1)
          if (otherPhn && otherPhn.length > 0) {
            const { data: holder } = await supabase.from('users').select('full_name').eq('user_id', otherPhn[0].user_id).maybeSingle()
            return needs(`${holder?.full_name ?? 'Another PHN'} is already the PHN of ${rhu.rhu_name}.`, 409)
          }
          if (rhu.account_status !== 'ACTIVE') return needs(`${rhu.rhu_name} is not active. Assign an active RHU.`)
        } else {
          const { data: existing } = await supabase.from('health_worker_assignment').select('assignment_id').eq('user_id', userId).neq('status', 'INACTIVE')
          if (!existing || existing.length === 0) return NextResponse.json({ error: `${info.target.full_name ?? 'This health worker'} has no barangay assigned. Assign a barangay before approving.`, code: 'NEEDS_WORKPLACE' }, { status: 400 })
        }
      }

      const { data: saved, error: upErr } = await supabase.from('users').update({ account_status: accountStatus as AccountStatus }).eq('user_id', userId).select('user_id')
      // The database moves assignment rows with the status (and frees a PHN's RHU when not active).
      if (upErr) return workplaceError(upErr) ?? NextResponse.json({ error: 'Unable to update account status.' }, { status: 500 })
      if (!saved?.length) return notSaved()

      return NextResponse.json({ success: true, userId, accountStatus })
    }

    return NextResponse.json({ error: 'Nothing to update. Provide `accountStatus`, `profile` or `workplace`.' }, { status: 400 })
  } catch (error) {
    console.error('USER MANAGEMENT PATCH ERROR:', error)
    return NextResponse.json({ error: 'Internal server error.' }, { status: 500 })
  }
}

/* ------------------------- DELETE ------------------------- */

export async function DELETE(request: Request) {
  try {
    const context = await getAuthorizationContext()
    if (!context) return NextResponse.json({ error: 'Your account is not authorized.' }, { status: 401 })

    if (!adminOnly(context)) return NextResponse.json({ error: 'Administrator permission is required.' }, { status: 403 })

    let payload: unknown
    try { payload = await request.json() } catch { return NextResponse.json({ error: 'Request body must be valid JSON.' }, { status: 400 }) }
    const body = (payload ?? {}) as Record<string, unknown>
    const userId = typeof body.userId === 'string' ? body.userId.trim() : ''
    if (!/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(userId)) {
      return NextResponse.json({ error: 'A valid user ID is required.' }, { status: 400 })
    }
    if (userId === context.authUser.id) {
      return NextResponse.json({ error: 'You cannot delete your own account.' }, { status: 400 })
    }

    const supabase = await createClient()
    const info = await fetchTarget(supabase, userId)
    if (!info) return NextResponse.json({ error: 'User not found.' }, { status: 404 })
    // The UI offers Delete for deactivated accounts only.
    if (info.target.account_status !== 'INACTIVE') {
      return NextResponse.json({ error: 'Only deactivated accounts can be deleted. Deactivate it first.' }, { status: 400 })
    }

    // admin_delete_account re-checks the Administrator, self and last-admin rules, frees the
    // workplace, and either deletes everything (FULL) or keeps name and role for old records
    // while freeing the email, username, contact and employee ID (ANONYMIZED).
    const { data: mode, error } = await supabase.rpc('admin_delete_account', { p_user_id: userId })
    if (error) {
      const code = error.message?.match(/^([A-Z_]+): /)?.[1]
      if (error.code === '42501') return NextResponse.json({ error: 'Administrator permission is required.' }, { status: 403 })
      if (code) return NextResponse.json({ error: error.message.slice(code.length + 2), code }, { status: 400 })
      return NextResponse.json({ error: 'Unable to delete the account.' }, { status: 500 })
    }
    return NextResponse.json({ success: true, userId, mode })
  } catch (error) {
    console.error('USER MANAGEMENT DELETE ERROR:', error)
    return NextResponse.json({ error: 'Internal server error.' }, { status: 500 })
  }
}