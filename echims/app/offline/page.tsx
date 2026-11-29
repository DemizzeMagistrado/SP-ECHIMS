'use client'
// ECHIMS_OFFLINE_TRANSFER_TABS_V1
import {ChildTransfersPage} from '@/components/children/child-transfers-page'
import { useEffect, useState } from 'react'
import { ArrowRight, MonitorSmartphone, X } from 'lucide-react'
import { useAuth } from '@/components/auth/auth-provider'
import { Sidebar } from '@/components/dashboard/sidebar'
import { TopNav } from '@/components/dashboard/top-nav'
import { DashboardShell } from '@/components/dashboard/shell'
import { OfflinePathContext } from '@/lib/offline/navigation'
import type { Role } from '@/lib/auth/permissions'
import type { UserRole } from '@/lib/echims-data'
import LandingPage from '@/app/page'
import LoginPage from '@/app/login/page'
import RegisterPage from '@/app/register/page'
import ForgotPasswordPage from '@/app/forgot-password/page'
import ResetPasswordPage from '@/app/reset-password/page'
import PrivacyPage from '@/app/privacy/page'
import TermsPage from '@/app/terms/page'
import DashboardPage from '@/app/(dashboard)/dashboard/page'
import {ChildArchives} from '@/components/children/child-archives'
import {ChildChangeDraftPanel} from '@/components/children/child-change-draft-panel'
import {RhuTransferSection} from '@/components/children/rhu-transfer-section'
import ChildrenPage from '@/app/(dashboard)/children/page'
import { ChildProfileView } from '@/components/children/child-profile-view'
import NutritionPage from '@/app/(dashboard)/nutrition/page'
import VaccinationPage from '@/app/(dashboard)/vaccination/page'
import SupplementationPage from '@/app/(dashboard)/supplementation/page'
import ReportsPage from '@/app/(dashboard)/reports/page'
import AlertsPage from '@/app/(dashboard)/alerts/page'
import SettingsPage from '@/app/(dashboard)/settings/page'
import HealthActivitiesClient from '@/app/(dashboard)/health-activities/health-activities-client'
import { Logo } from '@/components/brand/logo'
import { LogoLoader } from '@/components/brand/logo-loader'
import { useMinimumLoading } from '@/components/brand/use-minimum-loading'
import { ProfileErrorBoundary } from '@/components/offline/profile-error-boundary'
import { SavedUserManagement } from '@/components/offline/saved-user-management'
const roles: Record<UserRole, Role> = { Administrator:'Administrator', 'Public Health Nurse':'PHN', 'Rural Health Midwife':'RHM', 'Barangay Health Worker':'BHW', 'Barangay Nutrition Scholar':'BNS' }

// Shortcut above the sign-in form when this device already has a signed-in account. Dismissing only
// hides it for this view; the link is the same full-page load to /dashboard as before.
function SignedInShortcut({ name }: { name: string }) {
  const [hidden, setHidden] = useState(false)
  if (hidden) return null
  return (
    <div className="flex justify-center bg-[#CAF0F8] px-4 pt-5 sm:px-8 sm:pt-8">
      <section aria-label="Signed-in account on this device" className="flex w-full max-w-6xl items-center gap-3 rounded-2xl border border-[#D5E2EA] bg-white p-3 pr-2 shadow-[0_12px_30px_-20px_rgba(7,7,95,0.35)] animate-in fade-in slide-in-from-top-2 duration-300 sm:gap-4 sm:p-4 sm:pr-3">
        <span aria-hidden className="grid size-10 shrink-0 place-items-center rounded-xl bg-[#DFF3F9] text-[#07075F]"><MonitorSmartphone size={20} strokeWidth={1.75} /></span>
        <div className="min-w-0 flex-1">
          <p className="truncate text-sm font-semibold text-[#07075F]">Continue as {name || 'this device’s account'}</p>
          <p className="text-xs text-[#5B6478] sm:text-sm">You have an active session on this device. No need to sign in again.</p>
        </div>
        {/* Full page load on purpose, as before: the session check runs on the real /dashboard load. */}
        {/* eslint-disable-next-line @next/next/no-html-link-for-pages */}
        <a href="/dashboard" className="group inline-flex shrink-0 items-center gap-1.5 rounded-xl bg-[#07075F] px-3.5 py-2 text-sm font-semibold text-white transition-colors hover:bg-[#0C1280] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#087DB9] focus-visible:ring-offset-2">
          Continue<ArrowRight size={15} aria-hidden className="transition-transform duration-200 group-hover:translate-x-0.5" />
        </a>
        <button type="button" onClick={() => setHidden(true)} aria-label="Dismiss and sign in with another account" className="grid size-9 shrink-0 place-items-center rounded-lg text-[#5B6478] transition-colors hover:bg-[#DFF3F9] hover:text-[#07075F] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#087DB9]">
          <X size={18} aria-hidden />
        </button>
      </section>
    </div>
  )
}

