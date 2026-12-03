'use client'
import { useEffect } from 'react'
import { useAuth } from '@/components/auth/auth-provider'
import { offlineScope } from '@/lib/offline/fetch'
import { lastPrepared, markPrepared, prepareSystemViews } from '@/lib/offline/prepare'
import { whenSettled } from '@/components/brand/loader-state'
// Loaded API views save on every successful read. This also prepares linked
// profiles/options proactively, so clicking a child after a sudden outage works.
// Each run costs hundreds of API calls, so it runs only in a visible tab, and only when
// the last finished run is over 6 hours old, after a reconnect, or from "Refresh saved views".
const STALE_MS = 6 * 60 * 60 * 1000
export function AutomaticPreparation(){
  const {user,isReady}=useAuth(),scope=user?offlineScope(user):''
  useEffect(()=>{
    if(!user||!isReady)return
    let active=true,busy=false,reconnected=false
    // Hiding the tab cancels a run in progress; the next visible check resumes it.
    const current=()=>active&&!document.hidden
    const report=(message:string)=>{if(active)window.dispatchEvent(new CustomEvent('echims-offline-preparation',{detail:message}))}
    async function prepare(){
      if(!current()||busy||!navigator.onLine)return
      if(!reconnected&&Date.now()-lastPrepared(user!.id)<STALE_MS)return
      busy=true
      try{
        // Never compete with a page that is still loading or animating in.
        await whenSettled()
        if(!current())return
        const result=await prepareSystemViews(user!,report,current)
        if(!result.cancelled){
          reconnected=false;markPrepared(user!.id)
          report(`Automatically saved ${result.completed} views, including ${result.profiles} child profiles.${result.failures.length?' Some views are still unavailable; preparation will retry on reconnect or in 6 hours.':' Offline views are up to date.'}`)
        }
      }catch{report('Automatic preparation paused. Saved views and drafts are retained; retrying when connected.')}
      finally{busy=false}
    }
    const reconnect=()=>{reconnected=true;void prepare()}
    const check=()=>{void prepare()}
    check()
    // Cheap local check (no network unless stale); also runs when the tab becomes visible.
    const timer=window.setInterval(check,10*60*1000)
    window.addEventListener('online',reconnect)
    document.addEventListener('visibilitychange',check)
    return()=>{active=false;clearInterval(timer);window.removeEventListener('online',reconnect);document.removeEventListener('visibilitychange',check)}
  },[user?.id,scope,isReady])
  return null
}
