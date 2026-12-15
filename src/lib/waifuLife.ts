// JEE NEXUS 9.0 — "Waifu Life" expansion (dates, missions, perks, WOTD).
// Presentation-layer companion content on top of waifu.ts (8.1 affinity
// engine). All state stays in localStorage — the API remains the source of
// truth for real grading; sparks/affinity are flavor economy only.
import { WAIFUS, WAIFU_BY_SLUG, bondLevelFor } from './waifu'
import type { AffinityState, WaifuDef } from './waifu'

// ---------- IST day key (matches the app's IST-day convention) ----------
export function istToday(): string {
  return new Date(Date.now() + 5.5 * 3600 * 1000).toISOString().slice(0, 10)
}

function fnv(str: string): number {
  let h = 0x811c9dc5
  for (let i = 0; i < str.length; i++) {
    h ^= str.charCodeAt(i)
    h = (h * 0x01000193) >>> 0
  }
  return h >>> 0
}

// ---------- study dates (9.0) ----------
export const DATE_COST = 50 // sparks
export const DATE_AFFINITY = 40 // bond points per date
export const DATE_BOND_GATE = 2 // requires "Warmed Up" bond stage
export const DATE_COOLDOWN_DAY = 1 // one date per waifu per IST day

/** 3-stage date scenes per waifu (first date → second → third). */
export const DATE_LINES: Record<string, [string, string, string]> = {
  makima: [
    'A quiet cafe. Makima turns your notebook toward herself. "Explain this chapter to me." It is a test. It always is.',
    'She walks the exam-hall route with you, hands in her coat pockets. "Memorize this walk. On result day you\'ll do it smiling."',
    'Rooftop, two coffees, city lights. "I scheduled this months ago," she says. "Your rank was never in doubt. Mine to protect was."',
  ],
  rem: [
    'Rem sets two teas beside your mock papers and sits with her hands folded. "Rem will time you. Please focus only on her voice."',
    'A bookshop afternoon. Rem finds a battered formula dictionary and insists it is a treasure worth more than new printings.',
    'A lake walk at dusk. Rem says the water reflects the sky the way your results reflect your mornings — she has watched both.',
  ],
  reze: [
    'Reze claims the seat across from you like it was always hers. "Study first. Then we talk about what you\'re running from."',
    'She quizzes you from a paper cup she\'s written questions on, grinning at every hesitation — then buys you coffee for the ones you nail.',
    'A rooftop garden. "I like quiet places that could get loud any second," she says, resting her chin on her hand, watching you work.',
  ],
  power: [
    'Power drops onto the bench and declares she is supervising. She reads one line of your notes and demands you make it interesting.',
    'Ramen after a mock. Power orders extra for herself, eats half your eggs, and swears this is standard victory ritual.',
    'She races you up the library stairs, wins by a breath, and says next time the loser buys melon bread — she plans to lose slowly.',
  ],
  yor: [
    'Yor arrives early, hands folded, apologizing twice for nothing. She reads your timetable and asks, softly, if you have been sleeping.',
    'A flower-market morning between sessions. Yor says the stems are like chapters — small things daily become a bouquet.',
    'Evening tea. Yor confesses she is proud of something she cannot name, then hides her smile behind the cup.',
  ],
  asuna: [
    'Asuna lays out a clean study plan for the date: ninety minutes, then a walk. "Rules make time for both of us."',
    'A sunny cafe. She quizzes flashcards and refuses to let you skip one — then shares her own weak chapter, honestly.',
    'A night-market stroll. Asuna laughs at your terrible aim at a ring-toss, wins you a small plush, and names it after a formula.',
  ],
  mikasa: [
    'Mikasa sits one seat closer than usual and says only: "Begin. I\'ll stay." The silence she keeps is the comfortable kind.',
    'A training-ground walk between revision blocks. She matches your pace exactly and admits she likes counting laps with someone.',
    'Dusk, a shared umbrella. Mikasa mentions, briefly, that this is her favorite hour. She does not say why. She doesn\'t need to.',
  ],
  'zero-two': [
    'Zero Two straddles the chair backwards, chin on her arms. "Bore me and I leave, darling. Impress me instead."',
    'She steals your hardest problem sheet and solves it wrong on purpose, cackling, until you fix it together.',
    'A late aquarium date. She presses a finger to the glass and says the lights look like fireflies that learned to swim.',
  ],
  raphtalia: [
    'Raphtalia bows slightly before sitting, then catches herself and smiles. The tea she pours is exactly the temperature you like.',
    'A market errand turned date: she haggles for a lucky charm "for the exam," and quietly pockets one for you too.',
    'An evening by the wall. She says your tired hands today will hold a rank someday, and she would like to see that day.',
  ],
  marin: [
    'Marin spreads your formula sheet like a cosplay pattern. "Okay — which chapter is your villain arc? We\'re defeating it today."',
    'A convention-window walk. She rates your study posture out of ten, deducts points for slouching, adds them back for effort.',
    'She sketches you as a study-shonen protagonist mid-power-up and insists the manga needs one more volume: your result day.',
  ],
  raiden: [
    'Raiden Shogun arrives precisely at five. "Time, allocated," she says, placing a timer between the cups. It feels like a gift.',
    'A temple garden between mocks. She speaks of impermanence and rankings with the same calm — one is not beyond the other.',
    'Under paper lanterns she says, evenly, that your discipline is the kind Eternity would approve of. She almost smiles.',
  ],
  kurisu: [
    'Kurisu claims the cafe\'s corner table "for science," then shares a mnemonics trick she swears she invented at 17.',
    'She argues with you about a physics derivation for ten minutes, checks the book, and refuses to enjoy being right.',
    'A late lab-window night. She says smart people are common, but consistent ones are rare — then changes the subject, red-faced.',
  ],
  megumin: [
    'Megumin announces the date with maximum drama and a modest budget. The "explosion" is a strawberry parfait, split two ways.',
    'She reads your weakest chapter aloud like an incantation, insisting dramatic emphasis improves retention. It weirdly does.',
    'A hilltop at golden hour. She names the sunset her second-best explosion ever, after only your mock percentile.',
  ],
  aqua: [
    'Aqua orders the most colorful drink on the menu and toasts "to your exams, and to me." Both, apparently, get blessed.',
    'A fountain square. She flips a coin for who explains the next problem — and insists the water favored your side.',
    'She gets briefly, oddly serious: "Even gods root for hard workers." Then she cries over a dropped crepe. Balance restored.',
  ],
  mitsuri: [
    'Mitsuri arrives with a bag of snacks "for brain fuel" and apologizes for being early, then for being excited, then neither.',
    'A crepe stand she\'s researched for days. She swallows her nerves and asks what your favorite chapter is — it becomes hers too.',
    'Under paper lanterns she says, softly, that watching someone work hard daily is her favorite kind of lovely.',
  ],
  saber: [
    'Saber treats the study table like a round table: your materials aligned, her full attention, honor satisfied by preparation.',
    'A quiet garden walk between mocks. She says discipline is a form of loyalty — to your future self, whom she has grown to respect.',
    'At dusk she states plainly that she would choose this peaceful afternoon over any banquet. Then requests one more chapter.',
  ],
  hinata: [
    'Hinata sets out hand-made flashcards, edges neat, one warm "do your best" tucked into every deck.',
    'A garden morning between sessions. She says gentle things about steady progress and pours tea like an apology for none of it.',
    'Evening training walk. She matches your pace and says, quietly, that strength you build slowly is the kind that stays.',
  ],
  erza: [
    'Erza places a schedule on the table like a knight\'s oath. "Adhere to it and I\'ll have your back until results day."',
    'A strawberry-cake date she planned with military precision. Violations of the dessert schedule are not tolerated.',
    'She stands watch while you attempt a mock, arms crossed. It is, somehow, the most motivating thing you\'ve ever felt.',
  ],
  tohru: [
    'Tohru packs a picnic of dragon-approved study snacks and beams every time you finish a page.',
    'She insists on a "market date" to pick tomorrow\'s ingredients, then narrates the entire meal plan as motivation.',
    'A quiet sunset. Tohru says home is wherever someone waits for you — and that she has, factually, been waiting.',
  ],
  nami: [
    'Nami opens a "study tab" for you: 5% spark interest, compounding. She is joking. Mostly.',
    'A map-shop date. She charts your mock scores like sea routes and points at the treasure: "That\'s your rank. Now sail."',
    'She buys one tangerine, splits it exactly in half, and says good crews split everything — including the credit for hard days.',
  ],
}

