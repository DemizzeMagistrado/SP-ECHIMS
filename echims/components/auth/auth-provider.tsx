"use client";

import { createContext, useCallback, useContext, useEffect, useMemo, useRef, useState } from "react";
import { usePathname, useRouter } from "next/navigation";
import { TransitionOverlay } from "@/components/brand/loading-gate";
import { clearPageCache, clearStoredUnreadCounts } from "@/lib/page-cache";

import type { AuthChangeEvent, Session, User } from "@supabase/supabase-js";

import type { UserRole } from "@/lib/echims-data";

import { createClient } from "@/lib/supabase/client";
import { offlineScope, SCOPE_CHECK_EVENT } from "@/lib/offline/fetch";
import { refreshOfflineViews } from "@/lib/offline/refresh";
import { enrollOfflineLogin, unlockOfflineLogin, revokeOfflineLogin } from '@/lib/offline/login-vault';
import { saveIdentity, loadActiveIdentity, clearActiveIdentity, isOfflineLocked, lockOfflineDevice, unlockOfflineDevice, forgetIdentity, purgeOtherScopes, type OfflineIdentity } from "@/lib/offline/store";

/* =========================================================

   TYPES

========================================================= */

export type AuthUser = {

  id: string;

  fullName: string;

  username: string;

  email: string;

  role: UserRole;

  requestedRole: UserRole | null;

  accountStatus: "PENDING_APPROVAL" | "APPROVED" | "UNKNOWN";

  contactNumber: string;

  employeeId: string;

  licenseNumber: string;

  region_code?: string;

  province_id?: string;

  municipality_id?: string;

  rhu_id?: string;

  barangay_id: string;

  barangay_ids: string[];

};

export type RegistrationForm = {

  fullName: string;

  username: string;

  contactNumber: string;

  email: string;

  role: UserRole;

  employeeId?: string;

  licenseNumber?: string;

  /*

   * Geographic / workplace IDs

   */

  region_code?: string;

  province_id?: string;

  municipality_id?: string;

  rhu_id?: string;

  /*

   * BHW / BNS = one barangay

   * RHM = multiple barangays

   */

  barangay_id?: string;

  barangay_ids?: string[];

  password: string;

};

type AuthContextValue = {

  isAuthenticated: boolean;

  isReady: boolean;

  user: AuthUser | null;

  /** True from the Log out click until the landing page is showing. Pages show the loader, never "not authorized". */
  signingOut: boolean;

  /** Sign-in/registration succeeded: cover the page until the dashboard has rendered. */
  beginEntering: () => void;

  login: (email: string, password: string) => Promise<{ error?: string; offline?: boolean }>;

  register: (form: RegistrationForm) => Promise<{

    error?: string;

    needsEmailConfirmation?: boolean;

  }>;

  logout: () => Promise<void>;

};

/* =========================================================

   ROLE CONFIGURATION

========================================================= */

const DEFAULT_ROLE: UserRole = "Barangay Health Worker";

const roles: UserRole[] = [

  "Administrator",

  "Public Health Nurse",

  "Rural Health Midwife",

  "Barangay Health Worker",

  "Barangay Nutrition Scholar",

];

const roleAliases: Record<string, UserRole> = {

  admin: "Administrator",

  administrator: "Administrator",

  phn: "Public Health Nurse",

  "public health nurse": "Public Health Nurse",

  bhw: "Barangay Health Worker",

  "barangay health worker": "Barangay Health Worker",

  rhm: "Rural Health Midwife",

  midwife: "Rural Health Midwife",

  "rural health midwife": "Rural Health Midwife",

  bns: "Barangay Nutrition Scholar",

  "barangay nutrition scholar": "Barangay Nutrition Scholar",

};

function resolveTrustedRole(value: unknown): UserRole | null {

  const normalized = String(value ?? "")

    .trim()

    .toLowerCase();

  return roleAliases[normalized] ?? null;

}

/* =========================================================

   PROFILE ROW (from get_my_profile RPC)

   role/account_status come from public.get_my_profile(),

   which reads the trusted administrator/health_worker/* tables

   server-side (RLS + SECURITY DEFINER), not from client-editable

   JWT metadata.

========================================================= */

