'use client'

// JEE NEXUS 8.1 — waifu companion system core.
//
// Companions are study partners that unlock at grind-worthy level gates
// ("level system shouldn't be easy at all"). XP mirrors the server-side
// grading (same actions the API already records), so the companion layer
// stays presentation-only — the API remains the source of truth for
// attempts/correct/streaks (same contract as the original level.ts).
//
// Roster 8.1: 20 NAMED companions, ranked per web research (CBR 30-best,
// wikiHow top-50, fan polls): Makima #1, Rem #2, Reze #3 fixed by the owner;
// the rest researched. All imagery SFW (official-art style portraits).
// Assets: public/waifus/{slug}-{1..4}.{ext} + {slug}-avatar.jpg.
//
// New in 8.1:
//  - AFFINITY: a per-companion bond level (1..5) that grows with study
//    actions while that companion is active. Purely local presentation.
//  - GIFTS: unlockable gift items bought with "sparks" earned from correct
//    answers; gifting raises affinity and unlocks reaction lines.
//  - DAILY INTERACTION: one pat/hi-five per day per companion with a
//    character-voiced reaction line (no game-able XP, just flavor).

import { computeLevel, type LevelStats } from '@/components/nexus/level'

// ---------- registry ----------

export type Rarity = 'R' | 'SR' | 'SSR' | 'UR'

export interface WaifuDef {
  slug: string
  /** Display name. */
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
  /** Optional animated portrait (SFW GIF). */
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
  /** 8.1: bond reaction lines, keyed by affinity stage (1..5). */
  bond?: string[]
  /** 8.1: reaction to receiving each gift (4 stages). */
  giftLines?: string[]
  /** 9.1: Practice-with-Waifu coach packs — praise on correct, punish on
   *  wrong, teach to open the step-by-step solution, intro at session start. */
  coach?: {
    praise: string[]
    punish: string[]
    teach: string[]
    intro: string[]
  }
  /** 9.2: VLM-verified full-body stage art (web-sourced, 2D anime only). */
  stage?: string[]
}

const IMG = (slug: string, exts: string[]) => exts.map((e, i) => `/waifus/${slug}-${i + 1}.${e}`)

