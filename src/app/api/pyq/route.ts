import { NextRequest } from 'next/server'
import { dbClient } from '@/lib/db'
import { getSessionUser, jsonError, rateLimit, clientIp } from '@/lib/auth'
import { publicQuestionSelect, toPublicQuestion } from '@/lib/questions'
import { Prisma } from '@prisma/client'
import type { Difficulty, QuestionType } from '@prisma/client'
import {
  canonicalPyqCounts,
  canonicalPyqIdsForYear,
  canonicalPyqRangeSpec,
  isCanonicalPyqId,
} from '@/lib/canonicalPyq'
import { CANONICAL_CHAPTER_YEAR_COUNTS } from '@/lib/canonicalChapterCounts'
import { searchTokens } from '@/lib/questionExperience'

// Every mode of this route is count-bearing and/or personalised (progress,
// bookmarks, attempt status): never let an HTTP/edge/SW cache serve a
// stale total or another session's state. SW is network-first for /api/pyq.
const NO_STORE = { 'Cache-Control': 'no-store' }

// Search id-pages are identical for every user (bookmarks are fetched
// separately per request) and the bank changes only on imports — cache the
// expensive text scan's result in-isolate briefly so pagination and client
// retries don't re-run it. This is server-side only; responses stay
// no-store. Bounded so distinct terms can't grow the isolate unboundedly.
const SEARCH_CACHE_TTL_MS = 60_000
const SEARCH_CACHE_MAX = 64
const searchCache = new Map<string, { at: number; ids: string[]; total: number }>()

/**
 * PYQ library:
 *  GET /api/pyq                          -> year overview (+ counts per subject)
 *  GET /api/pyq?q=term[&page=1]          -> full-text search across the bank (flat list)
 *  GET /api/pyq?year=2023                -> subject->chapter breakdown for the year (+ user progress)
 *  GET /api/pyq?year=2023&subject=physics [&chapter=...&shift=...&difficulty=...&type=...&page=1] -> question list
 *    &status=correct|incorrect|unattempted (signed-in only) filters by the
 *    student's latest graded result on each question (practice attempts +
 *    graded mock answers); list rows also carry attemptStatus, and the
 *    response carries statusCounts over the other filters.
 */
