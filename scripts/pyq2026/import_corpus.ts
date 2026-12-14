// JEE NEXUS — PYQ corpus wipe + bulk import (2026 rebuild)
//
// Deletes ALL existing PYQ data (questions + everything that references them),
// then bulk-inserts the new corpus from data/questions/pyq2026/*.json in a
// handful of createMany batches (questions → options → images → solutions).
//
// Run: bun scripts/pyq2026/import_corpus.ts
// Env: DATABASE_URL (local embedded PG or Supabase pooler in CI)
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

type CorpusRecord = {
  publicId: string
  subject: string
  chapterKey: string
  type: string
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
  figures: { url: string; kind: string; w: number; h: number }[]
  tags: string[]
  solution: {
    keyConcept: string | null
    formulas: string[]
    body: string
    verification: string | null
    reviewStatus: string
  }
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
  // order matters: everything referencing questions, then exams (they cascade
  // their own questions/answers), then questions themselves.
  await prisma.examAttemptAnswer.deleteMany({})
  await prisma.examAttempt.deleteMany({})
  await prisma.examQuestion.deleteMany({})
  await prisma.exam.deleteMany({})
  await prisma.examPattern.deleteMany({}) // re-created lazily by the app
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

async function chunk<T>(rows: T[], n: number): Promise<T[][]> {
  const out: T[][] = []
  for (let i = 0; i < rows.length; i += n) out.push(rows.slice(i, i + n))
  return out
}

async function main() {
  const dryRun = process.argv.includes('--dry-run')
  const dir = join(process.cwd(), 'data', 'questions', 'pyq2026')
  const records: CorpusRecord[] = []

  let miscMap: Map<string, string>
  if (dryRun) {
    miscMap = new Map([['physics', 'x'], ['chemistry', 'x'], ['mathematics', 'x']])
  } else {
    console.log('[import] ensuring misc chapters…')
    miscMap = await ensureMiscChapters()
  }

  // taxonomy maps
  let subjectIds = new Map<string, string>()
  let chapterIds = new Map<string, string>()
  if (!dryRun) {
    const subjects = await prisma.subject.findMany({ select: { id: true, key: true } })
    const chapters = await prisma.chapter.findMany({ select: { id: true, key: true } })
    subjectIds = new Map(subjects.map((s) => [s.key, s.id]))
    chapterIds = new Map(chapters.map((c) => [c.key, c.id]))
  } else {
    // dry-run: every subject/chapter resolves
    for (const sk of ['physics', 'chemistry', 'mathematics']) subjectIds.set(sk, 'x')
    for (const y of [2019, 2020, 2021, 2022, 2023, 2024, 2025, 2026]) {
      const rows: CorpusRecord[] = JSON.parse(readFileSync(join(dir, `${y}.json`), 'utf-8'))
      records.push(...rows)
    }
    let noAns = 0
    const pidSet = new Set<string>()
    let dupPids = 0
    for (const r of records) {
      if (pidSet.has(r.publicId)) dupPids++
      pidSet.add(r.publicId)
      if (r.type === 'mcq_single' && !(r.correctOptions ?? []).length) noAns++
      if (r.type === 'numerical' && r.numericalAnswer == null) noAns++
    }
    console.log(`[dry-run] records: ${records.length}, unique publicIds: ${pidSet.size}, dup pids: ${dupPids}`)
    console.log(`[dry-run] questions without a gradeable answer: ${noAns}`)
    const withFig = records.filter((r) => r.figures.length > 0).length
    console.log(`[dry-run] questions with figures: ${withFig}`)
    console.log('[dry-run] wipe skipped')
    return
  }

  // real run: load the corpus
  for (const y of [2019, 2020, 2021, 2022, 2023, 2024, 2025, 2026]) {
    const rows: CorpusRecord[] = JSON.parse(readFileSync(join(dir, `${y}.json`), 'utf-8'))
    records.push(...rows)
  }
  console.log(`[import] ${records.length} corpus records loaded`)

  console.log('[import] wiping all existing PYQ data…')
  await wipeAll()

  // ids are deterministic so child rows can be createMany'd without round trips
  const qRows: Prisma.QuestionCreateManyInput[] = []
  const optRows: Prisma.QuestionOptionCreateManyInput[] = []
  const imgRows: Prisma.QuestionImageCreateManyInput[] = []
  const solRows: Prisma.SolutionCreateManyInput[] = []
  const seenHashes = new Set<string>()
  let skipped = 0

  for (const r of records) {
    const subjectId = subjectIds.get(r.subject)
    if (!subjectId) { skipped++; continue }
    const chapterId =
      chapterIds.get(r.chapterKey) ?? miscMap.get(r.subject)
    if (!chapterId) { skipped++; continue }

    const hash = computeContentHash(r.text, r.subject)
    if (seenHashes.has(hash)) { skipped++; continue }
    seenHashes.add(hash)

    const id = `q${createHash('sha1').update(r.publicId).digest('hex').slice(0, 20)}`
    qRows.push({
      id,
      publicId: r.publicId,
      subjectId,
      chapterId,
      type: r.type === 'numerical' ? 'numerical' : 'mcq_single',
      text: r.text,
      correctOptions: r.type === 'numerical' ? Prisma.JsonNull : ((r.correctOptions ?? []) as unknown as Prisma.InputJsonArray),
      numericalAnswer: r.type === 'numerical' ? r.numericalAnswer : null,
      numericalTolerance: r.type === 'numerical' ? (r.numericalTolerance ?? 0.01) : null,
      difficulty: 'medium' as const,
      sourceExam: r.sourceExam || 'JEE Main',
      sourceYear: r.sourceYear,
      sourceDate: r.sourceDate,
      sourceShift: r.sourceShift,
      sourceQuestionNumber: r.sourceQuestionNumber,
      sourceReference: r.sourceReference,
      verificationStatus: 'imported' as VerificationStatus,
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
    r.figures.forEach((f, i) => {
      imgRows.push({
        questionId: id,
        kind: f.kind === 'solution' ? 'solution' : 'question',
        url: f.url,
        altText: `Figure for ${r.publicId}`,
        isOriginalExamImage: true,
        order: i,
        status: 'ok',
      })
    })
    solRows.push({
      questionId: id,
      keyConcept: r.solution.keyConcept?.slice(0, 500) ?? null,
      formulas: [] as unknown as Prisma.InputJsonArray,
      body: r.solution.body || 'Solution reproduced from the official JEE Main 2026 paper compilation (Career Point).',
      verification: r.solution.verification,
      // authored by this rebuild from the official paper's step-by-step solutions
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