export default function OfflinePage() {
  const { user, isReady } = useAuth()
  const [target, setTarget] = useState<string | null>(null)
  useEffect(() => {
    const requested = new URLSearchParams(window.location.search).get('path') ?? '/dashboard'
    // A local path only; never accept external redirect destinations.
    const url = new URL(requested, window.location.origin)
    setTarget(url.origin === window.location.origin && requested.startsWith('/') && !requested.startsWith('//') && url.pathname !== '/offline' ? url.pathname + url.search : '/dashboard')
  }, [])
  const booting = useMinimumLoading(!target || !isReady)
  const path = target?.split('?')[0] ?? '/dashboard'
  const childId = /^(?:\/children|\/child-profiling\/children)\/((?:CH-)?(?:\d{4}-)?\d+)$/i.exec(path)?.[1]
  if (!target) return <LogoLoader size="page" label="Opening saved page…" />
  if (path === '/') return <OfflinePathContext.Provider value={path}><LandingPage/></OfflinePathContext.Provider>
  if (path === '/privacy') return <OfflinePathContext.Provider value={path}><PrivacyPage/></OfflinePathContext.Provider>
  if (path === '/terms') return <OfflinePathContext.Provider value={path}><TermsPage/></OfflinePathContext.Provider>
  if (path === '/register') return <OfflinePathContext.Provider value={path}><RegisterPage/></OfflinePathContext.Provider>
  if (path === '/forgot-password') return <OfflinePathContext.Provider value={path}><ForgotPasswordPage/></OfflinePathContext.Provider>
  if (path === '/reset-password') return <OfflinePathContext.Provider value={path}><ResetPasswordPage/></OfflinePathContext.Provider>
  if (path === '/login') return <OfflinePathContext.Provider value={path}>{user && <SignedInShortcut name={user.fullName} />}<LoginPage/></OfflinePathContext.Provider>
  if (!isReady || booting) return <LogoLoader size="page" label="Loading this device’s account…" />
  if (!user || user.accountStatus !== 'APPROVED') return <main className="space-y-3 p-8"><Logo size={40} /><h1 className="text-2xl font-bold">Sign in to eCHIMS</h1><p>Your device account is locked or its saved access has expired. Sign in with a previously prepared account to open its saved records and drafts.</p><a className="inline-block rounded-lg border px-4 py-2 font-semibold" href="/offline?path=%2Flogin">Sign in on this device</a><p><a className="underline" href="/">Return to landing page</a></p></main>
  let page
  if (path === '/dashboard') page = <DashboardPage/>
  else if (childId) page = <ProfileErrorBoundary key={childId}><ChildProfileView childId={childId}/></ProfileErrorBoundary>
  else if (path === '/child-profiling/archived') page = <ChildArchives/>
  else if (path === '/child-profiling/transfers') page = <ChildTransfersPage/>
  else if (['/children', '/child-profiling/children'].includes(path)) page = <ChildrenPage/>
  else if (/^\/(vaccination|vaccinations)(\/|$)/.test(path)) page = <VaccinationPage/>
  else if (/^\/(nutrition|nutritional-assessment)(\/|$)/.test(path)) page = <NutritionPage/>
  else if (/^\/(supplementation|supplements)(\/|$)/.test(path)) page = <SupplementationPage/>
  else if (path === '/reports') page = <ReportsPage/>
  else if (path === '/alerts') page = <AlertsPage/>
  else if (path === '/health-activities') page = <HealthActivitiesClient/>
  else if (path === '/user-management') page = <SavedUserManagement/>
  else if (/^\/(settings|organization)(\/|$)/.test(path)) page = <SettingsPage/>
  else page = (
  <section className="rounded-xl border border-sky-200 bg-white p-6">
    <h1 className="text-xl font-semibold">Offline view unavailable</h1>
    <p className="mt-2 text-sm text-slate-600">
      Reconnect to open this page. Your saved drafts remain on this device.
    </p>
  </section>
)
  // Same shell as app/(dashboard)/layout.tsx so offline pages look and navigate the same.
  return <OfflinePathContext.Provider value={path}><DashboardShell><div className={`brand flex min-h-screen items-stretch bg-[linear-gradient(180deg,#CAF0F8_0%,#E4F6FA_40%,#F1FAFC_100%)] bg-fixed text-[#03045E]`}>
    <Sidebar role={roles[user.role]} fullName={user.fullName}/>
    <div className="flex min-h-screen min-w-0 flex-1 flex-col"><TopNav/>
      <main className="min-h-0 flex-1 px-4 py-6 sm:px-6 lg:px-8 lg:py-8"><div className="mx-auto w-full max-w-7xl">{page}</div></main>
    </div>
  </div></DashboardShell></OfflinePathContext.Provider>
}
