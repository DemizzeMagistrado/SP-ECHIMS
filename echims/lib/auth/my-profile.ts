// The signed-in user's trusted profile (role AND account_status) from get_my_profile, fetched once
// per Supabase client. Routes create one client per request, so this is one RPC per request
// instead of get_my_profile + a separate users.account_status read.

// eslint-disable-next-line @typescript-eslint/no-explicit-any
export type MyProfile = { role?: string | null; account_status?: string | null } & Record<string, any>
type Result = { data: MyProfile | null; error: { message: string; code?: string } | null }
type Db = { rpc: (fn: string) => { maybeSingle: () => PromiseLike<unknown> } }

const cache = new WeakMap<object, Promise<Result>>()

export function myProfile(db: Db): Promise<Result> {
  let result = cache.get(db)
  if (!result) {
    result = Promise.resolve(db.rpc('get_my_profile').maybeSingle()) as Promise<Result>
    cache.set(db, result)
  }
  return result
}
