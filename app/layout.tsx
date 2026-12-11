import type { Metadata, Viewport } from 'next'
import { GeistMono } from 'geist/font/mono'
import localFont from 'next/font/local'
import './globals.css'

// Geist with its italic: geist/font/sans loads only the upright face, and an italic (a deleted message, a card's
// emphasis) was the browser slanting it. Both are variable, 100 to 900, from the geist package.
const GeistSans = localFont({
  src: [
    { path: '../node_modules/geist/dist/fonts/geist-sans/Geist-Variable.woff2', style: 'normal' },
    { path: '../node_modules/geist/dist/fonts/geist-sans/Geist-Italic[wght].woff2', style: 'italic' },
  ],
  variable: '--font-geist-sans',
  weight: '100 900',
})

// No title here: the page draws its own, naming the view and what is new (components/App.tsx).
export const metadata: Metadata = { description: 'People and agents on one muster board.' }
// themeColor is --background (app/globals.css) in hex: a meta tag reads no CSS variable, so it is said twice. Change both.
export const viewport: Viewport = { width: 'device-width', initialScale: 1, viewportFit: 'cover', interactiveWidget: 'resizes-content', themeColor: '#09090b' }

export default function Layout({ children }: { children: React.ReactNode }) {
  return (
    <html lang="en" className={`dark ks-scrollbar ${GeistSans.variable} ${GeistMono.variable}`}>
      <body>{children}</body>
    </html>
  )
}
