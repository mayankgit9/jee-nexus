'use client'

// JEE NEXUS — 14-day activity bar chart (pure CSS, no chart lib needed)
import { motion } from 'framer-motion'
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
  const max = Math.max(1, ...data.map((d) => d.count))
  const today = new Date().toISOString().slice(0, 10)
  return (
    <div className={cn('flex items-end gap-1.5', className)} style={{ height }} role="img" aria-label="Daily activity for the last 14 days">
      {data.map((d, i) => {
        const h = Math.max(4, Math.round((d.count / max) * (height - 22)))
        const isToday = d.date === today
        return (
          <motion.div
            key={d.date}
            initial={{ height: 4, opacity: 0.4 }}
            animate={{ height: h, opacity: 1 }}
            transition={{ duration: 0.5, delay: i * 0.03, ease: [0.22, 0.9, 0.24, 1] }}
            className="group relative flex-1 rounded-md"
            style={{
              background: isToday
                ? 'linear-gradient(180deg, var(--primary), color-mix(in oklab, var(--primary) 55%, transparent))'
                : 'color-mix(in oklab, var(--primary) 30%, transparent)',
              minWidth: 8,
            }}
            title={`${d.date}: ${d.count} answer${d.count === 1 ? '' : 's'}`}
          >
            <span className="pointer-events-none absolute -top-6 left-1/2 z-10 -translate-x-1/2 whitespace-nowrap rounded-md border border-border bg-popover px-1.5 py-0.5 text-[10px] font-medium opacity-0 shadow-sm transition-opacity group-hover:opacity-100">
              {d.count}
            </span>
          </motion.div>
        )
      })}
    </div>
  )
}
