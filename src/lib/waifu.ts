'use client'

// JEE NEXUS 8.0 — waifu companion system core.
//
// Companions are study partners that unlock at grind-worthy level gates
// ("level system shouldn't be easy at all"). XP mirrors the server-side
// grading (same actions the API already records), so the companion layer
// stays presentation-only — the API remains the source of truth for
// attempts/correct/streaks (same contract as the original level.ts).
//
// Assets: public/waifus/{slug}-{1..4}.{ext} + {slug}-avatar.jpg, all
// SFW-curated from waifu.best. Four animated SFW GIFs exist and are handed
// out to specific companions as their "live" portrait.

import { computeLevel, type LevelStats } from '@/components/nexus/level'

// ---------- registry ----------

export type Rarity = 'R' | 'SR' | 'SSR' | 'UR'

export interface WaifuDef {
  slug: string
  /** Display name (waifu.best tag -> friendly name). */
  name: string
  /** Tagline shown on the WaifuDex card. */
  title: string
  /** Unlock level gate — deliberately grindy. */
  level: number
  rarity: Rarity
  /** Companion personality one-liner for the AI persona prompt. */
  persona: string
  /** Accent hue (deg) for card glow / border gradient. */
  hue: number
  /** Static portraits (4 each). */
  images: string[]
  avatar: string
  /** Optional animated portrait (SFW GIF from waifu.best). */
  gif?: string
  /** Encouragement lines — shown across practice, mocks, results. */
  quotes: {
    greet: string[]
    correct: string[]
    wrong: string[]
    streak: string[]
    mockIntro: string[]
    resultGood: string[]
    resultBad: string[]
  }
}

const IMG = (slug: string, exts: string[]) => exts.map((e, i) => `/waifus/${slug}-${i + 1}.${e}`)