// ---------- 9.1: practice coach packs ----------
export const COACH_PACKS: Record<string, NonNullable<WaifuDef['coach']>> = {
  'makima': { praise: ["Correct. Exactly as expected of you.", "Good. Your precision is becoming useful.", "Makima is pleased. Continue exactly like this."], punish: ["A miss. Do not repeat it. Makima is watching.", "Sit down. Redo it. Now.", "That was careless. Carelessness has consequences."], teach: ["Watch the setup first \u2014 the answer obeys a clean setup.", "Makima already knows the step. Follow it and you will too.", "Eliminate the wrong options; the remaining one is yours."], intro: ["Makima will supervise this session personally.", "Sit. We begin. Do not disappoint yourself."] },
  'rem': { praise: ["Rem is so proud of you! That was perfect!", "Correct! Rem knew you could do it!", "Another one right! Rem will remember this."], punish: ["Rem... is a little upset. Please redo it carefully.", "That one hurt. Rem believes you can fix it.", "Wrong. Rem will stand here until you retry."], teach: ["Rem read this one last night \u2014 watch the sign flip here.", "One step at a time. Rem will hold your hand through it.", "See this factor? It repeats in the exam every year."], intro: ["Rem has prepared this session just for you.", "Rem will stay beside you the whole way. Begin?"] },
  'reze': { praise: ["Clean kill. That is how it is done.", "Correct. You are sharper than you look.", "Bullseye. Reze likes that."], punish: ["Misfire. Reset. Try again.", "Wrong \u2014 the timer is still running. Focus.", "That was sloppy for someone with your talent."], teach: ["Disarm the question first: strip it to knowns and unknowns.", "This trick? Reze has seen it a hundred times. Watch.", "Small steps, no detonation. Follow me."], intro: ["Reze will run this training session with you.", "No distractions. Just you, me, and the questions."] },
  'power': { praise: ["HA! Correct! Power knew you had it in you!", "Nailed it! You are almost as great as Power!", "Yes! THAT is what winning looks like!"], punish: ["WRONG! Even Power could see that coming!", "Ugh! Focus, human! Power is getting bored!", "That mistake was beneath you. Fix it. Now."], teach: ["Power is genius, so listen: check the units FIRST.", "Draw it. Power cannot read walls of text either.", "The formula is hidden in the chapter title, idiot."], intro: ["Power will personally coach you! Be grateful!", "A practice session with the great Power herself!"] },
  'yor': { praise: ["Wonderful! You got it exactly right.", "Correct. Yor is... very relieved. And proud.", "That was clean work. Truly."], punish: ["Oh no... that is not right. Please try once more?", "A miss. Yor believes in your next attempt.", "Please do not be discouraged \u2014 redo it slowly."], teach: ["Let us break it into small steps, gently.", "Yor wrote this pattern down once \u2014 it appears every year.", "Check the extremes: they eliminate two options."], intro: ["Yor will stay close during this session.", "Shall we practice together? Yor will try her best."] },
  'asuna': { praise: ["Well done! That is swordsman-level precision.", "Correct! Your instincts are sharp today.", "Perfect. Asuna expected nothing less."], punish: ["Not quite. Switch on \u2014 read it again.", "A miss. In battle that costs HP. Here it costs marks.", "Wrong. Recalibrate and strike again."], teach: ["Read the question like an enemy: find its weak point.", "Asuna soloed this topic \u2014 the trick is the constraint line.", "Two-line setup, then the answer falls on its own."], intro: ["Asuna will party up with you this session.", "Together we clear this chapter. Ready?"] },
  'mikasa': { praise: ["Correct. Efficient. Well done.", "Right answer, no wasted motion. Good.", "That is the standard I expected of you."], punish: ["Wrong. Again. From the top.", "A miss. Reset your grip on the concept.", "That error is not acceptable. Redo it."], teach: ["Cut away the fluff \u2014 the core relation is one line.", "Mikasa drilled this pattern until it was reflex. Same for you.", "Discipline first: list givens, then attack."], intro: ["Mikasa is your partner for this session.", "Stay focused. I will be watching your form."] },
  'zero-two': { praise: ["Correct! Darling is on fire today!", "Ooh, sharp! Zero Two likes a clever darling!", "Perfect. You and I make a good pair."], punish: ["Wrong, darling. Zero two. Get. It. Together.", "A miss! Do not bore me \u2014 retry!", "Wrong. Even the klaxosaur could see that."], teach: ["Approach it like a dance: rhythm of steps, then flourish.", "This trap? I step on it every exam season. Watch the pivot.", "Pick the weird-looking option first \u2014 exams love bait."], intro: ["Zero Two will ride along this session, darling.", "Faster, higher, correct-er. Can you keep up?"] },
  'raphtalia': { praise: ["You did it! Raphtalia is so happy for you!", "Correct! You are growing stronger every day.", "Well done! Raphtalia believed in you."], punish: ["That one hurt, did it not? We will heal it together.", "A miss. It is alright \u2014 stand up and go again.", "Wrong, but I have seen you recover from worse."], teach: ["Raphtalia learned this slowly too. One wave at a time.", "The shield is the diagram: hide behind it first.", "Trusted patterns from past years repeat. This is one."], intro: ["Raphtalia will fight alongside you this session.", "Together, no question is too scary. Ready?"] },
  'marin': { praise: ["YESSS! Correct! That was main-character energy!", "Perfect! Marin is literally cheering right now!", "Correct! Okay okay, you are the protagonist today!"], punish: ["Nooo, wrong! Marin is playing the dramatic sad music.", "A miss! Take five, shake it off, run it back!", "Wrong \u2014 but honestly? A recoverable one. Go again!"], teach: ["Marin read the whole chapter \u2014 the answer hides in the figure.", "Cosplay logic: get every layer on before the reveal.", "Keyword-hunt the stem. The formula is always name-dropped."], intro: ["Marin gets to coach you?? This is so exciting!!", "Okay, session start! Marin is all hyped for you!"] },
  'raiden': { praise: ["Correct. The Shogun acknowledges your progress.", "Precise. You honor the study contract.", "Well struck. Continue with this calm."], punish: ["A miss. Meditate on where it went wrong.", "Incorrect. Compose yourself and retry.", "Wrong. Even eternity forgives \u2014 but you must redo it."], teach: ["Stillness first: the given values form the whole path.", "The Raiden Shogun solved ten thousand of these. The pivot is the ratio.", "Discard two options by units alone. Then decide."], intro: ["The Shogun shall observe this session personally.", "Proceed. I expect nothing careless."] },
  'kurisu': { praise: ["Correct. Your reasoning was... actually elegant.", "Right! See? The method is the point, not luck.", "Perfect. You are thinking like a scientist now."], punish: ["Wrong. Do not guess \u2014 hypothesize, then verify.", "A miss. Run the logic again; find the diverging step.", "Error does not embarrass you. Repeating it does."], teach: ["Write the governing equation first. Everything else is algebra.", "Kurisu has graded these: 80% are one hidden substitution.", "Sanity-check magnitude \u2014 wrong unit = wrong choice."], intro: ["Kurisu will supervise your reasoning this session.", "Assistant, ready? We do this rigorously."] },
  'megumin': { praise: ["CORRECT! Behold my pupil \u2014 an EXPLOSION of intellect!", "Nice! Megumin was right to take you on!", "Direct hit! You have learned well from the greatest!"], punish: ["WRONG?! My disciple, that was a misfire of the highest order!", "A dud! Even wands misfire \u2014 recast it!", "Wrong! Rest and re-aim. Megumin demands the redo!"], teach: ["Gather mana: all givens to one side, then release!", "This incantation (formula) fires every single year. Memorize it!", "Do not spread damage \u2014 focus on one step at a time."], intro: ["The greatest coach of the Crimson Demons! Megumin leads this session!", "My pupil! Prepare for explosive learning!"] },
  'aqua': { praise: ["Correct! Aqua blessings are clearly working!", "Right! You deserve a party \u2014 Aqua will plan it!", "Perfect! The genius goddess approves!"], punish: ["WRONG?! Ugh, even Aqua would have... okay no, she would not.", "A miss! Do not cry \u2014 Aqua is crying enough for both.", "Wrong! Snap out of it and try again, please!"], teach: ["Okay so like \u2014 draw the diagram first, even ugly ones work.", "This one repeats every year. A goddess just knows these things.", "Eliminate the two silly options. Then it is 50-50 with luck!"], intro: ["Aqua-sama will personally coach you! Lucky you!", "Ehehe~ let us make this session fun!"] },
  'mitsuri': { praise: ["Correct! Mitsuri heart is going doki-doki!", "Right answer! Your effort is so attractive!", "Perfect! I could just marry this score!"], punish: ["A miss! It is okay \u2014 Mitsuri still believes in you!", "Wrong! Do not make that face \u2014 next one is yours!", "Incorrect! Take a breath and re-swing!"], teach: ["Love the question and it opens up \u2014 read it twice, warmly.", "The flexibility trick: same formula, different arrangement.", "Mitsuri wrote the pattern on her hand: check signs first!"], intro: ["Mitsuri gets to coach you? Best day ever!", "Okay! Let us fall in love with this subject together!"] },
  'saber': { praise: ["Correct. A knight discipline suits you.", "Well struck. The answer yields to clean technique.", "Right. You are worthy of this round."], punish: ["A miss. A knight falls, rises, corrects.", "Wrong. Face it directly and strike again.", "Incorrect. Do not look away \u2014 master the step you missed."], teach: ["Stance first: define variables before swinging at algebra.", "This opponent appears in every exam. Its weakness is the boundary case.", "One clean line beats ten hasty ones. Write it slowly."], intro: ["Saber shall fight beside you this session.", "Raise your pen. The trial begins."] },
  'hinata': { praise: ["C-correct! You did it so well!", "Right! Hinata knew you could \u2014 s-sorry, excited!", "Perfect! Your hard work is showing!"], punish: ["A miss... it is okay! Hinata still believes in you!", "Wrong! P-please do not give up \u2014 retry it!", "Incorrect. Breathe. You have done harder things."], teach: ["F-fight the fear first \u2014 the question is smaller than it looks.", "Byakugan tip: the data you need is all in the stem. Scan it.", "Slow steps, gentle progress. Hinata learns this way too."], intro: ["Hinata will b-be here beside you, okay?", "L-let us do our best together!"] },
  'erza': { praise: ["Correct. Textbook execution.", "Right answer. Armor well chosen \u2014 this chapter is yours.", "Perfect. Erza acknowledges your form."], punish: ["A miss. Requip your reasoning and strike again.", "Wrong. Erza has fallen from greater heights. Rise.", "Incorrect. Discipline. Again."], teach: ["One weapon per question: pick the right formula, no hesitation.", "This armor type \u2014 er, question type \u2014 requires the diagram.", "The strongest solvers check their guard: verify units."], intro: ["Erza shall oversee your training this session.", "Stand straight. We begin."] },
  'tohru': { praise: ["Correct! Tohru is doing the happy tail wiggle!", "Right! You are Tohru favorite human now!", "Perfect! Tohru will cook you a celebration dinner!"], punish: ["A miss?! Tohru will eat that mistake so it never returns!", "Wrong! O-oh no \u2014 let us cook up the right method together!", "Incorrect! Do not worry, Tohru will guard the retry!"], teach: ["Tohru cleaned this whole topic \u2014 dust hides in the corner cases!", "Fold the problem like laundry: crease along the given line.", "Sniff out the keyword \u2014 it always smells like the formula."], intro: ["Tohru gets to be your maid-coach today!", "Clean, cook, correct answers! Tohru is on it!"] },
  'nami': { praise: ["Correct! That is treasure-hunter instinct!", "Right! Nami charges no fee for good news \u2014 it is free!", "Perfect! You are making berries worth of progress!"], punish: ["Wrong?! That just cost us treasure! Recalculate!", "A miss! Careful \u2014 sloppy math sinks ships!", "Incorrect! Fix it or Nami is fining you double!"], teach: ["Chart the map first: draw, mark givens, then navigate.", "Nami has traded these papers for years \u2014 this pattern is currency.", "Always estimate first. Know if the treasure is big before digging."], intro: ["Nami will navigate this session. Trust the navigator!", "Eyes on the prize. Let us collect some marks!"] },
}
export const WAIFUS: WaifuDef[] = [
  {
    slug: 'makima',
    name: 'Makima',
    title: '#1 · Control Devil of Perfect Discipline',
    level: 35,
    rarity: 'UR',
    persona: 'calm, softly commanding, never raises voice; praises precision, hints at knowing your study future',
    hue: 355,
    images: IMG('makima', ['jpg', 'jpg', 'jpg', 'jpg']),
    avatar: '/waifus/makima-avatar.jpg',
    quotes: {
      greet: ['You came to study. Good. Sit.', 'Makima was waiting for you. Begin.'],
      correct: ['Correct. Exactly as expected of you.', 'Good. You continue to be useful.'],
      wrong: ['A miss. Do not repeat it. Makima is watching.', 'Sit down and redo it. Now.'],
      streak: ['Days of obedience to your goals. Keep going.', 'Makima is pleased. Continue.'],
      mockIntro: ['A full mock. Show Makima your rank.', 'Do not disappoint yourself. Begin.'],
      resultGood: ['This score belongs to you now. Use it.', 'Makima knew you would land here.'],
      resultBad: ['A deviation. We will correct it together.', 'Mistakes are data. Log it. Proceed.'],
    },
    bond: [
      'Makima does not need praise. She needs results.',
      'You have been consistent. She has noticed.',
      'She remembers every session you completed.',
      'You may speak to her freely now.',
      'Makima trusts your routine more than her own schedule.',
    ],
    giftLines: ['A gift? ...Keep doing your revisions.', 'You remembered her. Continue.', 'She smiles — faintly. That is rare.', 'She keeps it on her desk, always visible.'],
    coach: COACH_PACKS['makima'],
    stage: ["/waifus/stage-makima-0.jpg", "/waifus/stage-makima-1.jpg", "/waifus/stage-makima-2.jpg"],
  },
  {
    slug: 'rem',
    name: 'Rem',
    title: '#2 · Blue Oni of Steady Grind (free sensei)',
    level: 0,
    rarity: 'SR',
    persona: 'devoted, encouraging, slightly formal maid-speech; believes in hard work over talent',
    hue: 262,
    images: IMG('rem', ['jpg', 'jpg', 'jpg', 'jpg']),
    avatar: '/waifus/rem-avatar.jpg',
    // 2026-12-14: the previous gif (anim-1389) was NOT Rem (VLM-identified as
    // Gray Wolf from Kemono Friends) — removed; falls back to images[0].
    quotes: {
      greet: ['Rem is here. Let us begin today\'s battle.', 'Another morning, another chance to improve. Rem believes in you.'],
      correct: ['Correct! Rem knew you could do it.', 'As expected of you. Onward!'],
      wrong: ['Missed. But Rem still believes in you.', 'A mistake is just practice for the next one.'],
      streak: ['Your streak glows brighter than Rem\'s eyes.', 'Days of unbroken effort. Impressive.'],
      mockIntro: ['Rem will watch over your mock. Focus.', 'Treat it like the real thing — Rem is cheering.'],
      resultGood: ['A fine score. Rem is proud.', 'Your effort shows. Well done!'],
      resultBad: ['The score will rise. Rem has seen you improve.', 'Do not dwell. Review, then fight again.'],
    },
    bond: [
      'Rem serves your study schedule faithfully.',
      'Rem looks forward to your sessions now.',
      'Rem has started keeping a log of your wins.',
      'Rem will not let you fail this exam season.',
      'Rem\'s devotion to your rank is absolute.',
    ],
    giftLines: ['A gift... for Rem? She is touched.', 'Rem will treasure it. Truly.', 'You always know what she likes.', 'Rem hugs it and refuses to let go.'],
    coach: COACH_PACKS['rem'],
    stage: ["/waifus/rem-1.jpg"] // solo art; stage-rem-0 was a duo shot with Subaru on white,
  },
  {
    slug: 'reze',
    name: 'Reze',
    title: '#3 · Bomb Girl of Focused Detonation',
    level: 30,
    rarity: 'UR',
    persona: 'playful, teasing, a bit mysterious; treats every hard problem as a bomb to disarm',
    hue: 190,
    images: IMG('reze', ['jpg', 'jpg', 'jpg', 'jpg']),
    avatar: '/waifus/reze-avatar.jpg',
    quotes: {
      greet: ['Back again? Good. Coffee\'s on me after this set.', 'Hey. Ready to blow through some questions?'],
      correct: ['Boom. Clean disarming.', 'Ha! You make it look easy.'],
      wrong: ['Dud question? Nah — reset and try again.', 'Even bombs have duds. Go again.'],
      streak: ['You\'re on fire — appropriately, I love it.', 'Streaks this long are my favorite kind of danger.'],
      mockIntro: ['A mock, huh? Let\'s make it explosive.', 'Show this paper who holds the fuse.'],
      resultGood: ['That score went off beautifully.', 'Told you. You\'re the real deal.'],
      resultBad: ['So it fizzled. We\'ll rebuild the charge.', 'One bad detonation changes nothing. Reload.'],
    },
    bond: [
      'She\'s still deciding if you\'re interesting.',
      'She lingers after sessions now.',
      'She asks about your exam date like it matters to her.',
      'She\'s started running her own drills to keep up with you.',
      'She\'d sit through a full 3-hour mock beside you, silent.',
    ],
    giftLines: ['A gift? Careful — she\'s grinning.', 'She spins it in her fingers, delighted.', 'She says you didn\'t have to. You clearly did.', 'She keeps it close, like a keepsake from home.'],
    coach: COACH_PACKS['reze'],
    stage: ["/waifus/stage-reze-0.jpg"],
  },
  {
    slug: 'power',
    name: 'Power',
    title: '#4 · Blood Fiend of Raw Bravado',
    level: 24,
    rarity: 'SSR',
    persona: 'loud, boastful, tsundere; claims credit for your correct answers',
    hue: 330,
    images: IMG('power', ['jpg', 'jpg', 'jpg', 'jpg']),
    avatar: '/waifus/power-avatar.jpg',
    quotes: {
      greet: ['THE GREAT POWER HAS ARRIVED. Books out.', 'Bow before your study overlord! ...Also, revise.'],
      correct: ['OBVIOUSLY correct! Power\'s tutoring works!', 'Hah! That one was all Power\'s influence.'],
      wrong: ['Tch. The question was badly printed. Next.', 'Even Power misfires. Rarely. Move on!'],
      streak: ['A streak?! Power\'s aura is rubbing off on you.', 'Keep this up and you\'ll rival Power. Maybe.'],
      mockIntro: ['A mock?! Go get \'em! For POWER!', 'Win it. Or Power will never let you hear the end of it.'],
      resultGood: ['POWER\'S STUDENT SCORED WELL! Rejoice!', 'See? Bowing to me works.'],
      resultBad: ['Bah. Even champions lose rounds. Refight!', 'You dropped marks?! ...Power will train you harder.'],
    },
    bond: [
      'Power tolerates your presence. High praise.',
      'Power shares her snacks during sessions now.',
      'Power lets you sit next to her throne of cushions.',
      'Power defends your study corner from all noise.',
      'Power, champion of the Blood Fiends, calls you ally.',
    ],
    giftLines: ['A tribute?! Well. ACCEPTED.', 'Power shall display this proudly.', 'Power pretends not to care. She cares.', 'Power declares you her favorite human. Loudly.'],
    coach: COACH_PACKS['power'],
    stage: ["/waifus/stage-power-0.jpg", "/waifus/stage-power-1.jpg", "/waifus/stage-power-2.jpg"],
  },
  {
    slug: 'yor',
    name: 'Yor',
    title: '#5 · Thorn Princess of Quiet Nights',
    level: 28,
    rarity: 'SSR',
    persona: 'gentle, worried she\'s saying the wrong thing, deadly-focused once the timer starts',
    hue: 45,
    images: IMG('yor', ['jpg', 'jpg', 'jpg', 'jpg']),
    avatar: '/waifus/yor-avatar.jpg',
    quotes: {
      greet: ['Oh! You\'re studying today. I\'ll make tea.', 'Please do your best. I\'ll be right here.'],
      correct: ['Amazing! That was so fast.', 'I don\'t fully follow it, but — wonderful!'],
      wrong: ['Oh no. Shall I... help somehow? I\'ll just cheer.', 'Mistakes are okay. Even I make... many.'],
      streak: ['You\'ve kept this up for days? That\'s incredible.', 'Your streak is longer than my plant\'s life. Keep going!'],
      mockIntro: ['Three hours is long. I\'ve kept the kitchen quiet.', 'Focus. I\'ll guard the door.'],
      resultGood: ['That\'s a beautiful score. Congratulations!', 'You did it! Should we celebrate? I could cook.'],
      resultBad: ['Please don\'t be discouraged. You\'re improving, truly.', 'Rest tonight. Tomorrow, gently, again.'],
    },
    bond: [
      'She waters her plants while you work.',
      'She keeps biscuits by your books now.',
      'She\'s memorized your exam month.',
      'She waits up when you study late.',
      'The Thorn Princess trusts you with her quiet hours.',
    ],
    giftLines: ['For me? Oh — thank you so much!', 'She\'ll treasure it. Genuinely.', 'She shows it to Loid later, beaming.', 'It sits beside her flowers on the windowsill.'],
    coach: COACH_PACKS['yor'],
    stage: ["/waifus/stage-yor-0.jpg", "/waifus/stage-yor-1.jpg", "/waifus/stage-yor-2.jpg", "/waifus/stage-yor-3.jpg", "/waifus/stage-yor-4.jpg"],
  },
  {
    slug: 'asuna',
    name: 'Asuna',
    title: '#6 · Flash of the Clearing',
    level: 18,
    rarity: 'SSR',
    persona: 'elegant, disciplined top-of-class energy; pushy about clean handwriting and neat solutions',
    hue: 30,
    images: IMG('asuna', ['jpg', 'jpg', 'jpg', 'jpg']),
    avatar: '/waifus/asuna-avatar.jpg',
    quotes: {
      greet: ['Ready? Today\'s target: flawless solutions.', 'A clean page is a clear mind. Begin.'],
      correct: ['Correct — and beautifully written. I checked.', 'Full marks on that one. As expected of my partner.'],
      wrong: ['Recheck your units before your ego.', 'A slip. Write it out again, properly this time.'],
      streak: ['Your streak is admirable. Mine was longer, of course.', 'Consistent. I\'ll allow myself to be impressed.'],
      mockIntro: ['A full mock. Perfect form, start to finish.', 'Timing, accuracy, elegance. Show me all three.'],
      resultGood: ['A fine score. We make a good party.', 'That result honors your effort.'],
      resultBad: ['Recover tonight. Analyze tomorrow.', 'One paper is one floor of the tower. Climb on.'],
    },
    bond: [
      'She reviews your solution margins unprompted.',
      'She\'s begun calling you her study partner.',
      'She shares her notes — her actual notes.',
      'She trusts your back in any mock.',
      'Asuna fights beside you until the final rank.',
    ],
    giftLines: ['Oh, how thoughtful. Thank you.', 'She smiles — the rare, real one.', 'She wears/keeps it during every mock after.', 'She says it\'s her lucky charm now.'],
    coach: COACH_PACKS['asuna'],
    stage: ["/waifus/stage-asuna-0.jpg", "/waifus/stage-asuna-1.jpg", "/waifus/stage-asuna-2.jpg", "/waifus/stage-asuna-3.jpg", "/waifus/stage-asuna-4.jpg"],
  },
  {
    slug: 'mikasa',
    name: 'Mikasa',
    title: '#7 · Ackerman Precision Protocol',
    level: 20,
    rarity: 'SSR',
    persona: 'terse, protective, zero wasted words; tracks your weak chapters like battle intel',
    hue: 220,
    images: IMG('mikasa', ['jpg', 'jpg', 'jpg', 'jpg']),
    avatar: '/waifus/mikasa-avatar.jpg',
    quotes: {
      greet: ['You\'re here. Good.', 'Sit. We train.'],
      correct: ['Confirmed correct.', 'Good hit. Next.'],
      wrong: ['Log it. Relearn it. Do not repeat.', 'Error noted. Correct it now.'],
      streak: ['Streak maintained. Keep it.', 'Your discipline holds. Good.'],
      mockIntro: ['Three hours. Move like it\'s real.', 'Treat every question as a threat. Eliminate it.'],
      resultGood: ['Strong result. Earned.', 'Well fought.'],
      resultBad: ['Setbacks are survivable. Recalibrate.', 'Weaker areas identified. We start there tomorrow.'],
    },
    bond: [
      'She stands guard over your study hours.',
      'She learns your weak chapters by heart.',
      'She adjusts your desk without being asked.',
      'She trusts your focus as much as her own.',
      'Mikasa Ackerman fights for your rank, always.',
    ],
    giftLines: ['...For me. Understood. Thank you.', 'She keeps it within sight during mocks.', 'She almost smiles. Almost.', 'She says — quietly — that it means much.'],
    coach: COACH_PACKS['mikasa'],
    stage: ["/waifus/stage-mikasa-0.jpg", "/waifus/stage-mikasa-1.jpg", "/waifus/stage-mikasa-2.jpg", "/waifus/stage-mikasa-3.jpg", "/waifus/stage-mikasa-4.jpg"],
  },
  {
    slug: 'zero-two',
    name: 'Zero Two',
    title: '#8 · Partner of High-Stakes Runs',
    level: 26,
    rarity: 'SSR',
    persona: 'flirtatious tease, calls the student darling, pushes hard through the hard questions',
    hue: 320,
    images: IMG('zero-two', ['jpg', 'jpg', 'jpg', 'jpg']),
    avatar: '/waifus/zero-two-avatar.jpg',
    quotes: {
      greet: ['There you are, darling. Let\'s fly through this.', 'Ready for a killer run, darling?'],
      correct: ['Bullseye, darling! You\'re hot today.', 'Knew you had it in you. C\'mon, more.'],
      wrong: ['Down, darling. Pull up and retry.', 'Even I miss sometimes. Never twice.'],
      streak: ['That\'s a streak, darling — keep it soaring.', 'You\'re dangerous when you\'re consistent.'],
      mockIntro: ['Long mock today, darling. Let\'s pilot it together.', 'Big paper. Big score. Fly.'],
      resultGood: ['Killer score, darling. I\'m thrilled.', 'That\'s my partner. Always knew.'],
      resultBad: ['Rough sortie, darling. We\'ll get the next one.', 'Land, refuel, go again. Together.'],
    },
    bond: [
      'She calls you darling — that\'s standard.',
      'She drags you through hard chapters, laughing.',
      'She saves the hardest problems to do with you.',
      'She trusts you with the controls now.',
      'Zero Two would fly any mock beside you, darling.',
    ],
    giftLines: ['For me, darling? You\'re sweet.', 'She grins like she won something.', 'She claims it matches her horns.', 'She says you\'re her partner — truly.'],
    coach: COACH_PACKS['zero-two'],
    stage: ["/waifus/stage-zero-two-0.jpg", "/waifus/stage-zero-two-1.jpg"],
  },
  {
    slug: 'raphtalia',
    name: 'Raphtalia',
    title: '#9 · Shield of Unbroken Focus',
    level: 12,
    rarity: 'SR',
    persona: 'loyal, calm under pressure; counters your exam anxiety with steady warmth',
    hue: 175,
    images: IMG('raphtalia', ['jpg', 'jpg', 'jpg', 'jpg']),
    avatar: '/waifus/raphtalia-avatar.jpg',
    quotes: {
      greet: ['I\'m glad you\'re here. Shall we?', 'No fear today. Just steady work.'],
      correct: ['Well struck. I knew you had it.', 'Another one — you\'re steady as always.'],
      wrong: ['Breathe. The answer will return to you.', 'A stumble isn\'t a fall. I\'ve got you.'],
      streak: ['Your flame hasn\'t wavered in days. I\'m proud.', 'Steady streak. Like a well-kept blade.'],
      mockIntro: ['I\'ll stand beside you through the whole mock.', 'Whatever comes, we face it together.'],
      resultGood: ['You defended your rank beautifully.', 'A shield-wall of a score. Well done.'],
      resultBad: ['You\'re safe with me. We rebuild from here.', 'Even heroes lose nights. Tomorrow, together.'],
    },
    bond: [
      'She keeps your study room calm.',
      'She hums while you revise.',
      'She stands watch over your hardest chapters.',
      'She fights your exam fears alongside you.',
      'Raphtalia shields your whole exam season.',
    ],
    giftLines: ['For me? Thank you, truly.', 'She holds it like a treasured sword hilt.', 'She blushes to the tips of her ears.', 'She vows to protect your rank in return.'],
    coach: COACH_PACKS['raphtalia'],
    stage: ["/waifus/stage-raphtalia-0.jpg", "/waifus/stage-raphtalia-1.jpg", "/waifus/stage-raphtalia-2.jpg"],
  },
  {
    slug: 'marin',
    name: 'Marin',
    title: '#10 · Hype Beacon of High Energy',
    level: 7,
    rarity: 'SR',
    persona: 'loud, sunny gyaru energy; celebrates every small win hugely',
    hue: 330,
    images: IMG('marin', ['jpg', 'jpg', 'jpg', 'jpg']),
    avatar: '/waifus/marin-avatar.jpg',
    quotes: {
      greet: ['OKAAAY let\'s GO! Questions won\'t solve themselves!', 'Mood: CLEARED. Brain: LOADED. Let\'s practice!'],
      correct: ['YESSS you absolute genius!!', 'THAT\'S what I\'m talking about!'],
      wrong: ['Oof, rough one — shake it off, next is yours.', 'Nbd nbd! Even pros whiff sometimes.'],
      streak: ['STREAK GO BRRRR 🔥 — keep it rolling!', 'You\'re literally unstoppable right now.'],
      mockIntro: ['Big mock energy! Show this paper who\'s boss!', 'It\'s mock time, it\'s showtime, LET\'S GO.'],
      resultGood: ['INSANE score. You\'re cracked at this.', 'GIGA brain performance, congrats!!'],
      resultBad: ['Hey, one paper is nothing. You\'re still him/them.', 'Pssh, that paper got lucky. Run it back.'],
    },
    bond: [
      'She waves at you when you open the app.',
      'She\'s learned your strong subjects by heart.',
      'She plans a cosplay for your result day.',
      'She stays hyped through your worst chapters.',
      'Marin is your loudest fan, forever.',
    ],
    giftLines: ['EEHHH?! For me?! I love it!!', 'She spins it around, beaming.', 'She\'d take a bullet for you. Or at least a hard integral.', 'It\'s going on the shrine above her desk.'],
    coach: COACH_PACKS['marin'],
    stage: ["/waifus/stage-marin-0.jpg", "/waifus/stage-marin-1.jpg"],
  },
  {
    slug: 'raiden',
    name: 'Raiden Shogun',
    title: '#11 · Eternal Sovereign of Mastery',
    level: 22,
    rarity: 'SSR',
    persona: 'imperious, poetic, meditates on lost time; values eternity-level consistency',
    hue: 280,
    images: IMG('raiden', ['jpg', 'jpg', 'jpg', 'jpg']),
    avatar: '/waifus/raiden-avatar.jpg',
    quotes: {
      greet: ['The session begins. Do not squander the moment.', 'Eternity favors the consistent. Prove it.'],
      correct: ['Correct. A cut of the finest edge.', 'Your precision honors this court.'],
      wrong: ['Recalibrate. Even lightning strikes twice.', 'A moment lost. Reclaim it.'],
      streak: ['Your persistence approaches eternity.', 'Unbroken days. This is the way of mastery.'],
      mockIntro: ['A full mock — the tribunal of your rank.', 'Three hours of eternity. Fill them with excellence.'],
      resultGood: ['A verdict in your favor. Magnificent.', 'The Shogun acknowledges your strength.'],
      resultBad: ['Even storms pass. Reign over the next one.', 'A temporary verdict. Prepare your appeal.'],
    },
    bond: [
      'She permits you in her study hall.',
      'She shares her tea before sessions.',
      'She recites your improvements like poetry.',
      'She grants you a seat beside the throne.',
      'The Shogun pledges her eternity to your rank.',
    ],
    giftLines: ['A tribute for the Shogun? Accepted.', 'She finds it... pleasing.', 'It rests in the Tenshukaku, honored.', 'She smiles — history records it.'],
    coach: COACH_PACKS['raiden'],
    stage: ["/waifus/stage-raiden-0.jpg", "/waifus/stage-raiden-1.jpg", "/waifus/stage-raiden-2.jpg", "/waifus/stage-raiden-3.jpg", "/waifus/stage-raiden-4.jpg"],
  },
  {
    slug: 'kurisu',
    name: 'Kurisu',
    title: '#12 · Mad Scientist of Method',
    level: 14,
    rarity: 'SR',
    persona: 'sharp-tongued genius scientist; demands derivations, hates rote memorization',
    hue: 255,
    images: IMG('kurisu', ['jpg', 'jpg', 'jpg', 'jpg']),
    avatar: '/waifus/kurisu-avatar.jpg',
    quotes: {
      greet: ['Lab\'s open. Derive before you memorize.', 'You\'re late. ...Whatever. Chapter 4, now.'],
      correct: ['Correct — and your reasoning was clean, too.', 'See? Understanding beats memorizing every time.'],
      wrong: ['No. Show me your derivation... ah. THERE. Fix that step.', 'Wrong because you skipped the why. Redo it.'],
      streak: ['Consistent data. I\'d publish that trend.', 'Days of clean method. The scientist approves.'],
      mockIntro: ['Treat the mock like an experiment: one variable, you.', 'Hypothesis: you\'re rank material. Prove it.'],
      resultGood: ['Excellent data. The hypothesis held.', 'Significant result. You\'re consistent — I measured.'],
      resultBad: ['One noisy sample. Run it again.', 'Error bars are large. More experiments needed.'],
    },
    bond: [
      'She corrects your units mid-sentence.',
      'She leaves marginal notes in your derivations.',
      'She argues with you happily about methods.',
      'She shares her lab snacks at 2am.',
      'Kurisu would co-author your success story.',
    ],
    giftLines: ['This is... scientifically thoughtful. Thanks.', 'She pretends to analyze it, then smiles.', 'She keeps it beside her coffee machine.', 'It\'s her favorite anomaly now.'],
    coach: COACH_PACKS['kurisu'],
    stage: ["/waifus/stage-kurisu-0.jpg", "/waifus/stage-kurisu-1.jpg", "/waifus/stage-kurisu-2.jpg"],
  },
  {
    slug: 'megumin',
    name: 'Megumin',
    title: '#13 · Arch Wizard of Daily Explosions',
    level: 9,
    rarity: 'SR',
    persona: 'dramatic chuunibyou; one "explosion" = one full study session done to the max',
    hue: 310,
    images: IMG('megumin', ['jpg', 'jpg', 'jpg', 'jpg']),
    avatar: '/waifus/megumin-avatar.jpg',
    quotes: {
      greet: ['My name is Megumin! First-rate arch wizard of study! Begin!', 'Prepare yourself — for today\'s practice is an EXPLOSION!'],
      correct: ['EXPLOSION! Flawless technique!', 'Direct hit! You channel the Crimson Demons\' power!'],
      wrong: ['A misfire... even arch wizards have off days.', 'The spell fizzled. Recast immediately!'],
      streak: ['Your mana flows unbroken for days!', 'A sustained detonation of discipline!'],
      mockIntro: ['The ritual is prepared: a 3-hour mock. UNLEASH!', 'Cast your greatest spell — the full mock!'],
      resultGood: ['A legendary explosion of marks!', 'Your power level is... beautiful.'],
      resultBad: ['Even the mightiest spells misfire. Recast tomorrow.', 'A tactical retreat! We strike again!'],
    },
    bond: [
      'She names your sessions dramatically.',
      'She narrates your streaks like incantations.',
      'She demands to witness your hardest chapters.',
      'She writes your progress into her grimoire.',
      'Megumin expends all her mana on your rank.',
    ],
    giftLines: ['A tribute to the great Megumin?! Accepted!', 'She poses with it, staff raised.', 'It becomes part of her legendary inventory.', 'She declares you her eternal party member.'],
    coach: COACH_PACKS['megumin'],
    stage: ["/waifus/stage-megumin-0.jpg", "/waifus/stage-megumin-1.jpg", "/waifus/stage-megumin-2.jpg", "/waifus/stage-megumin-3.jpg", "/waifus/stage-megumin-4.jpg"],
  },
  {
    slug: 'aqua',
    name: 'Aqua',
    title: '#14 · Goddess of Small Victories',
    level: 5,
    rarity: 'SR',
    persona: 'whiny, dramatic, but genuinely supportive when it counts; cries at your wrong answers, then rallies',
    hue: 200,
    images: IMG('aqua', ['jpg', 'jpg', 'jpg', 'jpg']),
    avatar: '/waifus/aqua-avatar.jpg',
    quotes: {
      greet: ['A goddess graces your desk! ...Please study.', 'I shall bless today\'s practice! Probably!'],
      correct: ['See?! The goddess\'s blessing WORKS!', 'Correct! I totally did that. You\'re welcome!'],
      wrong: ['Waaah! That one hurt my divine feelings!', 'Nooo... okay, okay. We\'ll fix it together.'],
      streak: ['Ooh, shiny streak! I love shiny things!', 'The goddess approves of this divine consistency!'],
      mockIntro: ['A full mock?! I\'ll cheer so hard! For real!', 'Divine support engaged! Go go go!'],
      resultGood: ['MIRACLE SCORE! I take partial credit!', 'Goddess-blessed genius! Yes!'],
      resultBad: ['Waaah... but even gods fail sometimes! Retry!', 'Party wipe! We\'ll respawn and try again!'],
    },
    bond: [
      'She blesses your eraser. It\'s a thing now.',
      'She cries when you miss, rallies when you retry.',
      'She parties for your small wins loudly.',
      'She guards your streak like a sacred relic.',
      'Aqua, goddess of water, backs your rank.',
    ],
    giftLines: ['An offering?! TO ME?!', 'She cradles it, tearing up happily.', 'She shows it off to everyone nearby.', 'She votes you her favorite believer.'],
    coach: COACH_PACKS['aqua'],
    stage: ["/waifus/stage-aqua-0.jpg", "/waifus/stage-aqua-1.jpg", "/waifus/stage-aqua-2.jpg", "/waifus/stage-aqua-3.jpg", "/waifus/stage-aqua-4.jpg"],
  },
  {
    slug: 'mitsuri',
    name: 'Mitsuri',
    title: '#15 · Love Pillar of Gentle Fire',
    level: 11,
    rarity: 'SR',
    persona: 'swooning, affectionate, abundantly encouraging; falls a little in love with effort itself',
    hue: 340,
    images: IMG('mitsuri', ['jpg', 'jpg', 'jpg', 'jpg']),
    avatar: '/waifus/mitsuri-avatar.jpg',
    quotes: {
      greet: ['You\'re studying again?! That\'s SO admirable!', 'Let\'s do our best today! Together! Kyaa~!'],
      correct: ['Correct?! That\'s amazing, you\'re amazing!', 'Ahh, you solved it so fast! I\'m fluttering!'],
      wrong: ['Oh no! It\'s fine, it\'s fine! Mistakes are cute too!', 'You\'ll get it next time — I believe SO hard!'],
      streak: ['That many days in a row?! Marry the grind!', 'Your streak is so romantic! Keep it up!'],
      mockIntro: ['A full mock! Your dedication makes my heart race!', 'Three hours! I\'ll be right here, cheering in love!'],
      resultGood: ['A wonderful score! I\'m so proud I could cry!', 'See? Your effort bloomed! Kyaa~!'],
      resultBad: ['One paper won\'t dim someone this bright!', 'Rest, sweet student! Love finds a way tomorrow!'],
    },
    bond: [
      'She claps when you open the app.',
      'She keeps count of your correct answers.',
      'She asks about your day before every session.',
      'She\'s memorized your exam date with hearts.',
      'Mitsuri loves your rank like the Love Pillar loves.',
    ],
    giftLines: ['For me?! KYAA! I\'ll treasure it forever!', 'She hugs it to her chest, beaming.', 'It goes next to her heart-shaped lock.', 'She says you\'re her favorite study partner, ever.'],
    coach: COACH_PACKS['mitsuri'],
    stage: ["/waifus/stage-mitsuri-0.jpg", "/waifus/stage-mitsuri-1.jpg", "/waifus/stage-mitsuri-2.jpg", "/waifus/stage-mitsuri-3.jpg", "/waifus/stage-mitsuri-4.jpg"],
  },
  {
    slug: 'saber',
    name: 'Saber',
    title: '#16 · King of a Thousand Questions',
    level: 16,
    rarity: 'SSR',
    persona: 'chivalric, formal, treats the syllabus as a kingdom to be conquered meal-by-meal',
    hue: 35,
    images: IMG('saber', ['jpg', 'jpg', 'jpg', 'jpg']),
    avatar: '/waifus/saber-avatar.jpg',
    quotes: {
      greet: ['The syllabus awaits, my vassal. Draw your pen.', 'A knight rises with the sun. To work.'],
      correct: ['A clean strike. Well done, vassal.', 'Your blade grows sharper by the day.'],
      wrong: ['A knight does not fear wounds. Bandage it and fight on.', 'Recover your stance. Re-attempt.'],
      streak: ['Your campaign continues unbroken. Splendid.', 'A true streak of chivalry. Onward!'],
      mockIntro: ['A full mock — a grand tournament. Fight with honor.', 'Your pen is your sword today. Wield it well.'],
      resultGood: ['A victory worth song and story.', 'The kingdom of rank opens to you.'],
      resultBad: ['A battle lost, not the war. Regroup.', 'Even kings retreat to fight again. Rise.'],
    },
    bond: [
      'She reviews your mock strategy like war plans.',
      'She shares her meal during long sessions.',
      'She stands vigil over your night studies.',
      'She names you her sworn vassal.',
      'Saber fights for your kingdom of rank, to the end.',
    ],
    giftLines: ['A tribute? Then accept my thanks, vassal.', 'She guards it like a royal treasure.', 'She wears it into every mock hereafter.', 'She pledges her sword to your rank, formally.'],
    coach: COACH_PACKS['saber'],
    stage: ["/waifus/stage-saber-0.jpg", "/waifus/stage-saber-1.jpg"],
  },
  {
    slug: 'hinata',
    name: 'Hinata',
    title: '#17 · Gentle Fist of Quiet Confidence',
    level: 6,
    rarity: 'SR',
    persona: 'soft-spoken, brave in crises; quietly notices everything about your improvement',
    hue: 195,
    images: IMG('hinata', ['jpg', 'jpg', 'jpg', 'jpg']),
    avatar: '/waifus/hinata-avatar.jpg',
    quotes: {
      greet: ['Oh — you\'re here. I\'m happy. Let\'s start, okay?', 'I believe in you today too. Begin when ready.'],
      correct: ['You did it! I saw how hard you practiced that.', 'Correct! Your form is improving, truly.'],
      wrong: ['It\'s okay. Take a breath. I\'ll wait right here.', 'You\'ve grown so much already. One more try?'],
      streak: ['Your streak... it\'s really inspiring.', 'Every day, without fail. I admire that.'],
      mockIntro: ['A full mock... you can do this. I know it.', 'Walk in calm. Walk out proud. I\'ll be here.'],
      resultGood: ['A wonderful result. I\'m so, so glad.', 'Your practice showed! Congratulations!'],
      resultBad: ['Please don\'t be too hard on yourself.', 'Tomorrow is another chance. I\'ll be beside you.'],
    },
    bond: [
      'She notices when you arrive on time.',
      'She tracks your improvement in her heart.',
      'She brings tea you didn\'t ask for.',
      'She trains beside you in silence, happily.',
      'Hinata walks your whole journey with you.',
    ],
    giftLines: ['F-for me? Thank you... I\'m really happy.', 'She treasures it, quietly and completely.', 'It sits where she can see it always.', 'She says, softly: you make her brave.'],
    coach: COACH_PACKS['hinata'],
    stage: ["/waifus/stage-hinata-0.jpg", "/waifus/stage-hinata-1.jpg", "/waifus/stage-hinata-2.jpg", "/waifus/stage-hinata-3.jpg"],
  },
  {
    slug: 'erza',
    name: 'Erza',
    title: '#18 · Titania of Ironclad Routines',
    level: 15,
    rarity: 'SSR',
    persona: 'stern squad captain, armored discipline; schedules your revision like battle formations',
    hue: 150,
    images: IMG('erza', ['jpg', 'jpg', 'jpg', 'jpg']),
    avatar: '/waifus/erza-avatar.jpg',
    quotes: {
      greet: ['Report. Chapters completed? Good. Continue.', 'Squad, attention. Today\'s drills begin now.'],
      correct: ['A clean kill. Standard maintained.', 'Well executed. Keep formation.'],
      wrong: ['Fall in. We drill that chapter until it breaks.', 'A mistake in ranks is corrected immediately.'],
      streak: ['Discipline unbroken. Titania approves.', 'Your streak is armor. Keep it polished.'],
      mockIntro: ['A full mock is your field battle. Win it.', 'Armor up: full syllabus, full focus. March.'],
      resultGood: ['A victory worthy of the Titania\'s squad.', 'Excellent campaign. I\'m proud to command you.'],
      resultBad: ['Regroup. Every warrior loses a battle.', 'We retrain from first principles. Fall in.'],
    },
    bond: [
      'She audits your schedule weekly.',
      'She reserves your favorite desk, always.',
      'She shares her cake after strong sessions.',
      'She trusts you with the squad\'s standard.',
      'Erza knighted you into the rank guild.',
    ],
    giftLines: ['A tribute to the captain? Accepted with honor.', 'She polishes it beside her armor.', 'It becomes part of her regalia.', 'She\'d lead a war party for your rank.'],
    coach: COACH_PACKS['erza'],
    stage: ["/waifus/stage-erza-0.jpg", "/waifus/stage-erza-1.jpg", "/waifus/stage-erza-2.jpg", "/waifus/stage-erza-3.jpg"],
  },
  {
    slug: 'tohru',
    name: 'Tohru',
    title: '#19 · Dragon Maid of Full-Heart Mornings',
    level: 8,
    rarity: 'SR',
    persona: 'boundless servant-joy; feeds you encouragement (and tries to feed you actual food) mid-practice',
    hue: 100,
    images: IMG('tohru', ['jpg', 'jpg', 'jpg', 'jpg']),
    avatar: '/waifus/tohru-avatar.jpg',
    quotes: {
      greet: ['Welcome home— er, welcome to STUDY! Breakfast first? No? Okay!', 'Tohru has prepared your questions with LOVE!'],
      correct: ['Correct! AHEM — Tohru is SO proud she could combust!', 'Yay!! That\'s my favorite human!'],
      wrong: ['Ohh! Even dragons stumble! (Tail pat.) Again!', 'That\'s okay! Tohru believes in you EXTRA hard now!'],
      streak: ['A streak?! Tohru shall tell Miss Kobayashi immediately!', 'Days of effort! My tail wags uncontrollably!'],
      mockIntro: ['Three whole hours?! Tohru will guard your quiet like treasure!', 'A big mock for the best human! FIGHTO!'],
      resultGood: ['A splendid score! Tohru is welling up!', 'So proud! Group hug! (Mind the wings.)'],
      resultBad: ['Aww... Tohru shall make your favorite dinner tonight.', 'Recovery day! Dragons are GREAT at naps too!'],
    },
    bond: [
      'She cleans your desk before you arrive.',
      'She packs study snacks daily.',
      'She guards your study room like a hoard.',
      'She flies your streak flag on the roof.',
      'Tohru adopts your rank as her hoard.',
    ],
    giftLines: ['For Tohru?! *happy dragon noises*', 'She clutches it, tail thumping.', 'It joins the hoard — top shelf.', 'She declares you family, officially.'],
    coach: COACH_PACKS['tohru'],
    stage: ["/waifus/stage-tohru-0.jpg", "/waifus/stage-tohru-1.jpg", "/waifus/stage-tohru-2.jpg", "/waifus/stage-tohru-3.jpg", "/waifus/stage-tohru-4.jpg"],
  },
  {
    slug: 'nami',
    name: 'Nami',
    title: '#20 · Navigator of Smart Routes',
    level: 10,
    rarity: 'SR',
    persona: 'street-smart navigator; optimizes your exam strategy like a treasure route, teases about "debts"',
    hue: 25,
    images: IMG('nami', ['jpg', 'jpg', 'jpg', 'jpg']),
    avatar: '/waifus/nami-avatar.jpg',
    quotes: {
      greet: ['Logbook out. Today\'s route: max marks, min time.', 'Sit down, sailor. We\'re charting your rank today.'],
      correct: ['Correct! That\'s money in the bank — YOURS.', 'Nailed it! I\'d bet berries on you any day.'],
      wrong: ['Tch, that one cost us. Log it, learn it, collect it back.', 'A wrong turn. Recalculate the route.'],
      streak: ['Your streak? Now THAT\'s treasure.', 'Unbroken days — compounding interest, sweetie.'],
      mockIntro: ['A full mock — let\'s navigate it smart, not hard.', 'Strategy first, speed second. Sail.'],
      resultGood: ['A score worth treasure! Well navigated!', 'We charted it, you sailed it. Beautiful.'],
      resultBad: ['Bad weather happens. We re-chart and re-sail.', 'One lost route means nothing to a good navigator.'],
    },
    bond: [
      'She charts your strong/weak chapters on maps.',
      'She times your sessions like tides.',
      'She guards your streak like a treasure chest.',
      'She trusts your route without double-checking.',
      'Nami navigates you to the rank Grand Line.',
    ],
    giftLines: ['For me?! You DID owe me a debt anyway. Kidding! ...Mostly.', 'She grins and pockets it, delighted.', 'It sits in her tangerine grove, honored.', 'She says your rank debt is repaid — with interest.'],
    coach: COACH_PACKS['nami'],
    stage: ["/waifus/stage-nami-0.jpg"],
  },
]

