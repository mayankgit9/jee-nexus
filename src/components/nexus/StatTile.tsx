'use client'

// JEE NEXUS — glass stat tile with gradient icon chip
import { motion, useReducedMotion } from 'framer-motion'
import type { LucideIcon } from 'lucide-react'
import { cn } from '@/lib/utils'
import { AnimatedNumber } from './AnimatedNumber'

export function StatTile({
  icon: Icon,
  label,
  value,
  sub,
  accent,
  animateNumber = true,
  className,
  delay = 0,
}: {
  icon: LucideIcon
  label: string
  value: number | React.ReactNode
  sub?: React.ReactNode
  accent?: string
  animateNumber?: boolean
  className?: string
  delay?: number
}) {
  const reduce = useReducedMotion()
  const tint = accent ?? 'var(--primary)'
  return (
    <motion.div
      initial={reduce ? false : { opacity: 0, y: 12 }}
      animate={{ opacity: 1, y: 0 }}
      transition={{ duration: reduce ? 0 : 0.45, delay: reduce ? 0 : delay, ease: [0.22, 0.9, 0.24, 1] }}
      className={cn('surface surface-hover group relative overflow-hidden rounded-[1.75rem] p-5 backdrop-blur-xl', className)}
    >
      <div
        aria-hidden
        className="absolute inset-x-6 top-0 h-px opacity-70"
        style={{ background: `linear-gradient(90deg, transparent, ${tint}, transparent)` }}
      />
      <div
        aria-hidden
        className="pointer-events-none absolute -right-8 -top-10 size-24 rounded-full opacity-[0.13] blur-2xl transition-opacity duration-300 group-hover:opacity-25"
        style={{ background: tint }}
      />
      <div className="relative flex items-center gap-2.5">
        <span
          className="flex size-9 shrink-0 items-center justify-center rounded-2xl"
          style={{
            background: `linear-gradient(140deg, color-mix(in oklab, ${tint} 26%, transparent), color-mix(in oklab, ${accent ?? 'var(--subj-physics)'} 12%, transparent))`,
            color: tint,
            boxShadow: `inset 0 0 0 1px color-mix(in oklab, ${tint} 35%, transparent)`,
          }}
        >
          <Icon className="size-4" />
        </span>
        <span className="text-[11px] font-semibold uppercase tracking-[0.13em] text-muted-foreground">{label}</span>
      </div>
      <div className="relative mt-3.5 font-display text-[1.75rem] font-bold leading-none tracking-tight tabular-nums md:text-[2rem]">
        {typeof value === 'number' && animateNumber ? <AnimatedNumber value={value} /> : value}
      </div>
      {sub && <div className="relative mt-1.5 text-xs leading-relaxed text-muted-foreground">{sub}</div>}
    </motion.div>
  )
}