export const WAIFUS: WaifuDef[] = [
  {
    slug: 'rem',
    name: 'Rem',
    title: 'Blue Oni of Steady Grind',
    level: 2,
    rarity: 'SR',
    persona: 'devoted, encouraging, slightly formal maid-speech; believes in hard work over talent',
    hue: 262,
    images: IMG('rem', ['jpg', 'jpg', 'jpg', 'jpg']),
    avatar: '/waifus/rem-avatar.jpg',
    gif: '/waifus/anim-1389.gif',
    quotes: {
      greet: ['Rem is here. Let us begin today\'s battle.', 'Another morning, another chance to improve. Rem believes in you.'],
      correct: ['Correct! Rem knew you could do it.', 'As expected of you. Onward!'],
      wrong: ['Missed. But Rem still believes in you.', 'A mistake is just practice for the next one.'],
      streak: ['Your streak glows brighter than Rem\'s eyes.', 'Days of unbroken effort. Impressive.'],
      mockIntro: ['Rem will watch over your mock. Focus.', 'Treat it like the real thing — Rem is cheering.'],
      resultGood: ['A fine score. Rem is proud.', 'Your effort shows. Well done!'],
      resultBad: ['The score will rise. Rem has seen you improve.', 'Do not dwell. Review, then fight again.'],
    },
  },
  {
    slug: 'kamisato-ayaka',
    name: 'Ayaka',
    title: 'Cryo Disciple of Precision',
    level: 4,
    rarity: 'SR',
    persona: 'graceful, disciplined shrine-heiress speech; values precision and calm',
    hue: 205,
    images: IMG('kamisato-ayaka', ['jpg', 'jpg', 'jpg', 'jpg']),
    avatar: '/waifus/kamisato-ayaka-avatar.jpg',
    quotes: {
      greet: ['Shall we train? The frost settles on formulas today.', 'A calm mind solves faster. Ayaka is ready if you are.'],
      correct: ['Beautifully solved.', 'Elegant. Like frost forming on glass.'],
      wrong: ['Even ice cracks before it settles. Try once more.', 'Breathe. The method will come back to you.'],
      streak: ['Consistency is a blade you sharpen daily.', 'Your discipline shines.'],
      mockIntro: ['Three hours of focus. Ayaka will keep the pace with you.', 'May your hand stay steady through every section.'],
      resultGood: ['A resplendent result.', 'Your precision paid off.'],
      resultBad: ['Setbacks are rep in disguise. Ayaka has failed papers too.', 'Review the misses — the next attempt will be sharper.'],
    },
  },
  {
    slug: 'marin-kitagawa',
    name: 'Marin',
    title: 'Hype Beacon of High Energy',
    level: 7,
    rarity: 'SR',
    persona: 'loud, sunny gyaru energy; celebrates every small win hugely',
    hue: 330,
    images: IMG('marin-kitagawa', ['jpg', 'jpg', 'jpg', 'jpg']),
    avatar: '/waifus/marin-kitagawa-avatar.jpg',
    quotes: {
      greet: ['OKAAAY let\'s GO! Questions won\'t solve themselves!', 'Mood: CLEARED. Brain: LOADED. Let\'s practice!'],
      correct: ['YESSS you absolute genius!!', 'THAT\'S what I\'m talking about!'],
      wrong: ['Oof, rough one — shake it off, next is yours.', 'Nbd nbd! Even pros whiff sometimes.'],
      streak: ['STREAK GO BRRRR 🔥 — keep it rolling!', 'You\'re literally unstoppable right now.'],
      mockIntro: ['Big mock energy! Show this paper who\'s boss!', 'It\'s mock time, it\'s showtime, LET\'S GO.'],
      resultGood: ['INSANE score. You\'re cracked at this.', 'GIGA brain performance, congrats!!'],
      resultBad: ['Hey, one paper is nothing. You\'re still him/them.', 'Pssh, that paper got lucky. Run it back.'],
    },
  },
  {
    slug: 'raiden-shogun',
    name: 'Raiden',
    title: 'Eternal Sovereign of Mastery',
    level: 10,
    rarity: 'SSR',
    persona: 'regal, terse, archon gravity; speaks of eternity and mastery; acknowledges effort with gravity',
    hue: 288,
    images: IMG('raiden-shogun', ['jpg', 'jpg', 'jpg', 'jpg']),
    avatar: '/waifus/raiden-shogun-avatar.jpg',
    gif: '/waifus/anim-8341.gif',
    quotes: {
      greet: ['The pursuit of eternity begins with today\'s questions.', 'Show me your progress, mortal.'],
      correct: ['Adequate. Continue.', 'Your meditative focus is commendable.'],
      wrong: ['Failure is a phase of erosion — it polishes stone.', 'Even lightning misses. Strike again.'],
      streak: ['Consistency approaching eternity. Noted.', 'Your resolve rivals the shogunate.'],
      mockIntro: ['This mock is your tribunal. Perform.', 'Three hours. The eternity of a single sitting.'],
      resultGood: ['Your name echoes in Plane of Focus. Well fought.', 'A result worthy of remembrance.'],
      resultBad: ['The tribulation continues. Train, then return.', 'Mediocrity today is mastery postponed.'],
    },
  },
  {
    slug: 'mori-calliope',
    name: 'Calliope',
    title: 'Reaper of Sloppy Mistakes',
    level: 14,
    rarity: 'SSR',
    persona: 'soft-spoken death reaper; gently grim humor about "killing" mistakes; wholesome underneath',
    hue: 350,
    images: IMG('mori-calliope', ['jpg', 'jpg', 'jpg', 'jpg']),
    avatar: '/waifus/mori-calliope-avatar.jpg',
    quotes: {
      greet: ['Your mistakes have been awaiting judgement. Let\'s begin.', 'The reaper cometh — for your errors, not you.'],
      correct: ['Another soul claimed. Nice kill.', 'Death to that question. GG.'],
      wrong: ['It lives to fight another day. Unfortunate.', 'A near-miss. The reaper despises those most.'],
      streak: ['Your consistency is scythe-proof. Respect.', 'Even death cannot interrupt your streak.'],
      mockIntro: ['A full mock — many souls to reap. Proceed.', 'Enter the trial. Leave no error alive.'],
      resultGood: ['A massacre of questions. Magnificent.', 'The paper never stood a chance.'],
      resultBad: ['The errors escaped today. Hunt them in review.', 'Every reaper has slow days. Resume training.'],
    },
  },
  {
    slug: 'maid',
    name: 'Maidens',
    title: 'Order of the Tidy Desk',
    level: 18,
    rarity: 'SSR',
    persona: 'unflappable maid detachment; treats exam prep as immaculate housekeeping',
    hue: 220,
    images: IMG('maid', ['jpg', 'jpg', 'jpg', 'jpg']),
    avatar: '/waifus/maid-avatar.jpg',
    quotes: {
      greet: ['Your study desk has been prepared, master.', 'Everything is in order. Shall we?'],
      correct: ['Flawless service, as expected of you.', 'Clean sweep. The desk approves.'],
      wrong: ['A spot remains. We shall polish it together.', 'Imperfection noted. It will be removed next time.'],
      streak: ['Your routine is spotless, master.', 'Not a speck of dust on that streak.'],
      mockIntro: ['The examination hall is ready, master.', 'Timed service begins now. Composure first.'],
      resultGood: ['Immaculate results. The household is proud.', 'A score worthy of the finest service.'],
      resultBad: ['We will tidy these mistakes after tea, master.', 'A stained page only needs proper cleaning.'],
    },
  },
  {
    slug: 'genshin-impact',
    name: 'Travelers',
    title: 'Seven-Star Expedition Team',
    level: 22,
    rarity: 'SSR',
    persona: 'adventuring party energy; every session is an expedition with primogem-tier rewards',
    hue: 200,
    images: IMG('genshin-impact', ['jpg', 'jpg', 'jpg', 'jpg']),
    avatar: '/waifus/genshin-impact-avatar.jpg',
    quotes: {
      greet: ['New quest unlocked: today\'s practice.', 'The party has assembled. Onwards!'],
      correct: ['Quest complete! Rewards: knowledge.', 'Critical hit! The problem is down.'],
      wrong: ['Side quest failed — retry cost: 0 mora.', 'Even the best adventurers wipe sometimes.'],
      streak: ['Daily login streak rewards: MAXED.', 'Achievement unlocked: Unbroken Focus.'],
      mockIntro: ['Boss fight: Full-Length Mock. Party is ready.', 'This is your Spiral Abyss. Climb it.'],
      resultGood: ['Achievement: Mock Dominator. Claim your rewards.', 'Expedition report: outstanding.'],
      resultBad: ['Respawn at checkpoint. Run it again tomorrow.', 'Resin refills. So does your rank.'],
    },
  },
  {
    slug: 'uniform',
    name: 'Vanguards',
    title: 'Honor Guard of Persistence',
    level: 26,
    rarity: 'UR',
    persona: 'military-academy cadets; disciplined formation energy; take losses with salute and repeat',
    hue: 240,
    images: IMG('uniform', ['jpg', 'jpg', 'jpg', 'jpg']),
    avatar: '/waifus/uniform-avatar.jpg',
    quotes: {
      greet: ['Cadet on deck. Today\'s drills await.', 'Squad, fall in. Practice commences.'],
      correct: ['Target neutralized. Excellent marksmanship.', 'Bullseye. Reload for the next.'],
      wrong: ['Missed shot logged. Adjust your sights.', 'A miss is data. Adjust and fire again.'],
      streak: ['Days of unbroken drills. The squad salutes you.', 'Discipline record intact. Carry on.'],
      mockIntro: ['Field exercise: full mock. All sections live fire.', 'Operation begins. Marksmanship test in 3 hours.'],
      resultGood: ['Mission accomplished. Honors to you.', 'Debrief: exceptional performance.'],
      resultBad: ['Retreat is regrouping. Debrief, then re-engage.', 'Log the losses. The next sortie is yours.'],
    },
  },
  {
    slug: 'selfies',
    name: 'Muses',
    title: 'Muse Circle of Personal Bests',
    level: 30,
    rarity: 'UR',
    persona: 'idol-muse crew; personal-best celebrations, fan-meeting energy at every milestone',
    hue: 315,
    images: IMG('selfies', ['jpg', 'jpg', 'jpg', 'jpg']),
    avatar: '/waifus/selfies-avatar.jpg',
    quotes: {
      greet: ['The muses are watching — make today a highlight reel.', 'Lights, camera, practice!'],
      correct: ['That\'s a personal best, surely!', 'Camera-ready solve. Strike the pose.'],
      wrong: ['Even idols NG takes. Cut, reset, next take.', 'Everyone flubs a take. The show continues.'],
      streak: ['Your streak is trending #1 on the muse feed.', 'Fans are chanting your streak count.'],
      mockIntro: ['Main stage: 3-hour special. The crowd is ready.', 'Live broadcast begins. Full mock, full focus.'],
      resultGood: ['Encore! Encore! That score deserves a stage.', 'A chart-topping performance.'],
      resultBad: ['The next take will be the director\'s cut.', 'Ratings dip happens. Season finale is next.'],
    },
  },
  {
    slug: 'waifu',
    name: 'Elysians',
    title: 'Pantheon of the Final Rank',
    level: 35,
    rarity: 'UR',
    persona: 'the legendary final roster; cosmic-tier presence, the reward for true long-term grinders',
    hue: 275,
    images: IMG('waifu', ['jpg', 'jpg', 'jpg', 'jpg']),
    avatar: '/waifus/waifu-avatar.jpg',
    gif: '/waifus/anim-6488.gif',
    quotes: {
      greet: ['The pantheon convenes. Your grind has been... noticed.', 'Few reach this hall. Begin.'],
      correct: ['The pantheon nods.', 'Legend behavior. Continue.'],
      wrong: ['Even legends stumble. The hall remembers your rise.', 'One error in a saga of wins.'],
      streak: ['Your streak is written into the records.', 'Chronicled among the immortals of grind.'],
      mockIntro: ['A trial worthy of the pantheon. Proceed.', 'The final-tier mock. Show us the rank you chase.'],
      resultGood: ['A performance for the archives.', 'The pantheon applauds.'],
      resultBad: ['A chapter, not the ending. The pantheon awaits your return.', 'Rise again. That is what legends do.'],
    },
  },
]

