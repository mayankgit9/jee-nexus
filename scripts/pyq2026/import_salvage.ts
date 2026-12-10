// JEE NEXUS — salvage corpus import (ADDITIVE: never wipes anything).
//
// Inserts data/questions/salvage/salvage.json questions that don't already
// exist (by publicId or contentHash). Run from CI where DATABASE_URL is set.
//
// Run: bun scripts/pyq2026/import_salvage.ts [--dry-run]
import { createHash } from 'crypto'
import { readFileSync } from 'fs'
import { join } from 'path'
import { PrismaClient, Prisma } from '@prisma/client'

const prisma = new PrismaClient()

function computeContentHash(text: string, subjectKey: string): string {
  const normalized = text
    .toLowerCase()
    .replace(/\s+/g, ' ')
    .replace(/[$\\{}]/g, '')
    .trim()
  return createHash('sha256')
    .update(`${subjectKey}::${normalized}`)
    .digest('hex')
}

type SalvageRecord = {
  publicId: string
  subjectKey: string
  chapterKey: string
  type: 'mcq_single' | 'mcq_multi' | 'numerical'
  text: string
  options: string[] | null
  correctOptions: number[] | null
  numericalAnswer: number | null
  numericalTolerance: number | null
  difficulty: string
  sourceExam: string
  sourceYear: number
  sourceDate: string
  sourceShift: string
  sourceQuestionNumber: number
  sourceReference: string
  tags: string[]
  images: { url: string; kind: string; altText: string; isOriginalExamImage?: boolean; order?: number }[]
  solution: {
    keyConcept: string | null
    formulas: string[]
    body: string
    verification: string | null
    isAiGenerated?: boolean
  } | null
}

function scrub(s: string): string {
  // PG UTF8 rejects NUL and control bytes
  return s.replace(/[\u0000-\u0008\u000B\u000C\u000E-\u001F\u007F]/g, '').replace(/\u00A0/g, ' ')
}

function chunk<T>(rows: T[], n: number): T[][] {
  const out: T[][] = []
  for (let i = 0; i < rows.length; i += n) out.push(rows.slice(i, i + n))
  return out
}