export async function GET(req: NextRequest) {
  try {
    const sp = req.nextUrl.searchParams
    const yearParam = sp.get('year')
    const user = await getSessionUser()
    await rateLimit(`pyq:${user?.id ?? clientIp(req)}`, 120, 60_000)
    // one client/connection for the whole request (fresh-client-per-access
    // Proxy semantics would pay ~300ms TCP+auth per query through Hyperdrive)
    const prisma = dbClient()

    // ---- Search mode (flat results across the bank; optional year/subject narrow) ----
    // CPU history: this used to send `publicId IN (<13,950 canonical ids>)`
    // through the Prisma query compiler TWICE (count + findMany, each with
    // full includes) on top of an ILIKE text scan — the intermittent
    // Workers CPU-limit 503. Now: ONE slim raw query returns just the page
    // ids + window total, canonical membership is checked DB-side against
    // the compact range spec (see canonicalPyqRangeSpec), and only the 10
    // page rows are then fetched with a slim select.
    const search = (sp.get('q') ?? '').trim().slice(0, 80)
    if (search) {
      if (search.length < 3) {
        return Response.json({ error: 'Search term must be at least 3 characters' }, { status: 400 })
      }
      const sYearRaw = yearParam ? Number(yearParam) : null
      const sYear =
        sYearRaw !== null && Number.isInteger(sYearRaw) && sYearRaw > 1900 ? sYearRaw : null
      const sSubjectParam = sp.get('subject')
      const sSubject =
        sSubjectParam && ['physics', 'chemistry', 'mathematics'].includes(sSubjectParam)
          ? sSubjectParam
          : null
      const sPageRaw = Number(sp.get('page') ?? 1)
      const sPage = Number.isInteger(sPageRaw) && sPageRaw >= 1 ? sPageRaw : 1
      const pageSize = 10

      const cacheKey = `${search.toLowerCase()}|${sYear ?? ''}|${sSubject ?? ''}|${sPage}`
      const cached = searchCache.get(cacheKey)
      let sIds: string[]
      let sTotal: number
      if (cached && Date.now() - cached.at < SEARCH_CACHE_TTL_MS) {
        sIds = cached.ids
        sTotal = cached.total
      } else {
        const spec = canonicalPyqRangeSpec(sYear ?? undefined, sSubject ?? undefined)
        if (spec === '') {
          // year/subject combo with no canonical papers at all
          sIds = []
          sTotal = 0
        } else if (spec !== null) {
          // Token AND-search (2027-01-02): an exact-phrase substring search
          // returned 0 for "monochlorination of n-butane" because the stem
          // reads "n-Butane on monochlorination …". Every meaningful token
          // must appear (stem, subtopic or chapter name); exact-phrase hits
          // rank first. If AND finds nothing, fall back to ranked OR.
          const tokens = searchTokens(search)
          const like = (t: string) => `%${t.replace(/[\\%_]/g, '\\$&')}%`
          const tokenCond = (t: string) => Prisma.sql`(
            q.text ILIKE ${like(t)} ESCAPE '\'
            OR COALESCE(q.subtopic, '') ILIKE ${like(t)} ESCAPE '\'
            OR EXISTS (SELECT 1 FROM chapters ch WHERE ch.id = q.chapter_id AND ch.name ILIKE ${like(t)} ESCAPE '\')
          )`
          const conditions: Prisma.Sql[] = [
            Prisma.sql`q.verification_status <> 'rejected'`,
            ...(tokens.length > 1
              ? tokens.map(tokenCond)
              : [Prisma.sql`q.text ILIKE ${like(search)} ESCAPE '\'`]),
          ]
          if (sYear !== null) conditions.push(Prisma.sql`q.source_year = ${sYear}`)
          if (sSubject) {
            conditions.push(
              Prisma.sql`q.subject_id IN (SELECT id FROM subjects WHERE key = ${sSubject})`
            )
          }
          const canonCte = Prisma.sql`
            canon AS (
              SELECT split_part(grp, ':', 1) AS prefix,
                     split_part(rng, '-', 1)::int AS lo,
                     COALESCE(NULLIF(split_part(rng, '-', 2), ''), split_part(rng, '-', 1))::int AS hi
              FROM unnest(string_to_array(${spec}, ';')) AS g(grp)
              CROSS JOIN LATERAL unnest(string_to_array(split_part(grp, ':', 2), ',')) AS r(rng)
            )`
          // length + trailing-2-digit checks make this exact manifest
          // membership: alternate-numbering duplicates fall outside the
          // ranges, hash-suffixed imports fail the shape checks, and the
          // regex extraction returns NULL (never a cast error) on ids that
          // don't end in -NN.
          const canonJoin = Prisma.sql`
            JOIN canon c
              ON c.prefix = left(q.public_id, 14)
             AND length(q.public_id) = 17
             AND substring(q.public_id FROM '-([0-9][0-9])$')::int BETWEEN c.lo AND c.hi`
          const exactPattern = like(search)
          const runSearch = (conds: Prisma.Sql[], rankByMatches: boolean) =>
            prisma.$queryRaw<{ id: string; total: bigint }[]>(Prisma.sql`
              WITH ${canonCte}
              SELECT q.id, count(*) OVER () AS total
              FROM questions q
              ${canonJoin}
              WHERE ${Prisma.join(conds, ' AND ')}
              ORDER BY
                CASE WHEN q.text ILIKE ${exactPattern} ESCAPE '\' THEN 0 ELSE 1 END,
                ${rankByMatches && tokens.length > 1
                  ? Prisma.sql`(${Prisma.join(tokens.map((t) => Prisma.sql`CASE WHEN q.text ILIKE ${like(t)} ESCAPE '\' THEN 1 ELSE 0 END`), ' + ')}) DESC,`
                  : Prisma.empty}
                q.source_year DESC, q.source_date ASC, q.source_shift ASC,
                q.source_question_number ASC, q.public_id ASC
              LIMIT ${pageSize} OFFSET ${(sPage - 1) * pageSize}
            `)
          let rows = await runSearch(conditions, false)
          if (rows.length === 0 && sPage === 1 && tokens.length > 1) {
            // fuzzy fallback: any token, best matches first
            const orConds: Prisma.Sql[] = [
              Prisma.sql`q.verification_status <> 'rejected'`,
              Prisma.sql`(${Prisma.join(tokens.map(tokenCond), ' OR ')})`,
              ...conditions.filter((_, i) => i > tokens.length),
            ]
            rows = await runSearch(orConds, true)
          }
          sIds = rows.map((r) => r.id)
          if (rows.length > 0) {
            sTotal = Number(rows[0].total)
          } else if (sPage === 1) {
            sTotal = 0
          } else {
            // out-of-range page: window count has no row to ride on, so
            // pay one count-only scan to keep `total` honest
            const counted = await prisma.$queryRaw<{ total: bigint }[]>(Prisma.sql`
              WITH ${canonCte}
              SELECT count(*) AS total
              FROM questions q
              ${canonJoin}
              WHERE ${Prisma.join(conditions, ' AND ')}
            `)
            sTotal = Number(counted[0]?.total ?? 0)
          }
        } else {
          // Manifest shape changed and the range spec can't encode it:
          // slim id scan + exact JS manifest check (still no huge IN list).
          const matches = await prisma.question.findMany({
            where: {
              publicId: { startsWith: 'PYQ' },
              verificationStatus: { not: 'rejected' },
              text: { contains: search, mode: 'insensitive' },
              ...(sYear !== null ? { sourceYear: sYear } : {}),
              ...(sSubject ? { subject: { key: sSubject } } : {}),
            },
            select: { id: true, publicId: true },
            orderBy: [
              { sourceYear: 'desc' },
              { sourceDate: 'asc' },
              { sourceShift: 'asc' },
              { sourceQuestionNumber: 'asc' },
              { publicId: 'asc' },
            ],
          })
          const canonical = matches.filter((m) => isCanonicalPyqId(m.publicId))
          sTotal = canonical.length
          sIds = canonical.slice((sPage - 1) * pageSize, sPage * pageSize).map((m) => m.id)
        }
        if (searchCache.size >= SEARCH_CACHE_MAX) {
          const oldest = searchCache.keys().next().value
          if (oldest !== undefined) searchCache.delete(oldest)
        }
        searchCache.set(cacheKey, { at: Date.now(), ids: sIds, total: sTotal })
      }

      const pageQuestions = sIds.length
        ? await prisma.question.findMany({
            where: { id: { in: sIds } },
            select: publicQuestionSelect(user?.id),
          })
        : []
      const byId = new Map(pageQuestions.map((q) => [q.id, q]))
      return Response.json({
        search,
        total: sTotal,
        page: sPage,
        pageCount: Math.max(1, Math.ceil(sTotal / pageSize)),
        questions: sIds
          .map((id) => byId.get(id))
          .filter((q): q is NonNullable<typeof q> => Boolean(q))
          .map(toPublicQuestion),
      }, { headers: NO_STORE })
    }

    // ---- Year overview ----
    if (!yearParam) {
      // Canonical manifest counts: DB row counts include legacy duplicates
      // and disagreed with hero/spotlight totals.
      return Response.json({ years: canonicalPyqCounts().byYear }, { headers: NO_STORE })
    }

    const year = Number(yearParam)
    if (isNaN(year)) return Response.json({ error: 'Invalid year' }, { status: 400 })

    // ---- Subject -> chapter breakdown for a year ----
    const subjectParam = sp.get('subject')
    if (!subjectParam) {
      // Chapter names/subjects from DB; counts from the static canonical
      // chapter-year map so the breakdown sums exactly to the canonical
      // year total above (the old twin id-IN _count queries were CPU-heavy
      // and drifted whenever DB presence differed from the manifest).
      const chapters = await prisma.chapter.findMany({
        include: { subject: true },
        orderBy: { order: 'asc' },
      })

      // user progress per chapter (if logged in)
      const progressByChapter = new Map<string, { attempted: number; correct: number }>()
      if (user) {
        const attempts = await prisma.attempt.findMany({
          where: { userId: user.id, question: { sourceYear: year } },
          select: { isCorrect: true, question: { select: { chapterId: true, publicId: true } } },
        })
        for (const a of attempts) {
          // legacy-duplicate attempts must not inflate attempted/accuracy
          // against the canonical chapter count
          if (!isCanonicalPyqId(a.question.publicId)) continue
          const p = progressByChapter.get(a.question.chapterId) ?? { attempted: 0, correct: 0 }
          p.attempted++
          if (a.isCorrect === true) p.correct++
          progressByChapter.set(a.question.chapterId, p)
        }
      }

      const bySubject = new Map<string, { name: string; chapters: unknown[] }>()
      for (const c of chapters) {
        const questionCount = CANONICAL_CHAPTER_YEAR_COUNTS[`${year}:${c.key}`] ?? 0
        if (questionCount === 0) continue
        const entry = bySubject.get(c.subject.key) ?? { name: c.subject.name, chapters: [] }
        const p = progressByChapter.get(c.id) ?? { attempted: 0, correct: 0 }
        entry.chapters.push({
          key: c.key,
          name: c.name,
          unit: c.unit,
          questionCount,
          attempted: p.attempted,
          accuracy: p.attempted > 0 ? Math.round((p.correct / p.attempted) * 100) : null,
        })
        bySubject.set(c.subject.key, entry)
      }
      return Response.json({
        year,
        subjects: [...bySubject.entries()].map(([key, v]) => ({ key, name: v.name, chapters: v.chapters })),
      }, { headers: NO_STORE })
    }

    // ---- Question list for year + subject (+filters) ----
    const where: Prisma.QuestionWhereInput = {
      publicId: { in: canonicalPyqIdsForYear(year) },
      sourceYear: year,
      verificationStatus: { not: 'rejected' },
      subject: { key: subjectParam },
    }
    // strict enum validation — an invalid filter is a client error (400),
    // not a Prisma cast crash (500)
    const chapter = sp.get('chapter')
    if (chapter) where.chapter = { key: chapter }
    const shift = sp.get('shift')
    if (shift) where.sourceShift = shift
    const difficulty = sp.get('difficulty')
    if (difficulty) {
      if (!['easy', 'medium', 'hard'].includes(difficulty)) {
        return Response.json({ error: 'Invalid difficulty filter' }, { status: 400 })
      }
      where.difficulty = difficulty as Difficulty
    }
    const type = sp.get('type')
    if (type) {
      if (!['mcq_single', 'mcq_multi', 'numerical'].includes(type)) {
        return Response.json({ error: 'Invalid type filter' }, { status: 400 })
      }
      where.type = type as QuestionType
    }

    const pageRaw = Number(sp.get('page') ?? 1)
    if (!Number.isInteger(pageRaw) || pageRaw < 1) {
      return Response.json({ error: 'Invalid page' }, { status: 400 })
    }
    const page = pageRaw
    const pageSize = 10

    // ---- attempt-status filter (Marks-style correct / incorrect / fresh) ----
    const status = sp.get('status')
    if (status && !['correct', 'incorrect', 'unattempted'].includes(status)) {
      return Response.json({ error: 'Invalid status filter' }, { status: 400 })
    }
    if (status && !user) {
      return Response.json(
        { error: 'Sign in to filter by correct / incorrect / unattempted' },
        { status: 401 }
      )
    }

    // Latest graded result per question in scope (practice + graded mocks).
    // Scope is one year+subject (≤ ~700 questions), so this stays small.
    let latestByQuestion: Map<string, boolean> | null = null
    let statusCounts: { correct: number; incorrect: number; unattempted: number } | null = null
    let baseTotal: number | null = null
    if (user) {
      // Attempt lookups use the same scope WITHOUT the canonical id-IN list
      // (embedding ~1.2-2.3k ids in two more queries was pure Worker CPU);
      // legacy-duplicate attempts are dropped by exact manifest check in JS
      // below, which is equivalent because scope already pins year/subject/
      // chapter/etc. and only canonical questions are listed/counted.
      const scopeWhere: Prisma.QuestionWhereInput = { ...where, publicId: undefined }
      const [practice, examAnswers, countedBase] = await Promise.all([
        prisma.attempt.findMany({
          where: { userId: user.id, isCorrect: { not: null }, question: scopeWhere },
          orderBy: { createdAt: 'desc' },
          select: {
            questionId: true,
            isCorrect: true,
            createdAt: true,
            question: { select: { publicId: true } },
          },
        }),
        prisma.examAttemptAnswer.findMany({
          where: {
            examAttempt: { userId: user.id, status: { in: ['submitted', 'expired'] } },
            isCorrect: { not: null },
            examQuestion: { question: scopeWhere },
          },
          orderBy: { updatedAt: 'desc' },
          select: {
            isCorrect: true,
            updatedAt: true,
            examQuestion: {
              select: { questionId: true, question: { select: { publicId: true } } },
            },
          },
        }),
        prisma.question.count({ where }),
      ])
      baseTotal = countedBase
      const latestAt = new Map<string, number>()
      latestByQuestion = new Map()
      const consider = (qid: string, isCorrect: boolean | null, at: Date) => {
        if (isCorrect === null) return
        const t = at.getTime()
        if (t >= (latestAt.get(qid) ?? -1)) {
          latestAt.set(qid, t)
          latestByQuestion!.set(qid, isCorrect)
        }
      }
      for (const a of practice) {
        if (isCanonicalPyqId(a.question.publicId)) consider(a.questionId, a.isCorrect, a.createdAt)
      }
      for (const a of examAnswers) {
        if (isCanonicalPyqId(a.examQuestion.question.publicId)) {
          consider(a.examQuestion.questionId, a.isCorrect, a.updatedAt)
        }
      }

      let correct = 0
      let incorrect = 0
      for (const v of latestByQuestion.values()) {
        if (v) correct++
        else incorrect++
      }
      statusCounts = {
        correct,
        incorrect,
        unattempted: Math.max(0, countedBase - correct - incorrect),
      }

      if (status === 'correct' || status === 'incorrect') {
        const want = status === 'correct'
        where.id = {
          in: [...latestByQuestion.entries()].filter(([, v]) => v === want).map(([id]) => id),
        }
      } else if (status === 'unattempted') {
        where.id = { notIn: [...latestByQuestion.keys()] }
      }
    }

    // Without a status filter the total is exactly the base count already
    // computed above — don't pay a second count scan over the id-IN list.
    const [total, questions] = await Promise.all([
      !status && baseTotal !== null
        ? Promise.resolve(baseTotal)
        : prisma.question.count({ where }),
      prisma.question.findMany({
        where,
        select: publicQuestionSelect(user?.id),
        orderBy: [{ sourceDate: 'asc' }, { sourceShift: 'asc' }, { sourceQuestionNumber: 'asc' }, { publicId: 'asc' }],
        skip: (page - 1) * pageSize,
        take: pageSize,
      }),
    ])

    return Response.json({
      year,
      subject: subjectParam,
      total,
      page,
      pageCount: Math.max(1, Math.ceil(total / pageSize)),
      ...(statusCounts ? { statusCounts } : {}),
      questions: questions.map((q) => ({
        ...toPublicQuestion(q),
        // null for guests / never graded — UI shows correct/incorrect/fresh
        attemptStatus: latestByQuestion
          ? latestByQuestion.has(q.id)
            ? latestByQuestion.get(q.id)
              ? 'correct'
              : 'incorrect'
            : 'unattempted'
          : null,
      })),
    }, { headers: NO_STORE })
  } catch (err) {
    return jsonError(err)
  }
}
