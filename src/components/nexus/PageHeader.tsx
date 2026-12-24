'use client'

// JEE NEXUS — shared page header (eyebrow pill + display title + actions)
import { motion, useReducedMotion } from 'framer-motion'
import { cn } from '@/lib/utils'

export function PageHeader({
  hud,
  title,
  sub,
  actions,
  className,
}: {
  hud?: string
  title: React.ReactNode
  sub?: React.ReactNode
  actions?: React.ReactNode
  className?: string
}) {
  const reduce = useReducedMotion()
  return (
    <motion.div
      initial={reduce ? false : { opacity: 0, y: 10 }}
      animate={{ opacity: 1, y: 0 }}
      transition={{ duration: reduce ? 0 : 0.45, ease: [0.22, 0.9, 0.24, 1] }}
      className={cn('relative mb-7 flex flex-wrap items-end justify-between gap-x-6 gap-y-4 md:mb-9', className)}
    >
      <div
        aria-hidden
        className="pointer-events-none absolute -left-10 -top-12 h-32 w-56 rounded-full bg-primary/[0.06] blur-3xl dark:bg-primary/15"
      />
      <div className="relative min-w-0">
        {hud && (
          <div className="mb-3 inline-flex items-center gap-2 rounded-full border border-primary/25 bg-primary/[0.08] py-1 pl-2.5 pr-3 text-[11px] font-semibold uppercase tracking-[0.14em] text-primary backdrop-blur">
            <span aria-hidden className="size-1.5 rounded-full bg-[image:var(--nx-grad)] shadow-[0_0_8px_2px] shadow-primary/50" />
            {hud}
          </div>
        )}
        <h1 className="font-display text-[1.85rem] font-bold leading-[1.05] tracking-tight text-balance text-foreground sm:text-4xl md:text-[2.6rem]">
          {title}
        </h1>
        {sub && <p className="mt-2.5 max-w-2xl text-sm leading-relaxed text-foreground/75 md:text-[15px]">{sub}</p>}
        <div aria-hidden className="mt-4 h-1 w-14 rounded-full bg-[image:var(--nx-grad)]" />
      </div>
      {actions && <div className="relative flex flex-wrap items-center gap-2.5">{actions}</div>}
    </motion.div>
  )
}
