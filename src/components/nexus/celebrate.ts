// JEE NEXUS — confetti celebrations (amber ember + violet + emerald palette)
import confetti from 'canvas-confetti'

const EMBER_COLORS = ['#fbbf24', '#f97316', '#e11d48', '#a855f7', '#34d399', '#ffffff']

/** Quick single burst from the sides — correct answers, saves, etc. */
export function celebrateBurst(): void {
  if (typeof window === 'undefined') return
  const reduced = window.matchMedia('(prefers-reduced-motion: reduce)').matches
  if (reduced) return
  void confetti({
    particleCount: 90,
    spread: 75,
    startVelocity: 38,
    angle: 60,
    origin: { x: 0.15, y: 0.85 },
    colors: EMBER_COLORS,
    disableForReducedMotion: true,
  })
  void confetti({
    particleCount: 90,
    spread: 75,
    startVelocity: 38,
    angle: 120,
    origin: { x: 0.85, y: 0.85 },
    colors: EMBER_COLORS,
    disableForReducedMotion: true,
  })
}

/** Big multi-wave celebration — session records, high mock scores. */
export function celebrateWin(): void {
  if (typeof window === 'undefined') return
  const reduced = window.matchMedia('(prefers-reduced-motion: reduce)').matches
  if (reduced) return
  const end = Date.now() + 1100
  const frame = () => {
    void confetti({
      particleCount: 5,
      angle: 60,
      spread: 60,
      origin: { x: 0, y: 0.75 },
      colors: EMBER_COLORS,
      disableForReducedMotion: true,
    })
    void confetti({
      particleCount: 5,
      angle: 120,
      spread: 60,
      origin: { x: 1, y: 0.75 },
      colors: EMBER_COLORS,
      disableForReducedMotion: true,
    })
    if (Date.now() < end) requestAnimationFrame(frame)
  }
  frame()
  void confetti({
    particleCount: 160,
    spread: 100,
    startVelocity: 42,
    origin: { x: 0.5, y: 0.6 },
    colors: EMBER_COLORS,
    disableForReducedMotion: true,
    scalar: 1.05,
  })
}
