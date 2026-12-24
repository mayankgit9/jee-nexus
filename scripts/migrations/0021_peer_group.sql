-- 0021: peer group (friends circle, max 5) — friend requests, friendships,
-- per-user sharing privacy, notifications, duel/group challenges.
-- Apply BEFORE deploying the code that reads these tables; until then
-- /api/peer-group returns the honest P2021 503 from jsonError and nothing
-- else is affected.
-- Idempotent: safe to re-run.

create table if not exists friend_requests (
  id           text primary key,
  from_id      text not null references app_users(id) on delete cascade,
  to_id        text not null references app_users(id) on delete cascade,
  status       text not null default 'pending',
  created_at   timestamptz(6) not null default now(),
  updated_at   timestamptz(6) not null default now(),
  responded_at timestamptz(6),
  constraint friend_requests_no_self check (from_id <> to_id),
  constraint friend_requests_status check (status in ('pending', 'accepted', 'declined', 'cancelled'))
);
create unique index if not exists friend_requests_from_to_key
  on friend_requests (from_id, to_id);
create index if not exists friend_requests_to_status_idx
  on friend_requests (to_id, status);
create index if not exists friend_requests_from_status_idx
  on friend_requests (from_id, status);

-- One row per friendship, canonically ordered (user_a_id < user_b_id) so a
-- pair can never be stored twice in opposite directions. The max-5-friends
-- cap is enforced in src/lib/peerGroup.ts (advisory-locked recount on
-- request send and accept); it cannot be a plain check constraint.
create table if not exists friendships (
  id         text primary key,
  user_a_id  text not null references app_users(id) on delete cascade,
  user_b_id  text not null references app_users(id) on delete cascade,
  created_at timestamptz(6) not null default now(),
  constraint friendships_canonical check (user_a_id < user_b_id)
);
create unique index if not exists friendships_user_a_user_b_key
  on friendships (user_a_id, user_b_id);
create index if not exists friendships_user_b_idx
  on friendships (user_b_id);

-- Lazily created on first privacy change; a missing row means these
-- defaults. Weak chapters are opt-in (default hidden).
create table if not exists peer_privacy (
  user_id            text primary key references app_users(id) on delete cascade,
  discoverable       boolean not null default true,
  share_practice     boolean not null default true,
  share_mocks        boolean not null default true,
  share_streak       boolean not null default true,
  share_weak_chapters boolean not null default false,
  updated_at         timestamptz(6) not null default now()
);

create table if not exists peer_notifications (
  id         text primary key,
  user_id    text not null references app_users(id) on delete cascade,
  actor_id   text references app_users(id) on delete set null,
  type       text not null,
  title      text not null,
  body       text not null,
  entity_id  text,
  read_at    timestamptz(6),
  created_at timestamptz(6) not null default now()
);
create index if not exists peer_notifications_user_created_idx
  on peer_notifications (user_id, created_at desc);
create index if not exists peer_notifications_user_read_idx
  on peer_notifications (user_id, read_at);

create table if not exists peer_challenges (
  id         text primary key,
  creator_id text not null references app_users(id) on delete cascade,
  kind       text not null,
  title      text not null,
  metric     text not null,
  target     double precision not null,
  starts_at  timestamptz(6) not null default now(),
  ends_at    timestamptz(6) not null,
  created_at timestamptz(6) not null default now(),
  updated_at timestamptz(6) not null default now(),
  constraint peer_challenges_kind check (kind in ('duel', 'group')),
  constraint peer_challenges_metric check (metric in ('practice', 'correct', 'mocks', 'marks', 'streak', 'minutes')),
  constraint peer_challenges_target check (target > 0),
  constraint peer_challenges_window check (ends_at > starts_at)
);
create index if not exists peer_challenges_creator_ends_idx
  on peer_challenges (creator_id, ends_at);
create index if not exists peer_challenges_ends_idx
  on peer_challenges (ends_at);

create table if not exists peer_challenge_participants (
  id           text primary key,
  challenge_id text not null references peer_challenges(id) on delete cascade,
  user_id      text not null references app_users(id) on delete cascade,
  joined_at    timestamptz(6) not null default now()
);
create unique index if not exists peer_challenge_participants_challenge_user_key
  on peer_challenge_participants (challenge_id, user_id);
create index if not exists peer_challenge_participants_user_idx
  on peer_challenge_participants (user_id);

-- RLS: match the rest of the schema (app connects as jee_app; no anon access).
alter table friend_requests enable row level security;
alter table friendships enable row level security;
alter table peer_privacy enable row level security;
alter table peer_notifications enable row level security;
alter table peer_challenges enable row level security;
alter table peer_challenge_participants enable row level security;

-- App role access (matches 0020 pattern): RLS is on and anon/authenticated
-- get no policy; jee_app gets one permissive policy per table.
grant select, insert, update, delete on
  friend_requests, friendships, peer_privacy, peer_notifications,
  peer_challenges, peer_challenge_participants
  to jee_app;
drop policy if exists jee_app_all on friend_requests;
create policy jee_app_all on friend_requests for all to jee_app using (true) with check (true);
drop policy if exists jee_app_all on friendships;
create policy jee_app_all on friendships for all to jee_app using (true) with check (true);
drop policy if exists jee_app_all on peer_privacy;
create policy jee_app_all on peer_privacy for all to jee_app using (true) with check (true);
drop policy if exists jee_app_all on peer_notifications;
create policy jee_app_all on peer_notifications for all to jee_app using (true) with check (true);
drop policy if exists jee_app_all on peer_challenges;
create policy jee_app_all on peer_challenges for all to jee_app using (true) with check (true);
drop policy if exists jee_app_all on peer_challenge_participants;
create policy jee_app_all on peer_challenge_participants for all to jee_app using (true) with check (true);
