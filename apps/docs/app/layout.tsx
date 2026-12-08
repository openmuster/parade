import { RootProvider } from 'fumadocs-ui/provider/next'
import { GeistMono } from 'geist/font/mono'
import { GeistSans } from 'geist/font/sans'
import type { Metadata, Viewport } from 'next'
import type { ReactNode } from 'react'
import { SITE } from '../lib/layout.shared'
import { DARK, TOKENS_CSS } from '../lib/tokens'
import './global.css'

export const metadata: Metadata = {
  metadataBase: new URL(SITE),
  title: { default: 'parade', template: '%s · parade' },
  description: 'People and agents on one muster board, in one page: threads on the left, what the thread is making on the right.',
}

export const viewport: Viewport = { themeColor: DARK.bg, colorScheme: 'dark' }

export default function Layout({ children }: { children: ReactNode }) {
  return (
    // One theme: parade is dark, and so are its docs.
    <html lang="en" className={`dark ${GeistSans.variable} ${GeistMono.variable}`} suppressHydrationWarning>
      <head>
        {/* The site's tokens, from the one file that writes them. */}
        <style>{TOKENS_CSS}</style>
      </head>
      <body className="flex min-h-screen flex-col">
        <RootProvider theme={{ enabled: false }}>{children}</RootProvider>
      </body>
    </html>
  )
}
