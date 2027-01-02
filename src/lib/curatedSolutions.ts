// JEE NEXUS — hand-curated structured solutions (server-only: contains
// answers, never import from client components).
//
// Used when the stored DB solution is still a one-liner and the management
// token needed for a direct DB patch is unavailable. The override only
// applies while the stored body is thin, so a future DB enrichment wins.
// The same content is mirrored into data/questions/*.json for rebuilds.
import type { QuestionSolution } from '@/lib/types'

export const CURATED_SOLUTIONS: Record<string, Partial<QuestionSolution>> = {
  // JEE Main 2026, 8 Apr Shift 2 (Evening), Chemistry Q15 — the
  // Marks-comparison example. Stored solution was one line:
  // "Total dichloro products (excluding stereoisomers) = 4".
  'PYQ26-0408-E-C-15': {
    keyConcept:
      'Free-radical chlorination of alkanes: first identify the optically active monochloro product P, then enumerate the distinct carbon positions available for the second chlorination.',
    formulas: ['Distinct carbon positions in P = number of dichloro constitutions (stereoisomers ignored)'],
    body: [
      'n-Butane, $\\mathrm{CH_3-CH_2-CH_2-CH_3}$, has two kinds of hydrogen. Monochlorination at a terminal carbon gives 1-chlorobutane, which has no chiral centre and is optically inactive. Monochlorination at C-2 gives 2-chlorobutane, $\\mathrm{CH_3-CHCl-CH_2-CH_3}$, whose C-2 carries four different groups ($\\mathrm{H}$, $\\mathrm{Cl}$, $\\mathrm{CH_3}$ and $\\mathrm{C_2H_5}$), so it is chiral and optically active. Hence P is 2-chlorobutane.',
      'Now chlorinate P once more. Each distinct carbon position gives one dichloro constitution: chlorination at C-1 gives 1,2-dichlorobutane; at C-2 gives 2,2-dichlorobutane; at C-3 gives 2,3-dichlorobutane; at C-4 gives $\\mathrm{CH_3-CHCl-CH_2-CH_2Cl}$, which numbered from the other end is 1,3-dichlorobutane. That is four distinct constitutions.',
      '**Why the other options fail:** 3 misses one position (usually the gem-dichloro 2,2- product or the 1,3- product); 5 and 6 double-count equivalent positions or count stereoisomers, which the question explicitly says to ignore.',
      'Hence the number of dichloro compounds is 4. Option (2).',
    ].join('\n\n'),
    commonMistakes:
      'Taking P as 1-chlorobutane (it is achiral, so it cannot be the optically active product); forgetting the 2,2-dichloro (geminal) product; counting enantiomers of 1,2- or 2,3-dichlorobutane even though stereoisomers are to be ignored.',
    alternativeMethod:
      'Position-counting shortcut: mark the four carbons of P — no two are symmetry-equivalent in 2-chlorobutane, so each carbon gives exactly one dichloro constitution: 4 in total.',
    verification:
      'The four constitutions are 1,2-, 1,3-, 2,2- and 2,3-dichlorobutane — all distinct, none duplicated by renumbering.',
    isAiGenerated: true,
    reviewStatus: 'independently_checked',
  },
}

/** Public metadata cross-tags (no answer content) for curated questions. */
export const CURATED_PUBLIC_META: Record<string, { subtopic?: string; tags?: string[] }> = {
  'PYQ26-0408-E-C-15': {
    // Chapter stays Hydrocarbons (NCERT: free-radical halogenation of
    // alkanes); cross-tagged Haloalkanes to match how students search it.
    subtopic: 'Haloalkanes — free-radical chlorination of alkanes',
    tags: ['haloalkanes', 'free-radical-chlorination', 'optical-activity'],
  },
}