type ProfileRow = {

  user_id: string;

  full_name: string | null;

  username: string | null;

  email: string | null;

  contact_number: string | null;

  account_status: string | null;

  role: string | null;

  employee_id: string | null;

  license_number: string | null;

};

/* =========================================================

   CONVERT SUPABASE USER

========================================================= */

function toAuthUser(user: User, profile: ProfileRow | null): AuthUser {

  const metadata = user.user_metadata ?? {};

  // Trusted role from the server-side profile when available.

  // Falls back to the registration-time metadata.role for brand-new users

  // whose profile row hasn't been seeded yet.

  const trustedRole = resolveTrustedRole(profile?.role);

  const metadataRole = roles.includes(metadata.role as UserRole)

    ? (metadata.role as UserRole)

    : null;

  const role = trustedRole ?? metadataRole ?? DEFAULT_ROLE;

  const requestedRole = roles.includes(metadata.requested_role as UserRole)

    ? (metadata.requested_role as UserRole)

    : metadataRole;

  const accountStatus =

    profile?.account_status === "PENDING"

      ? "PENDING_APPROVAL"

      : profile?.account_status === "ACTIVE"

        ? "APPROVED"

        : "UNKNOWN";

  return {

    id: user.id,

    fullName:

      profile?.full_name ??

      metadata.full_name ??

      user.email?.split("@")[0] ??

      "RHU User",

    username:

      profile?.username ?? metadata.username ?? user.email?.split("@")[0] ?? "",

    email: profile?.email ?? user.email ?? "",

    role,

    requestedRole,

    accountStatus,

    contactNumber: profile?.contact_number ?? metadata.contact_number ?? "",

    employeeId: profile?.employee_id ?? metadata.employee_id ?? "",

    licenseNumber: profile?.license_number ?? metadata.license_number ?? "",

    // Workplace is never read from sign-up metadata (only the *requested* workplace). It stays
    // empty until /api/offline/context answers from public_health_nurse / health_worker_assignment.
    rhu_id: "",
    barangay_id: "",
    barangay_ids: [],
  };

}

/* =========================================================

   AUTH CONTEXT

========================================================= */

const AuthContext = createContext<AuthContextValue>({

  isAuthenticated: false,

  isReady: false,

  user: null,

  login: async () => ({

    error: "Unable to sign in.",

  }),

  register: async () => ({

    error: "Unable to register.",

  }),

  logout: async () => undefined,

  signingOut: false,

  beginEntering: () => undefined,

});

/* =========================================================

   AUTH PROVIDER

========================================================= */

function reportOfflineStorageError(error: unknown) {
  console.warn('Unable to save offline access:', error instanceof Error ? error.message : 'Local storage unavailable.');
}

async function getOfflineIdentityForLogin(userId: string): Promise<OfflineIdentity | null> {
  // Retry transient failures while the freshly verified password is available.
  for (let attempt = 0; attempt < 2; attempt++) {
    try {
      const response = await fetch('/api/offline/context', { cache: 'no-store', signal: AbortSignal.timeout(10000) });
      if (response.ok) {
        const identity = await response.json() as OfflineIdentity;
        return identity.user.id === userId && identity.user.accountStatus === 'APPROVED' ? identity : null;
      }
      if (response.status === 403 || (response.status < 500 && response.status !== 401)) return null;
      if (attempt === 1) reportOfflineStorageError(new Error(`Offline context returned HTTP ${response.status}.`));
    } catch (error) {
      if (attempt === 1) reportOfflineStorageError(error);
    }
  }
  return null;
}

