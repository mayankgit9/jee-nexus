import type { Metadata, Viewport } from "next";
import "./globals.css";
import { Toaster } from "@/components/ui/toaster";

// Self-hosted variable fonts (src/fonts + @font-face in globals.css) — the
// build no longer depends on Google Fonts at build time (CI fetches were
// flapping and broke deploys).

export const metadata: Metadata = {
  title: "JEE NEXUS — JEE Main Practice & CBT Platform",
  description:
    "Premium free JEE Main previous-year-question practice with authentic diagrams, deeply detailed solutions and a true NTA-style computer based test experience.",
  keywords: ["JEE Main", "PYQ", "practice", "CBT", "mock test", "previous year questions", "Physics", "Chemistry", "Mathematics"],
  icons: {
    icon: [
      { url: "/logo.svg", type: "image/svg+xml" },
      { url: "/icon-192.png", sizes: "192x192", type: "image/png" },
      { url: "/icon-512.png", sizes: "512x512", type: "image/png" },
    ],
    apple: "/apple-touch-icon.png",
  },
  manifest: "/manifest.json",
  openGraph: {
    title: "JEE NEXUS",
    description: "Practice JEE Main the way you'll actually write it.",
    type: "website",
  },
};

export const viewport: Viewport = {
  width: "device-width",
  initialScale: 1,
  themeColor: [
    { media: "(prefers-color-scheme: light)", color: "#f4f5fb" },
    { media: "(prefers-color-scheme: dark)", color: "#0d0f16" },
  ],
};

export default function RootLayout({
  children,
}: Readonly<{
  children: React.ReactNode;
}>) {
  return (
    // 9.0 "Midnight Atelier" is dark-first — the app shell toggles .light
    // only when the student switches themes.
    <html lang="en" className="dark" suppressHydrationWarning>
      <head>
        <script
          dangerouslySetInnerHTML={{
            __html:
              "try{var t=localStorage.getItem('nx.theme');if(t==='light'||t==='dark')document.documentElement.className=t}catch(e){}",
          }}
        />
      </head>
      <body
        className={"antialiased bg-background text-foreground"}
      >
        {children}
        <Toaster />
      </body>
    </html>
  );
}
