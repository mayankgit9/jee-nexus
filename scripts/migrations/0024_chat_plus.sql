-- 0024: chat plus (group description/emoji, mute/archive, edit/pin,
-- polls, blocks, reports). Apply BEFORE deploying the code that reads
-- these columns/tables; until then the new chat routes return the honest
-- P2021/P2010 503 from jsonError and existing chat is unaffected.
-- Idempotent: safe to re-run. Additive only.

-- Group identity: description (<=280 chars) + a single emoji avatar.
alter table chat_conversations add column if not exists description text;
alter table chat_conversations add column if not exists emoji text;
do $$ begin
  alter table chat_conversations add constraint chat_conversations_description_len
    check (description is null or char_length(description) <= 280);
exception when duplicate_object then null; end $$;
do $$ begin
  alter table chat_conversations add constraint chat_conversations_emoji_len
    check (emoji is null or char_length(emoji) <= 32);
exception when duplicate_object then null; end $$;

-- Per-member state: mute (notifications off until muted_until; a far-future
-- timestamp means indefinite) and archive (hidden from the main list).
alter table chat_members add column if not exists muted_until timestamptz(6);
alter table chat_members add column if not exists archived_at timestamptz(6);

-- Message edit marker + pin state (max 5 pinned per conversation is
-- enforced in the API under an advisory lock; it is not a check constraint).
alter table chat_messages add column if not exists edited_at timestamptz(6);
alter table chat_messages add column if not exists pinned_at timestamptz(6);
alter table chat_messages add column if not exists pinned_by text
  references app_users(id) on delete set null;
create index if not exists chat_messages_pinned_idx
  on chat_messages (conversation_id, pinned_at desc)
  where pinned_at is not null;

-- Poll votes: the poll itself lives in chat_messages.attachment
-- ({type:'poll',question,options[2..6]}); one vote per user per poll,
-- changeable (upsert on the PK).
create table if not exists chat_poll_votes (
  message_id   text not null references chat_messages(id) on delete cascade,
  user_id      text not null references app_users(id) on delete cascade,
  option_index integer not null,
  created_at   timestamptz(6) not null default now(),
  primary key (message_id, user_id),
  constraint chat_poll_votes_option_range check (option_index >= 0 and option_index <= 5)
);
create index if not exists chat_poll_votes_user_idx on chat_poll_votes (user_id);

-- Blocks: directional row (blocker hides blocked), enforced both ways for
-- DM creation/sending and group adds in the API.
create table if not exists chat_blocks (
  blocker_id text not null references app_users(id) on delete cascade,
  blocked_id text not null references app_users(id) on delete cascade,
  created_at timestamptz(6) not null default now(),
  primary key (blocker_id, blocked_id),
  constraint chat_blocks_no_self check (blocker_id <> blocked_id)
);
create index if not exists chat_blocks_blocked_idx on chat_blocks (blocked_id);

-- Reports: message_id/conversation_id are SET NULL on delete so the report
-- survives moderation cleanup of the reported content.
create table if not exists chat_reports (
  id              text primary key,
  reporter_id     text not null references app_users(id) on delete cascade,
  message_id      text references chat_messages(id) on delete set null,
  conversation_id text references chat_conversations(id) on delete set null,
  reason          text not null,
  status          text not null default 'open',
  created_at      timestamptz(6) not null default now(),
  constraint chat_reports_status check (status in ('open', 'reviewed', 'dismissed')),
  constraint chat_reports_reason_len check (char_length(reason) between 1 and 500)
);
create index if not exists chat_reports_status_created_idx
  on chat_reports (status, created_at desc);
create index if not exists chat_reports_message_idx on chat_reports (message_id);

-- RLS: match the rest of the schema (app connects as jee_app; no anon access).
alter table chat_poll_votes enable row level security;
alter table chat_blocks enable row level security;
alter table chat_reports enable row level security;

grant select, insert, update, delete on
  chat_poll_votes, chat_blocks, chat_reports
  to jee_app;
drop policy if exists jee_app_all on chat_poll_votes;
create policy jee_app_all on chat_poll_votes for all to jee_app using (true) with check (true);
drop policy if exists jee_app_all on chat_blocks;
create policy jee_app_all on chat_blocks for all to jee_app using (true) with check (true);
drop policy if exists jee_app_all on chat_reports;
create policy jee_app_all on chat_reports for all to jee_app using (true) with check (true);