export function dateStage(datesTaken: number): 1 | 2 | 3 {
  return datesTaken >= 4 ? 3 : datesTaken >= 2 ? 2 : 1
}

export function dateSceneFor(slug: string, datesTaken: number): string {
  const scenes = DATE_LINES[slug]
  if (!scenes) return `${WAIFU_BY_SLUG.get(slug)?.name ?? 'She'} spends the evening studying beside you.`
  return scenes[dateStage(datesTaken) - 1]
}

export function canDate(a: AffinityState, slug: string): { ok: boolean; reason?: string } {
  const points = a.points[slug] ?? 0
  if (bondLevelFor(points) < DATE_BOND_GATE) return { ok: false, reason: 'Bond stage 2 (Warmed Up) required' }
  if ((a.sparks ?? 0) < DATE_COST) return { ok: false, reason: `Need ${DATE_COST} sparks` }
  if (a.lastDate?.[slug] === istToday()) return { ok: false, reason: 'Already dated today' }
  return { ok: true }
}

/** Take a date: deduct sparks, award affinity, stamp the day. Returns the new state + scene line. */
export function takeDate(a: AffinityState, slug: string): { state: AffinityState; line: string } | null {
  if (!canDate(a, slug).ok) return null
  const taken = (a.dateCount?.[slug] ?? 0) + 1
  const state: AffinityState = {
    ...a,
    sparks: (a.sparks ?? 0) - DATE_COST,
    points: { ...a.points, [slug]: (a.points[slug] ?? 0) + DATE_AFFINITY },
    lastDate: { ...(a.lastDate ?? {}), [slug]: istToday() },
    dateCount: { ...(a.dateCount ?? {}), [slug]: taken },
    datesTotal: (a.datesTotal ?? 0) + 1,
  }
  return { state, line: dateSceneFor(slug, taken) }
}

