import { Prisma } from '@prisma/client'
import { db } from '@/lib/db'
import { requireAdmin, jsonError } from '@/lib/auth'
import { effectiveRole } from '@/lib/adminAccess'

/**
 * GET /api/admin/users?q=&sort=newest|active|attempts&page=1
 * Owner-only (requireAdmin pins mayankaneki@gmail.com + Google-verified).
 * Other users' account + activity details for the admin panel.
 * NEVER returns password_hash, google_sub, preferences (may hold AI-key
 * metadata), or session data. Raw SQL because the generated clients lag
 * the schema (google_*, user_profiles, friendships — same pattern as
 * lib/auth.ts). NOTE: pass Prisma.sql`...` as the $queryRaw ARGUMENT —
 * interpolating Sql fragments into a $queryRaw template tag binds them
 * as parameters on the worker client (prod 42601 syntax error at $1,
 * 2027-01-02); every working route uses the argument form.
 */
interface UserRow {
  id: string
  username: string
  email: string | null
  name: string | null
  google_linked: boolean
  google_avatar_url: string | null
  created_at: Date
  last_seen_at: Date | null
  city: string | null
  class_year: number | null
  target_college: string | null
  exam_date: Date | null
  bio: string | null
  practice_attempts: number
  practice_correct: number
  mocks_started: number
  mocks_submitted: number
  best_mock_marks: number | null
  avg_mock_marks: number | null
  last_mock_at: Date | null
  bookmarks: number
  mistakes: number
  reports_filed: number
  friends: number
  chat_messages: number
}

export async function GET(req: Request) {
  try {
    await requireAdmin()
    const url = new URL(req.url)
    const q = (url.searchParams.get('q') ?? '').trim().slice(0, 100)
    const sort = url.searchParams.get('sort') ?? 'newest'
    const page = Math.max(1, Math.min(1000, parseInt(url.searchParams.get('page') ?? '1', 10) || 1))
    const take = 50
    const offset = (page - 1) * take

    const like = `%${q.replace(/[\\%_]/g, (c) => `\\${c}`)}%`
    const where = q
      ? Prisma.sql`where (u.username ilike ${like} escape '\' or u.email ilike ${like} escape '\' or u.name ilike ${like} escape '\')`
      : Prisma.empty
    const order =
      sort === 'active'
        ? Prisma.sql`order by u.last_seen_at desc nulls last, u.created_at desc`
        : sort === 'attempts'
          ? Prisma.sql`order by practice_attempts desc, u.created_at desc`
          : Prisma.sql`order by u.created_at desc`

    const [countRows, users] = await Promise.all([
      db.$queryRaw<{ total: number }[]>(Prisma.sql`select count(*)::int as total from app_users u ${where}`),
      db.$queryRaw<UserRow[]>(Prisma.sql`
        select
          u.id, u.username, u.email, u.name,
          (u.google_sub is not null) as google_linked,
          u.google_avatar_url, u.created_at, u.last_seen_at,
          p.city, p.class_year, p.target_college, p.exam_date, p.bio,
          coalesce(a.attempts, 0)::int as practice_attempts,
          coalesce(a.correct, 0)::int as practice_correct,
          coalesce(e.started, 0)::int as mocks_started,
          coalesce(e.submitted, 0)::int as mocks_submitted,
          e.best as best_mock_marks,
          e.avg_marks as avg_mock_marks,
          e.last_at as last_mock_at,
          (select count(*) from bookmarks b where b.user_id = u.id)::int as bookmarks,
          (select count(*) from mistake_entries m where m.user_id = u.id)::int as mistakes,
          (select count(*) from reports r where r.user_id = u.id)::int as reports_filed,
          (select count(*) from friendships f where f.user_a_id = u.id or f.user_b_id = u.id)::int as friends,
          (select count(*) from chat_messages c where c.sender_id = u.id)::int as chat_messages
        from app_users u
        left join user_profiles p on p.user_id = u.id
        left join (
          select user_id, count(*) as attempts,
                 count(*) filter (where is_correct) as correct
          from attempts group by user_id
        ) a on a.user_id = u.id
        left join (
          select user_id, count(*) as started,
                 count(*) filter (where status = 'submitted') as submitted,
                 max(total_marks) filter (where status = 'submitted') as best,
                 avg(total_marks) filter (where status = 'submitted') as avg_marks,
                 max(submitted_at) filter (where status = 'submitted') as last_at
          from exam_attempts group by user_id
        ) e on e.user_id = u.id
        ${where}
        ${order}
        limit ${take}::int offset ${offset}::int`),
    ])
    const total = countRows[0]?.total ?? 0

    const ids = users.map((u) => u.id)
    const recent = ids.length
      ? await db.$queryRaw<
          { user_id: string; title: string; total_marks: number | null; max_marks: number | null; submitted_at: Date | null }[]
        >(Prisma.sql`
          select ea.user_id, ex.title, ea.total_marks, ea.max_marks, ea.submitted_at
          from exam_attempts ea join exams ex on ex.id = ea.exam_id
          where ea.status = 'submitted' and ea.user_id in (${Prisma.join(ids)})
          order by ea.submitted_at desc
          limit ${ids.length * 3}::int`)
      : []
    const recentMap = new Map<string, typeof recent>()
    for (const r of recent) {
      const list = recentMap.get(r.user_id) ?? []
      if (list.length < 3) list.push(r)
      recentMap.set(r.user_id, list)
    }

    const now = Date.now()
    return Response.json(
      {
        total,
        page,
        pageSize: take,
        pages: Math.max(1, Math.ceil(total / take)),
        users: users.map((u) => ({
          id: u.id,
          username: u.username,
          name: u.name,
          email: u.email,
          avatarUrl: u.google_avatar_url,
          googleLinked: u.google_linked,
          role: effectiveRole(u.email, u.google_linked ? 'linked' : null),
          joinedAt: u.created_at,
          lastSeenAt: u.last_seen_at,
          online: !!u.last_seen_at && now - new Date(u.last_seen_at).getTime() < 5 * 60 * 1000,
          city: u.city,
          classYear: u.class_year,
          targetCollege: u.target_college,
          examDate: u.exam_date,
          bio: u.bio,
          practiceAttempts: u.practice_attempts,
          practiceCorrect: u.practice_correct,
          accuracy: u.practice_attempts ? Math.round((u.practice_correct / u.practice_attempts) * 100) : null,
          mocksSubmitted: u.mocks_submitted,
          mocksStarted: u.mocks_started,
          bestMockMarks: u.best_mock_marks,
          avgMockMarks: u.avg_mock_marks != null ? Math.round(Number(u.avg_mock_marks) * 10) / 10 : null,
          lastMockAt: u.last_mock_at,
          bookmarks: u.bookmarks,
          mistakes: u.mistakes,
          reportsFiled: u.reports_filed,
          friends: u.friends,
          chatMessages: u.chat_messages,
          recentMocks: (recentMap.get(u.id) ?? []).map((r) => ({
            title: r.title,
            totalMarks: r.total_marks,
            maxMarks: r.max_marks,
            submittedAt: r.submitted_at,
          })),
        })),
      },
      { headers: { 'Cache-Control': 'no-store' } }
    )
  } catch (err) {
    return jsonError(err)
  }
}
