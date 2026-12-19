'use client'

// JEE NEXUS — animated progress ring (levels, mastery, timers)
// Default stroke is the indigo-to-cyan brand gradient; a custom `color`
// (subject / amber / status) is honoured as a solid stroke.
import { useId } from 'react'
import { motion, useReducedMotion } from 'framer-motion'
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
  const reduce = useReducedMotion()
  const gradientId = useId().replace(/[^a-zA-Z0-9_-]/g, '')
  const useGradient = color === 'var(--primary)'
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
      <div
        aria-hidden
        className="absolute inset-[12%] rounded-full opacity-20 blur-md"
        style={{ background: useGradient ? 'var(--primary)' : color }}
      />
      <svg
        width={size}
        height={size}
        className="relative -rotate-90 drop-shadow-[0_2px_8px_color-mix(in_oklab,var(--primary)_35%,transparent)]"
      >
        <defs>
          <linearGradient id={gradientId} x1="0%" y1="0%" x2="100%" y2="100%">
            <stop offset="0%" stopColor="var(--primary)" />
            <stop offset="100%" stopColor="var(--subj-physics)" />
          </linearGradient>
        </defs>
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
          stroke={useGradient ? `url(#${gradientId})` : color}
          strokeLinecap="round"
          strokeDasharray={c}
          initial={reduce ? { strokeDashoffset: c * (1 - clamped) } : { strokeDashoffset: c }}
          animate={{ strokeDashoffset: c * (1 - clamped) }}
          transition={{ duration: reduce ? 0 : 0.9, ease: [0.22, 0.9, 0.24, 1], delay: reduce ? 0 : delay }}
        />
      </svg>
      {children != null && (
        <div className="absolute inset-0 flex items-center justify-center font-display tabular-nums">{children}</div>
      )}
    </div>
  )
}
