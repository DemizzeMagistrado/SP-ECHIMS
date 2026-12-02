'use client'

import { LogOut } from 'lucide-react'
import { useAuth } from '@/components/auth/auth-provider'
import { PageHeader } from '@/components/ui/page-header'
import { WorkplaceDetails } from '@/components/settings/workplace-details'

// Settings is the signed-in user's profile and workplace (read-only) and sign-out, for every role.
// The Notifications and Security tabs were removed: none of their controls was saved anywhere.
// Staff change a password through "Forgot password" on the sign-in page.
export default function SettingsPage() {
  const { logout, user } = useAuth()

  // logout() covers the page with the loader and navigates to the landing page itself.
  function handleLogout() {
    void logout()
  }

  return (
    <div className="space-y-6">
      <PageHeader
        title="Settings"
        subtitle="Your profile and workplace"
      />

      <div className="bg-white rounded-2xl border border-border p-6">
        <h2 className="text-lg font-semibold text-foreground mb-1">User Profile</h2>
        <p className="mb-4 text-sm text-muted-foreground">Your account details. Ask an administrator to change them.</p>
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
              <dt className="text-sm font-medium text-foreground">{label}</dt>
              <dd className="mt-1 break-words text-sm text-muted-foreground">{value || 'Not set'}</dd>
            </div>
          ))}
        </dl>
      </div>

      <div className="bg-white rounded-2xl border border-border p-6">
        <h2 className="text-lg font-semibold text-foreground mb-1">Workplace</h2>
        <p className="mb-4 text-sm text-muted-foreground">Your Rural Health Unit and barangays. The Administrator assigns them in User Management.</p>
        <WorkplaceDetails user={user} />
      </div>

      <div className="bg-white rounded-2xl border border-border p-6">
        <h2 className="text-lg font-semibold text-foreground mb-4">Account Actions</h2>
        <div className="space-y-2">
          <button onClick={handleLogout} className="flex w-full items-center gap-2 px-4 py-3 text-left font-medium text-sm text-[#0077B6] border border-[#BDEAF5] bg-[#F0FBFD] hover:bg-[#CAF0F8] transition-colors rounded-lg">
            <LogOut size={18} />
            Log Out
          </button>
        </div>
      </div>
    </div>
  )
}
