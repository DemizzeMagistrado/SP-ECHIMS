'use client'
import { useEffect, useState, type ComponentProps } from 'react'
import UserManagementClient from '@/app/(dashboard)/user-management/user-management-client'
import { useAuth } from '@/components/auth/auth-provider'
import { loadData, saveData, loadIdentity } from '@/lib/offline/store'
import { offlineScope } from '@/lib/offline/fetch'
import { LogoLoader } from '@/components/brand/logo-loader'
import { usePageLoading } from '@/components/brand/page-gate'
import { readPageCache, writePageCache } from '@/lib/page-cache'
type Users = ComponentProps<typeof UserManagementClient>['users']
const CACHE_KEY = 'user-management'
/** pending: the server is still loading the list (Suspense fallback). */
export function SavedUserManagement({ users, ownerId, pending = false }: { users?: Users; ownerId?: string; pending?: boolean }) {
  const { user, isReady } = useAuth()
  const [saved, setSaved] = useState<{ owner: string; scope: string; users: Users } | null>(null)
  const scope = user ? offlineScope(user) : ''
  // This session's last list (page cache: per account and scope) shows while the fresh one loads.
  const session = pending ? readPageCache<Users>(ownerId, CACHE_KEY) : undefined
  usePageLoading(pending && !session)
  useEffect(() => { if (users && ownerId) writePageCache(ownerId, CACHE_KEY, users) }, [users, ownerId])
  useEffect(() => {
    let active = true
    if (pending || !user || user.role !== 'Administrator') return
    const owner = user.id, key = 'USER_MANAGEMENT:' + scope
    if (users && ownerId === owner && navigator.onLine) {
      void loadIdentity(owner).then(identity => {
        if (active && identity && offlineScope(identity.user) === scope) return saveData(owner, key, users)
      }).catch(() => {})
    } else {
      void loadData<Users>(owner, key).then(row => {
        if (active && row) setSaved({ owner, scope, users: row.data })
      }).catch(() => {})
    }
    return () => { active = false }
  }, [user, scope, ownerId, users, pending])
  if (!isReady) return <LogoLoader label="Loading account…" />
  if (user?.role !== 'Administrator') return <p role="alert">Administrator access is required.</p>
  if (users && ownerId === user.id) return <UserManagementClient users={users}/>
  if (pending) return session && ownerId === user.id ? <UserManagementClient users={session}/> : null
  if (!saved || saved.owner !== user.id || saved.scope !== scope) return <p>Open User Management online first to save this view on this device.</p>
  return <><p className="mb-4 text-sm text-amber-800">Saved user directory. Account and assignment changes require a connection.</p><UserManagementClient users={saved.users} readOnly/></>
}
