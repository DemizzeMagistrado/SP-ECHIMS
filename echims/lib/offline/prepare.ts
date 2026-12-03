'use client'
import type { AuthUser } from '@/components/auth/auth-provider'
import { canPerform } from '@/lib/echims-data'
import { offlineFetch } from '@/lib/offline/fetch'
import { saveSnapshot } from '@/lib/nutrition-offline'
import { cacheSupplementData } from '@/lib/supplementation-offline'

export function preparedChildIds(data: unknown): number[] {
  const rows = Array.isArray(data) ? data : data && typeof data === 'object' && 'children' in data && Array.isArray(data.children) ? data.children : []
  return [...new Set(rows.flatMap(row => {
    if (!row || typeof row !== 'object') return []
    const value = String(row.child_id ?? row.id ?? '')
    const match = /^(?:E?CH-)?(?:\d{4}-)?(\d+)$/i.exec(value)
    const id = match ? Number(match[1]) : NaN
    return Number.isSafeInteger(id) && id > 0 ? [id] : []
  }))]
}
// When this account last finished a preparation run in this browser (shared by all tabs).
const preparedKey = (userId: string) => `echims-prepared-at:${userId}`
export function lastPrepared(userId: string) {
  try { return Number(localStorage.getItem(preparedKey(userId))) || 0 } catch { return 0 }
}
export function markPrepared(userId: string) {
  try { localStorage.setItem(preparedKey(userId), String(Date.now())) } catch { /* private mode: falls back to running on each sign-in */ }
}
export async function prepareSystemViews(user: AuthUser, progress: (text: string) => void, current: () => boolean) {
  if (typeof window === 'undefined') throw new Error('Offline preparation runs only in the browser.')
  const failures: string[] = [], children = new Set<number>()
  let completed = 0, profiles = 0
  const view = (name: string) => canPerform(user.role, name, 'view')
  const urls = new Set(['/api/notifications'])
  const transferWorker = ['Public Health Nurse','Rural Health Midwife','Barangay Health Worker'].includes(user.role)
  if(view('Child Profiling') && transferWorker) ['/api/children/age-archive','/api/children/transferred-archive','/api/child-transfers?','/api/transfer-destinations'].forEach(url=>urls.add(url))
  if (view('Child Profiling')) ['/api/children','/api/barangays','/api/psgc?level=offline-reference','/api/children/medical-history-options'].forEach(url => urls.add(url))
  if (view('Health Activities')) ['/api/health-activities','/api/health-activities/options'].forEach(url => urls.add(url))
  if (view('Nutritional Assessment')) urls.add('/api/nutrition')
  if (view('Supplementation')) ['/api/supplementation','/api/supplementation/stock-requests','/api/sms/reminders?program=SUPPLEMENTATION'].forEach(url => urls.add(url))
  if (view('Alerts')) urls.add('/api/alerts?page=1')
  if (view('Reports')) urls.add('/api/reports?page=1')
  if (view('Vaccination')) ['/api/children?view=vaccination-options','/api/vaccines','/api/vaccination/records','/api/vaccination/defaulters?include=pending','/api/vaccination/defaulters?status=OVERDUE&limit=1','/api/sms/reminders?program=VACCINATION'].forEach(url => urls.add(url))
  if (view('Vaccination Schedule')) urls.add('/api/vaccination/schedule')
  if (view('NIP Catalog')) urls.add('/api/vaccines/catalog')
  if (view('Vaccine Batch Requests')) urls.add('/api/vaccination/batch-requests')
  async function download(url: string) {
    if (!current()) throw new Error('Account changed.')
    const response = await offlineFetch(url, {signal: AbortSignal.timeout(url.includes('offline-reference') ? 120000 : 25000)})
    if (!response.ok || !response.headers.has('X-eCHIMS-Prepared')) throw new Error(`Not prepared: ${url}`)
    const data = await response.json()
    if (!current()) throw new Error('Account changed.')
    if (url === '/api/nutrition') await saveSnapshot(user.id, data)
    if (url === '/api/supplementation') await cacheSupplementData(user.id, data)
    completed++
    return data
  }
  for (const url of urls) {
    if (!current()) return {completed, profiles, failures, cancelled: true}
    progress(`Preparing shared views (${completed}/${urls.size})…`)
    try {
      const data = await download(url)
      if(url === '/api/transfer-destinations' && Array.isArray(data.records)) for(const destination of data.records){if(!current())break;try{await download('/api/transfer-destinations?rhuId='+destination.rhu_id)}catch{failures.push('/api/transfer-destinations?rhuId='+destination.rhu_id)}}
      if (url === '/api/children' || url === '/api/children?view=vaccination-options') for (const id of preparedChildIds(data)) children.add(id)
      if (url === '/api/children/age-archive' && Array.isArray(data.records)) for(const id of preparedChildIds(data.records)) children.add(id)
      if (url.startsWith('/api/alerts') && Array.isArray(data.alerts)) for (const row of data.alerts) for (const id of preparedChildIds([{child_id:row.child_id}])) children.add(id)
    } catch { failures.push(url) }
  }
  // Bounded workers keep profile downloads responsive without overloading the RHU.
  const ids = [...children]; let next = 0
  await Promise.all(Array.from({length: Math.min(3, ids.length)}, async () => {
    while (current() && next < ids.length) {
      const id = ids[next++]
      progress(`Preparing child profiles (${profiles}/${ids.length})…`)
      let profile
      try { profile = await download(`/api/children?childId=${id}`); profiles++ } catch { failures.push(`/api/children?childId=${id}`); continue }
      const details = [`/api/children/${id}/movement`,`/api/children/${id}/checkup-appointments`]
      if(canPerform(user.role,'Child Profiling','edit'))details.push(`/api/children/${id}/edit-snapshot`)
      if(transferWorker) details.push(`/api/child-transfers?childId=${id}&`)
      if (view('Vaccination')) details.push(`/api/children/${id}/vaccination-schedule`, `/api/vaccination/history?child_id=${id}`)
      if (view('Supplementation')) details.push(`/api/supplementation?childId=${id}`)
      const guardianId = profile?.child?.guardian_id
      if (Number.isSafeInteger(guardianId) && guardianId > 0) details.push(`/api/children/${id}/guardian-sms?guardian_id=${guardianId}`)
      for (const url of details) {
        if (!current()) return
        try { await download(url) } catch { failures.push(url) }
      }
    }
  }))
  return {completed, profiles, failures, cancelled: !current()}
}
