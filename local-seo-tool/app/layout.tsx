import type { Metadata } from "next";
import Link from "next/link";
import "./globals.css";

export const metadata: Metadata = {
  title: "Local SEO Optimizer",
  description: "On-page, off-page, GMB and map pack auditing that runs on your own machine.",
};

export default function RootLayout({ children }: { children: React.ReactNode }) {
  return (
    <html lang="en">
      <body className="min-h-screen bg-ink font-sans antialiased">
        <header className="border-b border-ink-line">
          <div className="mx-auto flex max-w-6xl items-center justify-between px-6 py-4">
            <Link href="/" className="flex items-center gap-2.5">
              <span
                aria-hidden
                className="grid h-7 w-7 place-items-center rounded-md bg-emerald-500/15 text-xs font-bold text-emerald-300"
              >
                LS
              </span>
              <span className="text-sm font-semibold tracking-tight text-white">
                Local SEO Optimizer
              </span>
            </Link>
            <nav className="flex items-center gap-1 text-sm">
              <Link
                href="/"
                className="rounded-lg px-3 py-1.5 text-neutral-400 transition hover:bg-white/5 hover:text-white"
              >
                New audit
              </Link>
              <Link
                href="/history"
                className="rounded-lg px-3 py-1.5 text-neutral-400 transition hover:bg-white/5 hover:text-white"
              >
                History
              </Link>
            </nav>
          </div>
        </header>
        {children}
      </body>
    </html>
  );
}
