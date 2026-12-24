// JEE NEXUS — exam marking engine (JEE Main rules, pattern-configurable)
import type { ExamPatternConfig } from '@/lib/types'

/**
 * JEE Main 2025 marking scheme:
 * - Single-correct MCQ: +4 correct, -1 incorrect, 0 unattempted
 * - Multiple-correct MCQ (partial): +4 all correct; +3 if only 3 of 4 correct chosen;
 *   +2 if only 2 of 4 (or 2 of 3) correct chosen; +1 if only 1 of 2+ correct chosen;
 *   0 if any incorrect option chosen. (No negative.)
 * - Numerical: +4 correct, -1 incorrect, 0 unattempted
 * All of these live in ExamPattern.config so historical patterns stay representable.
 */

export interface MarkedAnswer {
  isCorrect: boolean | null
  marks: number
  attempted: boolean
}

export function gradeMcqSingle(selected: number[], correct: number[], marking: { correct: number; incorrect: number }): MarkedAnswer {
  if (selected.length === 0) return { isCorrect: null, marks: 0, attempted: false }
  const sortedSel = [...new Set(selected)].sort()
  const sortedCor = [...new Set(correct)].sort()
  const isCorrect = sortedSel.length === sortedCor.length && sortedSel.every((v, i) => v === sortedCor[i])
  return { isCorrect, marks: isCorrect ? marking.correct : marking.incorrect, attempted: true }
}

export function gradeMcqMulti(selected: number[], correct: number[], marking: { partial: boolean; correct: number }): MarkedAnswer {
  if (selected.length === 0) return { isCorrect: null, marks: 0, attempted: false }
  const sel = [...new Set(selected)]
  const wrong = sel.filter((s) => !correct.includes(s))
  const right = sel.filter((s) => correct.includes(s))

  if (!marking.partial) {
    const all = wrong.length === 0 && right.length === correct.length
    return { isCorrect: all, marks: all ? marking.correct : 0, attempted: true }
  }
  // Partial marking (JEE 2025 style): any wrong option -> 0
  if (wrong.length > 0 || right.length === 0) return { isCorrect: false, marks: 0, attempted: true }
  if (right.length === correct.length) return { isCorrect: true, marks: 4, attempted: true }
  // partial credit: chose k of n correct, none wrong
  const n = correct.length
  const k = right.length
  const marks = n === 4 ? (k === 3 ? 3 : k === 2 ? 2 : 1) : n === 3 ? (k === 2 ? 2 : 1) : 1
  return { isCorrect: false, marks, attempted: true }
}

export function gradeNumerical(
  value: string | null | undefined,
  answer: number | null,
  tolerance: number | null,
  marking: { correct: number; incorrect: number }
): MarkedAnswer {
  if (value === null || value === undefined || String(value).trim() === '') {
    return { isCorrect: null, marks: 0, attempted: false }
  }
  const v = Number(value)
  if (isNaN(v) || answer === null || isNaN(answer)) {
    return { isCorrect: false, marks: marking.incorrect, attempted: true }
  }
  const tol = tolerance ?? 0.01
  const isCorrect = Math.abs(v - answer) <= Math.max(tol, 1e-9)
  return { isCorrect, marks: isCorrect ? marking.correct : marking.incorrect, attempted: true }
}

export function dualAnswerTag(tags: unknown): string | null {
  if (!Array.isArray(tags)) return null
  const t = tags.find((x) => typeof x === 'string' && (x.startsWith('dual-answer:') || x.startsWith('dual-answer-options:')))
  return typeof t === 'string' ? t : null
}

