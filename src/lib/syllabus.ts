// JEE NEXUS — JEE Main current-syllabus mapping (best-effort, honest).
//
// The question bank has no out-of-syllabus flag, so this module carries the
// mapping in code: chapters/topics dropped from the JEE Main syllabus in the
// rationalised (2024+) NTA syllabus. Matching is by chapter key/name,
// subtopic keywords, and explicit question tags when present. It is a
// heuristic — partial-topic drops inside a retained chapter are only caught
// when the subtopic names the dropped topic — and the UI labels it as such.

/** Chapter keys (or key suffixes) fully dropped from JEE Main. */
export const OUT_OF_SYLLABUS_CHAPTER_KEYS: string[] = [
  'physics:communication-systems',
  'chemistry:solid-state',
  'chemistry:surface-chemistry',
  'chemistry:states-of-matter',
  'chemistry:environmental-chemistry',
  'chemistry:chemistry-in-everyday-life',
  'chemistry:general-principles-and-processes-of-isolation-of-metals',
  'chemistry:metallurgy',
  'mathematics:mathematical-reasoning',
  'mathematics:mathematical-induction',
]

/** Chapter-name fragments (lowercase) that mark a fully dropped chapter. */
const OUT_OF_SYLLABUS_CHAPTER_NAMES = [
  'communication system',
  'solid state',
  'surface chemistry',
  'states of matter',
  'environmental chemistry',
  'chemistry in everyday life',
  'isolation of metals',
  'metallurgy',
  'mathematical reasoning',
  'mathematical induction',
]

/**
 * Subtopic keywords for dropped topics inside otherwise-retained chapters.
 * Kept specific to avoid false positives (e.g. "kinetic theory" stays —
 * it is in the current syllabus — while "van der waals" states-of-matter
 * material is out).
 */
const OUT_OF_SYLLABUS_SUBTOPIC_KEYWORDS = [
  'communication system',
  'modulation',
  'adsorption',
  'colloid',
  'crystal lattice',
  'unit cell',
  'packing efficiency',
  'van der waals equation',
  'liquefaction',
  'environmental chemistry',
  'greenhouse',
  'ozone depletion',
  'chemistry in everyday life',
  'mathematical reasoning',
  'tautology',
  'contrapositive',
  'mathematical induction',
  'out of syllabus',
  'out-of-syllabus',
  'dropped syllabus',
  'deleted syllabus',
]

const OUT_OF_SYLLABUS_TAGS = new Set([
  'out-of-syllabus',
  'out_of_syllabus',
  'out of syllabus',
  'dropped',
  'deleted-syllabus',
  'not-in-syllabus',
])

export interface SyllabusCheckInput {
  chapterKey?: string | null
  chapterName?: string | null
  subtopic?: string | null
  tags?: unknown
}

/** True when a chapter (by key/name) is fully outside the current syllabus. */
export function isOutOfSyllabusChapter(chapterKey?: string | null, chapterName?: string | null): boolean {
  if (chapterKey && OUT_OF_SYLLABUS_CHAPTER_KEYS.includes(chapterKey.toLowerCase())) return true
  const name = (chapterName ?? '').toLowerCase()
  return !!name && OUT_OF_SYLLABUS_CHAPTER_NAMES.some((n) => name.includes(n))
}

/** Best-effort per-question out-of-syllabus check (tags win, then chapter, then subtopic). */
export function isOutOfSyllabusQuestion(q: SyllabusCheckInput): boolean {
  if (Array.isArray(q.tags)) {
    for (const t of q.tags) {
      if (typeof t === 'string' && OUT_OF_SYLLABUS_TAGS.has(t.trim().toLowerCase())) return true
    }
  }
  if (isOutOfSyllabusChapter(q.chapterKey, q.chapterName)) return true
  const sub = (q.subtopic ?? '').toLowerCase()
  return !!sub && OUT_OF_SYLLABUS_SUBTOPIC_KEYWORDS.some((k) => sub.includes(k))
}

export const OUT_OF_SYLLABUS_NOTE =
  'Best-effort filter: the bank has no out-of-syllabus flag, so dropped chapters/topics from the rationalised JEE Main syllabus are matched by chapter, subtopic and tags.'
