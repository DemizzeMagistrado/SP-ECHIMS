'use client'
// This device's offline queues and drafts per program (IndexedDB / localStorage); nothing here is
// on the server yet. Shared by the dashboard "Offline sync" widget and the top-bar status.
import type { AuthUser } from '@/components/auth/auth-provider'
import { offlineScope } from '@/lib/offline/fetch'
import { listActivityDrafts } from '@/lib/activity-drafts'
import { listChildDrafts } from '@/lib/child-registration-drafts'
import { getQueuedUsageCount } from '@/lib/inventory-offline'
import { listQueue } from '@/lib/nutrition-offline'
import { listSupplementDrafts } from '@/lib/supplementation-offline'
import { listQueuedVaccinations } from '@/lib/vaccination-offline'

/** Window events that mean a queue may have changed. */
export const QUEUE_EVENTS = ['echims-vaccination-queue', 'echims-activity-drafts', 'echims-child-drafts', 'online']

export async function loadQueues(user: AuthUser) {
  const scope = offlineScope(user)
  const sources: [string, string, () => Promise<number>][] = [
    ['Vaccinations', '/vaccination/records', async () => (await listQueuedVaccinations(user.id)).length],
    ['Assessments', '/nutrition', async () => (await listQueue(user.id)).length],
    ['Supplement doses', '/supplementation', async () => (await listSupplementDrafts(user.id)).length],
    ['Child registrations', '/child-profiling/children', async () => (await listChildDrafts(user.id, scope)).length],
    ['Health activities', '/health-activities', async () => (await listActivityDrafts(user.id, scope)).length],
    ['Stock usage', '/inventory?tab=stock#usage-log', async () => getQueuedUsageCount()],
  ]
  // A store this device never opened (or one locked to another session) counts as nothing queued.
  const results = await Promise.allSettled(sources.map(([, , load]) => load()))
  if (results.every((r) => r.status === 'rejected')) throw new Error('Unable to read this device’s offline storage.')
  return sources.map(([label, href], i) => ({ label, href, count: results[i].status === 'fulfilled' ? results[i].value : 0 }))
}
