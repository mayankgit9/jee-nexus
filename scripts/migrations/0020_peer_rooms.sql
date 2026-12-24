-- 0020: live peer mock rooms (Task D). Apply BEFORE deploying the code that
-- reads these tables; until then the peer-room routes return the honest
-- P2021 503 from jsonError and nothing else is affected.
-- Idempotent: safe to re-run.

create table if not exists peer_rooms (
  id               text primary key,
  code             text not null unique,
  exam_id          text not null references exams(id) on delete cascade,
  paper_title      text not null,
  status           text not null default 'lobby',
  duration_minutes integer not null default 180,
  starts_at        timestamptz(6),
  ends_at          timestamptz(6),
  expires_at       timestamptz(6) not null,
  created_at       timestamptz(6) not null default now(),
  updated_at       timestamptz(6) not null default now()
);
create index if not exists peer_rooms_expires_at_idx on peer_rooms (expires_at);

create table if not exists peer_room_participants (
  id              text primary key,
  room_id         text not null references peer_rooms(id) on delete cascade,
  display_name    text not null,
  token_hash      text not null unique,
  user_id         text references app_users(id) on delete set null,
  is_host         boolean not null default false,
  status          text not null default 'joined',
  answered_count  integer not null default 0,
  visited_count   integer not null default 0,
  current_order   integer,
  joined_at       timestamptz(6) not null default now(),
  last_seen_at    timestamptz(6) not null default now(),
  submitted_at    timestamptz(6),
  total_marks     double precision,
  max_marks       double precision,
  correct_count   integer,
  attempted_count integer,
  answers         jsonb
);
create index if not exists peer_room_participants_room_status_idx
  on peer_room_participants (room_id, status);
create index if not exists peer_room_participants_user_status_idx
  on peer_room_participants (user_id, status);

-- RLS: match the rest of the schema (app connects as jee_app; no anon access).
alter table peer_rooms enable row level security;
alter table peer_room_participants enable row level security;

-- App role access (matches 02_indexes_rls_grants.sql pattern): RLS is on and
-- anon/authenticated get no policy; jee_app gets one permissive policy.
grant select, insert, update, delete on peer_rooms, peer_room_participants to jee_app;
drop policy if exists jee_app_all on peer_rooms;
create policy jee_app_all on peer_rooms for all to jee_app using (true) with check (true);
drop policy if exists jee_app_all on peer_room_participants;
create policy jee_app_all on peer_room_participants for all to jee_app using (true) with check (true);
