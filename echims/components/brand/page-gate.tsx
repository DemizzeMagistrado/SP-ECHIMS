'use client'
import { createContext, useCallback, useContext, useEffect, useLayoutEffect, useRef, useState, type ReactNode } from 'react'
import { SWRConfig, type Middleware } from 'swr'
import { LoadingGate } from './loading-gate'
import { LogoLoader } from './logo-loader'
import { afterPaint, useRefreshSignal } from './loader-state'

type Report = (id: symbol, loading: boolean) => void

// Was the last input a key? The loaded page's title shows its focus box after keyboard navigation
// only; after a click or tap it gets data-quiet-focus (globals.css) and stays quiet.
let viaKeyboard = false
if (typeof document !== 'undefined') {
  document.addEventListener('keydown', () => { viaKeyboard = true }, true)
  document.addEventListener('pointerdown', () => { viaKeyboard = false }, true)
}
const PendingContext = createContext<Report | null>(null)

/** Holds the page (and the tab panel it is in) while `loading` is true. For data not loaded through SWR. */
export function usePageLoading(loading: boolean) {
  const report = useContext(PendingContext)
  const [id] = useState(() => Symbol('pending'))
  useEffect(() => { report?.(id, loading) }, [report, id, loading])
  useEffect(() => () => report?.(id, false), [report, id])
}

/** Fallback for next/dynamic and Suspense: the page waits for the lazy chunk instead of revealing without it. */
export function PagePending() {
  usePageLoading(true)
  return null
}

// Every useSWR under a page reports its first load (no data yet). Later key changes, background
// revalidation and cached revisits never hold the page. A refetch behind data already on screen
// (keepPreviousData on a new filter or range) drives the top progress bar instead.
const trackFirstLoad: Middleware = (useSWRNext) => (key, fetcher, config) => {
  const swr = useSWRNext(key, fetcher, config)
  usePageLoading(swr.isLoading && swr.data === undefined)
  useRefreshSignal(swr.isLoading && swr.data !== undefined)
  return swr
}

/** A set of pending ids that also forwards to the enclosing gate, so a page waits for its first tab. */
function usePending() {
  const parent = useContext(PendingContext)
  const [pending, setPending] = useState<ReadonlySet<symbol>>(() => new Set())
  const report = useCallback<Report>((id, loading) => {
    setPending((p) => {
      if (p.has(id) === loading) return p
      const next = new Set(p)
      if (loading) next.add(id); else next.delete(id)
      return next
    })
    parent?.(id, loading)
  }, [parent])
  return [pending.size, report] as const
}

/**
 * One loading state per page (used by the dashboard template, so every module gets it). The page
 * renders hidden while all of its first data loads in parallel, then appears in one entrance.
 * Focus then moves to the page's h1 and its title is announced.
 */
export function PageGate({ children }: { children: ReactNode }) {
  const [pending, report] = usePending()
  // Children report in their effects, which run before this one: one render later all have reported.
  const [armed, setArmed] = useState(false)
  const [timedOut, setTimedOut] = useState(false)
  const [announce, setAnnounce] = useState('')
  useEffect(() => {
    setArmed(true)
    // shortcut: a request that never settles stops holding the page after 10s; that section shows its own state.
    const t = window.setTimeout(() => setTimedOut(true), 10_000)
    return () => window.clearTimeout(t)
  }, [])
  const box = useRef<HTMLDivElement>(null)
  const onDone = useCallback(() => {
    const heading = box.current?.querySelector('h1')
    if (heading) {
      if (!heading.hasAttribute('tabindex')) heading.setAttribute('tabindex', '-1')
      heading.toggleAttribute('data-quiet-focus', !viaKeyboard)
      heading.focus({ preventScroll: true })
    }
    setAnnounce(`${heading?.textContent?.trim() || document.title} loaded`)
  }, [])

  return (
    <PendingContext.Provider value={report}>
      {/* Revisits within 10s reuse cached data without refetching; older data shows at once and refreshes quietly. */}
      <SWRConfig value={{ use: [trackFirstLoad], dedupingInterval: 10_000 }}>
        <div ref={box}>
          <LoadingGate ready={(armed && pending === 0) || timedOut} className="page-gate" doneLabel="" onDone={onDone}>
            {children}
          </LoadingGate>
        </div>
        <p role="status" aria-live="polite" className="sr-only">{announce}</p>
      </SWRConfig>
    </PendingContext.Provider>
  )
}