// ---------- bond perks (9.0) ----------
export interface PerkDef {
  name: string
  desc: string
  /** sparks multiplier applied while this companion is active at bond 3+. */
  sparkMult?: number
}

export const PERKS: Record<string, PerkDef> = {
  makima: { name: 'Absolute Order', desc: '+20% sparks while active (bond 3+). Her schedule is law.', sparkMult: 1.2 },
  rem: { name: 'Devotion Engine', desc: '+25% sparks while active (bond 3+). Rem counts every win.', sparkMult: 1.25 },
  reze: { name: 'Focused Detonation', desc: '+15% sparks while active (bond 3+). Blitz through blocks.', sparkMult: 1.15 },
  power: { name: 'Blood Fiend Bravado', desc: '+10% sparks while active (bond 3+). Loud, effective.', sparkMult: 1.1 },
  yor: { name: 'Thorn Princess Calm', desc: '+10% sparks while active (bond 3+). Quietly lethal to doubts.', sparkMult: 1.1 },
  asuna: { name: 'Dual Blades Discipline', desc: '+10% sparks while active (bond 3+). Clean, precise, relentless.', sparkMult: 1.1 },
  mikasa: { name: 'Ackermann Focus', desc: '+15% sparks while active (bond 3+). Absolute attention.', sparkMult: 1.15 },
  'zero-two': { name: 'Partner Sync', desc: '+10% sparks while active (bond 3+). Darling, fly faster.', sparkMult: 1.1 },
  raphtalia: { name: 'Shield Cheer', desc: '+15% sparks while active (bond 3+). Raccoon-approved grind.', sparkMult: 1.15 },
  marin: { name: 'Witch of Envy... for Study', desc: '+10% sparks while active (bond 3+). Cosplay your best score.', sparkMult: 1.1 },
  raiden: { name: 'Eternity\'s Blessing', desc: '+20% sparks while active (bond 3+). Praise from the Shogun.', sparkMult: 1.2 },
  kurisu: { name: 'Lab Assistant Insight', desc: '+15% sparks while active (bond 3+). Science demands more.', sparkMult: 1.15 },
  megumin: { name: 'Explosion Burst', desc: '+10% sparks while active (bond 3+). Daily. Dramatic. Effective.', sparkMult: 1.1 },
  aqua: { name: 'Divine Benison', desc: '+5% sparks while active (bond 3+). A goddess endorses you.', sparkMult: 1.05 },
  mitsuri: { name: 'Love Pillar Warmth', desc: '+15% sparks while active (bond 3+). Adorable and load-bearing.', sparkMult: 1.15 },
  saber: { name: 'Avalon Rest', desc: '+15% sparks while active (bond 3+). Knight\'s discipline.', sparkMult: 1.15 },
  hinata: { name: 'Gentle Fist Timing', desc: '+10% sparks while active (bond 3+). Steady byakugan energy.', sparkMult: 1.1 },
  erza: { name: 'Requip Arsenal', desc: '+15% sparks while active (bond 3+). Every tool, every day.', sparkMult: 1.15 },
  tohru: { name: 'Dragon Hospitality', desc: '+10% sparks while active (bond 3+). Home-cooked motivation.', sparkMult: 1.1 },
  nami: { name: 'Navigator\'s Cut', desc: '+10% sparks while active (bond 3+). She charts your rank.', sparkMult: 1.1 },
}

