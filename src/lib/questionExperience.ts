// JEE NEXUS — question experience helpers (Marks-comparison fixes, 2027-01-02)
//
// Pure, client+server safe derivations over data the app already stores:
//  - normalised date/shift labels (one format everywhere)
//  - structured solution sections (Key idea → Steps → Answer → trap →
//    alternative) parsed from the existing solution body — never invented
//    subject content; thin solutions stay honestly thin, just organised
//  - genuinely progressive hints (concept → approach → setup) with the
//    final answer scrubbed out of every level
//  - search tokenisation so "monochlorination of n-butane" matches a stem
//    worded "n-Butane on monochlorination …"
import type { PublicQuestion, QuestionSolution } from '@/lib/types'

// ---------------------------------------------------------------- shifts
/** One canonical shift label: "Shift 1 (Morning)" / "Shift 2 (Evening)". */
export function normalizeShiftLabel(shift?: string | null): string | null {
  if (!shift) return null
  const s = shift.trim().toLowerCase()
  if (s === 'morning' || s === 'shift 1' || s === 'shift-1' || s === '1' || s === 'm') return 'Shift 1 (Morning)'
  if (s === 'evening' || s === 'shift 2' || s === 'shift-2' || s === '2' || s === 'e') return 'Shift 2 (Evening)'
  return shift.trim()
}

const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec']

/** "8 Apr 2026" from an ISO-ish sourceDate ("2026-04-08 14:30"), else year. */
export function formatSourceDate(q: Pick<PublicQuestion, 'sourceDate' | 'sourceYear'>): string | null {
  const m = q.sourceDate?.match(/^(\d{4})-(\d{2})-(\d{2})/)
  if (m) return `${Number(m[3])} ${MONTHS[Number(m[2]) - 1]} ${m[1]}`
  return q.sourceYear ? String(q.sourceYear) : null
}

/** Single metadata line used on cards/lists: "JEE Main · 8 Apr 2026 · Shift 2 (Evening) · Q15" */
export function formatSourceLabel(
  q: Pick<PublicQuestion, 'sourceExam' | 'sourceDate' | 'sourceYear' | 'sourceShift' | 'sourceQuestionNumber'>
): string {
  return [
    q.sourceExam,
    formatSourceDate(q),
    normalizeShiftLabel(q.sourceShift),
    q.sourceQuestionNumber != null ? `Q${q.sourceQuestionNumber}` : null,
  ]
    .filter(Boolean)
    .join(' · ')
}

// ---------------------------------------------------------------- concept
/** Strip the boilerplate prefix stored on most solutions. */
export function cleanConcept(keyConcept?: string | null): string | null {
  if (!keyConcept) return null
  const c = keyConcept
    .replace(/^\s*concept tested\s*:\s*/i, '')
    .replace(/\s+/g, ' ')
    .trim()
    .replace(/\.$/, '')
  return c.length >= 3 ? c : null
}

// ------------------------------------------------------- structured solution
export interface StructuredSolution {
  keyIdea: string | null
  steps: string[]
  /** final-answer sentence lifted out of the body, when one is present */
  answerLine: string | null
  formulas: string[]
  whyOthersFail: string | null
  trap: string | null
  alternative: string | null
  verification: string | null
  /** true when the stored body is a single short statement (nothing to expand) */
  isThin: boolean
}

