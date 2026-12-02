'use client'

import { useState, useSyncExternalStore } from 'react'
import { Bell, Lock, LogOut, User } from 'lucide-react'
import { useAuth } from '@/components/auth/auth-provider'
import { PageHeader } from '@/components/ui/page-header'
import { GradientHeader, GradientDivider } from '@/components/ui/gradient-header'
import { TabBar } from '@/components/ui/module-tabs'
import { TabPanel } from '@/components/brand/page-gate'
import { WorkplaceDetails } from '@/components/settings/workplace-details'
import { SecuritySettings } from '@/components/settings/security-settings'
import { NotificationSettings } from '@/components/settings/notification-settings'

const noSubscribe = () => () => {}

// Settings for every role: Profile (profile, workplace, sign-out; read-only), Notifications (what
// shows in the bell) and Security (change password, sign out of other devices, last sign-in).
// Only controls that really save are shown.
export default function SettingsPage() {
  const { logout, user } = useAuth()
  const urlTab = useSyncExternalStore(noSubscribe, () => new URLSearchParams(window.location.search).get('tab'), () => null)
  const [chosenTab, setActiveTab] = useState<string | null>(null)
  const activeTab = chosenTab ?? (urlTab === 'security' || urlTab === 'notifications' ? urlTab : 'account')

  // logout() covers the page with the loader and navigates to the landing page itself.
  function handleLogout() {
    void logout()
  }

  return (
    <div className="space-y-6">
      {/* Navy header like the other modules: section tabs, then the title. */}
      <GradientHeader>
      <TabBar
        variant="gradient"
        label="Settings sections"
        group="settings"
        value={activeTab}
        onChange={setActiveTab}
        items={[
          { value: 'account', label: 'Profile', icon: User },
          { value: 'notifications', label: 'Notifications', icon: Bell },
          { value: 'security', label: 'Security', icon: Lock },
        ].map(({ value, label, icon: Icon }) => ({
          value,
          label: <span className="inline-flex items-center gap-2"><Icon size={16} aria-hidden="true" />{label}</span>,
        }))}
      />
      <GradientDivider />
      <PageHeader
        variant="gradient"
        title="Settings"
        subtitle="Your profile, notifications and account security"
      />
      </GradientHeader>

      <TabPanel tabKey={activeTab} className="space-y-6">
      {activeTab === 'security' ? <SecuritySettings /> : activeTab === 'notifications' ? <NotificationSettings /> : <>

      <div className="bg-white rounded-2xl border border-brand-line p-6">
        <h2 className="text-lg font-semibold text-brand-navy mb-1">User Profile</h2>
        <p className="mb-4 text-sm text-brand-muted">Your account details. Ask an administrator to change them.</p>
        {/* Read-only: there is no self-service profile update; User Management edits accounts. */}
        <dl className="grid gap-4 sm:grid-cols-2">
          {[
            ['Full name', user?.fullName],
            ['Username', user?.username],
            ['Email address', user?.email],
            ['Role', user?.role],
            ['Contact number', user?.contactNumber],
            ['Employee ID', user?.employeeId],
            ['License number', user?.licenseNumber],
          ].map(([label, value]) => (
            <div key={label}>
              <dt className="text-sm font-medium text-brand-navy">{label}</dt>
              <dd className="mt-1 break-words text-sm text-brand-muted">{value || 'Not set'}</dd>
            </div>
          ))}
        </dl>
      </div>

      <div className="bg-white rounded-2xl border border-brand-line p-6">
        <h2 className="text-lg font-semibold text-brand-navy mb-1">Workplace</h2>
        <p className="mb-4 text-sm text-brand-muted">Your Rural Health Unit and barangays. The Administrator assigns them in User Management.</p>
        <WorkplaceDetails user={user} />
      </div>

      <div className="bg-white rounded-2xl border border-brand-line p-6">
        <h2 className="text-lg font-semibold text-brand-navy mb-4">Account Actions</h2>
        <div className="space-y-2">
          <button onClick={handleLogout} className="flex w-full items-center gap-2 px-4 py-3 text-left font-medium text-sm text-brand-blue border border-brand-line bg-brand-ice hover:bg-brand-aqua/20 transition-colors rounded-lg">
            <LogOut size={18} />
            Log Out
          </button>
        </div>
      </div>
      </>}
      </TabPanel>
    </div>
  )
}