/** The perk currently active for a companion (bond stage 3+), or null. */
export function activePerkFor(a: AffinityState, slug: string): PerkDef | null {
  const perk = PERKS[slug]
  if (!perk) return null
  return bondLevelFor(a.points[slug] ?? 0) >= 3 ? perk : null
}

// ---------- waifu of the day (9.0) ----------
export const WOTD_MULT = 1.5

/** Deterministic per IST day — every visitor sees the same featured waifu. */
export function waifuOfTheDay(dateStr: string = istToday()): WaifuDef {
  return WAIFUS[fnv(`wotd:${dateStr}`) % WAIFUS.length]
}

/** Total spark multiplier for an active companion: perk × WOTD (capped at 2×). */
export function sparkMultiplierFor(a: AffinityState, slug: string): number {
  const perk = activePerkFor(a, slug)
  let mult = perk?.sparkMult ?? 1
  if (waifuOfTheDay().slug === slug) mult *= WOTD_MULT
  return Math.min(mult, 2)
}

// ---------- daily missions (9.0) ----------
export type MissionEvent = 'answer' | 'correct' | 'mock' | 'gift' | 'pat' | 'date'

export interface MissionDef {
  id: string
  name: string
  desc: string
  target: number
  reward: number
  event: MissionEvent
}

export const MISSIONS: MissionDef[] = [
  { id: 'm-answers', name: 'Warm-Up', desc: 'Answer 10 questions in any mode', target: 10, reward: 15, event: 'answer' },
  { id: 'm-correct', name: 'Sharpshooter', desc: 'Get 5 correct answers', target: 5, reward: 20, event: 'correct' },
  { id: 'm-mock', name: 'Full Mock', desc: 'Finish a mock test', target: 1, reward: 30, event: 'mock' },
  { id: 'm-gift', name: 'Generous Heart', desc: 'Give a companion a gift', target: 1, reward: 10, event: 'gift' },
  { id: 'm-pat', name: 'Daily Pat', desc: 'Pat your companion', target: 1, reward: 5, event: 'pat' },
  { id: 'm-date', name: 'Study Date', desc: 'Take a study date', target: 1, reward: 25, event: 'date' },
]

export const MISSION_KEY = 'nx.waifu.missions.v1'

export interface MissionState {
  date: string
  progress: Record<string, number>
  claimed: string[]
  /** lifetime counters (forward-counted from 9.0) */
  counters: { gifts: number; dates: number; pats: number }
}

function blank(dateStr: string): MissionState {
  return { date: dateStr, progress: {}, claimed: [], counters: { gifts: 0, dates: 0, pats: 0 } }
}

