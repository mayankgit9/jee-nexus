// JEE NEXUS — gamification: client-side level/XP derived from real stats
// (XP is presentation-layer only; the API stays the source of truth for
// attempts/correct/streaks, and the level is a pure function of them).

export interface LevelStats {
  totalAttempts: number
  correct: number
}

export interface LevelInfo {
  level: number
  xp: number
  levelXp: number
  nextXp: number
  /** 0..1 progress into the current level */
  progress: number
  title: string
}

const XP_PER_CORRECT = 12
const XP_PER_WRONG = 3
/** XP needed for level n -> n+1 grows quadratically: base * (2n-1) */
const BASE = 45

const TITLES: { min: number; title: string }[] = [
  { min: 12, title: 'JEE Titan' },
  { min: 9, title: 'Mastermind' },
  { min: 7, title: 'Strategist' },
  { min: 5, title: 'Solver' },
  { min: 3, title: 'Apprentice' },
  { min: 1, title: 'Novice' },
]

export function computeLevel(stats: LevelStats): LevelInfo {
  const attempts = Math.max(0, Math.round(stats.totalAttempts))
  const correct = Math.max(0, Math.min(attempts, Math.round(stats.correct)))
  const xp = correct * XP_PER_CORRECT + (attempts - correct) * XP_PER_WRONG
  // solve level from xp: xp >= BASE * (level-1)^2  =>  level = floor(sqrt(xp/BASE)) + 1
  const level = Math.max(1, Math.floor(Math.sqrt(xp / BASE)) + 1)
  const levelXp = BASE * (level - 1) * (level - 1)
  const nextXp = BASE * level * level
  const span = Math.max(1, nextXp - levelXp)
  const progress = Math.max(0, Math.min(1, (xp - levelXp) / span))
  const title = TITLES.find((t) => level >= t.min)?.title ?? 'Novice'
  return { level, xp, levelXp, nextXp, progress, title }
}

/** XP gained for a graded answer (client-side reward feedback only). */
export function xpForAnswer(isCorrect: boolean): number {
  return isCorrect ? XP_PER_CORRECT : XP_PER_WRONG
}
