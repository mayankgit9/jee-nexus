// JEE NEXUS — progressive hints derivation (Part K, reworked 2027-01-02)
// Hints are DERIVED from the structured solution the app already stores —
// never fabricated independently of the actual solution, and now genuinely
// progressive (the old derivation repeated the concept line and could leak
// a one-line solution's final answer as "hint 2"):
//   Hint 1 = concept        Hint 2 = approach / identify-first
//   Hint 3 = setup (key formula or enumeration scaffold), answer scrubbed
// See deriveProgressiveHints in lib/questionExperience (pure, unit-testable).
import { db } from '@/lib/db'
import { deriveProgressiveHints } from '@/lib/questionExperience'

interface SolutionLike {
  keyConcept: string | null
  formulas: unknown
  body: string
  commonMistakes?: string | null
}

export function deriveHintsFromSolution(
  sol: SolutionLike,
  meta?: { chapterName?: string; subtopic?: string | null; type?: string }
): { hint1: string; hint2: string; hint3: string } | null {
  return deriveProgressiveHints(sol, meta)
}

/** Derive + persist hints for one question (idempotent upsert). */
export async function deriveAndSaveHints(questionId: string): Promise<boolean> {
  const q = await db.question.findUnique({
    where: { id: questionId },
    select: {
      type: true,
      subtopic: true,
      chapter: { select: { name: true } },
      solution: { select: { keyConcept: true, formulas: true, body: true, commonMistakes: true } },
    },
  })
  if (!q?.solution) return false
  const hints = deriveHintsFromSolution(q.solution, {
    chapterName: q.chapter.name,
    subtopic: q.subtopic,
    type: q.type,
  })
  if (!hints) return false
  await db.questionHint.upsert({
    where: { questionId },
    update: { hint1: hints.hint1, hint2: hints.hint2, hint3: hints.hint3, source: 'derived-v2', updatedAt: new Date() },
    create: { questionId, hint1: hints.hint1, hint2: hints.hint2, hint3: hints.hint3, source: 'derived-v2' },
  })
  return true
}
