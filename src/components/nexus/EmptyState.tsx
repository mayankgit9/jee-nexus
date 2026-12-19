'use client'

// JEE NEXUS — honest empty states, glass + gradient-ring icon
import { motion, useReducedMotion } from 'framer-motion'
import type { LucideIcon } from 'lucide-react'
import { cn } from '@/lib/utils'

export function EmptyState({
  icon: Icon,
  title,
  sub,
  action,
  className,
}: {
  icon: LucideIcon
  title: string
  sub?: string
  action?: React.ReactNode
  className?: string
}) {
  const reduce = useReducedMotion()
  return (
    <motion.div
      initial={reduce ? false : { opacity: 0, y: 10, scale: 0.99 }}
      animate={{ opacity: 1, y: 0, scale: 1 }}
      transition={{ duration: reduce ? 0 : 0.4, ease: [0.22, 0.9, 0.24, 1] }}
      className={cn(
        'relative flex flex-col items-center justify-center overflow-hidden rounded-[2rem] border border-dashed border-border bg-card/60 px-6 py-14 text-center shadow-[var(--shadow-card)] backdrop-blur-xl',
        className
      )}
    >
      <div
        aria-hidden
        className="pointer-events-none absolute left-1/2 top-0 h-36 w-72 -translate-x-1/2 rounded-full bg-primary/10 blur-3xl dark:bg-primary/15"
      />
      <span className="relative mb-5 flex size-16 items-center justify-center rounded-[1.4rem] bg-gradient-to-br from-primary/20 via-primary/10 to-subj-physics/15 text-primary ring-1 ring-inset ring-primary/30">
        <Icon className="size-7" />
      </span>
      <h3 className="relative font-display text-lg font-semibold tracking-tight text-balance">{title}</h3>
      {sub && <p className="relative mt-2 max-w-sm text-sm leading-relaxed text-muted-foreground">{sub}</p>}
      {action && <div className="relative mt-6">{action}</div>}
    </motion.div>
  )
}