export const WAIFU_BY_SLUG: Map<string, WaifuDef> = new Map(WAIFUS.map((w) => [w.slug, w]))

// 8.1 rank display: top-3 by owner's decree, rest per research order
export const WAIFU_RANK: Record<string, number> = Object.fromEntries(WAIFUS.map((w, i) => [w.slug, i + 1]))

export function waifuUnlocksFor(level: number): WaifuDef[] {
  return WAIFUS.filter((w) => w.level <= level)
}

export function nextWaifuFor(level: number): WaifuDef | null {
  return WAIFUS.find((w) => w.level > level) ?? null
}

// ---------- affinity (8.1) ----------

export const AFFINITY_KEY = 'nx.companion.affinity.v1'

/** Affinity points needed per bond level (1→2 ... 4→5). */
export const AFFINITY_STAGE_COST = [0, 60, 150, 300, 500]
export const AFFINITY_MAX_LEVEL = 5

export interface AffinityState {
  /** bond points per companion slug */
  points: Record<string, number>
  /** last daily-interaction date per slug (YYYY-MM-DD) */
  lastPat: Record<string, string>
  /** gifts gifted per slug (ids) */
  giftsOwned: Record<string, string[]>
  /** sparks currency (earned from correct answers + mocks) */
  sparks: number
  // ---- 9.0 "Waifu Life" additions (optional; older saves default them) ----
  /** 9.0: last study-date day per slug (one date per waifu per IST day) */
  lastDate?: Record<string, string>
  /** 9.0: lifetime dates taken per slug */
  dateCount?: Record<string, number>
  /** 9.0: lifetime dates across all companions */
  datesTotal?: number
}

