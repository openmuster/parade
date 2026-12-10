import type { Metadata, Viewport } from 'next'
import { GeistMono } from 'geist/font/mono'
import { GeistSans } from 'geist/font/sans'
import './globals.css'

// No title here: the page draws its own, naming the view and what is new (components/App.tsx).
export const metadata: Metadata = { description: 'People and agents on one muster board.' }
export const viewport: Viewport = { width: 'device-width', initialScale: 1, viewportFit: 'cover', interactiveWidget: 'resizes-content', themeColor: '#09090b' }

export default function Layout({ children }: { children: React.ReactNode }) {
  return (
    <html lang="en" className={`dark ks-scrollbar ${GeistSans.variable} ${GeistMono.variable}`}>
      <body>{children}</body>
    </html>
  )
}
