'use client'
// Settings › Security: change password (current password checked by /api/account/password),
// sign out of other devices (Supabase Auth signOut scope "others") and the last sign-in time.
import { useEffect, useState, type FormEvent } from 'react'
import { Button } from '@/components/ui/button'
import { Field, Input } from '@/components/ui/form'
import { createClient } from '@/lib/supabase/client'
import { useConfirm } from '@/components/ui/confirm-dialog'

const card = 'bg-white rounded-2xl border border-border p-6'
const manila = (iso: string) => new Date(iso).toLocaleString('en-PH', { timeZone: 'Asia/Manila', dateStyle: 'long', timeStyle: 'short' })

export function SecuritySettings() {
  const [online, setOnline] = useState(true)
  const [lastSignIn, setLastSignIn] = useState<string | null>(null)
  const [current, setCurrent] = useState('')
  const [next, setNext] = useState('')
  const [confirm, setConfirm] = useState('')
  const [saving, setSaving] = useState(false)
  const [error, setError] = useState('')
  const [success, setSuccess] = useState('')
  const [othersBusy, setOthersBusy] = useState(false)
  const [othersMessage, setOthersMessage] = useState<{ ok: boolean; text: string } | null>(null)
  const ask = useConfirm()

  useEffect(() => {
    const update = () => setOnline(navigator.onLine)
    update()
    window.addEventListener('online', update)
    window.addEventListener('offline', update)
    void createClient().auth.getUser().then(({ data }: { data: { user: { last_sign_in_at?: string } | null } }) => setLastSignIn(data.user?.last_sign_in_at ?? null))
    return () => { window.removeEventListener('online', update); window.removeEventListener('offline', update) }
  }, [])

  async function changePassword(event: FormEvent<HTMLFormElement>) {
    event.preventDefault()
    if (saving) return
    setError('')
    setSuccess('')
    if (next.length < 8) return setError('Password must contain at least 8 characters.')
    if (new TextEncoder().encode(next).length > 72) return setError('Password is too long (72 bytes at most).')
    if (next !== confirm) return setError('Passwords do not match.')
    setSaving(true)
    try {
      const response = await fetch('/api/account/password', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        cache: 'no-store',
        body: JSON.stringify({ currentPassword: current, newPassword: next }),
      })
      const result = await response.json().catch(() => ({})) as { error?: string }
      if (!response.ok) throw new Error(result.error || 'Unable to update your password. Try again.')
      setCurrent(''); setNext(''); setConfirm('')
      setSuccess('Your password has been changed.')
    } catch (problem) {
      setError(problem instanceof Error ? problem.message : 'Unable to update your password. Try again.')
    } finally {
      setSaving(false)
    }
  }

  async function signOutOthers() {
    setOthersMessage(null)
    const ok = await ask({ title: 'Sign out of other devices?', description: 'Every other browser or device signed in to this account is signed out. This device stays signed in.', confirmLabel: 'Sign out others' })
    if (!ok) return
    setOthersBusy(true)
    const { error: signOutError } = await createClient().auth.signOut({ scope: 'others' })
    setOthersBusy(false)
    setOthersMessage(signOutError ? { ok: false, text: 'Unable to sign out other devices. Try again.' } : { ok: true, text: 'Other devices are signed out.' })
  }

  return (
    <div className="space-y-6">
      <div className={card}>
        <h2 className="mb-1 text-lg font-semibold text-foreground">Change password</h2>
        <p className="mb-4 text-sm text-muted-foreground">Confirm your current password, then choose a new one (at least 8 characters).</p>
        <form onSubmit={changePassword} className="max-w-xl space-y-4">
          <Field label="Current password" required>
            <Input type="password" autoComplete="current-password" maxLength={256} required value={current} onChange={(e) => setCurrent(e.target.value)} />
          </Field>
          <Field label="New password" hint="At least 8 characters." required>
            <Input type="password" autoComplete="new-password" minLength={8} maxLength={72} required value={next} onChange={(e) => setNext(e.target.value)} />
          </Field>
          <Field label="Confirm new password" required>
            <Input type="password" autoComplete="new-password" minLength={8} maxLength={72} required value={confirm} onChange={(e) => setConfirm(e.target.value)} />
          </Field>
          {error && <p role="alert" className="rounded-xl bg-rose-50 p-3 text-sm text-rose-700">{error}</p>}
          {success && <p role="status" className="rounded-xl bg-emerald-50 p-3 text-sm text-emerald-800">{success}</p>}
          <Button type="submit" loading={saving} disabled={!online} title={online ? undefined : 'Reconnect to change your password'}>Change password</Button>
        </form>
      </div>

      <div className={card}>
        <h2 className="mb-1 text-lg font-semibold text-foreground">Sessions</h2>
        <p className="mb-4 text-sm text-muted-foreground">{lastSignIn ? `Last sign-in: ${manila(lastSignIn)}` : 'Last sign-in time is not available.'}</p>
        <Button variant="secondary" loading={othersBusy} disabled={!online} onClick={() => void signOutOthers()} title={online ? undefined : 'Reconnect to sign out other devices'}>Sign out of other devices</Button>
        {othersMessage && <p role={othersMessage.ok ? 'status' : 'alert'} className={`mt-3 rounded-xl p-3 text-sm ${othersMessage.ok ? 'bg-emerald-50 text-emerald-800' : 'bg-rose-50 text-rose-700'}`}>{othersMessage.text}</p>}
      </div>
    </div>
  )
}
