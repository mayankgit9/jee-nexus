// Practice with Makima — the single practice companion. No level/unlock
// gating: Makima supervises every aspirant from question one.
//
// IMAGE DROP-IN: Mayank's new Makima images go in public/makima/ with the
// filenames below (see public/makima/README.md). Replacing the files needs
// no code change; add more poses by listing them here.

/** Practice with Makima is parked for now (Mayank, 2026-12-17): nav, hero,
 *  dock and route are hidden; code/assets kept for later re-enable. */
export const MAKIMA_PRACTICE_ENABLED = false

export const MAKIMA = {
  slug: 'makima',
  name: 'Makima',
  title: 'Control Devil of Perfect Discipline',
  avatar: '/makima/makima-avatar.jpg',
  portrait: '/makima/makima-portrait.jpg',
  eyesBanner: '/makima/makima-eyes.jpg',
  manga: '/makima/makima-manga.jpg',
  dancePng: '/makima/makima-dance.png',
  danceSheet: '/makima/makima-dance-sheet.png',
} as const

/** Stage poses, rotated per question. Full-body solo art, plain background. */
export const MAKIMA_STAGE_IMAGES: string[] = [
  '/makima/makima-stage.png',
]

export interface MakimaCoach {
  intro: string[]
  praise: string[]
  praiseFirst: string[]
  praiseStreak: string[]
  punish: string[]
  teach: string[]
  hint: string[]
  poke: string[]
  grading: string[]
}

export const MAKIMA_COACH: MakimaCoach = {
  intro: [
    'Makima will supervise this session personally. Sit. We begin.',
    'You came to study. Good. Draw a question.',
  ],
  praise: [
    'Correct. Exactly as expected of you.',
    'Good. Your precision is becoming useful.',
    'Makima is pleased. Continue exactly like this.',
  ],
  praiseFirst: [
    'Correct. A clean start. Makima expected nothing less.',
    'First one right. Good. Keep this standard.',
  ],
  praiseStreak: [
    'A streak. Makima is pleased — do not break it.',
    'Again correct. Your obedience to the method is showing.',
  ],
  punish: [
    'A miss. Do not repeat it. Makima is watching.',
    'Sit down. Redo it. Now.',
    'That was careless. Carelessness has consequences.',
  ],
  teach: [
    'Watch the setup first — the answer obeys a clean setup.',
    'Makima already knows the step. Follow it and you will too.',
    'Eliminate the wrong options; the remaining one is yours.',
  ],
  hint: [
    'Hint: write the governing relation first. The numbers obey it.',
    'Hint: check units and sign before you calculate. Most misses live there.',
    'Hint: eliminate two options by magnitude. Then decide.',
    'Hint: the chapter title names the formula. Use it.',
  ],
  poke: [
    'Hm? Focus. The question is still waiting.',
    'Makima noticed that. Back to work.',
    'Curious hands. Steady mind. Continue.',
  ],
  grading: [
    'Makima is checking your answer…',
    'Hold still. Verdict incoming.',
  ],
}