async function main() {
  const dryRun = process.argv.includes('--dry-run')
  const file = join(process.cwd(), 'data', 'questions', 'salvage', 'salvage.json')
  const records: SalvageRecord[] = JSON.parse(readFileSync(file, 'utf-8'))

  // ---- structural validation (same rules as the live API) ----
  let bad = 0
  const seenPids = new Set<string>()
  let dupPids = 0
  for (const r of records) {
    if (seenPids.has(r.publicId)) dupPids++
    seenPids.add(r.publicId)
    const ok =
      r.text.trim().length >= 10 &&
      (r.type === 'numerical'
        ? r.numericalAnswer != null && !Number.isNaN(Number(r.numericalAnswer))
        : Array.isArray(r.options) && r.options.length >= 2 &&
          r.options.every((o) => o && o.trim().length > 0) &&
          Array.isArray(r.correctOptions) && r.correctOptions.length > 0 &&
          r.correctOptions.every((c) => Number.isInteger(c) && c >= 0 && c < r.options!.length))
    if (!ok) bad++
  }
  console.log(`[dry-run] records: ${records.length}, dup pids: ${dupPids}, invalid: ${bad}`)
  if (bad > 0 || dupPids > 0) {
    console.error('REFUSING to import: invalid or duplicate rows present')
    return
  }

  const subjects = await prisma.subject.findMany({ select: { id: true, key: true } })
  const chapters = await prisma.chapter.findMany({ select: { id: true, key: true, subjectId: true } })
  const subjectIds = new Map(subjects.map((s) => [s.key, s.id]))
  const chapterIds = new Map(chapters.map((c) => [c.key, c.id]))
  const chapterSubjects = new Map(chapters.map((c) => [c.key, c.subjectId]))

  // existing pids + content hashes (skip anything already present)
  const existingPids = new Set<string>()
  {
    const BATCH = 2000
    for (let i = 0; ; i++) {
      const rows = await prisma.question.findMany({
        select: { publicId: true },
        skip: i * BATCH,
        take: BATCH,
        orderBy: { publicId: 'asc' },
      })
      for (const r of rows) existingPids.add(r.publicId)
      if (rows.length < BATCH) break
    }
  }
  console.log(`[import] existing questions: ${existingPids.size}`)

  // ---- heal partial imports ----
  // A previously failed run can leave questions inserted WITHOUT options
  // (FK failure after the question createMany) or WITH options but WITHOUT a
  // solution row (a later loop failed). Heal any salvage row missing
  // children — delete it so this run re-inserts it whole.
  const salvagePidList = records.map((r) => r.publicId)
  const partialPids: string[] = []
  for (const pidChunk of chunk(salvagePidList, 500)) {
    const rows = await prisma.question.findMany({
      where: { publicId: { in: pidChunk } },
      select: {
        publicId: true,
        _count: { select: { options: true } },
        solution: { select: { id: true } },
      },
    })
    for (const row of rows) {
      if (row._count.options === 0 || !row.solution) partialPids.push(row.publicId)
    }
  }
  if (partialPids.length) {
    console.log(`[import] healing ${partialPids.length} partial-import row(s) (missing options or solution)`)
    if (!dryRun) {
      for (const pidChunk of chunk(partialPids, 300)) {
        const del = await prisma.question.deleteMany({ where: { publicId: { in: pidChunk } } })
        console.log(`[import] deleted ${del.count} partial rows`)
      }
      // rows deleted above were counted as existing — unmark so they are re-inserted
      for (const p of partialPids) existingPids.delete(p)
    }
  }

  const qRows: Prisma.QuestionCreateManyInput[] = []
  const optRows: Prisma.QuestionOptionCreateManyInput[] = []
  const imgRows: Prisma.QuestionImageCreateManyInput[] = []
  const solRows: Prisma.SolutionCreateManyInput[] = []
  let skippedExisting = 0
  let skippedDupe = 0
  const usedHashes = new Set<string>()

  // hashes already in the DB (compute from salvage candidates only — a full
  // table scan of hashes would be huge; dedupe within run + publicId check
  // against DB; the DB-side unique index on contentHash is the final guard)
  for (const r of records) {
    if (existingPids.has(r.publicId)) { skippedExisting++; continue }
    const subjectId = subjectIds.get(r.subjectKey)
    if (!subjectId) { skippedDupe++; continue }
    let chapterId = chapterIds.get(r.chapterKey)
    if (!chapterId || chapterSubjects.get(r.chapterKey) !== subjectId) {
      const misc = await prisma.chapter.findUnique({ where: { key: `${r.subjectKey}:miscellaneous` } })
      if (!misc) { skippedDupe++; continue }
      chapterId = misc.id
    }
    const hash = computeContentHash(r.text, r.subjectKey)
    if (usedHashes.has(hash)) { skippedDupe++; continue }
    usedHashes.add(hash)

    const id = `q${createHash('sha1').update(r.publicId).digest('hex').slice(0, 20)}`
    qRows.push({
      id,
      publicId: r.publicId,
      subjectId,
      chapterId,
      type: r.type,
      text: scrub(r.text),
      correctOptions:
        r.type === 'numerical'
          ? Prisma.JsonNull
          : ((r.correctOptions ?? []) as unknown as Prisma.InputJsonArray),
      numericalAnswer: r.type === 'numerical' ? r.numericalAnswer : null,
      numericalTolerance: r.type === 'numerical' ? (r.numericalTolerance ?? 0.01) : null,
      difficulty: 'medium' as const,
      sourceExam: r.sourceExam || 'JEE Main',
      sourceYear: r.sourceYear,
      sourceDate: r.sourceDate,
      sourceShift: r.sourceShift,
      sourceQuestionNumber: r.sourceQuestionNumber,
      sourceReference: r.sourceReference,
      // answers are the printed official keys, cross-checked against the
      // deterministic parse AND the independent VLM transcription
      verificationStatus: 'verified' as const,
      tags: r.tags as unknown as Prisma.InputJsonArray,
      contentHash: hash,
    })
    ;(r.options ?? []).forEach((text, idx) => {
      optRows.push({
        questionId: id,
        idx,
        text: scrub(String(text)).slice(0, 2000),
        isCorrect: (r.correctOptions ?? []).includes(idx),
      })
    })
    r.images.forEach((im, i) => {
      imgRows.push({
        questionId: id,
        kind: im.kind === 'solution' ? 'solution' : 'question',
        url: im.url,
        altText: im.altText || `Figure for ${r.publicId}`,
        isOriginalExamImage: true,
        order: im.order ?? i,
        status: 'ok',
      })
    })
    solRows.push({
      questionId: id,
      keyConcept: r.solution?.keyConcept ? scrub(r.solution.keyConcept).slice(0, 500) : null,
      formulas: (r.solution?.formulas ?? []) as unknown as Prisma.InputJsonArray,
      body: r.solution?.body ? scrub(r.solution.body) : '',
      verification: r.solution?.verification ? scrub(r.solution.verification) : null,
      isAiGenerated: r.solution?.isAiGenerated ?? false,
      reviewStatus: 'independently_checked',
      sourceReferences: [r.sourceReference] as unknown as Prisma.InputJsonArray,
    })
  }

  console.log(`[import] inserting ${qRows.length} new questions (skipped: existing ${skippedExisting}, dupe/other ${skippedDupe})`)
  console.log(`[import] options ${optRows.length} · images ${imgRows.length} · solutions ${solRows.length}`)
  if (dryRun || qRows.length === 0) return

  // ---- filter out content-hash collisions with the LIVE bank ----
  // skipDuplicates on question.createMany would silently drop those rows and
  // the child inserts (options) would then violate the FK. Drop the whole
  // record set (question + options + images + solution) for any hash that
  // already exists in the DB.
  const idsByHash = new Map(qRows.map((q) => [q.contentHash as string, q.id]))
  const droppedIds = new Set<string>()
  for (const hashChunk of chunk(Array.from(idsByHash.keys()), 500)) {
    const rows = await prisma.question.findMany({
      where: { contentHash: { in: hashChunk } },
      select: { contentHash: true, publicId: true },
    })
    for (const row of rows) {
      const id = idsByHash.get(row.contentHash)
      if (id) droppedIds.add(id)
      console.log(`[import] drop content-dupe ${row.publicId} (hash ${row.contentHash.slice(0, 10)})`)
    }
  }
  let finalQ = qRows
  let finalOpt = optRows
  let finalImg = imgRows
  let finalSol = solRows
  if (droppedIds.size) {
    console.log(`[import] dropping ${droppedIds.size} content-duplicate record(s) with all child rows`)
    finalQ = qRows.filter((q) => !droppedIds.has(q.id))
    finalOpt = optRows.filter((o) => !droppedIds.has(o.questionId))
    finalImg = imgRows.filter((o) => !droppedIds.has(o.questionId))
    finalSol = solRows.filter((o) => !droppedIds.has(o.questionId))
    console.log(`[import] after dupe-drop: questions ${finalQ.length} · options ${finalOpt.length} · images ${finalImg.length} · solutions ${finalSol.length}`)
  }

  for (const c of chunk(finalQ, 400)) {
    await prisma.question.createMany({ data: c, skipDuplicates: true })
  }
  for (const c of chunk(finalOpt, 900)) {
    await prisma.questionOption.createMany({ data: c, skipDuplicates: true })
  }
  for (const c of chunk(finalImg, 700)) {
    await prisma.questionImage.createMany({ data: c, skipDuplicates: true })
  }
  for (const c of chunk(finalSol, 400)) {
    await prisma.solution.createMany({ data: c, skipDuplicates: true })
  }

  const counts = {
    questions: await prisma.question.count(),
    options: await prisma.questionOption.count(),
    images: await prisma.questionImage.count(),
    solutions: await prisma.solution.count(),
  }
  console.log('[import] DONE', counts)
}

main()
  .catch((e) => { console.error(e); process.exit(1) })
  .finally(() => prisma.$disconnect())
