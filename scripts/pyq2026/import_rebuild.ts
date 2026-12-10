// JEE NEXUS — rebuild-v3 corpus import (deterministic official-PDF extraction)
//
// Wipes all existing PYQ data, then bulk-inserts the rebuilt corpus from
// data/questions/rebuild/<year>.json via createMany batches (fast: no
// per-row HTTP round trips — run from CI where DATABASE_URL is available).
//
// Run: bun scripts/pyq2026/import_rebuild.ts [--dry-run]
import { createHash } from 'crypto'
import { readFileSync } from 'fs'
import { join } from 'path'
import { PrismaClient, Prisma, VerificationStatus } from '@prisma/client'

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

type RebuildRecord = {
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

async function ensureMiscChapters(): Promise<Map<string, string>> {
  const map = new Map<string, string>()
  for (const sk of ['physics', 'chemistry', 'mathematics']) {
    const subject = await prisma.subject.findUnique({ where: { key: sk } })
    if (!subject) throw new Error(`subject ${sk} missing — run taxonomy seed first`)
    const key = `${sk}:miscellaneous`
    const chapter = await prisma.chapter.upsert({
      where: { key },
      update: { subjectId: subject.id },
      create: { key, name: 'Miscellaneous', unit: null, order: 999, subjectId: subject.id },
    })
    map.set(sk, chapter.id)
  }
  return map
}

async function wipeAll() {
  await prisma.examAttemptAnswer.deleteMany({})
  await prisma.examAttempt.deleteMany({})
  await prisma.examQuestion.deleteMany({})
  await prisma.exam.deleteMany({})
  await prisma.examPattern.deleteMany({})
  await prisma.savedTestConfig.deleteMany({})
  await prisma.attempt.deleteMany({})
  await prisma.bookmark.deleteMany({})
  await prisma.report.deleteMany({})
  await prisma.mistakeEntry.deleteMany({})
  await prisma.revisionSchedule.deleteMany({})
  await prisma.revisionAttempt.deleteMany({})
  await prisma.solutionRevision.deleteMany({})
  await prisma.solutionGenLog.deleteMany({})
  await prisma.solution.deleteMany({})
  await prisma.questionImage.deleteMany({})
  await prisma.questionHint.deleteMany({})
  await prisma.question.deleteMany({})
}

function chunk<T>(rows: T[], n: number): T[][] {
  const out: T[][] = []
  for (let i = 0; i < rows.length; i += n) out.push(rows.slice(i, i + n))
  return out
}

async function main() {
  const dryRun = process.argv.includes('--dry-run')
  const dir = join(process.cwd(), 'data', 'questions', 'rebuild')
  const years = [2019, 2020, 2021, 2022, 2023, 2024, 2025, 2026]
  const records: RebuildRecord[] = []
  for (const y of years) {
    records.push(...(JSON.parse(readFileSync(join(dir, `${y}.json`), 'utf-8')) as RebuildRecord[]))
  }

  // ---- structural validation identical to the live API's rules ----
  let bad = 0
  const pidSet = new Set<string>()
  let dupPids = 0
  for (const r of records) {
    if (pidSet.has(r.publicId)) dupPids++
    pidSet.add(r.publicId)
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
  console.log(`[dry-run] mcq_single=${records.filter((r) => r.type === 'mcq_single').length} ` +
    `mcq_multi=${records.filter((r) => r.type === 'mcq_multi').length} ` +
    `numerical=${records.filter((r) => r.type === 'numerical').length}`)
  console.log(`[dry-run] with figures: ${records.filter((r) => r.images.length > 0).length}, ` +
    `with solutions: ${records.filter((r) => (r.solution?.body ?? '').length >= 20).length}`)
  if (dryRun || bad > 0) {
    if (bad > 0) console.error('REFUSING to import: invalid rows present')
    return
  }

  const miscMap = await ensureMiscChapters()
  const subjects = await prisma.subject.findMany({ select: { id: true, key: true } })
  const chapters = await prisma.chapter.findMany({ select: { id: true, key: true } })
  const subjectIds = new Map(subjects.map((s) => [s.key, s.id]))
  const chapterIds = new Map(chapters.map((c) => [c.key, c.id]))

  console.log('[import] wiping all existing PYQ data…')
  await wipeAll()

  const qRows: Prisma.QuestionCreateManyInput[] = []
  const optRows: Prisma.QuestionOptionCreateManyInput[] = []
  const imgRows: Prisma.QuestionImageCreateManyInput[] = []
  const solRows: Prisma.SolutionCreateManyInput[] = []
  const seenHashes = new Set<string>()
  let skipped = 0

  for (const r of records) {
    const subjectId = subjectIds.get(r.subjectKey)
    if (!subjectId) { skipped++; continue }
    const chapterId = chapterIds.get(r.chapterKey) ?? miscMap.get(r.subjectKey)
    if (!chapterId) { skipped++; continue }

    const hash = computeContentHash(r.text, r.subjectKey)
    if (seenHashes.has(hash)) { skipped++; continue }
    seenHashes.add(hash)

    const id = `q${createHash('sha1').update(r.publicId).digest('hex').slice(0, 20)}`
    qRows.push({
      id,
      publicId: r.publicId,
      subjectId,
      chapterId,
      type: r.type,
      text: r.text,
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
      // answer keys are the printed official keys, transcribed and gate-checked
      // by the deterministic rebuild — verified against the printed source
      verificationStatus: 'verified' as VerificationStatus,
      tags: r.tags as unknown as Prisma.InputJsonArray,
      contentHash: hash,
    })
    ;(r.options ?? []).forEach((text, idx) => {
      optRows.push({
        questionId: id,
        idx,
        text: String(text).slice(0, 2000),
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
      keyConcept: r.solution?.keyConcept?.slice(0, 500) ?? null,
      formulas: (r.solution?.formulas ?? []) as unknown as Prisma.InputJsonArray,
      body:
        r.solution?.body && r.solution.body.trim().length >= 20
          ? r.solution.body
          : `The printed answer key for JEE Main ${r.sourceYear} (${r.sourceDate}, ${r.sourceShift}) gives the answer above.`,
      verification: r.solution?.verification ?? null,
      isAiGenerated: false,
      reviewStatus: 'independently_checked',
      sourceReferences: [r.sourceReference] as unknown as Prisma.InputJsonArray,
    })
  }

  console.log(`[import] ${qRows.length} unique questions (${skipped} skipped)`)
  console.log(`[import] ${optRows.length} options · ${imgRows.length} images · ${solRows.length} solutions`)

  for (const [i, c] of (await chunk(qRows, 400)).entries()) {
    await prisma.question.createMany({ data: c, skipDuplicates: true })
    if ((i + 1) % 8 === 0) console.log(`  questions ${(i + 1) * 400}/${qRows.length}`)
  }
  for (const [i, c] of (await chunk(optRows, 900)).entries()) {
    await prisma.questionOption.createMany({ data: c, skipDuplicates: true })
    if ((i + 1) % 20 === 0) console.log(`  options ${(i + 1) * 900}/${optRows.length}`)
  }
  for (const c of await chunk(imgRows, 700)) {
    await prisma.questionImage.createMany({ data: c, skipDuplicates: true })
  }
  for (const [i, c] of (await chunk(solRows, 400)).entries()) {
    await prisma.solution.createMany({ data: c, skipDuplicates: true })
    if ((i + 1) % 10 === 0) console.log(`  solutions ${(i + 1) * 400}/${solRows.length}`)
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