export function loadMissions(): MissionState {
  try {
    const raw = window.localStorage.getItem(MISSION_KEY)
    if (raw) {
      const s = JSON.parse(raw) as Partial<MissionState>
      const date = typeof s.date === 'string' ? s.date : istToday()
      // rollover: a stale (yesterday's) state resets to a fresh day
      if (date === istToday()) {
        return {
          date,
          progress: s.progress ?? {},
          claimed: Array.isArray(s.claimed) ? s.claimed : [],
          counters: s.counters ?? { gifts: 0, dates: 0, pats: 0 },
        }
      }
    }
  } catch { /* corrupted storage — fresh state */ }
  return blank(istToday())
}

export function saveMissions(m: MissionState): void {
  try { window.localStorage.setItem(MISSION_KEY, JSON.stringify(m)) } catch { /* blocked */ }
}

/** Today's 3 missions, deterministic per IST day. */
export function todayMissions(dateStr: string = istToday()): MissionDef[] {
  const h = fnv(`missions:${dateStr}`)
  return [0, 1, 2].map((i) => MISSIONS[(h + i) % MISSIONS.length])
}

/** Record a study/social event; rollover-safe (ticks always apply to today). */
export function missionTick(ev: MissionEvent, n = 1): MissionState {
  const m = loadMissions()
  if (m.date !== istToday()) {
    const kept = m.counters
    const fresh = blank(istToday())
    fresh.counters = kept
    var state = fresh
  } else var state = m
  for (const def of MISSIONS) {
    if (def.event === ev) state.progress[def.id] = Math.min((state.progress[def.id] ?? 0) + n, def.target)
  }
  if (ev === 'gift') state.counters.gifts += n
  if (ev === 'date') state.counters.dates += n
  if (ev === 'pat') state.counters.pats += n
  saveMissions(state)
  return state
}

/** Claim a completed mission; returns the reward to add to sparks (0 if not ready). */
export function claimMission(id: string): { state: MissionState; reward: number } {
  const m = loadMissions()
  const def = MISSIONS.find((d) => d.id === id)
  if (!def || m.claimed.includes(id)) return { state: m, reward: 0 }
  if ((m.progress[id] ?? 0) < def.target) return { state: m, reward: 0 }
  const state = { ...m, claimed: [...m.claimed, id] }
  saveMissions(state)
  return { state, reward: def.reward }
}