/**
 * Content of an in-page tab. On a tab change it keeps the previous panel's height, hides the new
 * content until its data is in, then fades it in (no layout jump). A slow tab shows the small
 * logo loader in the reserved space.
 * Keep-alive: every tab opened once stays mounted (hidden), so switching back shows it as it was,
 * with its state and data, instead of reloading it. Hidden tabs never hold the panel's loader.
 */
export function TabPanel({ tabKey, children, className = '' }: {
  tabKey: string; children: ReactNode
  /** Layout for the tab's blocks (e.g. space-y-6), since they no longer sit directly in the page's stack. */
  className?: string
}) {
  const [pending, report] = usePending()
  const panel = useRef<HTMLDivElement>(null)
  // The first tab starts visible: its data already holds the page gate, so it appears with the page
  // instead of a frame later. Only later switches hide and fade.
  const [shown, setShown] = useState(true)
  const [minHeight, setMinHeight] = useState<number | undefined>()
  const [armedFor, setArmedFor] = useState<string | null>(null)
  const firstKey = useRef(tabKey)
  // Last content of each opened tab, in first-opened order (stable positions keep their state).
  const [kept] = useState(() => new Map<string, ReactNode>())
  const revisit = kept.has(tabKey)
  kept.set(tabKey, children)
  // A hidden tab reports "not loading", which also clears whatever it reported while visible.
  const hiddenReport = useCallback<Report>((id) => report(id, false), [report])

  // Before the new tab paints: hold the old height and hide the new content. A tab opened before is
  // already loaded, so it shows at once (its own short fade, below).
  useLayoutEffect(() => {
    if (tabKey === firstKey.current) return
    firstKey.current = ''
    if (revisit) return
    setMinHeight((h) => (panel.current ? panel.current.offsetHeight : h))
    setShown(false)
  }, [tabKey]) // eslint-disable-line react-hooks/exhaustive-deps -- revisit is read for this tab change only
  useEffect(() => { setArmedFor(tabKey) }, [tabKey])

  // Same guard as PageGate: a request that never settles stops hiding the tab after 10s, so a tab
  // never sits on the loader forever; its section then shows its own loading or error state.
  const [timedOutFor, setTimedOutFor] = useState<string | null>(null)
  useEffect(() => {
    const t = window.setTimeout(() => setTimedOutFor(tabKey), 10_000)
    return () => window.clearTimeout(t)
  }, [tabKey])
  const ready = armedFor === tabKey && (pending === 0 || timedOutFor === tabKey)
  useEffect(() => {
    if (!ready || shown) return
    let live = true
    void afterPaint().then(() => { if (live) setShown(true) })
    return () => { live = false }
  }, [ready, shown])
  // Release the reserved height once the new content has faded in.
  useEffect(() => {
    if (!shown) return
    const t = window.setTimeout(() => setMinHeight(undefined), 200)
    return () => window.clearTimeout(t)
  }, [shown])

  return (
    <PendingContext.Provider value={report}>
      <div ref={panel} className="tab-panel" data-shown={shown} style={{ minHeight }}>
        {!shown && <div className="tab-loader"><LogoLoader size="section" /></div>}
        <div className="tab-content" aria-hidden={!shown || undefined}>
          {[...kept].map(([key, node]) => (
            <PendingContext.Provider key={key} value={key === tabKey ? report : hiddenReport}>
              <div className={`animate-in fade-in duration-150 motion-reduce:animate-none ${className}`} style={key === tabKey ? undefined : { display: 'none' }}>{node}</div>
            </PendingContext.Provider>
          ))}
        </div>
      </div>
    </PendingContext.Provider>
  )
}