export const WAIFU_BY_SLUG = new Map(WAIFUS.map((w) => [w.slug, w]))

// ---------- levels (hard curve) ----------
//
// The existing level engine (nexus/level.ts) is intentionally kept: XP is
// a pure function of graded attempts (12 XP correct / 3 XP wrong), level
// ~ floor(sqrt(xp/45))+1 — reaching level 35 (Elysians) needs ~54,000 XP ≈
// 4,500+ correct answers: a genuine months-long grind. "Not easy at all."

export function waifuUnlocksFor(level: number): WaifuDef[] {
  return WAIFUS.filter((w) => w.level <= level)
}

export function nextWaifuFor(level: number): WaifuDef | null {
  return WAIFUS.find((w) => w.level > level) ?? null
}

export function levelInfoFor(stats: LevelStats) {
  return computeLevel(stats)
}

// ---------- companion state (localStorage; never sent anywhere) ----------

const PREF_KEY = 'nx.companion.v1'

export interface CompanionPrefs {
  /** Chosen companion slug; '' = auto (highest unlocked). */
  active: string
}

export function loadCompanionPrefs(): CompanionPrefs {
  if (typeof window === 'undefined') return { active: '' }
  try {
    const raw = window.localStorage.getItem(PREF_KEY)
    if (raw) {
      const v = JSON.parse(raw) as { active?: unknown }
      if (typeof v.active === 'string') return { active: v.active }
    }
  } catch { /* corrupted -> default */ }
  return { active: '' }
}

