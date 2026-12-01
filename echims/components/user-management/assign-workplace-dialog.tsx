'use client'
// Assign workplace (Administrator): a PHN gets one RHU; an RHM, BHW or BNS gets one or more
// barangays, grouped by RHU. Saves through PATCH /api/admin/users { workplace }, which calls
// admin_set_workplace (one PHN per RHU, an active worker always keeps a workplace, history kept).

import { useEffect, useMemo, useState, type FormEvent } from 'react'
import { MapPin } from 'lucide-react'
import { createClient } from '@/lib/supabase/client'
import { Button } from '@/components/ui/button'
import { Checkbox, Field, Select } from '@/components/ui/form'
import { Modal } from '@/components/ui/modal'
import { toast } from '@/components/ui/toast'

type Rhu = { rhu_id: number; rhu_name: string; municipality: string | null; province: string | null; account_status: string }
type Barangay = { barangay_id: number; barangay_name: string; rhu_id: number }
type Options = { rhus: Rhu[]; barangays: Barangay[]; phnByRhu: Map<number, string> }
type Target = { user_id: string; full_name: string; role: string; account_status: string; phn_rhu_id: number | null; barangay_ids: number[] }

const place = (r: Rhu) => [r.municipality, r.province].filter(Boolean).join(', ')

export function AssignWorkplaceDialog({ user, names, onClose, onSaved, onOpenUser }: {
  user: Target
  /** user_id → full name, to name the PHN who already holds an RHU. */
  names: Map<string, string>
  onClose: () => void
  onSaved: () => void
  onOpenUser: (userId: string) => void
}) {
  const isPhn = user.role === 'Public Health Nurse'
  const [options, setOptions] = useState<Options | null>(null)
  const [loadError, setLoadError] = useState('')
  const [rhuId, setRhuId] = useState(user.phn_rhu_id ? String(user.phn_rhu_id) : '')
  const [picked, setPicked] = useState<Set<number>>(() => new Set(user.barangay_ids))
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<{ text: string; holderId?: string | null } | null>(null)

  useEffect(() => {
    let active = true
    const db = createClient()
    void Promise.all([
      db.from('rhu').select('rhu_id, rhu_name, municipality, province, account_status').order('rhu_name'),
      db.from('barangay').select('barangay_id, barangay_name, rhu_id').order('barangay_name'),
      db.from('public_health_nurse').select('user_id, rhu_id').not('rhu_id', 'is', null),
    ]).then(([rhus, barangays, phns]) => {
      if (!active) return
      if (rhus.error || barangays.error || phns.error) { setLoadError('Unable to load RHUs and barangays. Check your connection and try again.'); return }
      setOptions({
        rhus: rhus.data as Rhu[],
        barangays: barangays.data as Barangay[],
        phnByRhu: new Map((phns.data as { user_id: string; rhu_id: number }[]).map((p) => [p.rhu_id, p.user_id])),
      })
    })
    return () => { active = false }
  }, [])

  const groups = useMemo(() => (options?.rhus ?? [])
    .map((r) => ({ rhu: r, barangays: options!.barangays.filter((b) => b.rhu_id === r.rhu_id) }))
    .filter((g) => g.barangays.length > 0), [options])

  const initialIds = [...user.barangay_ids].sort().join(',')
  const dirty = isPhn ? rhuId !== (user.phn_rhu_id ? String(user.phn_rhu_id) : '') : [...picked].sort().join(',') !== initialIds
  const active = user.account_status === 'ACTIVE'
  const empty = isPhn ? !rhuId : picked.size === 0

  function toggle(id: number, on: boolean) {
    setPicked((current) => { const next = new Set(current); if (on) next.add(id); else next.delete(id); return next })
  }

  async function save(event: FormEvent<HTMLFormElement>) {
    event.preventDefault()
    if (busy || !dirty) return
    setBusy(true)
    setError(null)
    try {
      const workplace = isPhn ? { rhuId: rhuId ? Number(rhuId) : null } : { barangayIds: [...picked] }
      const res = await fetch('/api/admin/users', {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ userId: user.user_id, workplace }),
      })
      const data = await res.json().catch(() => ({}))
      if (!res.ok) { setError({ text: data?.error ?? 'Unable to save the workplace.', holderId: data?.holderId }); return }
      toast.success(empty ? 'Workplace removed.' : 'Workplace saved.')
      onSaved()
    } catch {
      setError({ text: 'Unable to save the workplace. Check your connection; nothing was changed.' })
    } finally {
      setBusy(false)
    }
  }

  return (
    <Modal
      open
      size="form"
      onClose={onClose}
      busy={busy}
      dirty={dirty}
      onSubmit={save}
      icon={<MapPin />}
      title="Assign workplace"
      subtitle={`${user.full_name} · ${user.role}`}
      footer={<Button type="submit" loading={busy} disabled={!options || !dirty || (active && empty)}>Save workplace</Button>}
    >
      <div className="space-y-4">
        {loadError && <p role="alert" className="rounded-xl border border-rose-200 bg-rose-50 px-3 py-2.5 text-sm text-rose-700">{loadError}</p>}
        {!options && !loadError && <p className="text-sm text-muted-foreground">Loading RHUs and barangays…</p>}

        {options && isPhn && (
          <Field label="Rural Health Unit" required={active} hint="A PHN supervises every barangay of one RHU. Each RHU has one PHN.">
            <Select value={rhuId} onChange={(e) => { setRhuId(e.target.value); setError(null) }} disabled={busy}>
              <option value="" disabled={active}>{active ? 'Choose an RHU' : 'No RHU'}</option>
              {options.rhus.filter((r) => r.account_status === 'ACTIVE').map((r) => {
                const holder = options.phnByRhu.get(r.rhu_id)
                const taken = holder && holder !== user.user_id ? ` · PHN: ${names.get(holder) ?? 'assigned'}` : ''
                return <option key={r.rhu_id} value={r.rhu_id}>{r.rhu_name}{place(r) ? ` (${place(r)})` : ''}{taken}</option>
              })}
            </Select>
          </Field>
        )}

        {options && !isPhn && (
          <fieldset className="space-y-4">
            <legend className="mb-1 text-sm font-medium text-foreground">Barangays{active && <span className="text-rose-600"> *</span>}</legend>
            <p className="text-xs text-muted-foreground">Choose one or more. {picked.size} selected.</p>
            <div className="max-h-[50vh] space-y-4 overflow-y-auto pr-1">
              {groups.map(({ rhu, barangays }) => (
                <fieldset key={rhu.rhu_id} className="rounded-[10px] border border-border p-3">
                  <legend className="px-1 text-xs font-bold uppercase tracking-[0.5px] text-brand-muted">{rhu.rhu_name}{place(rhu) ? ` · ${place(rhu)}` : ''}</legend>
                  <div className="grid gap-2 sm:grid-cols-2">
                    {barangays.map((b) => (
                      <Checkbox key={b.barangay_id} label={b.barangay_name} checked={picked.has(b.barangay_id)} disabled={busy} onChange={(e) => { toggle(b.barangay_id, e.target.checked); setError(null) }} />
                    ))}
                  </div>
                </fieldset>
              ))}
            </div>
          </fieldset>
        )}

        {options && active && empty && <p className="text-sm text-[#9C6B10]">An active account needs a workplace. To remove it, deactivate the account first.</p>}

        {error && (
          <div role="alert" className="space-y-2 rounded-xl border border-rose-200 bg-rose-50 px-3 py-2.5 text-sm text-rose-700">
            <p>{error.text}</p>
            {error.holderId && (
              <Button type="button" variant="secondary" size="sm" onClick={() => onOpenUser(error.holderId!)}>
                {names.get(error.holderId) ? `Change ${names.get(error.holderId)}'s workplace first` : 'Open the current PHN'}
              </Button>
            )}
          </div>
        )}
      </div>
    </Modal>
  )
}
