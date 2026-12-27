import type { Metadata } from 'next'

// Admin render-check harness — never index it or list it as a public page.
export const metadata: Metadata = {
  title: 'Render check — JEE NEXUS',
  robots: { index: false, follow: false },
}

export default function RenderCheckLayout({ children }: { children: React.ReactNode }) {
  return children
}
