'use client'

// JEE NEXUS — HyperGeometry: an original, dependency-free 4D tesseract
// (hypercube) with a nested icosahedron and torus-knot orbit, rotated in
// four-dimensional planes (XW / YW / ZW), perspective-projected 4D -> 3D -> 2D
// onto a plain canvas. Mouse/touch parallax, glow, depth shading.
// Performance: DPR capped, rAF throttled on small screens, paused offscreen
// and when the tab is hidden, single static frame under reduced motion.
import { useEffect, useRef } from 'react'
import { cn } from '@/lib/utils'

type V4 = [number, number, number, number]
type V3 = [number, number, number]

// ---- tesseract: 16 vertices (±1,±1,±1,±1), 32 edges (differ in one coord)
const TESS: V4[] = []
for (let i = 0; i < 16; i++) {
  TESS.push([i & 1 ? 1 : -1, i & 2 ? 1 : -1, i & 4 ? 1 : -1, i & 8 ? 1 : -1])
}
const TESS_EDGES: [number, number][] = []
for (let a = 0; a < 16; a++) {
  for (let b = a + 1; b < 16; b++) {
    const d = a ^ b
    if ((d & (d - 1)) === 0) TESS_EDGES.push([a, b])
  }
}

// ---- icosahedron: 12 vertices, 30 edges
const PHI = (1 + Math.sqrt(5)) / 2
const ICO_RAW: V3[] = [
  [-1, PHI, 0], [1, PHI, 0], [-1, -PHI, 0], [1, -PHI, 0],
  [0, -1, PHI], [0, 1, PHI], [0, -1, -PHI], [0, 1, -PHI],
  [PHI, 0, -1], [PHI, 0, 1], [-PHI, 0, -1], [-PHI, 0, 1],
]
const ICO: V3[] = ICO_RAW.map(([x, y, z]) => {
  const l = Math.hypot(x, y, z)
  return [x / l, y / l, z / l]
})
const ICO_EDGES: [number, number][] = []
for (let a = 0; a < 12; a++) {
  for (let b = a + 1; b < 12; b++) {
    const d = Math.hypot(ICO[a][0] - ICO[b][0], ICO[a][1] - ICO[b][1], ICO[a][2] - ICO[b][2])
    if (d < 1.1) ICO_EDGES.push([a, b])
  }
}

// ---- torus knot (p=2, q=3) orbit curve
const KNOT: V3[] = []
for (let i = 0; i < 140; i++) {
  const t = (i / 140) * Math.PI * 2
  const r = 2 + Math.cos(3 * t)
  KNOT.push([(r * Math.cos(2 * t)) / 3, (r * Math.sin(2 * t)) / 3, Math.sin(3 * t) / 3])
}

// ---- starfield particles on a sphere shell
const STARS: V3[] = []
for (let i = 0; i < 90; i++) {
  const u = Math.random() * 2 - 1
  const th = Math.random() * Math.PI * 2
  const s = Math.sqrt(1 - u * u)
  const rad = 1.55 + Math.random() * 0.75
  STARS.push([rad * s * Math.cos(th), rad * s * Math.sin(th), rad * u])
}

function rotPlane(p: number[], a: number, b: number, ang: number) {
  const c = Math.cos(ang)
  const s = Math.sin(ang)
  const x = p[a]
  const y = p[b]
  p[a] = x * c - y * s
  p[b] = x * s + y * c
}

