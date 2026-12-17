'use client'

// WaifuStage — a real 2D animated stage for Practice with Waifus.
//
// The repo's stage art is flat full-body illustration (no segmented /
// alpha-layered Live2D-style assets), so instead of a static <img> crossfade
// this renders the art through a Canvas mesh-strip warp: the image is drawn
// in ~56 horizontal slices, each slice phase-offset by sine motion, which
// gives genuine deformation — hair/cloth/hem sway, torso breathing, head and
// body tilt — plus spring-physics reactions (jump + squash-and-stretch on
// correct, recoil shake on wrong, lean-in while teaching), pointer-follow
// lean with parallax, ambient + burst particles, a mood/streak-reactive aura
// and floor shadow, and a pose crossfade that warps both poses.
//
// Performance / safety: DPR is capped (lower on small screens), particle
// counts are capped, the rAF loop pauses when the tab is hidden, and
// prefers-reduced-motion renders a single static frame.

import { useEffect, useRef, useState } from 'react'

export type WaifuMood = 'neutral' | 'praise' | 'punish' | 'teach'
export type WaifuReaction = { kind: 'hearts' | 'anger'; id: number } | null

interface Props {
  src: string
  name: string
  mood: WaifuMood
  streak: number
  reaction: WaifuReaction
}

interface Particle {
  x: number
  y: number
  vx: number
  vy: number
  size: number
  life: number
  maxLife: number
  kind: 'spark' | 'heart' | 'shard' | 'mote'
  hue: number
  rot: number
  vr: number
}

const MOOD_RGB: Record<WaifuMood, [number, number, number]> = {
  neutral: [168, 85, 247],
  praise: [34, 197, 94],
  punish: [239, 68, 68],
  teach: [139, 92, 246],
}

const clamp = (v: number, lo: number, hi: number) => Math.min(hi, Math.max(lo, v))
const lerp = (a: number, b: number, t: number) => a + (b - a) * t

function drawHeart(ctx: CanvasRenderingContext2D, s: number) {
  ctx.beginPath()
  ctx.moveTo(0, s * 0.9)
  ctx.bezierCurveTo(-s * 1.4, -s * 0.1, -s * 0.7, -s * 1.25, 0, -s * 0.45)
  ctx.bezierCurveTo(s * 0.7, -s * 1.25, s * 1.4, -s * 0.1, 0, s * 0.9)
  ctx.closePath()
  ctx.fill()
}

function drawSpark(ctx: CanvasRenderingContext2D, s: number) {
  ctx.beginPath()
  for (let i = 0; i < 8; i++) {
    const r = i % 2 === 0 ? s : s * 0.32
    const a = (i / 8) * Math.PI * 2
    const x = Math.cos(a) * r
    const y = Math.sin(a) * r
    if (i === 0) ctx.moveTo(x, y)
    else ctx.lineTo(x, y)
  }
  ctx.closePath()
  ctx.fill()
}

