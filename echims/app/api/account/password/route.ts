import { NextResponse } from 'next/server'
import { createClient } from '@/lib/supabase/server'
import { guardianAuthAttempt } from '@/lib/guardian/server'
import { sameGuardianOrigin } from '@/lib/guardian/account'

export const dynamic = 'force-dynamic'
const json = (body: unknown, status = 200) => NextResponse.json(body, { status, headers: { 'Cache-Control': 'no-store' } })

// Staff password change (Settings › Security). Same rule as registration: at least 8 characters
// (and Supabase Auth's 72-byte limit). The current password is checked first with a separate,
// non-persisting sign-in, which is then signed out so it leaves no extra session.
export async function POST(request: Request) {
  if (!sameGuardianOrigin(request)) return json({ error: 'Invalid request origin.' }, 403)
  try {
    const body = await request.json().catch(() => null)
    const currentPassword = typeof body?.currentPassword === 'string' ? body.currentPassword : ''
    const newPassword = typeof body?.newPassword === 'string' ? body.newPassword : ''
    if (!currentPassword || currentPassword.length > 256) return json({ error: 'Enter your current password.' }, 400)
    if (newPassword.length < 8) return json({ error: 'Password must contain at least 8 characters.' }, 400)
    if (Buffer.byteLength(newPassword, 'utf8') > 72) return json({ error: 'Password is too long (72 bytes at most).' }, 400)
    if (newPassword === currentPassword) return json({ error: 'Choose a password different from your current one.' }, 400)

    const supabase = await createClient()
    const { data: { user } } = await supabase.auth.getUser()
    if (!user?.email) return json({ error: 'Please sign in again.' }, 401)

    const attempt = guardianAuthAttempt()
    const check = await attempt.auth.signInWithPassword({ email: user.email, password: currentPassword })
    if (check.error || check.data.user?.id !== user.id) return json({ error: 'Your current password is incorrect.' }, 400)
    await attempt.auth.signOut({ scope: 'local' })

    const updated = await supabase.auth.updateUser({ password: newPassword })
    if (updated.error) return json({ error: updated.error.message || 'Unable to update your password. Try again.' }, 400)
    return json({ ok: true })
  } catch {
    return json({ error: 'Unable to update your password. Try again.' }, 500)
  }
}
