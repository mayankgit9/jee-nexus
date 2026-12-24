-- 0023: perf indexes (bug hunt C, 2026-12-25). Idempotent: safe to re-run.
-- Additive only — no code depends on these, apply any time.
--
-- Why: FK columns that only appear as the SECOND column of a composite
-- index cannot serve question-centric lookups (daily attemptedCount,
-- cascade deletes, per-question aggregates) and fall back to seq scans
-- once attempts/bookmarks/mistakes grow. Library search is
-- `text ILIKE '%term%'` over 13,950 rows (seq scan, ~55ms DB-side today,
-- on the ~5s guest search path) — a pg_trgm GIN index makes it indexed.
-- Prisma schema @@index entries mirror every btree below (the trigram
-- index is raw-SQL only; Prisma has no trigram operator class support).

create extension if not exists pg_trgm;

create index if not exists questions_text_trgm_idx
  on questions using gin (text gin_trgm_ops);
create index if not exists questions_chapter_id_idx
  on questions (chapter_id);
create index if not exists attempts_question_id_created_at_idx
  on attempts (question_id, created_at);
create index if not exists exam_questions_question_id_idx
  on exam_questions (question_id);
create index if not exists exam_attempts_exam_id_idx
  on exam_attempts (exam_id);
create index if not exists bookmarks_question_id_idx
  on bookmarks (question_id);
create index if not exists mistake_entries_question_id_idx
  on mistake_entries (question_id);
create index if not exists revision_schedule_question_id_idx
  on revision_schedule (question_id);