export function AuthProvider({ children }: { children: React.ReactNode }) {

  const [user, setUser] = useState<AuthUser | null>(null);

  const [isReady, setIsReady] = useState(false);
  const userRef = useRef<AuthUser | null>(null);
  userRef.current = user;
  const [signingOut, setSigningOut] = useState(false);
  const router = useRouter();
  const pathname = usePathname();
  const [entering, setEntering] = useState(false);
  // Both overlays end once their destination has rendered (see TransitionOverlay).
  const endTransition = useCallback(() => { setEntering(false); setSigningOut(false); }, []);

  const supabase = createClient();

  /* =======================================================

     LOAD AUTH USER

  ======================================================= */


  useEffect(() => {
    let mounted = true;
    let generation = 0;
    async function loadUser(authUser: User | null) {
      const turn = ++generation;
      let verifiedUser: AuthUser | null = null;
      const apply = (next: AuthUser | null) => { if (mounted && turn === generation) setUser(isOfflineLocked() ? null : next); };
      try {
        // Guardian phone sessions have no staff profile or staff offline identity.
        // This is a UI separation only; guardian RPCs enforce authorization.
        if (authUser?.user_metadata?.account_type === 'guardian' && authUser.phone) {
          await clearActiveIdentity(); apply(null); return;
        }
        if (isOfflineLocked()) { apply(null); return; }
        if (!navigator.onLine) {
          const cached = await loadActiveIdentity();
          // Offline password unlock selects the local owner. SDK session events
          // may still contain an expired or different account and cannot replace it.
          apply(cached?.user ?? null);
          return;
        }
        if (!authUser) { await clearActiveIdentity(); apply(null); return; }
        const { data: profile, error } = await Promise.race([supabase.rpc("get_my_profile").maybeSingle(), new Promise<never>((_,reject)=>window.setTimeout(()=>reject(new Error("Profile lookup timed out.")),10000))]);
        if (error) { apply(null); return; }
        verifiedUser = toAuthUser(authUser, profile as ProfileRow | null);
        const response = await fetch('/api/offline/context', { cache: 'no-store', signal: AbortSignal.timeout(10000) });
        if (!mounted || turn !== generation) return;
        if (response.ok) {
          const identity = await response.json() as OfflineIdentity;
          if (identity.user.id === authUser.id && mounted && turn === generation) {
            await saveIdentity(identity).catch(reportOfflineStorageError);
            apply(identity.user);
            return;
          }
        } else if (response.status === 403) {
          await revokeOfflineLogin(authUser.id).catch(() => {});
          await forgetIdentity(authUser.id).catch(() => {});
          apply(verifiedUser.accountStatus === 'PENDING_APPROVAL' ? verifiedUser : null);
          return;
        } else if (response.status === 401) {
          apply(null);
          return;
        }
        apply(verifiedUser);
      } catch {
        if (!navigator.onLine) {
          const active = await loadActiveIdentity().catch(() => null);
          apply(active?.user ?? null);
        } else apply(verifiedUser);
      } finally { if (mounted && turn === generation) setIsReady(true); }
    }
    async function reload() {
  if (isOfflineLocked()) { generation++; if (mounted) { setUser(null); setIsReady(true); } return; }
  if (!navigator.onLine) { await loadUser(null); return; }
  async function sessionUser(): Promise<User | null> {
    if (navigator.onLine) {
      const result = await supabase.auth.getUser()
      return result.data.user
    }

    const result = await supabase.auth.getSession()
    return result.data.session?.user ?? null
  }

  let timeout: number | undefined

  try {
    const authUser = await Promise.race<User | null>([
      sessionUser(),

      new Promise<never>((_, reject) => {
        timeout = window.setTimeout(() => {
          reject(new Error('Session lookup timed out.'))
        }, 10000)
      }),
    ])

    if (mounted) await loadUser(authUser)
  } catch {
    if (mounted) {
      setUser(null)
      setIsReady(true)
    }
  } finally {
    if (timeout !== undefined) {
      window.clearTimeout(timeout)
    }
  }
}
    void reload();
    const { data: listener } = supabase.auth.onAuthStateChange((event: AuthChangeEvent, session: Session | null) => {
      // Do not await Supabase operations inside its auth callback.
      if (event === 'SIGNED_OUT') { clearStoredUnreadCounts(); if (!navigator.onLine && !isOfflineLocked()) window.setTimeout(() => { if(mounted) void loadUser(null); }, 0); else { generation++; void clearActiveIdentity().catch(() => {}); if(mounted){setUser(null);setIsReady(true);} } }
      else {
        // A new sign-in (not the token refresh or tab-focus SIGNED_IN for the same user) holds pages
        // on their loader until the profile resolves, instead of rendering a signed-out view.
        if (event === 'SIGNED_IN' && session?.user.id !== userRef.current?.id && mounted) setIsReady(false);
        window.setTimeout(() => { if(mounted) void loadUser(session?.user??null); },0);
      }
    });
    const storageChanged = () => { if (isOfflineLocked()) { generation++; if(mounted){setUser(null);setIsReady(true);} } };
    window.addEventListener('storage', storageChanged);
    window.addEventListener('online', reload);
    window.addEventListener('offline', reload);
    // Re-read the workplace when the tab comes back and when a request was refused, so an
    // Administrator's change applies without signing out. At most once per 30 s.
    let lastCheck = Date.now();
    const recheck = () => {
      if (document.visibilityState !== 'visible' || !navigator.onLine || !userRef.current || Date.now() - lastCheck < 30000) return;
      lastCheck = Date.now();
      void reload();
    };
    document.addEventListener('visibilitychange', recheck);
    window.addEventListener(SCOPE_CHECK_EVENT, recheck);
    return () => {mounted=false;generation++;listener.subscription.unsubscribe();window.removeEventListener('storage',storageChanged);window.removeEventListener('online',reload);window.removeEventListener('offline',reload);document.removeEventListener('visibilitychange',recheck);window.removeEventListener(SCOPE_CHECK_EVENT,recheck);};
  }, [supabase]);

  const scope = user ? offlineScope(user) : null;
  const scopeRef = useRef<{ id: string; scope: string } | null>(null);
  useEffect(() => {
    if (!user || !scope) { scopeRef.current = null; return; }
    const previous = scopeRef.current;
    scopeRef.current = { id: user.id, scope };
    void purgeOtherScopes(user.id, scope).catch(() => {});
    if (previous?.id === user.id && previous.scope !== scope) {
      clearPageCache();
      void refreshOfflineViews(() => true);
    }
  }, [user, scope]);

  const value = useMemo<AuthContextValue>(

    () => ({

      isAuthenticated: Boolean(user),

      isReady,

      user,

      /* =================================================

         LOGIN

      ================================================= */

      login: async (email, password) => {
        if (!navigator.onLine) {
          try {
            const identity=await unlockOfflineLogin(email,password);
            await saveIdentity(identity, true);
            unlockOfflineDevice();
            setSigningOut(false);
            setUser(identity.user);
            setIsReady(true);
            return { offline: true };
          } catch(error) {return {error:error instanceof Error?error.message:'Unable to sign in offline.'};}
        }

        const { data, error } = await supabase.auth.signInWithPassword({

          email: email.trim().toLowerCase(),

          password,

        });

        if (error) {

          if (error.message.toLowerCase().includes("confirm")) {

            return {

              error: "Please confirm your email before signing in.",

            };

          }

          return {

            error: "Invalid email or password.",

          };

        }

        unlockOfflineDevice();
        setSigningOut(false);
        if (data.user && data.session && data.user.user_metadata?.account_type !== 'guardian') {
          const identity = await getOfflineIdentityForLogin(data.user.id);
          if (identity) {
            const currentSession = await supabase.auth.getSession();
            if (currentSession.data.session?.user.id === identity.user.id && !isOfflineLocked()) {
              const results = await Promise.allSettled([
                saveIdentity(identity),
                enrollOfflineLogin(email, password, identity),
              ]);
              for (const result of results) {
                if (result.status === 'rejected') reportOfflineStorageError(result.reason);
              }
              if (!isOfflineLocked()) setUser(identity.user);
            }
          }
        }
        return {};

      },

      /* =================================================

         REGISTER

      ================================================= */

      register: async (form) => {
        if (!navigator.onLine) return { error: "Reconnect to register an account. Registration is not queued offline." };

        try {

          /* ---------------------------------------------

             Normalize workplace data

          --------------------------------------------- */

          let regionCode: string | null = form.region_code?.trim() || null;

          let provinceId: string | null = form.province_id?.trim() || null;

          let municipalityId: string | null =

            form.municipality_id?.trim() || null;

          let rhuId: string | null = form.rhu_id?.trim() || null;

          let barangayId: string | null = null;

          let barangayIds: string[] = [];

          /* ---------------------------------------------

             RHM — One RHU + multiple barangays

          --------------------------------------------- */

          if (form.role === "Rural Health Midwife") {

            barangayIds = (form.barangay_ids ?? [])

              .map((id) => id.trim())

              .filter(Boolean);

            barangayId = null;

          }

          /* ---------------------------------------------

             BHW / BNS — One RHU + one barangay

          --------------------------------------------- */

          if (

            form.role === "Barangay Health Worker" ||

            form.role === "Barangay Nutrition Scholar"

          ) {

            barangayId = form.barangay_id?.trim() || null;

            barangayIds = barangayId ? [barangayId] : [];

          }

          /* ---------------------------------------------

             PHN — One RHU

          --------------------------------------------- */

          if (form.role === "Public Health Nurse") {

            barangayId = null;

            barangayIds = [];

          }

          /* ---------------------------------------------

             ADMIN — No workplace

          --------------------------------------------- */

          if (form.role === "Administrator") {

            regionCode = null;

            provinceId = null;

            municipalityId = null;

            rhuId = null;

            barangayId = null;

            barangayIds = [];

          }

          /* ---------------------------------------------

             SUPABASE AUTH METADATA

          --------------------------------------------- */

          const metadata = {

            full_name: form.fullName.trim(),

            username: form.username.trim(),

            contact_number: form.contactNumber.trim(),

            requested_role: form.role,

            role: form.role,

            employee_id:

              form.role === "Administrator"

                ? null

                : form.employeeId?.trim() || null,

            license_number:

              form.role === "Public Health Nurse" ||

              form.role === "Rural Health Midwife"

                ? form.licenseNumber?.trim() || null

                : null,

            region_psgc_code: regionCode,

            province_psgc_code: provinceId,

            city_municipality_psgc_code: municipalityId,

            province_id: provinceId,

            municipality_id: municipalityId,

            rhu_id: rhuId,

            barangay_id: barangayId,

            barangay_ids: barangayIds,

          };

          /* ---------------------------------------------

             CREATE SUPABASE AUTH ACCOUNT

          --------------------------------------------- */

          const { error: geographyError } = await supabase.rpc(

            "validate_registration_geography",

            {

              // The email only goes to this check (taken username / employee ID / email messages).
              p_metadata: { ...metadata, email: form.email.trim().toLowerCase() },

            },

          );

          if (geographyError) return { error: geographyError.message };

          const { data, error } = await supabase.auth.signUp({

            email: form.email.trim().toLowerCase(),

            password: form.password,

            options: {

              emailRedirectTo: "https://sp-echims.vercel.app/auth/callback?next=/login",    
              data: metadata,

            },

          });

          if (error) {

            // Auth reports a taken email ("User already registered") and any failure of the account
            // trigger ("Database error saving new user") in its own words; neither should reveal
            // whether someone is registered, and the second means nothing to the user.
            if (/already registered|database error saving new user/i.test(error.message)) {
              return { error: "This email can't be used. Contact the Administrator." };
            }
            return { error: error.message };

          }

          return { needsEmailConfirmation: !data.session };

        } catch (error) {

          console.error("REGISTRATION ERROR:", error);

          return {

            error:

              "Unable to complete registration. Check your connection and try again.",

          };

        }

      },

      /* =================================================

         LOGOUT

      ================================================= */

      // Every Log out button calls this. The overlay covers the dashboard first, so neither the
      // half-signed-out dashboard nor a "not authorized" message is ever visible.
      logout: async () => {

        setSigningOut(true);
        clearPageCache();
        lockOfflineDevice();
        setUser(null);
        if (user?.id) await forgetIdentity(user.id).catch(() => {});
        await clearActiveIdentity().catch(() => {});
        // Local access is locked immediately, even if the auth service is offline.
        await Promise.race([
          supabase.auth.signOut({ scope: "local" }).catch(() => {}),
          new Promise<void>(resolve => window.setTimeout(resolve, 1500)),
        ]);
        if (!navigator.onLine) { window.location.replace("/"); return; }
        router.replace("/");
        // Drops the client router cache, so Back cannot show a cached dashboard page; the proxy sends it to /login.
        router.refresh();

      },

      signingOut,

      beginEntering: () => setEntering(true),

    }),

    [isReady, supabase, user, signingOut, router],

  );

  return (
    <AuthContext.Provider value={value}>
      {children}
      <TransitionOverlay
        show={signingOut || entering}
        settled={signingOut ? pathname === "/" : !["/login", "/register", "/offline"].includes(pathname)}
        awaitGate={!signingOut}
        label={signingOut ? "Signing out…" : "Opening your dashboard…"}
        onGone={endTransition}
      />
    </AuthContext.Provider>
  );

}

/* =========================================================

   USE AUTH

========================================================= */

export function useAuth() {

  return useContext(AuthContext);

}