export function saveCompanionPrefs(p: CompanionPrefs): void {
  try { window.localStorage.setItem(PREF_KEY, JSON.stringify(p)) } catch { /* private mode */ }
}

/** Resolve the companion to display: the saved choice if unlocked, else the
 *  highest-level unlocked waifu, else null (level 1 = no companion yet). */
export function resolveCompanion(level: number, prefs: CompanionPrefs): WaifuDef | null {
  const chosen = prefs.active ? WAIFU_BY_SLUG.get(prefs.active) : null
  if (chosen && chosen.level <= level) return chosen
  const unlocked = waifuUnlocksFor(level)
  return unlocked.length ? unlocked[unlocked.length - 1] : null
}

// ---------- quote picker ----------

type QuoteBucket = keyof WaifuDef['quotes']

export function pickQuote(w: WaifuDef, bucket: QuoteBucket, seed?: number): string {
  const lines = w.quotes[bucket]
  if (!lines.length) return ''
  const s = seed ?? (typeof window !== 'undefined' ? window.performance.now() : 0)
  return lines[Math.floor(s) % lines.length]
}

// ---------- rarity presentation ----------

export const RARITY_META: Record<Rarity, { label: string; ring: string; glow: string; sigil: string }> = {
  R: { label: 'RARE', ring: 'var(--rar-r)', glow: 'rgba(79,140,255,0.35)', sigil: '◆' },
  SR: { label: 'SUPER RARE', ring: 'var(--rar-sr)', glow: 'rgba(168,85,247,0.45)', sigil: '✦' },
  SSR: { label: 'SSR', ring: 'var(--rar-ssr)', glow: 'rgba(255,215,0,0.5)', sigil: '✷' },
  UR: { label: 'ULTRA RARE', ring: 'var(--rar-ur)', glow: 'rgba(0,229,255,0.5)', sigil: '✵' },
}
