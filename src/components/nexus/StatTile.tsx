'use client'

// JEE NEXUS — HUD stat tile
import { motion } from 'framer-motion'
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
  return (
    <motion.div
      initial={{ opacity: 0, y: 10 }}
      animate={{ opacity: 1, y: 0 }}
      transition={{ duration: 0.4, delay, ease: [0.22, 0.9, 0.24, 1] }}
      className={cn('surface surface-hover rounded-xl p-4', className)}
    >
      <div className="flex items-center gap-2">
        <span
          className="flex size-7 items-center justify-center rounded-lg"
          style={{
            background: accent
              ? `color-mix(in oklab, ${accent} 14%, transparent)`
              : 'color-mix(in oklab, var(--primary) 14%, transparent)',
            color: accent ?? 'var(--primary)',
          }}
        >
          <Icon className="size-3.5" />
        </span>
        <span className="hud-label">{label}</span>
      </div>
      <div className="mt-2.5 text-2xl font-bold tracking-tight md:text-[1.7rem]">
        {typeof value === 'number' && animateNumber ? (
          <AnimatedNumber value={value} />
        ) : (
          value
        )}
      </div>
      {sub && <div className="mt-0.5 text-xs text-muted-foreground">{sub}</div>}
    </motion.div>
  )
}
