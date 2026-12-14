'use client'

// JEE NEXUS — count-up number (stats, XP popups)
import { useEffect, useRef, useState } from 'react'
import { animate, useReducedMotion } from 'framer-motion'
import { cn } from '@/lib/utils'

export function AnimatedNumber({
  value,
  format = (n) => String(Math.round(n)),
  className,
  duration = 0.9,
}: {
  value: number
  format?: (n: number) => string
  className?: string
  duration?: number
}) {
  const reduced = useReducedMotion()
  const [display, setDisplay] = useState(reduced ? value : 0)
  const prev = useRef(0)

  useEffect(() => {
    if (reduced) {
      setDisplay(value)
      return
    }
    const controls = animate(prev.current, value, {
      duration,
      ease: [0.22, 0.9, 0.24, 1],
      onUpdate: (v) => setDisplay(v),
    })
    prev.current = value
    return () => controls.stop()
  }, [value, duration, reduced])

  return (
    <span className={cn('tabular-nums', className)} suppressHydrationWarning>
      {format(display)}
    </span>
  )
}