export function WaifuStage({ src, name, mood, streak, reaction }: Props) {
  const wrapRef = useRef<HTMLDivElement>(null)
  const canvasRef = useRef<HTMLCanvasElement>(null)
  const [failed, setFailed] = useState(false)

  // Live props for the rAF loop (avoids restarting it on every render).
  const moodRef = useRef(mood)
  const streakRef = useRef(streak)
  useEffect(() => { moodRef.current = mood }, [mood])
  useEffect(() => { streakRef.current = streak }, [streak])

  const stateRef = useRef({
    current: null as HTMLImageElement | null,
    previous: null as HTMLImageElement | null,
    fadeStart: 0,
    pointerTX: 0,
    pointerTY: 0,
    pointerX: 0,
    pointerY: 0,
    lean: 0,
    leanV: 0,
    scale: 1,
    scaleV: 0,
    reactionKind: null as 'hearts' | 'anger' | null,
    reactionStart: 0,
    particles: [] as Particle[],
    motes: [] as Particle[],
    lastT: 0,
    reduced: false,
  })

  // Load / crossfade pose art.
  useEffect(() => {
    let cancelled = false
    const img = new Image()
    img.onload = () => {
      if (cancelled) return
      const s = stateRef.current
      s.previous = s.current
      s.current = img
      s.fadeStart = performance.now()
      setFailed(false)
    }
    img.onerror = () => { if (!cancelled) setFailed(true) }
    img.src = src
    return () => { cancelled = true }
  }, [src])

  // Reaction trigger: spring impulse + particle burst.
  useEffect(() => {
    if (!reaction) return
    const s = stateRef.current
    s.reactionKind = reaction.kind
    s.reactionStart = performance.now()
    s.leanV += reaction.kind === 'hearts' ? -0.9 : 1.4
    s.scaleV += reaction.kind === 'hearts' ? 1.6 : -1.1
    const wrap = wrapRef.current
    if (!wrap || s.reduced) return
    const w = wrap.clientWidth
    const h = wrap.clientHeight
    const cx = w < 640 ? w * 0.5 : w * (w >= 1024 ? 0.34 : 0.38)
    const count = reaction.kind === 'hearts' ? 38 : 20
    for (let i = 0; i < count; i++) {
      const a = Math.random() * Math.PI * 2
      const speed = 40 + Math.random() * 190
      s.particles.push({
        x: cx + (Math.random() - 0.5) * w * 0.22,
        y: h * (0.42 + Math.random() * 0.3),
        vx: Math.cos(a) * speed * 0.7,
        vy: reaction.kind === 'hearts' ? -Math.abs(Math.sin(a)) * speed - 60 : Math.sin(a) * speed * 0.6,
        size: 5 + Math.random() * 11,
        life: 0,
        maxLife: 1.1 + Math.random() * 0.9,
        kind: reaction.kind === 'hearts' ? (i % 3 === 0 ? 'heart' : 'spark') : 'shard',
        hue: reaction.kind === 'hearts' ? 320 + Math.random() * 40 : 0,
        rot: Math.random() * Math.PI,
        vr: (Math.random() - 0.5) * 6,
      })
    }
    if (s.particles.length > 140) s.particles.splice(0, s.particles.length - 140)
  }, [reaction])

  // Main render loop.
  useEffect(() => {
    const wrap = wrapRef.current
    const canvas = canvasRef.current
    if (!wrap || !canvas) return
    const ctx = canvas.getContext('2d')
    if (!ctx) return
    const s = stateRef.current
    const mq = window.matchMedia('(prefers-reduced-motion: reduce)')
    s.reduced = mq.matches

    let raf = 0
    let running = true
    let W = 0
    let H = 0

    const resize = () => {
      const rect = wrap.getBoundingClientRect()
      W = Math.max(1, rect.width)
      H = Math.max(1, rect.height)
      const cap = W < 640 ? 1.25 : 1.75
      const dpr = clamp(window.devicePixelRatio || 1, 1, cap)
      canvas.width = Math.round(W * dpr)
      canvas.height = Math.round(H * dpr)
      canvas.style.width = `${W}px`
      canvas.style.height = `${H}px`
      ctx.setTransform(dpr, 0, 0, dpr, 0, 0)
      charCanvas.width = canvas.width
      charCanvas.height = canvas.height
      charCtx?.setTransform(dpr, 0, 0, dpr, 0, 0)
      // Ambient motes, capped for mobile.
      const target = W < 640 ? 26 : 52
      while (s.motes.length < target) {
        s.motes.push({
          x: Math.random() * W, y: Math.random() * H,
          vx: (Math.random() - 0.5) * 9, vy: -6 - Math.random() * 16,
          size: 1 + Math.random() * 2.6, life: Math.random() * 6, maxLife: 6 + Math.random() * 6,
          kind: 'mote', hue: 265, rot: 0, vr: 0,
        })
      }
      s.motes.length = Math.min(s.motes.length, target)
      if (s.reduced) draw(performance.now())
    }

    const onPointer = (e: PointerEvent) => {
      s.pointerTX = clamp((e.clientX / Math.max(1, window.innerWidth)) * 2 - 1, -1, 1)
      s.pointerTY = clamp((e.clientY / Math.max(1, window.innerHeight)) * 2 - 1, -1, 1)
    }

    const charCanvas = document.createElement('canvas')
    const charCtx = charCanvas.getContext('2d')

    const drawWarped = (
      target: CanvasRenderingContext2D,
      img: HTMLImageElement, cx: number, bottom: number, height: number,
      t: number, alpha: number, jump: number, squash: number, shakeX: number,
    ) => {
      const aspect = img.naturalWidth / Math.max(1, img.naturalHeight)
      const width = height * aspect
      const top = bottom - height
      const strips = 56
      const energy = 1 + Math.min(3, streakRef.current) * 0.16
      target.save()
      target.globalAlpha = alpha
      for (let i = 0; i < strips; i++) {
        const v = i / strips // 0 = head, 1 = feet
        const sy = (img.naturalHeight * i) / strips
        const sh = img.naturalHeight / strips + 1
        // Breathing: torso (upper-middle) expands, whole body bobs gently.
        const breath = Math.sin(t * 1.7 - v * 1.6)
        const bob = Math.sin(t * 1.7) * 5
        const scaleY = (1 + breath * 0.004) * (1 + squash)
        const dy = bottom - (bottom - (top + (height * i) / strips)) * scaleY + bob - jump
        const dh = (height / strips) * scaleY + 1.5
        // Sway grows toward hair/hem ends; lean tilts head opposite feet.
        const sway =
          (Math.sin(t * 1.35 + v * 4.4) * 3.4 + Math.sin(t * 2.25 + v * 9.0) * 1.3) *
          (0.3 + 0.7 * Math.abs(v - 0.42) * 1.7) * energy
        const tilt = (0.5 - v) * s.lean * 26 + (v - 0.5) * s.pointerX * 7
        const widthScale = (1 + breath * 0.007 * (1 - v) - squash * 0.55) * s.scale
        const dw = width * widthScale
        const dx = cx - dw / 2 + sway + tilt + shakeX + s.pointerX * 10
        target.drawImage(img, 0, sy, img.naturalWidth, sh, dx, dy, dw, dh)
      }
      target.restore()
      return { width, top }
    }

    const draw = (now: number) => {
      const t = now / 1000
      const dt = clamp((now - (s.lastT || now)) / 1000, 0, 0.05)
      s.lastT = now
      const moodNow = moodRef.current
      const [r, g, b] = MOOD_RGB[moodNow]
      const streakNow = streakRef.current
      const combo = clamp((streakNow - 2) / 5, 0, 1) // ramps in from streak 3

      // Springs: pointer smoothing, lean, teach lean-in scale.
      s.pointerX = lerp(s.pointerX, s.pointerTX, 1 - Math.exp(-dt * 5))
      s.pointerY = lerp(s.pointerY, s.pointerTY, 1 - Math.exp(-dt * 5))
      const leanTarget = s.pointerX * 0.55 + (moodNow === 'teach' ? 0.22 : 0)
      s.leanV += ((leanTarget - s.lean) * 42 - s.leanV * 9) * dt
      s.lean += s.leanV * dt
      const scaleTarget = moodNow === 'teach' ? 1.035 : 1
      s.scaleV += ((scaleTarget - s.scale) * 36 - s.scaleV * 10) * dt
      s.scale += s.scaleV * dt

      // Reaction envelope.
      const rElapsed = (now - s.reactionStart) / 1000
      let jump = 0
      let squash = 0
      let shakeX = 0
      if (s.reactionKind === 'hearts' && rElapsed < 0.85) {
        const p = rElapsed / 0.85
        jump = Math.sin(p * Math.PI) * (30 + Math.min(4, streakNow) * 5)
        squash = Math.sin(p * Math.PI * 2) * 0.035
      } else if (s.reactionKind === 'anger' && rElapsed < 0.6) {
        const p = rElapsed / 0.6
        shakeX = Math.sin(p * Math.PI * 7) * 13 * (1 - p)
        squash = -Math.sin(p * Math.PI) * 0.025
      }

      // --- background: depth gradient, parallax orbs, light beams ---
      const bg = ctx.createLinearGradient(0, 0, 0, H)
      bg.addColorStop(0, '#17122b')
      bg.addColorStop(0.55, '#0b0a12')
      bg.addColorStop(1, '#050409')
      ctx.fillStyle = bg
      ctx.fillRect(0, 0, W, H)

      const cx = W < 640 ? W * 0.5 : W * (W >= 1024 ? 0.34 : 0.38)
      const glowR = Math.max(W, H) * (0.42 + combo * 0.16 + Math.sin(t * 1.7) * 0.012)
      const glow = ctx.createRadialGradient(cx - s.pointerX * 26, H * 0.52 - s.pointerY * 18, 0, cx, H * 0.52, glowR)
      glow.addColorStop(0, `rgba(${r},${g},${b},${0.34 + combo * 0.3})`)
      glow.addColorStop(0.55, `rgba(${r},${g},${b},${0.12 + combo * 0.14})`)
      glow.addColorStop(1, 'rgba(0,0,0,0)')
      ctx.fillStyle = glow
      ctx.fillRect(0, 0, W, H)

      // Rotating aura rays, visible on praise / combo.
      const rayAlpha = (moodNow === 'praise' ? 0.1 : 0) + combo * 0.16
      if (rayAlpha > 0.01) {
        ctx.save()
        ctx.translate(cx, H * 0.52)
        ctx.rotate(t * (0.12 + combo * 0.25))
        ctx.fillStyle = `rgba(${r},${g},${b},${rayAlpha})`
        for (let i = 0; i < 12; i++) {
          ctx.rotate(Math.PI / 6)
          ctx.beginPath()
          ctx.moveTo(0, 0)
          ctx.arc(0, 0, glowR, -0.055, 0.055)
          ctx.closePath()
          ctx.fill()
        }
        ctx.restore()
      }

      // Parallax orbs.
      for (let i = 0; i < 7; i++) {
        const depth = 0.3 + (i % 3) * 0.35
        const ox = ((i * 173) % Math.max(1, W)) - s.pointerX * 34 * depth + Math.sin(t * 0.4 + i * 1.7) * 14
        const oy = ((i * 211) % Math.max(1, H)) - s.pointerY * 24 * depth + Math.cos(t * 0.33 + i) * 10
        const orad = 42 + (i % 3) * 38
        const og = ctx.createRadialGradient(ox, oy, 0, ox, oy, orad)
        og.addColorStop(0, `rgba(${r},${g},${b},0.13)`)
        og.addColorStop(1, 'rgba(0,0,0,0)')
        ctx.fillStyle = og
        ctx.beginPath()
        ctx.arc(ox, oy, orad, 0, Math.PI * 2)
        ctx.fill()
      }

      // Ambient motes (behind character).
      for (const p of s.motes) {
        p.life += dt
        p.x += (p.vx + Math.sin(t + p.y * 0.02) * 6) * dt
        p.y += p.vy * dt
        if (p.y < -8 || p.life > p.maxLife) { p.y = H + 8; p.x = Math.random() * W; p.life = 0 }
        const a = 0.16 + combo * 0.3
        ctx.fillStyle = `rgba(255,240,255,${a})`
        ctx.beginPath()
        ctx.arc(p.x - s.pointerX * 12, p.y, p.size, 0, Math.PI * 2)
        ctx.fill()
      }

      // Floor: reactive shadow + glowing stage rings.
      const shadowScale = 1 - clamp(jump / 220, 0, 0.3)
      ctx.save()
      ctx.translate(cx + shakeX * 0.4, H * 0.965)
      ctx.scale(1, 0.16)
      const sh = ctx.createRadialGradient(0, 0, 0, 0, 0, Math.min(W * 0.34, 330) * shadowScale)
      sh.addColorStop(0, `rgba(0,0,0,${0.62 - jump / 260})`)
      sh.addColorStop(1, 'rgba(0,0,0,0)')
      ctx.fillStyle = sh
      ctx.beginPath()
      ctx.arc(0, 0, Math.min(W * 0.34, 330) * shadowScale, 0, Math.PI * 2)
      ctx.fill()
      ctx.restore()
      for (let i = 0; i < 3; i++) {
        const rr = (Math.min(W * 0.3, 300) * (0.55 + i * 0.24)) * (1 + Math.sin(t * 2 - i) * 0.012)
        ctx.save()
        ctx.translate(cx, H * 0.965)
        ctx.scale(1, 0.16)
        ctx.strokeStyle = `rgba(${r},${g},${b},${0.34 - i * 0.09 + combo * 0.22})`
        ctx.lineWidth = 2
        ctx.beginPath()
        ctx.arc(0, 0, rr, 0, Math.PI * 2)
        ctx.stroke()
        ctx.restore()
      }

      // --- character: warped pose crossfade ---
      const height = H * 1.04
      const bottom = H * 1.015
      const fade = clamp((now - s.fadeStart) / 520, 0, 1)
      if (charCtx && (s.current || s.previous)) {
        charCtx.clearRect(0, 0, W, H)
        let charWidth = Math.min(W * 0.72, 620)
        if (s.previous && fade < 1) {
          charWidth = drawWarped(charCtx, s.previous, cx - (1 - fade) * 26, bottom, height, t, 1 - fade, jump, squash, shakeX).width
        }
        if (s.current) {
          const enter = s.previous ? fade : 1
          charWidth = drawWarped(charCtx, s.current, cx + (1 - enter) * 30, bottom, height, t, enter, jump, squash, shakeX).width
        }
        // Feather the rectangular art into the stage (living-portrait portal)
        // instead of showing hard image edges over the dark background.
        charCtx.globalCompositeOperation = 'destination-in'
        const mx0 = cx - charWidth * 0.58
        const mx1 = cx + charWidth * 0.58
        const maskX = charCtx.createLinearGradient(mx0, 0, mx1, 0)
        maskX.addColorStop(0, 'rgba(0,0,0,0)')
        maskX.addColorStop(0.14, 'rgba(0,0,0,1)')
        maskX.addColorStop(0.86, 'rgba(0,0,0,1)')
        maskX.addColorStop(1, 'rgba(0,0,0,0)')
        charCtx.fillStyle = maskX
        charCtx.fillRect(0, 0, W, H)
        const maskY = charCtx.createLinearGradient(0, 0, 0, H)
        maskY.addColorStop(0, 'rgba(0,0,0,0)')
        maskY.addColorStop(0.08, 'rgba(0,0,0,1)')
        maskY.addColorStop(0.94, 'rgba(0,0,0,1)')
        maskY.addColorStop(1, 'rgba(0,0,0,0)')
        charCtx.fillStyle = maskY
        charCtx.fillRect(0, 0, W, H)
        charCtx.globalCompositeOperation = 'source-over'
        ctx.save()
        ctx.shadowColor = `rgba(${r},${g},${b},${0.55 + combo * 0.35})`
        ctx.shadowBlur = 42 + combo * 46
        ctx.drawImage(charCanvas, 0, 0, W, H)
        ctx.restore()
      }

      // --- burst particles (in front) ---
      s.particles = s.particles.filter((p) => p.life < p.maxLife)
      for (const p of s.particles) {
        p.life += dt
        p.vy += (p.kind === 'heart' ? -26 : 130) * dt
        p.vx *= 1 - dt * 1.4
        p.x += p.vx * dt
        p.y += p.vy * dt
        p.rot += p.vr * dt
        const a = clamp(1 - p.life / p.maxLife, 0, 1)
        ctx.save()
        ctx.translate(p.x, p.y)
        ctx.rotate(p.rot)
        ctx.globalAlpha = a
        if (p.kind === 'heart') {
          ctx.fillStyle = `hsl(${p.hue} 90% 72%)`
          drawHeart(ctx, p.size * 0.62)
        } else if (p.kind === 'spark') {
          ctx.fillStyle = `hsl(${45 + p.hue / 12} 100% 76%)`
          drawSpark(ctx, p.size)
        } else {
          ctx.fillStyle = 'rgba(248,113,113,0.95)'
          ctx.fillRect(-p.size * 0.16, -p.size, p.size * 0.32, p.size * 2)
        }
        ctx.restore()
      }
      ctx.globalAlpha = 1

      // Anger vignette pulse.
      if (s.reactionKind === 'anger' && rElapsed < 0.6) {
        const a = 0.42 * (1 - rElapsed / 0.6)
        const vg = ctx.createRadialGradient(W / 2, H / 2, Math.min(W, H) * 0.32, W / 2, H / 2, Math.max(W, H) * 0.72)
        vg.addColorStop(0, 'rgba(239,68,68,0)')
        vg.addColorStop(1, `rgba(239,68,68,${a})`)
        ctx.fillStyle = vg
        ctx.fillRect(0, 0, W, H)
      }
    }

    const loop = (now: number) => {
      if (!running) return
      draw(now)
      raf = requestAnimationFrame(loop)
    }
    const onVisibility = () => {
      if (document.hidden) {
        cancelAnimationFrame(raf)
      } else if (running && !s.reduced) {
        s.lastT = performance.now()
        raf = requestAnimationFrame(loop)
      }
    }
    const onMq = () => {
      s.reduced = mq.matches
      cancelAnimationFrame(raf)
      if (s.reduced) draw(performance.now())
      else if (running) raf = requestAnimationFrame(loop)
    }

    const ro = new ResizeObserver(resize)
    ro.observe(wrap)
    resize()
    window.addEventListener('pointermove', onPointer, { passive: true })
    document.addEventListener('visibilitychange', onVisibility)
    mq.addEventListener('change', onMq)
    if (s.reduced) draw(performance.now())
    else raf = requestAnimationFrame(loop)

    return () => {
      running = false
      cancelAnimationFrame(raf)
      ro.disconnect()
      window.removeEventListener('pointermove', onPointer)
      document.removeEventListener('visibilitychange', onVisibility)
      mq.removeEventListener('change', onMq)
    }
    // Loop reads live props via refs; src changes are handled by the loader.
  }, [])

  if (failed) {
    return (
      <div className="absolute inset-0" aria-label={`${name}, animated sensei stage`}>
        <img
          src={src}
          alt={name}
          className="absolute bottom-0 left-1/2 h-full w-auto max-w-none -translate-x-1/2 object-contain sm:left-[38%] lg:left-[34%]"
        />
      </div>
    )
  }

  return (
    <div ref={wrapRef} className="absolute inset-0 overflow-hidden" aria-hidden={false}>
      <canvas
        ref={canvasRef}
        role="img"
        aria-label={`${name}, animated sensei stage`}
        className="block h-full w-full"
      />
    </div>
  )
}
