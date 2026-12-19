'use client'

// JEE NEXUS — 14-day activity bar chart (pure CSS, no chart lib needed)
// Indigo-to-cyan bars; today is the warm amber counterpoint with a glow.
import { motion, useReducedMotion } from 'framer-motion'
import { cn } from '@/lib/utils'

export function ActivityBars({
  data,
  className,
  height = 96,
}: {
  /** oldest-first array of { date: 'YYYY-MM-DD', count } */
  data: { date: string; count: number }[]
  className?: string
  height?: number
}) {
  const reduce = useReducedMotion()
  const max = Math.max(1, ...data.map((d) => d.count))
  const today = new Date().toISOString().slice(0, 10)
  return (
    <div
      className={cn('relative flex items-end gap-1.5 border-b border-border/70 pb-px', className)}
      style={{ height }}
      role="img"
      aria-label="Daily activity for the last 14 days"
    >
      {data.map((d, i) => {
        const h = Math.max(5, Math.round((d.count / max) * (height - 24)))
        const isToday = d.date === today
        const isPeak = d.count === max && d.count > 0 && !isToday
        return (
          <motion.div
            key={d.date}
            initial={reduce ? { height: h, opacity: 1 } : { height: 5, opacity: 0.4 }}
            animate={{ height: h, opacity: 1 }}
            transition={{ duration: reduce ? 0 : 0.55, delay: reduce ? 0 : i * 0.03, ease: [0.22, 0.9, 0.24, 1] }}
            className="group relative flex-1 rounded-full transition-[filter] duration-200 hover:brightness-125"
            style={{
              background: isToday
                ? 'linear-gradient(180deg, oklch(0.84 0.15 80), oklch(0.72 0.17 48))'
                : isPeak
                  ? 'linear-gradient(180deg, var(--subj-physics), var(--primary))'
                  : 'linear-gradient(180deg, color-mix(in oklab, var(--primary) 72%, transparent), color-mix(in oklab, var(--primary) 26%, transparent))',
              boxShadow: isToday
                ? '0 0 16px -2px oklch(0.8 0.15 70 / 65%)'
                : isPeak
                  ? '0 0 14px -4px color-mix(in oklab, var(--subj-physics) 70%, transparent)'
                  : undefined,
              minWidth: 8,
            }}
            title={`${d.date}: ${d.count} answer${d.count === 1 ? '' : 's'}`}
          >
            <span className="pointer-events-none absolute -top-7 left-1/2 z-10 -translate-x-1/2 whitespace-nowrap rounded-full border border-border bg-popover/95 px-2 py-0.5 text-[10px] font-semibold tabular-nums opacity-0 shadow-[var(--shadow-pop)] backdrop-blur transition-opacity duration-150 group-hover:opacity-100">
              {d.count}
            </span>
          </motion.div>
        )
      })}
    </div>
  )
}
