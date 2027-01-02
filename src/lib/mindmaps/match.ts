import type { ChapterNotes, NoteBranch } from '../shortNotes'

export interface TopicHit {
  chapter: ChapterNotes
  branch: NoteBranch
  /** exact = subtopic is a registered keyword/title; likely = strong
   *  subtopic+stem evidence; chapter = no confident topic, branch is only
   *  a suggestion and must not be labelled "exact topic". */
  confidence: 'exact' | 'likely' | 'chapter'
  alternatives: NoteBranch[]
}

const norm = (s: string) =>
  s.toLowerCase().replace(/\\[a-z]+/g, ' ').replace(/[^a-z0-9 ]/g, ' ')
    .split(' ')
    // plural folding so stem "trigonometric equation" hits keyword
    // "trigonometric equations" (both sides fold identically)
    .map((w) => (w.length > 4 && w.endsWith('s') && !w.endsWith('ss') ? w.slice(0, -1) : w))
    .join(' ').replace(/\s+/g, ' ').trim()
// Chapter-name aliases used as subtopics in the bank (no topic signal).
const GENERIC_ALIASES = new Set([
  'moving charge and magnetism', 'semiconductor electronic', 'structure of atom',
  'organic basic goc', 'vector', 'haloalkane', 'trigonometry',
])
const STOP = new Set(['and', 'of', 'the', 'in', 'to', 'a', 'an', 'for', 'with', 'by', 'on', 'is', 'as', 'at', 'from', 'or', 'are', 'be', 'if', 'then', 'than', 'its', 'it', 'this', 'that', 'which', 'what', 'when', 'given', 'find', 'value', 'following', 'correct', 'statement', 'question'])
const words = (s: string) => norm(s).split(' ').filter((w) => w.length > 2 && !STOP.has(w))

/**
 * Exact-topic branch for a question.
 *
 * Why this exists (2027-01-02, Mayank: "wrong recommend notes"): the old
 * matcher used subtopic alone and silently fell back to branches[0],
 * labelled "exact topic". Generic subtopics ("Haloalkanes", 105 questions)
 * and ties therefore recommended an arbitrary branch. Now: registered
 * subtopic keywords match exactly, question-stem evidence breaks generic
 * subtopics, and low-evidence hits report confidence 'chapter' so the UI
 * can say so instead of lying.
 */
export function topicBranchIn(
  chapters: ChapterNotes[],
  chapterKey?: string | null,
  subtopic?: string | null,
  questionText?: string | null
): TopicHit | null {
  const chapter = chapters.find((c) => c.chapterKey === chapterKey)
  if (!chapter || chapter.branches.length === 0) return null

  const sub = subtopic ? norm(subtopic) : ''
  const chapterWords = new Set(words(chapter.title))
  const subWords = words(subtopic ?? '')
  // Generic subtopic = just the chapter name (or subset of it): no signal.
  const genericSub =
    !sub || GENERIC_ALIASES.has(sub) || sub === norm(chapter.title) || (subWords.length > 0 && subWords.every((w) => chapterWords.has(w)))
  const stem = questionText ? norm(questionText) : ''
  const stemWords = new Set(words(questionText ?? ''))

  // Document frequency across branches, so words every branch shares
  // ("energy", "reaction") count less than distinctive ones.
  const branchWordSets = chapter.branches.map(
    (b) => new Set([...words(b.title), ...(b.keywords ?? []).flatMap(words)])
  )
  const df = new Map<string, number>()
  for (const set of branchWordSets) for (const w of set) df.set(w, (df.get(w) ?? 0) + 1)
  const idf = (w: string) => Math.log(1 + chapter.branches.length / (df.get(w) ?? 1))

  const scored = chapter.branches.map((b, i) => {
    let score = 0
    let exact = false
    const title = norm(b.title)
    if (sub) {
      // An exact registered keyword/title wins even when the subtopic also
      // reads generic (e.g. "Alternating Current" inside the EMI chapter).
      if (title === sub) { score += 90; exact = true }
      for (const k of b.keywords ?? []) {
        const nk = norm(k)
        if (!nk) continue
        if (nk === sub) { score += 100; exact = true }
        else if (!genericSub && nk.length >= 8 && (sub.includes(nk) || nk.includes(sub))) score += 35 + Math.min(20, nk.length / 2)
      }
      if (!genericSub) for (const w of subWords) if (branchWordSets[i].has(w)) score += 6 * idf(w)
    }
    if (stem) {
      // Keyword phrases actually present in the stem are strong evidence.
      for (const k of b.keywords ?? []) {
        const nk = norm(k)
        if (nk.length >= 5 && stem.includes(nk)) score += 14 + 6 * nk.split(' ').length
      }
      if (title.length >= 5 && stem.includes(title)) score += 20
      for (const w of branchWordSets[i]) if (stemWords.has(w)) score += 2.5 * idf(w)
      // Point-text overlap, capped so long branches don't win by volume.
      const pointWords = new Set(b.points.flatMap(words))
      let overlap = 0
      for (const w of pointWords) if (stemWords.has(w) && w.length > 4) overlap += 0.35
      score += Math.min(9, overlap)
    }
    return { branch: b, score, exact }
  }).sort((a, b) => b.score - a.score)

  const [top, second] = scored
  const confidence: TopicHit['confidence'] = top.exact
    ? 'exact'
    : top.score >= 22 && top.score - (second?.score ?? 0) >= 6
      ? 'likely'
      : 'chapter'
  return {
    chapter,
    branch: top.branch,
    confidence,
    alternatives: scored.slice(1, 4).map((x) => x.branch),
  }
}
