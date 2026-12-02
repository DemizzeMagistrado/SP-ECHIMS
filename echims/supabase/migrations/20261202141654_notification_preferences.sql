-- Notification preferences (Settings › Notifications): which alert sources show in the bell.
-- One row per user, created on first save; no row = everything shown (today's behaviour).
-- Only the bell (/api/notifications list and unread count) reads it. The Alerts page, alert
-- generation and SMS are unchanged.
CREATE TABLE public.user_notification_preference (
  user_id uuid PRIMARY KEY REFERENCES public.users(user_id) ON DELETE CASCADE,
  muted_modules text[] NOT NULL DEFAULT '{}',
  updated_at timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT user_notification_preference_modules CHECK (muted_modules <@ ARRAY[
    'VACCINATION','VACCINATION_RECORD','NUTRITION','CHILD_FOLLOW_UP','HEALTH_ACTIVITY',
    'INVENTORY','CHILD_TRANSFER','CHILD_AGE_ARCHIVE']::text[])
);
ALTER TABLE public.user_notification_preference ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.user_notification_preference FROM PUBLIC, anon, authenticated;
GRANT SELECT, INSERT, UPDATE ON public.user_notification_preference TO authenticated;
-- Each user reads and writes only their own row.
CREATE POLICY own_notification_preference_select ON public.user_notification_preference
  FOR SELECT TO authenticated USING (user_id = auth.uid());
CREATE POLICY own_notification_preference_insert ON public.user_notification_preference
  FOR INSERT TO authenticated WITH CHECK (user_id = auth.uid());
CREATE POLICY own_notification_preference_update ON public.user_notification_preference
  FOR UPDATE TO authenticated USING (user_id = auth.uid()) WITH CHECK (user_id = auth.uid());
