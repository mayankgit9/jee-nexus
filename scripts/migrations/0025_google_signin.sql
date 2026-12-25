-- 0025: Google Sign-In account linking.
-- google_sub is Google's stable subject id for the account; unique so one
-- Google account maps to exactly one JEE Nexus user. Additive + idempotent.
alter table app_users add column if not exists google_sub text;
alter table app_users add column if not exists google_avatar_url text;
create unique index if not exists app_users_google_sub_key
  on app_users (google_sub) where google_sub is not null;