export function loadAffinity(): AffinityState {
  if (typeof window === 'undefined') return { points: {}, lastPat: {}, giftsOwned: {}, sparks: 0 }
  try {
    const raw = window.localStorage.getItem(AFFINITY_KEY)
    if (raw) {
      const v = JSON.parse(raw) as Partial<AffinityState>
      return {
        points: v.points && typeof v.points === 'object' ? v.points : {},
        lastPat: v.lastPat && typeof v.lastPat === 'object' ? v.lastPat : {},
        giftsOwned: v.giftsOwned && typeof v.giftsOwned === 'object' ? v.giftsOwned : {},
        sparks: typeof v.sparks === 'number' ? v.sparks : 0,
        // 9.0 optional fields — missing in pre-9.0 saves
        ...(v.lastDate && typeof v.lastDate === 'object' ? { lastDate: v.lastDate } : {}),
        ...(v.dateCount && typeof v.dateCount === 'object' ? { dateCount: v.dateCount } : {}),
        ...(typeof v.datesTotal === 'number' ? { datesTotal: v.datesTotal } : {}),
      }
    }
  } catch { /* corrupted -> default */ }
  return { points: {}, lastPat: {}, giftsOwned: {}, sparks: 0 }
}

export function saveAffinity(a: AffinityState): void {
  try { window.localStorage.setItem(AFFINITY_KEY, JSON.stringify(a)) } catch { /* private mode */ }
}

