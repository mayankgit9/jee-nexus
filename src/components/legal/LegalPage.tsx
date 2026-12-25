import Link from 'next/link'

export type LegalSection = { heading: string; body: string[] }

export function LegalPage({ title, intro, sections }: { title: string; intro: string; sections: LegalSection[] }) {
  return (
    <main className="mx-auto min-h-screen w-full max-w-3xl px-5 py-10 sm:py-14">
      <Link href="/" className="text-sm font-semibold text-indigo-600 hover:underline dark:text-cyan-300">← JEE Nexus</Link>
      <h1 className="mt-6 font-display text-4xl font-bold tracking-tight">{title}</h1>
      <p className="mt-2 text-sm text-muted-foreground">Last updated: 25 December 2026</p>
      <p className="mt-6 leading-relaxed text-muted-foreground">{intro}</p>
      <div className="mt-8 space-y-8">
        {sections.map((s) => (
          <section key={s.heading}>
            <h2 className="font-display text-xl font-bold">{s.heading}</h2>
            {s.body.map((p, i) => <p key={i} className="mt-2 leading-relaxed text-muted-foreground">{p}</p>)}
          </section>
        ))}
      </div>
      <footer className="mt-12 flex gap-5 border-t border-border pt-6 text-sm">
        <Link className="font-semibold hover:underline" href="/privacy">Privacy Policy</Link>
        <Link className="font-semibold hover:underline" href="/terms">Terms of Service</Link>
        <a className="font-semibold hover:underline" href="https://t.me/Mayankaneki" target="_blank" rel="noopener noreferrer">Contact</a>
      </footer>
    </main>
  )
}