export function HyperGeometry({
  className,
  intensity = 1,
}: {
  className?: string
  /** 0..1 overall opacity/energy — accents use ~0.55 */
  intensity?: number
}) {
  const ref = useRef<HTMLCanvasElement>(null)

  useEffect(() => {
    const canvas = ref.current
    if (!canvas) return
    const ctx = canvas.getContext('2d')
    if (!ctx) return

    const reduced = window.matchMedia('(prefers-reduced-motion: reduce)').matches
    let w = 0
    let h = 0
    let raf = 0
    let visible = true
    let last = 0
    const pointer = { x: 0, y: 0, tx: 0, ty: 0 }

    const resize = () => {
      const rect = canvas.getBoundingClientRect()
      const dpr = Math.min(window.devicePixelRatio || 1, 1.75)
      w = Math.max(1, rect.width)
      h = Math.max(1, rect.height)
      canvas.width = Math.round(w * dpr)
      canvas.height = Math.round(h * dpr)
      ctx.setTransform(dpr, 0, 0, dpr, 0, 0)
      if (reduced) draw(4200)
    }

    const onPointer = (e: PointerEvent) => {
      pointer.tx = (e.clientX / window.innerWidth - 0.5) * 2
      pointer.ty = (e.clientY / window.innerHeight - 0.5) * 2
    }

    const project = (p: V3, cx: number, cy: number, scale: number) => {
      const f = 3.4 / (3.4 - p[2])
      return { x: cx + p[0] * scale * f, y: cy + p[1] * scale * f, z: p[2], f }
    }

    const draw = (now: number) => {
      if (!w || !h) return
      const t = now / 1000
      pointer.x += (pointer.tx - pointer.x) * 0.045
      pointer.y += (pointer.ty - pointer.y) * 0.045

      const cx = w / 2
      const cy = h / 2
      const scale = Math.min(w, h) * 0.30
      ctx.clearRect(0, 0, w, h)
      ctx.lineCap = 'round'
      ctx.lineJoin = 'round'

      const dark = document.documentElement.classList.contains('dark')
      const A = intensity * (dark ? 1 : 0.8)

      // ambient core glow
      const glow = ctx.createRadialGradient(cx, cy, 0, cx, cy, scale * 2.1)
      glow.addColorStop(0, `rgba(99,102,241,${0.20 * A})`)
      glow.addColorStop(0.55, `rgba(34,211,238,${0.07 * A})`)
      glow.addColorStop(1, 'rgba(34,211,238,0)')
      ctx.fillStyle = glow
      ctx.fillRect(0, 0, w, h)

      const tiltX = 0.42 + pointer.y * 0.38
      const tiltY = -0.5 + pointer.x * 0.55
      const spin = (p: V3, speed: number, phase = 0): V3 => {
        const q: number[] = [p[0], p[1], p[2]]
        rotPlane(q, 0, 2, t * speed + phase + tiltY)
        rotPlane(q, 1, 2, tiltX + Math.sin(t * 0.23 + phase) * 0.12)
        rotPlane(q, 0, 1, t * speed * 0.35)
        return q as V3
      }

      // starfield
      for (const s of STARS) {
        const q = spin(s, 0.05)
        const pr = project(q, cx, cy, scale)
        const a = Math.max(0, (q[2] + 2.3) / 4.6) * 0.55 * A
        ctx.fillStyle = `rgba(165,243,252,${a})`
        ctx.beginPath()
        ctx.arc(pr.x, pr.y, 1.15 * pr.f, 0, Math.PI * 2)
        ctx.fill()
      }

      // torus knot orbit
      ctx.beginPath()
      KNOT.forEach((p, i) => {
        const pr = project(spin(p, 0.16, 1.3), cx, cy, scale * 1.28)
        if (i === 0) ctx.moveTo(pr.x, pr.y)
        else ctx.lineTo(pr.x, pr.y)
      })
      ctx.closePath()
      ctx.strokeStyle = `rgba(245,158,11,${0.34 * A})`
      ctx.lineWidth = 1.1
      ctx.shadowColor = 'rgba(245,158,11,0.8)'
      ctx.shadowBlur = 7
      ctx.stroke()
      ctx.shadowBlur = 0

      // nested icosahedron core
      const icoPts = ICO.map((p) => {
        const q = spin([p[0] * 0.52, p[1] * 0.52, p[2] * 0.52], -0.34, 0.7)
        return project(q, cx, cy, scale)
      })
      for (const [a, b] of ICO_EDGES) {
        const depth = (icoPts[a].z + icoPts[b].z) / 2
        ctx.strokeStyle = `rgba(52,211,153,${(0.28 + Math.max(0, depth) * 0.5) * A})`
        ctx.lineWidth = 1
        ctx.beginPath()
        ctx.moveTo(icoPts[a].x, icoPts[a].y)
        ctx.lineTo(icoPts[b].x, icoPts[b].y)
        ctx.stroke()
      }

      // ---- 4D tesseract: rotate in XW/YW/ZW planes, project w -> 3D
      const tess3: V3[] = TESS.map((v) => {
        const p: number[] = [v[0], v[1], v[2], v[3]]
        rotPlane(p, 0, 3, t * 0.42) // XW
        rotPlane(p, 1, 3, t * 0.29 + 1.1) // YW
        rotPlane(p, 2, 3, t * 0.19 + 2.2) // ZW
        rotPlane(p, 0, 1, t * 0.11) // XY
        const f = 2.6 / (2.6 - p[3]) // 4D perspective
        return [p[0] * f * 0.72, p[1] * f * 0.72, p[2] * f * 0.72]
      })
      const tessPts = tess3.map((p) => project(spin(p, 0.14), cx, cy, scale))

      // draw far edges first for depth feel
      const edges = [...TESS_EDGES].sort(
        (e1, e2) => tessPts[e1[0]].z + tessPts[e1[1]].z - (tessPts[e2[0]].z + tessPts[e2[1]].z),
      )
      for (const [a, b] of edges) {
        const depth = (tessPts[a].z + tessPts[b].z) / 2 // roughly -1.4..1.4
        const dn = Math.min(1, Math.max(0, (depth + 1.4) / 2.8))
        const hue = 238 - dn * 52 // indigo (far) -> cyan (near)
        // outer glow pass
        ctx.strokeStyle = `hsla(${hue},95%,68%,${(0.10 + dn * 0.16) * A})`
        ctx.lineWidth = 4.5
        ctx.beginPath()
        ctx.moveTo(tessPts[a].x, tessPts[a].y)
        ctx.lineTo(tessPts[b].x, tessPts[b].y)
        ctx.stroke()
        // bright core pass
        ctx.strokeStyle = `hsla(${hue},96%,${62 + dn * 16}%,${(0.38 + dn * 0.55) * A})`
        ctx.lineWidth = 0.8 + dn * 1.5
        ctx.beginPath()
        ctx.moveTo(tessPts[a].x, tessPts[a].y)
        ctx.lineTo(tessPts[b].x, tessPts[b].y)
        ctx.stroke()
      }
      // vertices
      for (const pr of tessPts) {
        const dn = Math.min(1, Math.max(0, (pr.z + 1.4) / 2.8))
        ctx.fillStyle = `hsla(${238 - dn * 52},96%,78%,${(0.5 + dn * 0.5) * A})`
        ctx.shadowColor = 'rgba(129,140,248,0.95)'
        ctx.shadowBlur = 9
        ctx.beginPath()
        ctx.arc(pr.x, pr.y, 1.4 + dn * 2.1, 0, Math.PI * 2)
        ctx.fill()
      }
      ctx.shadowBlur = 0

      // orbit rings
      for (let ring = 0; ring < 2; ring++) {
        ctx.beginPath()
        for (let i = 0; i <= 90; i++) {
          const ang = (i / 90) * Math.PI * 2
          const p: V3 = [Math.cos(ang) * 1.72, Math.sin(ang) * 1.72, 0]
          const q: number[] = [p[0], p[1], p[2]]
          rotPlane(q, 1, 2, 1.15 + ring * 0.85 + Math.sin(t * 0.18 + ring) * 0.14)
          rotPlane(q, 0, 2, t * (ring ? -0.1 : 0.13) + tiltY)
          const pr = project(q as V3, cx, cy, scale)
          if (i === 0) ctx.moveTo(pr.x, pr.y)
          else ctx.lineTo(pr.x, pr.y)
        }
        ctx.strokeStyle = ring
          ? `rgba(167,139,250,${0.20 * A})`
          : `rgba(34,211,238,${0.24 * A})`
        ctx.lineWidth = 1
        ctx.stroke()
      }
    }

    const loop = (now: number) => {
      raf = requestAnimationFrame(loop)
      if (!visible || document.hidden) return
      const minGap = w < 640 ? 33 : 15 // ~30fps mobile, ~60fps desktop
      if (now - last < minGap) return
      last = now
      draw(now)
    }

    resize()
    const ro = new ResizeObserver(resize)
    ro.observe(canvas)
    const io = new IntersectionObserver(
      (entries) => { visible = entries[0]?.isIntersecting ?? true },
      { threshold: 0.02 },
    )
    io.observe(canvas)
    if (!reduced) {
      window.addEventListener('pointermove', onPointer, { passive: true })
      raf = requestAnimationFrame(loop)
    }
    return () => {
      cancelAnimationFrame(raf)
      ro.disconnect()
      io.disconnect()
      window.removeEventListener('pointermove', onPointer)
    }
  }, [intensity])

  return (
    <canvas
      ref={ref}
      aria-hidden="true"
      className={cn('pointer-events-none select-none', className)}
    />
  )
}
