'use client'
// Settings › Notifications: which sources show in the bell (list and unread count) for this user.
// Saved in user_notification_preference; the Alerts page and SMS are not affected.
import { useEffect, useState } from 'react'
import { Button } from '@/components/ui/button'
import { Checkbox } from '@/components/ui/form'
import { LogoLoader } from '@/components/brand/logo-loader'
import { usePageLoading } from '@/components/brand/page-gate'
import { NOTIFICATION_SOURCES } from '@/lib/notification-preferences'

export function NotificationSettings() {
  const [online, setOnline] = useState(true)
  const [muted, setMuted] = useState<string[] | null>(null)
  const [loadError, setLoadError] = useState('')
  const [saving, setSaving] = useState(false)
  const [message, setMessage] = useState<{ ok: boolean; text: string } | null>(null)
  usePageLoading(muted === null && !loadError)

  useEffect(() => {
    const update = () => setOnline(navigator.onLine)
    update()
    window.addEventListener('online', update)
    window.addEventListener('offline', update)
    let live = true
    fetch('/api/account/notifications', { cache: 'no-store' })
      .then(async (r) => { const body = await r.json().catch(() => ({})); if (!r.ok) throw new Error(body.error || 'Unable to load notification settings.'); return body })
      .then((body: { mutedModules: string[] }) => { if (live) setMuted(body.mutedModules) })
      .catch((e: unknown) => { if (live) setLoadError(e instanceof Error ? e.message : 'Unable to load notification settings.') })
    return () => { live = false; window.removeEventListener('online', update); window.removeEventListener('offline', update) }
  }, [])

  async function save() {
    if (!muted || saving) return
    setSaving(true)
    setMessage(null)
    try {
      const r = await fetch('/api/account/notifications', { method: 'PUT', headers: { 'Content-Type': 'application/json' }, cache: 'no-store', body: JSON.stringify({ mutedModules: muted }) })
      const body = await r.json().catch(() => ({}))
      if (!r.ok) throw new Error(body.error || 'Unable to save notification settings.')
      setMessage({ ok: true, text: 'Notification settings saved.' })
      window.dispatchEvent(new Event('echims-notification-settings'))
    } catch (e) {
      setMessage({ ok: false, text: e instanceof Error ? e.message : 'Unable to save notification settings.' })
    } finally {
      setSaving(false)
    }
  }

  return (
    <div className="bg-white rounded-2xl border border-border p-6">
      <h2 className="mb-1 text-lg font-semibold text-foreground">Bell notifications</h2>
      <p className="mb-4 text-sm text-muted-foreground">Choose what appears in the bell at the top of the page. The Alerts page always lists everything, and SMS reminders are not affected.</p>
      {loadError ? <p role="alert" className="rounded-xl bg-rose-50 p-3 text-sm text-rose-700">{loadError}</p>
        : muted === null ? <LogoLoader size="section" />
        : <>
          <div className="space-y-3">
            {NOTIFICATION_SOURCES.map((source) => {
              const on = !source.modules.some((m) => muted.includes(m))
              return (
                <Checkbox
                  key={source.label}
                  checked={on}
                  disabled={saving}
                  onChange={(e) => setMuted((current) => {
                    const rest = (current ?? []).filter((m) => !(source.modules as readonly string[]).includes(m))
                    return e.target.checked ? rest : [...rest, ...source.modules]
                  })}
                  label={source.label}
                  hint={source.description}
                />
              )
            })}
          </div>
          {message && <p role={message.ok ? 'status' : 'alert'} className={`mt-4 rounded-xl p-3 text-sm ${message.ok ? 'bg-emerald-50 text-emerald-800' : 'bg-rose-50 text-rose-700'}`}>{message.text}</p>}
          <Button className="mt-4" loading={saving} disabled={!online} title={online ? undefined : 'Reconnect to save'} onClick={() => void save()}>Save</Button>
        </>}
    </div>
  )
}
