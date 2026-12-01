'use client'

import { canPerform, toUserRole } from '@/lib/echims-data'
import { useState } from 'react'
import { Lock, Bell, Shield, User, Building, LogOut } from 'lucide-react'
import { useAuth } from '@/components/auth/auth-provider'
import { PageHeader } from '@/components/ui/page-header'
import { Input, Select } from '@/components/ui/form'
import { TabBar } from '@/components/ui/module-tabs'
import { TabPanel } from '@/components/brand/page-gate'
import { WorkplaceDetails } from '@/components/settings/workplace-details'

export default function SettingsPage() {
  const [chosenTab, setActiveTab] = useState('general')
  const { logout, user } = useAuth()
  // Organization and Notifications follow the role matrix; BHW gets Profile and Security only.
  const role = toUserRole(user?.role)
  const canSeeOrg = Boolean(role && canPerform(role, 'Organization', 'view'))
  const activeTab = !canSeeOrg && (chosenTab === 'general' || chosenTab === 'notifications') ? 'account' : chosenTab

  // logout() covers the page with the loader and navigates to the landing page itself.
  function handleLogout() {
    void logout()
  }

  return (
    <div className="space-y-6">
      <TabBar
        label="Settings sections"
        group="settings"
        value={activeTab}
        onChange={setActiveTab}
        items={[
          { value: 'general', label: 'Organization', icon: Building, org: true },
          { value: 'account', label: 'Profile', icon: User, org: false },
          { value: 'notifications', label: 'Notifications', icon: Bell, org: true },
          { value: 'security', label: 'Security', icon: Lock, org: false },
        ].filter((t) => !t.org || canSeeOrg).map(({ value, label, icon: Icon }) => ({
          value,
          label: <span className="inline-flex items-center gap-2"><Icon size={16} aria-hidden="true" />{label}</span>,
        }))}
      />
      <PageHeader
        title="Settings"
        subtitle="Manage system settings and user preferences"
      />

      <TabPanel tabKey={activeTab} className="space-y-6">
        {/* Organization: the signed-in user's workplace (read-only; the Administrator assigns it) */}
        {activeTab === 'general' && (
          <div className="bg-white rounded-2xl border border-border p-6">
            <h2 className="text-lg font-semibold text-foreground mb-1">Workplace</h2>
            <p className="mb-4 text-sm text-muted-foreground">Your Rural Health Unit and barangays. The Administrator assigns them in User Management.</p>
            <WorkplaceDetails user={user} />
          </div>
        )}

        {/* Account Settings */}
        {activeTab === 'account' && (
          <div className="space-y-6">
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
              <h2 className="text-lg font-semibold text-foreground mb-4">Workplace</h2>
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
        )}

        {/* Notification Settings */}
        {activeTab === 'notifications' && (
          <div className="space-y-6">
            <div className="bg-white rounded-2xl border border-border p-6">
              <h2 className="text-lg font-semibold text-foreground mb-4">
                Notification Preferences
              </h2>
              <div className="space-y-4">
                {[
                  { title: 'Vaccination Alerts', desc: 'Receive alerts for missed vaccinations' },
                  { title: 'Nutrition Alerts', desc: 'Alerts for malnutrition cases' },
                  { title: 'Stock Alerts', desc: 'Low stock and critical alerts' },
                  { title: 'Report Ready', desc: 'Notification when reports are ready' },
                  { title: 'System Updates', desc: 'System maintenance and update notices' },
                  { title: 'Weekly Summary', desc: 'Weekly summary emails' },
                ].map((notif, idx) => (
                  <div key={idx} className="flex items-center justify-between">
                    <div>
                      <p className="font-medium text-foreground">{notif.title}</p>
                      <p className="text-sm text-muted-foreground">{notif.desc}</p>
                    </div>
                    <input type="checkbox" defaultChecked className="w-5 h-5 rounded" />
                  </div>
                ))}
              </div>
            </div>

            <div className="bg-white rounded-2xl border border-border p-6">
              <h2 className="text-lg font-semibold text-foreground mb-4">Alert Channels</h2>
              <div className="space-y-3">
                <div className="flex items-center gap-3 p-3 border border-border rounded-lg">
                  <input type="checkbox" defaultChecked className="w-5 h-5 rounded" />
                  <span className="font-medium text-foreground">Email</span>
                </div>
                <div className="flex items-center gap-3 p-3 border border-border rounded-lg">
                  <input type="checkbox" defaultChecked className="w-5 h-5 rounded" />
                  <span className="font-medium text-foreground">In-App Notifications</span>
                </div>
                <div className="flex items-center gap-3 p-3 border border-border rounded-lg">
                  <input type="checkbox" className="w-5 h-5 rounded" />
                  <span className="font-medium text-foreground">SMS</span>
                </div>
              </div>
            </div>
          </div>
        )}

        {/* Security Settings */}
        {activeTab === 'security' && (
          <div className="space-y-6">
            <div className="bg-white rounded-2xl border border-border p-6">
              <h2 className="text-lg font-semibold text-foreground mb-4 flex items-center gap-2">
                <Lock size={20} />
                Change Password
              </h2>
              <div className="space-y-4">
                <div>
                  <label className="block text-sm font-medium text-foreground mb-2">
                    Current Password
                  </label>
                  <Input
                    type="password"
                  />
                </div>
                <div>
                  <label className="block text-sm font-medium text-foreground mb-2">
                    New Password
                  </label>
                  <Input
                    type="password"
                  />
                </div>
                <div>
                  <label className="block text-sm font-medium text-foreground mb-2">
                    Confirm Password
                  </label>
                  <Input
                    type="password"
                  />
                </div>
              </div>
            </div>

            <div className="bg-white rounded-2xl border border-border p-6">
              <h2 className="text-lg font-semibold text-foreground mb-4 flex items-center gap-2">
                <Shield size={20} />
                Security Settings
              </h2>
              <div className="space-y-4">
                <div className="flex items-center justify-between">
                  <div>
                    <p className="font-medium text-foreground">Two-Factor Authentication</p>
                    <p className="text-sm text-muted-foreground">Add extra layer of security</p>
                  </div>
                  <input type="checkbox" className="w-5 h-5 rounded" />
                </div>
                <div className="flex items-center justify-between pt-4 border-t border-border">
                  <div>
                    <p className="font-medium text-foreground">Session Timeout</p>
                    <p className="text-sm text-muted-foreground">Auto-logout after inactivity</p>
                  </div>
                  <Select>
                    <option>30 minutes</option>
                    <option>1 hour</option>
                    <option>2 hours</option>
                  </Select>
                </div>
              </div>
            </div>

            <div className="bg-white rounded-2xl border border-border p-6">
              <h2 className="text-lg font-semibold text-foreground mb-4">Active Sessions</h2>
              <div className="space-y-2">
                <div className="p-3 border border-border rounded-lg flex items-center justify-between">
                  <div>
                    <p className="font-medium text-foreground">Current Session</p>
                    <p className="text-xs text-muted-foreground">Chrome - Windows 10</p>
                  </div>
                  <span className="text-xs text-teal-700 font-medium">Active</span>
                </div>
              </div>
            </div>
          </div>
        )}
      </TabPanel>

    </div>
  )
}