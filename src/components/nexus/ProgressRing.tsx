'use client'

// JEE NEXUS — animated progress ring (levels, mastery, timers)
import { motion } from 'framer-motion'
import { cn } from '@/lib/utils'

export function ProgressRing({
  value,
  size = 48,
  strokeWidth = 5,
  color = 'var(--primary)',
  trackColor,
  className,
  children,
  delay = 0,
  ariaLabel,
}: {
  value: number // 0..1
  size?: number
  strokeWidth?: number
  color?: string
  trackColor?: string
  className?: string
  children?: React.ReactNode
  delay?: number
  ariaLabel?: string
}) {
  const clamped = Math.max(0, Math.min(1, value || 0))
  const r = (size - strokeWidth) / 2
  const c = 2 * Math.PI * r
  return (
    <div
      className={cn('relative inline-flex shrink-0 items-center justify-center', className)}
      style={{ width: size, height: size }}
      role={ariaLabel ? 'img' : undefined}
      aria-label={ariaLabel}
    >
      <svg width={size} height={size} className="-rotate-90">
        <circle
          cx={size / 2}
          cy={size / 2}
          r={r}
          fill="none"
          strokeWidth={strokeWidth}
          stroke={trackColor ?? 'color-mix(in oklab, currentColor 12%, transparent)'}
          className={trackColor ? undefined : 'text-foreground'}
        />
        <motion.circle
          cx={size / 2}
          cy={size / 2}
          r={r}
          fill="none"
          strokeWidth={strokeWidth}
          stroke={color}
          strokeLinecap="round"
          strokeDasharray={c}
          initial={{ strokeDashoffset: c }}
          animate={{ strokeDashoffset: c * (1 - clamped) }}
          transition={{ duration: 0.9, ease: [0.22, 0.9, 0.24, 1], delay }}
        />
      </svg>
      {children != null && (
        <div className="absolute inset-0 flex items-center justify-center">{children}</div>
      )}
    </div>
  )
}