const ANSWER_LINE_RE =
  /^(hence|therefore|thus|so,?|final answer|answer\s*[:=]|option\s*\(?\d|correct option|total\b[^.]*=|[^.]*\banswer is\b)/i

function splitParagraphs(body: string): string[] {
  return body
    .split(/\n{2,}/)
    .map((p) => p.trim())
    .filter(Boolean)
}

/**
 * Organise the stored solution into template sections. Only rearranges and
 * labels existing content: no why-other-options-fail is fabricated, and a
 * one-line solution renders as one honest step.
 */
export function structureSolution(solution: QuestionSolution): StructuredSolution {
  const paragraphs = splitParagraphs(solution.body ?? '')
  let answerLine: string | null = null
  let whyOthersFail: string | null = null
  const steps: string[] = []
  paragraphs.forEach((p, i) => {
    // Only surfaced when the stored solution explicitly derives it.
    const why = p.match(/^\*{0,2}why (the )?other options fail\*{0,2}\s*:?\s*([\s\S]*)$/i)
    if (why && why[2].trim()) { whyOthersFail = why[2].trim(); return }
    const isLast = i === paragraphs.length - 1
    // Lift a trailing answer statement into its own Answer section, but
    // never leave Steps empty — a lone answer line stays a step too.
    if (isLast && paragraphs.length > 1 && ANSWER_LINE_RE.test(p.replace(/^\*\*|\*\*$/g, '')) && p.length <= 220) {
      answerLine = p
    } else {
      steps.push(p)
    }
  })
  if (steps.length === 0 && answerLine) steps.push(answerLine)
  const bodyLen = (solution.body ?? '').trim().length
  return {
    keyIdea: cleanConcept(solution.keyConcept),
    steps,
    answerLine,
    formulas: solution.formulas ?? [],
    whyOthersFail,
    trap: solution.commonMistakes?.trim() ? solution.commonMistakes : null,
    alternative: solution.alternativeMethod?.trim() ? solution.alternativeMethod : null,
    verification: solution.verification?.trim() ? solution.verification : null,
    isThin: bodyLen < 240 && !(solution.formulas?.length) && !solution.commonMistakes,
  }
}

// ------------------------------------------------------------------- hints
export interface SolutionLike {
  keyConcept: string | null
  formulas: unknown
  body: string
  commonMistakes?: string | null
}

/** Remove anything that gives the game away from a hint candidate. */
export function scrubHintText(text: string): string {
  return text
    .replace(/\boption\s*\(?\d+\)?\.?/gi, '')
    .replace(/\b(correct answer|final answer|answer)\s*(is|:|=)\s*[^.!?\n]*/gi, '')
    .replace(/\bhence\b[^.!?\n]*/gi, '')
    .replace(/\s+/g, ' ')
    .replace(/\s+([.!?,;:])/g, '$1')
    .trim()
}

function sentencesOf(body: string): string[] {
  return splitParagraphs(body)
    .flatMap((p) => p.replace(/\*\*Step\s+\d+[^*]*\*\*/gi, '').split(/(?<=[.!?])\s+(?=[A-Z$\\(])/))
    .map((s) => scrubHintText(s.replace(/\$\$[\s\S]*?\$\$/g, ' … ')))
    .filter((s) => s.length >= 25 && !ANSWER_LINE_RE.test(s))
}

export interface ProgressiveHints {
  hint1: string
  hint2: string
  hint3: string
}

/**
 * Hint 1 = concept, Hint 2 = approach / what to identify first,
 * Hint 3 = near-complete setup (key formula or enumeration scaffold)
 * without the final answer. Derived from the stored solution; when the
 * solution is thin, hints 2–3 fall back to honest generic method prompts
 * (identify → enumerate cases → eliminate) instead of repeating hint 1
 * or leaking the one-line answer.
 */
export function deriveProgressiveHints(
  sol: SolutionLike,
  meta?: { chapterName?: string; subtopic?: string | null; type?: string }
): ProgressiveHints | null {
  const concept = cleanConcept(sol.keyConcept) ?? meta?.subtopic ?? meta?.chapterName ?? null
  if (!concept && !(sol.body ?? '').trim()) return null
  const formulas = Array.isArray(sol.formulas)
    ? (sol.formulas as string[]).filter((f) => typeof f === 'string' && f.trim())
    : []
  const sentences = sentencesOf(sol.body ?? '')

  const conceptName = concept && concept.length > 70 ? concept.split(/[:;—]/)[0].trim() : concept
  const hint1 = conceptName
    ? `Concept: ${conceptName}. Recall the definition/rule this topic uses before touching the options.`
    : 'Start from the definition or rule named in the question stem.'

  const approach = sentences[0]
  const hint2 = approach
    ? `Approach: ${approach.slice(0, 300)}`
    : meta?.type === 'numerical'
      ? 'Approach: write down exactly which quantity is asked, list the given values with units, and pick the relation that connects them.'
      : 'Approach: identify what the question is really asking you to count or compare, then test each option against that condition one by one.'

  let hint3: string
  if (formulas.length > 0) {
    hint3 = `Setup: use ${formulas[0].slice(0, 240)} — substitute the given values carefully, then match the result to the options.`
  } else if (sentences[1] && sentences[1] !== approach) {
    hint3 = `Setup: ${sentences[1].slice(0, 300)} Finish the enumeration/calculation from there — do not jump to an option yet.`
  } else {
    hint3 =
      'Setup: enumerate every case systematically (write them out, do not count in your head), cross out duplicates/equivalent cases, and only then choose.'
  }

  // Guarantee the three levels are actually different lines.
  const seen = new Set<string>()
  const uniq = [hint1, hint2, hint3].map((h) => {
    const key = h.toLowerCase().slice(0, 80)
    if (seen.has(key)) return `${h} (Think about what changes between the options.)`
    seen.add(key)
    return h
  })
  return { hint1: uniq[0], hint2: uniq[1], hint3: uniq[2] }
}

// ------------------------------------------------------------------ search
const SEARCH_STOPWORDS = new Set(['of', 'the', 'a', 'an', 'on', 'in', 'to', 'for', 'is', 'are', 'and', 'or', 'by', 'with'])

/** Meaningful tokens for AND-search: "monochlorination of n-butane" →
 *  ["monochlorination", "n-butane"] (both appear in the actual stem). */
export function searchTokens(query: string): string[] {
  return query
    .toLowerCase()
    .split(/[^a-z0-9+\-]+/i)
    .map((t) => t.replace(/^-+|-+$/g, ''))
    .filter((t) => t.length >= 2 && !SEARCH_STOPWORDS.has(t))
    .slice(0, 6)
}