export function gradeAnswer(
  type: string,
  selected: number[] | null,
  numericalValue: string | null,
  correctOptions: number[] | null,
  numericalAnswer: number | null,
  numericalTolerance: number | null,
  pattern: ExamPatternConfig,
  tags?: unknown
): MarkedAnswer {
  const dual = dualAnswerTag(tags)
  if (dual?.startsWith('dual-answer-options:')) {
    // NTA accepted EITHER option: full marks for exactly one accepted option.
    if (!selected?.length) return { isCorrect: null, marks: 0, attempted: false }
    const accepted = dual.slice('dual-answer-options:'.length).split(',').map(Number)
    const ok = selected.length === 1 && accepted.includes(selected[0])
    return { isCorrect: ok, marks: ok ? pattern.marking.mcqSingle.correct : pattern.marking.mcqSingle.incorrect, attempted: true }
  }
  if (dual?.startsWith('dual-answer:') && type === 'numerical') {
    if (numericalValue === null || numericalValue === undefined || String(numericalValue).trim() === '')
      return { isCorrect: null, marks: 0, attempted: false }
    const v = Number(numericalValue)
    const spec = dual.slice('dual-answer:'.length)
    const tol = numericalTolerance ?? 0.01
    const ok = !isNaN(v) && (spec === 'any-non-negative-integer'
      ? Number.isInteger(v) && v >= 0
      : spec.split(',').some((a) => Math.abs(v - Number(a)) <= Math.max(tol, 1e-9)))
    return { isCorrect: ok, marks: ok ? pattern.marking.numerical.correct : pattern.marking.numerical.incorrect, attempted: true }
  }
  switch (type) {
    case 'mcq_single':
      return gradeMcqSingle(selected ?? [], correctOptions ?? [], pattern.marking.mcqSingle)
    case 'mcq_multi':
      return gradeMcqMulti(selected ?? [], correctOptions ?? [], { partial: pattern.marking.mcqMulti.partial, correct: pattern.marking.mcqMulti.correct })
    case 'numerical':
      return gradeNumerical(numericalValue, numericalAnswer, numericalTolerance, pattern.marking.numerical)
    default:
      return { isCorrect: null, marks: 0, attempted: false }
  }
}

/**
 * Optional-numerical rule (JEE Main 2021–2024): each subject carried
 * 20 MCQ + 10 numerical questions, of which the candidate attempts ANY 5
 * numericals. Paper maximum stays 300 (not 360). From 2025 the paper is
 * 20 MCQ + 5 numerical per subject, all compulsory.
 *
 * This lives in the pattern config JSON (ExamPattern.config) so historical
 * papers keep their own rule; grading also derives it from the paper year
 * for legacy exam rows created under the 2025 pattern.
 */
export interface OptionalNumericalRule {
  /** Numerical questions printed per subject (10 in 2021–2024). */
  printedPerSubject: number
  /** Numerical questions actually counted per subject (5). */
  attemptAny: number
}

export interface ExtendedExamPatternConfig extends ExamPatternConfig {
  optionalNumerical?: OptionalNumericalRule | null
  /** NTA composition per subject, used by the mock generator. */
  composition?: { mcqPerSubject: number; numericalPerSubject: number }
}

const MARKING_4_MINUS_1: ExamPatternConfig['marking'] = {
  mcqSingle: { correct: 4, incorrect: -1, unattempted: 0 },
  mcqMulti: { correct: 4, partial: true, incorrect: 0, unattempted: 0 },
  numerical: { correct: 4, incorrect: -1, unattempted: 0 },
}

/** Default JEE Main 2025 pattern config (stored in ExamPattern.config JSON) */
export const JEE_MAIN_2025_PATTERN: ExtendedExamPatternConfig = {
  sections: [
    { key: 'physics', name: 'Physics', questionCount: 25, maxQuestionsSelectable: 25 },
    { key: 'chemistry', name: 'Chemistry', questionCount: 25, maxQuestionsSelectable: 25 },
    { key: 'mathematics', name: 'Mathematics', questionCount: 25, maxQuestionsSelectable: 25 },
  ],
  marking: MARKING_4_MINUS_1,
  optionalNumerical: null,
  composition: { mcqPerSubject: 20, numericalPerSubject: 5 },
}

