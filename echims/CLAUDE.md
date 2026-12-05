## RBAC rules

The manuscript requires role-based access control. Check every change to data access (RLS policy,
SECURITY DEFINER function, grant, API route, UI gate) against these rules before it ships.

**Scope.** Access needs an approved, ACTIVE role AND the assigned RHU or barangays: program records,
inventory, alerts, reports and the map. Offline drafts belong to their owner; online submissions get
current authorization checks (role, scope, account status) on the server, never trusted because they
were queued.

| Role | Scope | Allowed |
|---|---|---|
| Administrator | all | Approve and manage accounts, roles and RHU/barangay assignments; vaccine and supplement catalog; alert rules and configuration audit records; view authorized reports (not validate); view masterlist upload results (read-only). Not allowed (2026-12-05): uploading, staging or importing a masterlist (PHN, RHM and BHW only); Vaccination CSV export. Not described: approving stock requests, recording program data. |
| PHN | own RHU | Approve / reject / return health-activity requests; record received stock; decide stock requests; allocate stock to barangays in the RHU; approve or reject vaccination records; validate reports; map across the RHU. |
| RHM | assigned barangays | Register and maintain child, household and guardian records; request activities and supplies; record vaccination and supplementation; review nutrition; record SAM/MAM checkups; log stock usage and wastage; reports for PHN validation. |
| BHW | assigned barangays | Register children and link households and guardians; record permitted vaccination information; request eligible activities. No inventory. Permission to record a clinical service does not by itself authorize performing it. |
| BNS | assigned barangays | Anthropometrics, nutrition classification and history, SAM/MAM checkups, supplementation recording, nutrition reports for PHN validation. No inventory or vaccination. |
| Guardian | own child | No staff account; read-only SMS link for their own child. |

**How to check a change (the method used for stock_request, migration 20261129151420):**
- A policy must check role AND scope. `is_phn()`, `is_admin()` or `is_health_worker()` alone is not
  enough; pair it with `is_phn_assigned_to_rhu(barangay_id)` or `is_assigned_to_barangay(barangay_id)`.
  Note that every PHN is also in `health_worker`, so `is_health_worker()` includes PHNs.
- A scope check inside a policy that reads another RLS table sees only the caller's rows; to ask
  "is this row linked to anything in scope" use a SECURITY DEFINER helper.
- SECURITY DEFINER functions check `auth.uid()`, active account, role and scope inside; grant EXECUTE to
  `authenticated` only (never `anon` / `PUBLIC`) unless the function is public by design.
- What the UI hides, the API route and the database must also refuse.
- Database changes: write `supabase/proposals/<name>.PROPOSED.sql` and a `.ROLLBACK.sql`, test as PHN
  (two RHUs), RHM, BHW, BNS and Admin in a rolled-back transaction (select, update, insert), get
  approval, apply as one migration, move the file to `supabase/migrations/<live version>_<name>.sql`.
  Never `supabase db push` (see docs/db-migration-history.md).