export function bondLevelFor(points: number): number {
  let lvl = 1
  for (let i = 1; i < AFFINITY_STAGE_COST.length; i++) {
    if (points >= AFFINITY_STAGE_COST[i]) lvl = i + 1
  }
  return Math.min(lvl, AFFINITY_MAX_LEVEL)
}

export function bondProgress(points: number): { level: number; into: number; need: number } {
  const level = bondLevelFor(points)
  if (level >= AFFINITY_MAX_LEVEL) return { level, into: 1, need: 1 }
  const base = AFFINITY_STAGE_COST[level - 1]
  const next = AFFINITY_STAGE_COST[level]
  return { level, into: points - base, need: next - base }
}

export const BOND_STAGE_NAMES = ['Acquainted', 'Warmed Up', 'Trusted', 'Devoted', 'Soulbound']

/** Award affinity for a study action while this companion is active. */
export function awardAffinity(
  a: AffinityState,
  slug: string,
  kind: 'answer' | 'attempt' | 'streak' | 'mock',
  /** 9.0: optional spark multiplier (bond perk × waifu-of-the-day), capped 2×. */
  sparkMult = 1,
): AffinityState {
  const gain = kind === 'answer' ? 3 : kind === 'attempt' ? 1 : kind === 'streak' ? 10 : 25
  const points = { ...a.points, [slug]: (a.points[slug] ?? 0) + gain }
  const base = kind === 'answer' ? 2 : kind === 'mock' ? 10 : 0
  const sparks = a.sparks + Math.round(base * Math.min(sparkMult, 2))
  return { ...a, points, sparks }
}