/** JEE Main 2021–2024 pattern: 30 printed per subject, attempt any 5 of 10 numericals, max 300. */
export const JEE_MAIN_PRE2025_PATTERN: ExtendedExamPatternConfig = {
  sections: [
    { key: 'physics', name: 'Physics', questionCount: 30, maxQuestionsSelectable: 25 },
    { key: 'chemistry', name: 'Chemistry', questionCount: 30, maxQuestionsSelectable: 25 },
    { key: 'mathematics', name: 'Mathematics', questionCount: 30, maxQuestionsSelectable: 25 },
  ],
  marking: MARKING_4_MINUS_1,
  optionalNumerical: { printedPerSubject: 10, attemptAny: 5 },
  composition: { mcqPerSubject: 20, numericalPerSubject: 10 },
}

/** Years whose real papers used the optional-numerical rule. */
export function yearHasOptionalNumerical(year: number | null | undefined): boolean {
  return typeof year === 'number' && year >= 2021 && year <= 2024
}

/**
 * Resolve the optional-numerical rule for an exam: explicit pattern config
 * wins; otherwise derive from the paper year (legacy PYQ exams were created
 * under the 2025 pattern). Returns null when every numerical counts.
 */
export function resolveOptionalNumerical(
  pattern: ExamPatternConfig | ExtendedExamPatternConfig | null | undefined,
  examYear: number | null | undefined
): OptionalNumericalRule | null {
  const fromPattern = (pattern as ExtendedExamPatternConfig | null | undefined)?.optionalNumerical
  if (fromPattern && fromPattern.attemptAny > 0) return fromPattern
  if (fromPattern === null && pattern && 'optionalNumerical' in pattern && !yearHasOptionalNumerical(examYear)) {
    return null
  }
  if (yearHasOptionalNumerical(examYear)) return { printedPerSubject: 10, attemptAny: 5 }
  return null
}

export interface GradeableQuestion {
  examQuestionId: string
  section: string
  type: string
  correctOptions: number[] | null
  numericalAnswer: number | null
  numericalTolerance: number | null
  tags?: unknown
}

export { isCanonicalPyqId } from '@/lib/canonicalPyq'

/** NTA dropped/bonus question: full marks to everyone who appeared. */
export function isNtaDropped(tags: unknown): boolean {
  return Array.isArray(tags) && tags.includes('nta-dropped')
}

export interface GradeableAnswer {
  selectedOptions?: number[] | null
  numericalValue?: string | null
}

export interface GradedQuestion extends MarkedAnswer {
  examQuestionId: string
  section: string
  type: string
  /** False for numericals beyond the optional-rule cap — shown but not scored. */
  counted: boolean
  maxMarks: number
}

export interface GradedAttempt {
  totalMarks: number
  maxMarks: number
  sections: { key: string; marks: number; max: number; correct: number; wrong: number; unattempted: number }[]
  questions: GradedQuestion[]
  optionalNumerical: OptionalNumericalRule | null
  /** Human-readable notes, e.g. numericals ignored by the cap. */
  warnings: string[]
}

/**
 * Grade a whole attempt (the per-question gradeAnswer cannot enforce the
 * optional-numerical cap — it needs cross-question state).
 *
 * Cap semantics (NTA-faithful): per subject, the FIRST `attemptAny`
 * attempted numericals in paper order count; further attempted numericals
 * are ignored (0 marks, no negative) and flagged `counted: false`.
 * maxMarks reflects the cap, so a 90-question 2021–2024 paper maxes at 300.
 *
 * NOTE for the submit route owner: POST /api/exam/submit still grades
 * per-question and reports max 360 for pre-2025 papers. Switch it to this
 * function (same inputs it already loads) to enforce the cap there too.
 */
