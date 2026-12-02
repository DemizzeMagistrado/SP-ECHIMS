-- ROLLBACK for notification_preferences: drops the table (saved preferences are lost; the bell
-- shows everything again).
DROP TABLE public.user_notification_preference;
