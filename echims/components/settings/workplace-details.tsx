'use client'
// The signed-in user's workplace for Settings. Scope (rhu_id, barangay_ids) comes from the auth
// context, which /api/offline/context fills from public_health_nurse / health_worker_assignment;
// names come from the rhu and barangay tables (readable by every signed-in user).

import { useEffect, useState } from 'react'
import { createClient } from '@/lib/supabase/client'
import type { AuthUser } from '@/components/auth/auth-provider'
import { usePageLoading } from '@/components/brand/page-gate'
import { readPageCache, writePageCache } from '@/lib/page-cache'

type Row = { barangay_id: number; barangay_name: string; rhu: { rhu_id: number; rhu_name: string; municipality: string | null; province: string | null } | null }
type Group = { rhu: NonNullable<Row['rhu']>; barangays: string[] }

export function WorkplaceDetails({ user }: { user: AuthUser | null }) {
  const ids = user?.barangay_ids ?? []
  const key = ids.join(',')
  // A revisit in this session shows the last result at once and refreshes it quietly.
  const [state, setState] = useState<{ key: string; groups?: Group[]; failed?: boolean } | null>(() => {
    const groups = readPageCache<Group[]>(user?.id, 'workplace:' + key)
    return groups ? { key, groups } : null
  })
  // The page loader holds Settings until the workplace is in (first visit only).
  usePageLoading(Boolean(key) && user?.role !== 'Administrator' && state?.key !== key)

  useEffect(() => {
    if (!key) return
    let active = true
    void createClient()
      .from('barangay')
      .select('barangay_id, barangay_name, rhu:rhu_id (rhu_id, rhu_name, municipality, province)')
      .in('barangay_id', key.split(',').map(Number))
      .order('barangay_name')
      .then(({ data, error }: { data: unknown; error: unknown }) => {
        if (!active) return
        if (error) { setState({ key, failed: true }); return }
        const groups = new Map<number, Group>()
        for (const row of (data ?? []) as unknown as Row[]) {
          const rhu = Array.isArray(row.rhu) ? row.rhu[0] : row.rhu
          if (!rhu) continue
          const group: Group = groups.get(rhu.rhu_id) ?? { rhu, barangays: [] }
          group.barangays.push(row.barangay_name)
          groups.set(rhu.rhu_id, group)
        }
        setState({ key, groups: [...groups.values()] })
        writePageCache(user?.id, 'workplace:' + key, [...groups.values()])
      })
    return () => { active = false }
  }, [key, user?.id])

  if (!user) return null
  if (user.role === 'Administrator') return <p className="text-sm text-muted-foreground">Administrators are not assigned to an RHU or barangay.</p>
  if (!key) return <p className="text-sm font-medium text-[#9C6B10]">No workplace assigned. Ask the Administrator.</p>
  if (state?.key !== key) return <p className="text-sm text-muted-foreground">Loading workplace…</p>
  if (state.failed) return <p className="text-sm text-muted-foreground">Workplace details need a connection. Reconnect and reopen this page.</p>

  const isPhn = user.role === 'Public Health Nurse'
  return (
    <dl className="space-y-4">
      {state.groups!.map(({ rhu, barangays }) => (
        <div key={rhu.rhu_id} className="grid gap-4 sm:grid-cols-2">
          <div>
            <dt className="text-sm font-medium text-foreground">Rural Health Unit</dt>
            <dd className="mt-1 text-sm text-muted-foreground">{rhu.rhu_name}</dd>
          </div>
          <div>
            <dt className="text-sm font-medium text-foreground">Municipality, province</dt>
            <dd className="mt-1 text-sm text-muted-foreground">{[rhu.municipality, rhu.province].filter(Boolean).join(', ') || 'Not set'}</dd>
          </div>
          <div className="sm:col-span-2">
            <dt className="text-sm font-medium text-foreground">{isPhn ? `Barangays supervised (${barangays.length})` : barangays.length === 1 ? 'Assigned barangay' : `Assigned barangays (${barangays.length})`}</dt>
            <dd className="mt-1 break-words text-sm text-muted-foreground">{barangays.join(', ')}</dd>
          </div>
        </div>
      ))}
    </dl>
  )
}