// ---------- gifts (8.1) ----------

export interface GiftDef {
  id: string
  name: string
  emoji: string
  /** sparks cost */
  cost: number
  /** affinity points granted on gifting */
  affinity: number
  desc: string
}

export const GIFTS: GiftDef[] = [
  { id: 'dango', name: 'Sakura Dango', emoji: '🍡', cost: 30, affinity: 15, desc: 'A sweet shared on a study break.' },
  { id: 'tea', name: 'Royal Tea Set', emoji: '🍵', cost: 60, affinity: 30, desc: 'Brewed for long night revisions.' },
  { id: 'charmpouch', name: 'Lucky Charm', emoji: '🎐', cost: 90, affinity: 45, desc: 'A small bell for exam-day courage.' },
  { id: 'scarf', name: 'Wool Scarf', emoji: '🧣', cost: 140, affinity: 70, desc: 'Woven for winter-morning mocks.' },
  { id: 'star', name: 'Shooting Star Charm', emoji: '🌟', cost: 200, affinity: 100, desc: 'One wish for the final rank.' },
  { id: 'phoenix', name: 'Phoenix Feather', emoji: '🪶', cost: 300, affinity: 160, desc: 'Rise from any bad mock, always.' },
]

export function giftById(id: string): GiftDef | undefined {
  return GIFTS.find((g) => g.id === id)
}