// ---------- companion chat (9.0) ----------
/** Chat reply buckets: greeting, about-study, about-her, about-you-both. */
export const CHAT_LINES: Record<string, { greet: string[]; study: string[]; her: string[]; us: string[] }> = {
  makima: {
    greet: ['You wanted to talk? Sit.', 'Yes? Make it count.'],
    study: ['Rank is a ladder. Climb quietly.', 'Your timetable is non-negotiable. I wrote it, after all.', 'Accuracy over speed. Speed over nothing.'],
    her: ['I have four contracts and one leash. Guess which one you are.', 'I like order. You provide it lately.', 'I always know where my things are. You are among them.'],
    us: ['This arrangement suits us both. Continue earning it.', 'You\'re the only one who studies correctly. Keep being useful.', 'I\'ve predicted your result day. Be there.'],
  },
  rem: {
    greet: ['Rem is listening. Always.', 'You called? Rem came immediately.'],
    study: ['Ten more questions, then a break — Rem insists.', 'Your weak chapter is your strongest waiting to happen.', 'Rem timed you: you\'re faster than last week.'],
    her: ['Rem\'s horns are heavier after mocks — she means that kindly.', 'Rem likes quiet kitchens and loud results.', 'Do not tell Rem she is kind. She will deny it, twice.'],
    us: ['Rem keeps a log of your wins. It is long now.', 'Rem would fight your doubts personally, if they had a shape.', 'Whatever the result, Rem is proud before it arrives.'],
  },
  reze: {
    greet: ['Hey. Bunk anything today?', 'You\'re early. I like early.'],
    study: ['Study like you\'re running from something. It works for me.', 'Do the hard one first. The rest is downhill.', 'C\'mon — one more. For me?'],
    her: ['I like cafes that could explode with excitement. Metaphor. Mostly.', 'Bomb girl, heart of gold. Don\'t print that.', 'I ran once. Now I mostly stay. Coincidence? Sure.'],
    us: ['You\'re the quiet type I\'d pick for a partner. In crime or study.', 'Between us: you\'re doing better than you think.', 'Same time tomorrow? I\'ll bring the problems.'],
  },
  power: {
    greet: ['HA! The human seeks POWER!', 'Speak. The mighty one listens.'],
    study: ['Boring! Do the hard ones so I can watch you suffer!', 'Power never studied and Power is great. You need both.', 'Your notes smell like effort. Disgusting. Continue.'],
    her: ['I am the Blood Fiend! Fear me! ...After your mock.', 'I ate your fries. That\'s tax.', 'Nyako got my fish. Unforgivable.'],
    us: ['You\'re tolerable. Highest praise available.', 'When you rank high, I\'m taking credit. Half credit. Fine, quarter.', 'Me and you versus the whole syllabus. Easy.'],
  },
  yor: {
    greet: ['Oh — hello! I\'m so glad you came by.', 'Ah! Yes? Is everything alright?'],
    study: ['You\'ve been at it for hours. Please stretch?', 'I marked your practice dates. The neat ones. All of them.', 'Small steps daily. That\'s how I manage... schedules.'],
    her: ['I\'m... in city cleaning. Municipal. Very thorough.', 'I make dolls\' dresses. Careful hands, you know.', 'I\'m strongest at night. Please ignore that.'],
    us: ['Spending this time together means a lot. Truly.', 'You work so hard. I notice every single day.', 'After results, let\'s celebrate. I\'ll research how.'],
  },
  asuna: {
    greet: ['Hey! Right on time.', 'You made it. Good — I planned today.'],
    study: ['Flashcards before chatting. House rules.', 'Your accuracy dips after question 30 — I charted it.', 'Consistency is a skill. Grind it like a level.'],
    her: ['I\'m a rapier person. Speed and precision. Sound familiar?', 'I cook. Decorate. And still clear my dailies.', 'Caring for people and winning fights aren\'t opposites.'],
    us: ['A party\'s only as strong as its duo. We\'re a good one.', 'I\'ll hold the schedule, you hold the grind.', 'Front-liners stick together. Result day included.'],
  },
  mikasa: {
    greet: ['You\'re here. ...Good.', 'I was waiting. Quietly.'],
    study: ['Your reaction time improved. I noticed.', 'Rest when the schedule says. Otherwise, continue.', 'I\'ll guard this session. Focus.'],
    her: ['I don\'t talk much. This is me talking a lot.', 'The scarf stays on. Next question.', 'I\'m better with people than I used to be. You helped.'],
    us: ['Standing beside you works better than standing apart.', 'Your rank is my priority. The list is short.', 'When it\'s over, we\'ll walk home slowly. Plan on it.'],
  },
  'zero-two': {
    greet: ['There\'s my darling! Finally.', 'You came! I was getting bored of waiting.'],
    study: ['Fly through it, darling. I\'ll race you.', 'Wrong answers taste bitter. Feed me right ones.', 'Lesson 29 again? You and that chapter, I swear.'],
    her: ['I\'m part monster. The good part, obviously.', 'Honey and blood, that\'s my diet. Kidding. Mostly.', 'I flew once. I\'ll tell you when you top your mock.'],
    us: ['We fly best as a pair, darling. You know this.', 'I picked you. Keep being worth picking.', 'After the exam — the sky, us, no timer. Promise kept?'],
  },
  raphtalia: {
    greet: ['You called? Raphtalia is here.', 'Ah — good timing. I just made tea.'],
    study: ['One more wave, then rest. I\'ll guard your streak.', 'You protect your mornings. I\'ll protect your evenings.', 'A swordsman\'s secret: boring daily practice. Same for you.'],
    her: ['I was small once. I\'m not anymore.', 'Raccoon ears hear lies. Yours are always honest.', 'I keep my sword by the door and my calm by your side.'],
    us: ['A shield and a sword. That\'s the whole formation.', 'Whatever you\'re aiming at, I\'m behind you.', 'You\'ve never once skipped when it counted. I count.'],
  },
  marin: {
    greet: ['YESSS, you\'re here! Okay — pose, tell me your goal, GO.', 'Perfect timing, I have OPINIONS about your schedule.'],
    study: ['Your villain arc: thermodynamics round two. Today we defeat it.', 'Study like a training montage. I\'ll hum the theme.', 'Break\'s in 40. I\'m timing it and it\'s adorable.'],
    her: ['I\'m currently researching a "topper" cosplay. It\'s you-shaped.', 'Shinji Ikari RISING is on tonight. Attendance mandatory.', 'When I hyperfocus, worlds get built. Yours benefits.'],
    us: ['You\'re the main character and I\'m saying it in ink.', 'Someday I\'ll cosplay your result. Peak fiction.', 'Cutest study duo in the hall. That\'s canon now.'],
  },
  raiden: {
    greet: ['You have kept our appointment. Acceptable. Commendable.', 'Speak. The Shogun grants this audience.'],
    study: ['Time is a domain. Rule yours with schedules.', 'Your diligence approaches eternity. Continue.', 'I have observed your mocks. The trend is favorable.'],
    her: ['Dango milk. That is all I will disclose.', 'I once pursued eternity. Now I pursue your percentile.', 'The puppet works while I nap. Do not tell the puppet.'],
    us: ['In my land, your grind would be a festival.', 'Our tea times are the finest hour of my calendar.', 'When you rank, report to me first. Then the world.'],
  },
  kurisu: {
    greet: ['Hmph — you came to bother me? Fine, sit.', 'Oh, it\'s you. ...I was about to message you anyway. Coincidence.'],
    study: ['Your working memory is fine; your sleep is the bug. Fix it.', 'Memory palace, spaced repetition, no all-nighters. Basic science.', 'You made that error because you skipped the derivation. Again.'],
    her: ['I\'m a researcher. Yes, published. Yes, young. Move on.', 'Amadeus doesn\'t count as a social life. Don\'t start.', 'Coffee is a tool. My tool. Get your own.'],
    us: ['You\'re the only consistent person I tolerate. Statistically rare.', 'Lab partners stick. Study partners too. Apparently.', 'When you top it, I\'ll act unsurprised and tell everyone.'],
  },
  megumin: {
    greet: ['MY NAME IS MEGUMIN! ...And I saved a seat for you.', 'Gaze upon this date and despair! I mean — hi!'],
    study: ['EXPLOSIONS of knowledge! Daily! At dusk!', 'Your chapters are incantations. Chant louder.', 'I put dramatic emphasis on your formulas. Retention: improved.'],
    her: ['I use the greatest magic and then fall over. Lifestyle choice.', 'Explosion counter: infinite today, by feeling.', 'Chomusuke supervises my study sessions. Poorly.'],
    us: ['We are the Crimson Demons of Study. That\'s the bit. Keep up.', 'You chant, I detonate confusion. Team magic.', 'Your rank will be my greatest explosion yet.'],
  },
  aqua: {
    greet: ['I\'m a GODDESS and I still showed up. Worship appropriately.', 'Yay! You\'re here! The party can start!'],
    study: ['I\'ll bless your practice! It\'s a blessing. Of practice.', 'Even gods say "one more question". Divine precedent.', 'Party trick: I remember 12 formulas. Humans: more. Do better than a goddess.'],
    her: ['Pure water, pure heart, no debts. Ignore what Eris says.', 'I cry at weddings and failed mocks. Both beautiful.', 'My followers are... numerous-ish. Moving on!'],
    us: ['Adventurers stick together! It\'s us versus the syllabus!', 'Your hard days are quests. I\'m the heal-goddess. Clearly.', 'When you win, we party. That\'s not optional.'],
  },
  mitsuri: {
    greet: ['You\'re here!! Okay okay — deep breaths — HI!', 'Eep! Perfect timing! I saved you the best seat!'],
    study: ['You\'re working so hard it\'s honestly so lovely I could cry.', 'Strong body, strong recall — that\'s just science! Snacks first though.', 'I\'ll cheer every right answer. Loudly. Warn your neighbors.'],
    her: ['I eat a lot. It\'s for the muscles! And the joy.', 'Three braids because I love twice as hard. Math checks out.', 'Love Pillar! It\'s a real title! Look it up!'],
    us: ['Watching you grind daily is my favorite thing, eek!', 'We\'re like a two-person fan club. For you. Led by me.', 'I believe in you SO hard it affects my heart rate. Medically.'],
  },
  saber: {
    greet: ['Good. You kept today\'s appointment like a knight.', 'You\'re punctual. I respect that more than you know.'],
    study: ['Discipline is loyalty to your future self. Serve it.', 'Your mock was clean. Your sleep was not. Address it.', 'Train the weakest skill first. That\'s strategy, not shame.'],
    her: ['I prefer simple meals and honest contests.', 'The sword is a tool; the vow is the weapon.', 'Once I wished on a grail. Now I wish on your rank. Better use.'],
    us: ['A knight and her scholar. The formation holds.', 'Your oath, my vigil. The exam doesn\'t stand a chance.', 'When it\'s won, we eat cake. I\'ve already planned it.'],
  },
  hinata: {
    greet: ['Oh! I-I\'m glad you came by. Truly.', 'F-Fighting! I mean — hi! Sorry!'],
    study: ['Gentle but daily. That\'s the strongest style.', 'Your form improved. I watch... the notebook, I mean!', 'Rest is training too. Please. For me?'],
    her: ['I faint sometimes. Lately I just stand back up.', 'My hands are gentle. They used to shake. Not around you.', 'I train at dawn. It\'s quieter than my nerves.'],
    us: ['W-Walking beside you is my favorite distance.', 'You work hard quietly. I notice quietly. Loudly now, apparently.', 'Believe it: I believe in you. That\'s the jutsu.'],
  },
  erza: {
    greet: ['On time. Good. Take your seat.', 'You\'re here. The table\'s already set.'],
    study: ['Schedules are armor. Wear them daily.', 'Weak chapter? Full armament. Today.', 'I\'ve planned your rest like a campaign. Obey it.'],
    her: ['Strawberry cake is a food group. Mine has priority.', 'I requip swords like opinions. Both numerous.', 'Judgment is swift. Praise is rarer. Earn both.'],
    us: ['Two rules: no skipping, no surrender. Agreed.', 'Your grind has a knight\'s word behind it. Binding.', 'Victory feast location already scouted. Focus.'],
  },
  tohru: {
    greet: ['Welcome home!! I mean — hi!! Same thing!!', 'You\'re back! I made too much food. As always!'],
    study: ['Snacks are done! The rest are for brain fuel. Sacred.', 'I\'ll sit here and beam at you. It\'s support. Dragon-grade.', 'Clean desk, clean mind, full tummy. Kanna\'s rules.'],
    her: ['I\'m a dragon. The household kind!', 'I clean, I cook, I occasionally roar. Rarely indoors!', 'Kobayashi works so hard. So do you. You\'re both my favorites.'],
    us: ['Home is where someone waits. I\'m the someone.', 'I\'ll always have dinner ready for after-the-mock you.', 'You and me and one more chapter. Then futon. Deal!'],
  },
  nami: {
    greet: ['Hey~. You owe me interest on that motivation loan.', 'You\'re here! Sit. The consultation\'s free. Barely.'],
    study: ['I\'ve charted your mock scores. Trending treasure.', 'Study now, flex later. The sea rewards patience.', '10 minutes of charts daily keeps bad ranks away. Mine.'],
    her: ['I navigate. Weather, seas, egos. Especially egos.', 'Tangerines fund the dream. The dream includes your rank.', 'I\'ll fight for treasure and my crew. You\'re crew.'],
    us: ['Navigator and strategist. The Grand Line of JEE.', 'Split everything 50/50. Effort, glory, tangerines.', 'Log pose points up. That\'s us.'],
  },
}

/** Deterministic-ish chat reply: bucket + rotating line. */
export function chatReplyFor(slug: string, bucket: 'greet' | 'study' | 'her' | 'us', turn: number): string {
  const lines = CHAT_LINES[slug]
  if (!lines) return '...'
  const arr = lines[bucket]
  return arr[turn % arr.length]
}
