-- 0022: rich profiles + activity reactions/comments (profile & leagues).
-- Apply BEFORE deploying the code that reads these tables; until then
-- /api/profile returns the honest P2021/P2010-42P01 503 from jsonError and
-- nothing else is affected.
-- Idempotent: safe to re-run.
--
-- user_profiles is lazily created on first PATCH; a missing row means the
-- defaults in src/lib/profile.ts (emoji 🎯, color violet, banner midnight,
-- everything else null). avatar_color / banner are allowlisted in
-- src/lib/profile.ts (PROFILE_COLORS / PROFILE_BANNERS) and mirrored by the
-- check constraints below — keep the two lists in sync.
--
-- activity_key is an opaque, caller-built identifier for one feed activity
-- (recommended: '<targetUserId>:<kind>:<YYYY-MM-DD>' for practice days,
-- '<targetUserId>:mock:<examAttemptId>' for mocks). Reactions/comments do
-- not FK to an activity row because feed activities are derived, not stored.

create table if not exists user_profiles (
  user_id        text primary key references app_users(id) on delete cascade,
  bio            text,
  avatar_emoji   text not null default '🎯',
  avatar_color   text not null default 'violet',
  banner         text not null default 'midnight',
  target_college text,
  exam_date      date,
  city           text,
  class_year     integer,
  updated_at     timestamptz(6) not null default now(),
  constraint user_profiles_bio_len check (bio is null or char_length(bio) <= 160),
  constraint user_profiles_emoji_len check (char_length(avatar_emoji) between 1 and 8),
  constraint user_profiles_color check (
    avatar_color in ('violet', 'mint', 'gold', 'rose', 'sky', 'emerald', 'amber', 'slate')
  ),
  constraint user_profiles_banner check (
    banner in ('midnight', 'aurora', 'sunset', 'ocean', 'forest', 'nebula', 'dawn', 'mono')
  ),
  constraint user_profiles_target_len check (
    target_college is null or char_length(target_college) <= 80
  ),
  constraint user_profiles_city_len check (city is null or char_length(city) <= 40),
  constraint user_profiles_class_year check (
    class_year is null or class_year between 2026 and 2030
  )
);

create table if not exists activity_reactions (
  id             text primary key,
  actor_id       text not null references app_users(id) on delete cascade,
  target_user_id text not null references app_users(id) on delete cascade,
  activity_key   text not null,
  kind           text not null,
  created_at     timestamptz(6) not null default now(),
  constraint activity_reactions_kind check (kind in ('kudos', 'fire', 'clap', 'strong')),
  constraint activity_reactions_key_len check (char_length(activity_key) between 1 and 200)
);
create unique index if not exists activity_reactions_actor_key_kind_key
  on activity_reactions (actor_id, activity_key, kind);
create index if not exists activity_reactions_key_idx
  on activity_reactions (activity_key);
create index if not exists activity_reactions_target_created_idx
  on activity_reactions (target_user_id, created_at desc);

create table if not exists activity_comments (
  id             text primary key,
  actor_id       text not null references app_users(id) on delete cascade,
  target_user_id text not null references app_users(id) on delete cascade,
  activity_key   text not null,
  body           text not null,
  created_at     timestamptz(6) not null default now(),
  constraint activity_comments_body_len check (char_length(body) between 1 and 280),
  constraint activity_comments_key_len check (char_length(activity_key) between 1 and 200)
);
create index if not exists activity_comments_key_created_idx
  on activity_comments (activity_key, created_at);
create index if not exists activity_comments_target_created_idx
  on activity_comments (target_user_id, created_at desc);
create index if not exists activity_comments_actor_created_idx
  on activity_comments (actor_id, created_at desc);

-- RLS: match the rest of the schema (app connects as jee_app; no anon access).
alter table user_profiles enable row level security;
alter table activity_reactions enable row level security;
alter table activity_comments enable row level security;

-- App role access (matches 0020/0021 pattern): RLS is on and
-- anon/authenticated get no policy; jee_app gets one permissive policy
-- per table.
grant select, insert, update, delete on
  user_profiles, activity_reactions, activity_comments
  to jee_app;
drop policy if exists jee_app_all on user_profiles;
create policy jee_app_all on user_profiles for all to jee_app using (true) with check (true);
drop policy if exists jee_app_all on activity_reactions;
create policy jee_app_all on activity_reactions for all to jee_app using (true) with check (true);
drop policy if exists jee_app_all on activity_comments;
create policy jee_app_all on activity_comments for all to jee_app using (true) with check (true);