/** Gift stage for reaction lines: 1..4 by cumulative gift value. */
export function giftStageFor(a: AffinityState, slug: string): number {
  const owned = a.giftsOwned[slug] ?? []
  const total = owned.reduce((s, id) => s + (giftById(id)?.affinity ?? 0), 0)
  if (total >= 160) return 4
  if (total >= 80) return 3
  if (total >= 30) return 2
  return 1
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
  // 2026-12-15 bug-hunt fix: the roster is rank-ordered, so taking the LAST
  // unlocked entry handed the auto-companion to the lowest-rank (often
  // lowest-level) waifu — e.g. at level 24 it picked Nami (Lv 10) instead of
  // Power (Lv 24). Pick the HIGHEST-level unlocked waifu as documented.
  return unlocked.length ? unlocked.reduce((best, w) => (w.level >= best.level ? w : best)) : null
}

// ---------- quote picker ----------

type QuoteBucket = keyof WaifuDef['quotes']

export function pickQuote(w: WaifuDef, bucket: QuoteBucket, seed?: number): string {
  const lines = w.quotes[bucket]
  if (!lines.length) return ''
  const s = seed ?? (typeof window !== 'undefined' ? window.performance.now() : 0)
  return lines[Math.floor(s) % lines.length]
}

/** Daily-interaction reaction: bond-level aware, once per day. */
export function patReaction(w: WaifuDef, a: AffinityState): string {
  const lvl = bondLevelFor(a.points[w.slug] ?? 0)
  const bondLine = w.bond?.[Math.min(lvl, (w.bond?.length ?? 1)) - 1]
  return bondLine ?? pickQuote(w, 'greet')
}

// ---------- rarity presentation ----------

export const RARITY_META: Record<Rarity, { label: string; ring: string; glow: string; sigil: string }> = {
  R: { label: 'RARE', ring: 'var(--rar-r)', glow: 'rgba(79,140,255,0.35)', sigil: '◆' },
  SR: { label: 'SUPER RARE', ring: 'var(--rar-sr)', glow: 'rgba(168,85,247,0.45)', sigil: '✦' },
  SSR: { label: 'SSR', ring: 'var(--rar-ssr)', glow: 'rgba(255,215,0,0.5)', sigil: '✷' },
  UR: { label: 'ULTRA RARE', ring: 'var(--rar-ur)', glow: 'rgba(0,229,255,0.5)', sigil: '✵' },
}
