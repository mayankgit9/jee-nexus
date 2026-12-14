'use client'

// JEE NEXUS — shared page header (HUD label + big title + actions)
import { motion } from 'framer-motion'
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
  return (
    <motion.div
      initial={{ opacity: 0, y: 8 }}
      animate={{ opacity: 1, y: 0 }}
      transition={{ duration: 0.35, ease: [0.22, 0.9, 0.24, 1] }}
      className={cn('mb-6 flex flex-wrap items-end justify-between gap-3 md:mb-8', className)}
    >
      <div className="min-w-0">
        {hud && <div className="hud-label mb-1.5">{hud}</div>}
        <h1 className="text-2xl font-bold leading-tight tracking-tight md:text-3xl">{title}</h1>
        {sub && <p className="mt-1.5 max-w-2xl text-sm text-muted-foreground">{sub}</p>}
      </div>
      {actions && <div className="flex flex-wrap items-center gap-2">{actions}</div>}
    </motion.div>
  )
}
