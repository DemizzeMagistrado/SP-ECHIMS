'use client'
import { useEffect, useRef, useState } from 'react'
import { useAuth } from '@/components/auth/auth-provider'
import { markPrepared, prepareSystemViews } from '@/lib/offline/prepare'
import { Button } from '@/components/ui/button'
import { loadQueues, QUEUE_EVENTS } from '@/lib/offline/pending'

const OFFLINE_TIP = 'Offline. Saved drafts will sync when you reconnect.'

/** The browser says online AND the server answers a small no-store request within 5s. */
async function reachServer() {
  if (!navigator.onLine) return false
  if (document.hidden) return null // keep the last answer; re-checked when the tab is visible again
  const controller = new AbortController()
  const timer = window.setTimeout(() => controller.abort(), 5000)
  try {
    await fetch('/api/ping', { cache: 'no-store', signal: controller.signal })
    return true
  } catch {
    return false
  } finally {
    window.clearTimeout(timer)
  }
}

export function SystemOfflineTools() {
  const { user, isReady } = useAuth()
  const owner = useRef(user?.id); owner.current = user?.id
  const active = useRef(true)
  useEffect(() => {active.current=true; return () => {active.current=false}}, [])
  const [online,setOnline]=useState<boolean|null>(null)
  const [pending,setPending]=useState(0)
  // Re-checked on online/offline events, every 30s, on tab focus and when a queue changes.
  useEffect(()=>{
    let live=true
    const check=async()=>{const ok=await reachServer();if(live&&ok!==null)setOnline(ok)}
    const goneOffline=()=>setOnline(false)
    const onVisible=()=>{if(document.visibilityState==='visible')void check()}
    void check()
    const timer=window.setInterval(()=>void check(),30_000)
    window.addEventListener('online',check);window.addEventListener('offline',goneOffline);window.addEventListener('focus',check);document.addEventListener('visibilitychange',onVisible)
    return()=>{live=false;window.clearInterval(timer);window.removeEventListener('online',check);window.removeEventListener('offline',goneOffline);window.removeEventListener('focus',check);document.removeEventListener('visibilitychange',onVisible)}
  },[])
  useEffect(()=>{
    if(!user)return
    let live=true
    const count=()=>{void loadQueues(user).then(q=>{if(live)setPending(q.reduce((n,x)=>n+x.count,0))}).catch(()=>{if(live)setPending(0)})}
    count()
    const timer=window.setInterval(count,30_000)
    QUEUE_EVENTS.forEach(e=>window.addEventListener(e,count));window.addEventListener('focus',count)
    return()=>{live=false;window.clearInterval(timer);QUEUE_EVENTS.forEach(e=>window.removeEventListener(e,count));window.removeEventListener('focus',count)}
  },[user])
  const label=online===null?'Checking connection…':`${online?'Online':'Offline'}${pending>0?` · ${pending} to sync`:''}`
  const [busy, setBusy] = useState(false), [message, setMessage] = useState('')
  useEffect(() => { setMessage(''); setBusy(false) }, [user?.id])
  useEffect(()=>{const update=(event:Event)=>setMessage(String((event as CustomEvent<string>).detail));window.addEventListener('echims-offline-preparation',update);return()=>window.removeEventListener('echims-offline-preparation',update)},[])
  async function prepare() {
    if (!user || !isReady || busy) return
    if (!navigator.onLine) { setMessage('Reconnect to prepare current records.'); return }
    const id = user.id
    setBusy(true)
    try {
      const result = await prepareSystemViews(user, text => {if(owner.current===id)setMessage(text)}, () => active.current && owner.current===id)
      if(!result.cancelled) markPrepared(id)
      if(owner.current===id && !result.cancelled) setMessage(`Prepared ${result.completed} views and ${result.profiles} child profiles.${result.failures.length ? ` ${result.failures.length} views could not be saved. Reconnect and retry.` : ' Ready for offline use.'} Other report versions and filters are saved when opened online.`)
    } catch { if(owner.current===id)setMessage('Preparation did not finish. Reconnect and retry; existing drafts are retained.') }
    finally { if(owner.current===id)setBusy(false) }
  }

  return <details className="relative"><summary title={online===false?OFFLINE_TIP:undefined} aria-label={online===false?`${label}. Saved drafts will sync when you reconnect.`:undefined} className="cursor-pointer list-none rounded-lg bg-[#F3F4F6] px-3 py-2 text-xs font-medium text-[#6B7280] hover:bg-sky-50">{label}</summary>
    <div className="absolute right-0 z-50 mt-2 w-80 max-w-[90vw] space-y-3 rounded-xl border border-slate-200 bg-white p-4 text-sm shadow-xl">
      <p>Views save automatically while online. Child profiles and program options prepare at sign-in (at most every 6 hours) and on reconnection, only while this tab is visible. Saved views belong to this signed-in account.</p>
      <Button size="sm" loading={busy} disabled={!user || !isReady || online!==true} onClick={() => void prepare()}>{busy ? 'Preparing…' : 'Refresh saved views'}</Button>
      {message && <p role="status" className="break-words text-xs">{message}</p>}
      <p className="text-xs text-slate-500">Use each program’s Sync / pending drafts panel to upload and resolve entries. Stock, SMS delivery, approvals, and account changes require the server.</p>
    </div>
  </details>
}