export function gradeAttempt(
  questions: GradeableQuestion[],
  answers: Map<string, GradeableAnswer>,
  pattern: ExamPatternConfig,
  opts: { examYear?: number | null } = {}
): GradedAttempt {
  const rule = resolveOptionalNumerical(pattern, opts.examYear)
  const warnings: string[] = []

  // Which numericals count, per section: first N attempted in paper order.
  const countedNumerical = new Set<string>()
  if (rule) {
    const attemptedBySection = new Map<string, number>()
    const ignoredBySection = new Map<string, number>()
    for (const q of questions) {
      if (q.type !== 'numerical') continue
      const a = answers.get(q.examQuestionId)
      const attempted = a?.numericalValue != null && String(a.numericalValue).trim() !== ''
      if (!attempted) continue
      const n = (attemptedBySection.get(q.section) ?? 0) + 1
      attemptedBySection.set(q.section, n)
      if (n <= rule.attemptAny) countedNumerical.add(q.examQuestionId)
      else ignoredBySection.set(q.section, (ignoredBySection.get(q.section) ?? 0) + 1)
    }
    for (const [section, ignored] of ignoredBySection) {
      warnings.push(
        `${section}: ${ignored} numerical answer${ignored > 1 ? 's were' : ' was'} not counted — ` +
          `this paper counts only the first ${rule.attemptAny} attempted numericals per subject (attempt any ${rule.attemptAny} of ${rule.printedPerSubject}).`
      )
    }
  }

  // maxMarks per section with the cap applied to printed numericals.
  const numericalPrinted = new Map<string, number>()
  for (const q of questions) {
    if (q.type === 'numerical') numericalPrinted.set(q.section, (numericalPrinted.get(q.section) ?? 0) + 1)
  }
  const numericalCountedMax = (section: string) => {
    const printed = numericalPrinted.get(section) ?? 0
    return rule ? Math.min(printed, rule.attemptAny) : printed
  }
  // Track how many numerical slots of the max have been "used" so the
  // per-question maxMarks sums to the section max.
  const numericalMaxUsed = new Map<string, number>()

  let totalMarks = 0
  let maxMarks = 0
  const sectionTotals = new Map<string, { marks: number; max: number; correct: number; wrong: number; unattempted: number }>()
  const graded: GradedQuestion[] = []

  for (const q of questions) {
    const a = answers.get(q.examQuestionId)
    const selected = a?.selectedOptions?.length ? a.selectedOptions : null
    const raw = gradeAnswer(
      q.type,
      selected,
      a?.numericalValue ?? null,
      q.correctOptions,
      q.numericalAnswer,
      q.numericalTolerance,
      pattern,
      q.tags
    )
    const dropped = isNtaDropped(q.tags)
    if (dropped) {
      warnings.push('A dropped/bonus question in this paper awards full marks to everyone, as in the NTA final key.')
    }
    const counted = dropped || !rule || q.type !== 'numerical' || !raw.attempted || countedNumerical.has(q.examQuestionId)

    let qMax = 0
    if (q.type === 'numerical' && rule) {
      const used = numericalMaxUsed.get(q.section) ?? 0
      if (used < numericalCountedMax(q.section)) {
        qMax = pattern.marking.numerical.correct
        numericalMaxUsed.set(q.section, used + 1)
      }
    } else {
      qMax =
        q.type === 'mcq_single'
          ? pattern.marking.mcqSingle.correct
          : q.type === 'mcq_multi'
            ? pattern.marking.mcqMulti.correct
            : pattern.marking.numerical.correct
    }

    const marks = dropped ? qMax : counted ? raw.marks : 0
    totalMarks += marks
    maxMarks += qMax

    const sec = sectionTotals.get(q.section) ?? { marks: 0, max: 0, correct: 0, wrong: 0, unattempted: 0 }
    sec.marks += marks
    sec.max += qMax
    if (dropped) sec.correct++
    else if (!counted || !raw.attempted) sec.unattempted++
    else if (raw.isCorrect) sec.correct++
    else sec.wrong++
    sectionTotals.set(q.section, sec)

    graded.push({
      examQuestionId: q.examQuestionId,
      section: q.section,
      type: q.type,
      isCorrect: dropped ? true : counted ? raw.isCorrect : null,
      marks,
      attempted: raw.attempted,
      counted,
      maxMarks: qMax,
    })
  }

  return {
    totalMarks,
    maxMarks,
    sections: [...sectionTotals.entries()].map(([key, v]) => ({ key, ...v })),
    questions: graded,
    optionalNumerical: rule,
    warnings,
  }
}

