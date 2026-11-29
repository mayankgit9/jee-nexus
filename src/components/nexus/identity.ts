// JEE NEXUS — identity helpers: stable per-name hue for avatars & accents
export function nameHue(name: string): number {
  let h = 0
  for (let i = 0; i < name.length; i++) {
    h = (h * 31 + name.charCodeAt(i)) >>> 0
  }
  return h % 360
}

/** Inline gradient style for avatar chips (avoids blue/indigo hues). */
export function avatarGradient(name: string): React.CSSProperties {
  const hue = 20 + (nameHue(name) % 300) // keep hues warm-ish, avoid pure blue range
  return {
    background: `linear-gradient(135deg, oklch(0.72 0.16 ${hue}) 0%, oklch(0.55 0.18 ${(hue + 55) % 360}) 100%)`,
  }
}

export function initialsOf(name: string): string {
  const clean = name.trim()
  if (!clean) return '?'
  const parts = clean.split(/\s+/)
  if (parts.length >= 2) return (parts[0][0] + parts[1][0]).toUpperCase()
  return clean.slice(0, 2).toUpperCase()
}
