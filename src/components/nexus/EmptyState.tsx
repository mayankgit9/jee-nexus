'use client'

// JEE NEXUS — honest empty states
import { motion } from 'framer-motion'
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
  return (
    <motion.div
      initial={{ opacity: 0, scale: 0.98 }}
      animate={{ opacity: 1, scale: 1 }}
      transition={{ duration: 0.35 }}
      className={cn(
        'surface flex flex-col items-center justify-center rounded-2xl px-6 py-12 text-center',
        className
      )}
    >
      <span className="mb-4 flex size-14 items-center justify-center rounded-2xl bg-muted/70">
        <Icon className="size-6 text-muted-foreground" />
      </span>
      <h3 className="text-base font-semibold">{title}</h3>
      {sub && <p className="mt-1.5 max-w-sm text-sm text-muted-foreground">{sub}</p>}
      {action && <div className="mt-5">{action}</div>}
    </motion.div>
  )
}