// ---------- Original-paper shape expectations (catalog warnings) ----------

export interface PaperExpectation {
  /** Questions a complete real paper of this year carries. */
  expectedTotal: number
  /** Printed questions per subject. */
  perSubject: number
  optionalNumerical: boolean
  /** Maximum marks under the year's rules. */
  maxMarks: number
  label: string
}

/**
 * Real JEE Main paper shapes by year:
 * 2019: 90 MCQ (30/subject), max 360 · 2020: 75 (20 MCQ + 5 numerical), max 300
 * 2021–2024: 90 printed (20 MCQ + 10 numerical, attempt any 5), max 300
 * 2025+: 75 (20 MCQ + 5 numerical), max 300
 */
export function paperExpectation(year: number): PaperExpectation {
  if (year <= 2019) return { expectedTotal: 90, perSubject: 30, optionalNumerical: false, maxMarks: 360, label: '90 MCQ · max 360' }
  if (year === 2020) return { expectedTotal: 75, perSubject: 25, optionalNumerical: false, maxMarks: 300, label: '75 questions · max 300' }
  if (yearHasOptionalNumerical(year)) {
    return { expectedTotal: 90, perSubject: 30, optionalNumerical: true, maxMarks: 300, label: '90 printed · attempt any 5 of 10 numericals per subject · max 300' }
  }
  return { expectedTotal: 75, perSubject: 25, optionalNumerical: false, maxMarks: 300, label: '75 questions · max 300' }
}

export type PaperCompleteness = 'complete' | 'incomplete' | 'inflated'

export interface PaperAssessment {
  completeness: PaperCompleteness
  expectedTotal: number
  optionalNumerical: boolean
  maxMarks: number
  warnings: string[]
}

/**
 * Assess a catalog paper against its year's real shape. "Inflated" (>90, or
 * above the year's expected total) almost always means duplicate/variant
 * questions leaked into the shift grouping — notably some 2021 papers.
 * "Incomplete" (<70, or below expected) means questions are missing from
 * the bank for that shift.
 */
export function assessPaper(year: number, total: number, subjects?: Record<string, number>): PaperAssessment {
  const exp = paperExpectation(year)
  const warnings: string[] = []
  let completeness: PaperCompleteness = 'complete'
  if (total > 90 || total > exp.expectedTotal) {
    completeness = 'inflated'
    warnings.push(
      `Inflated paper: ${total} questions in the bank for this shift, but a real JEE Main ${year} paper has ${exp.expectedTotal}. ` +
        'Duplicates or variants are likely included — scores will not be comparable to the real paper.'
    )
  } else if (total < 70 || total < exp.expectedTotal) {
    completeness = 'incomplete'
    warnings.push(
      total < 70
        ? `Incomplete paper: only ${total} of ${exp.expectedTotal} questions are in the bank for this shift. Treat the score as practice, not a paper simulation.`
        : `Slightly incomplete: ${total} of ${exp.expectedTotal} questions present for this shift.`
    )
  }
  if (subjects) {
    for (const [key, count] of Object.entries(subjects)) {
      if (count > exp.perSubject) {
        warnings.push(`${key} has ${count} questions (real paper: ${exp.perSubject}) — duplicates likely.`)
      } else if (count < exp.perSubject - 2) {
        warnings.push(`${key} is short: ${count} of ${exp.perSubject} questions present.`)
      }
    }
  }
  if (exp.optionalNumerical) {
    warnings.push(
      'Optional numerical rule: attempt any 5 of the 10 numerical questions per subject. ' +
        'Only the first 5 attempted per subject are counted; the paper maximum is 300.'
    )
  }
  return { completeness, expectedTotal: exp.expectedTotal, optionalNumerical: exp.optionalNumerical, maxMarks: exp.maxMarks, warnings }
}
