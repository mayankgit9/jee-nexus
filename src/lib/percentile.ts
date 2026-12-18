// JEE NEXUS — marks → percentile / rank ESTIMATOR (honest approximation).
//
// There is no official marks-vs-percentile table: NTA publishes percentiles
// per shift, and the same raw score maps to different percentiles in
// different shifts/sessions. The reference points below are a smoothed
// approximation of publicly reported JEE Main 2024–2025 session trends
// (marks vs percentile as reported by coaching institutes / result analyses
// after each session). They are good to roughly ±0.3 percentile in the
// 90–99 band and rougher at the extremes. Everything derived from this file
// MUST be labelled an estimate in the UI — never a prediction or a promise.

export interface PercentileEstimate {
  /** Raw marks the estimate was computed for (clamped to the table range). */
  marks: number
  /** Estimated NTA percentile (0–100), one decimal in the UI. */
  percentile: number
  /** Estimated rank band [best, worst] — deliberately a range, not a point. */
  rankRange: [number, number]
  /** Candidate base the rank band assumes. */
  candidateBase: number
  /** Always true — exists so callers cannot "forget" to label it. */
  isEstimate: true
  sourceNote: string
}

export const PERCENTILE_SOURCE_NOTE =
  'Estimate only — smoothed from publicly reported JEE Main 2024–2025 marks-vs-percentile trends. ' +
  'Your actual percentile depends on your shift’s difficulty and the full candidate pool, so treat this as a ballpark, not a prediction.'

/**
 * Reference points: [marks out of 300, approx percentile].
 * Monotonic in both axes; linear interpolation between points.
 */
const REFERENCE: [number, number][] = [
  [-75, 5],
  [0, 38],
  [15, 57],
  [30, 69],
  [45, 79],
  [60, 86.5],
  [75, 91],
  [90, 94.2],
  [105, 96.2],
  [120, 97.4],
  [135, 98.2],
  [150, 98.8],
  [165, 99.15],
  [180, 99.45],
  [195, 99.65],
  [215, 99.85],
  [235, 99.93],
  [255, 99.97],
  [275, 99.99],
  [290, 99.995],
  [300, 100],
]

/** Approx. number of candidates who appear across both JEE Main sessions. */
export const DEFAULT_CANDIDATE_BASE = 1_400_000

/**
 * Estimate percentile + rank band for a score out of 300.
 * Pass `maxMarks` when the score is from a paper with a different maximum
 * (e.g. a 360-mark inflated paper) — it is scaled proportionally, which is
 * itself approximate and noted by callers.
 */
export function estimatePercentile(
  marks: number,
  maxMarks = 300,
  candidateBase = DEFAULT_CANDIDATE_BASE
): PercentileEstimate {
  const scaled = maxMarks > 0 && maxMarks !== 300 ? (marks / maxMarks) * 300 : marks
  const m = Math.max(REFERENCE[0][0], Math.min(300, scaled))

  let percentile = REFERENCE[REFERENCE.length - 1][1]
  for (let i = 1; i < REFERENCE.length; i++) {
    const [m1, p1] = REFERENCE[i]
    if (m <= m1) {
      const [m0, p0] = REFERENCE[i - 1]
      percentile = m1 === m0 ? p1 : p0 + ((m - m0) / (m1 - m0)) * (p1 - p0)
      break
    }
  }
  percentile = Math.max(0, Math.min(100, percentile))

  // Rank ≈ share of candidates above you × pool. The band widens the point
  // estimate by ±35% (min ±25 ranks) to reflect shift-to-shift variance.
  const point = Math.max(1, Math.round(((100 - percentile) / 100) * candidateBase))
  const spread = Math.max(25, Math.round(point * 0.35))
  const rankRange: [number, number] = [Math.max(1, point - spread), point + spread]

  return {
    marks: Math.round(m),
    percentile: Math.round(percentile * 100) / 100,
    rankRange,
    candidateBase,
    isEstimate: true,
    sourceNote: PERCENTILE_SOURCE_NOTE,
  }
}

/** Marks (out of 300) roughly needed for a target percentile — inverse lookup. */
export function marksForPercentile(target: number): number {
  const t = Math.max(REFERENCE[0][1], Math.min(100, target))
  for (let i = 1; i < REFERENCE.length; i++) {
    const [m1, p1] = REFERENCE[i]
    if (t <= p1) {
      const [m0, p0] = REFERENCE[i - 1]
      return Math.round(p1 === p0 ? m1 : m0 + ((t - p0) / (p1 - p0)) * (m1 - m0))
    }
  }
  return 300
}
