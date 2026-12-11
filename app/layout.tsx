import type { Metadata, Viewport } from 'next'
import { GeistMono } from 'geist/font/mono'
import localFont from 'next/font/local'
import { cookies } from 'next/headers'
import { findTheme, themeCookie, themeStyle } from '@/lib/themes'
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
const selectedTheme = async () => findTheme((await cookies()).get(themeCookie)?.value)

export async function generateViewport(): Promise<Viewport> {
  return { width: 'device-width', initialScale: 1, viewportFit: 'cover', interactiveWidget: 'resizes-content', themeColor: (await selectedTheme()).colors.bg }
}

export default async function Layout({ children }: { children: React.ReactNode }) {
  const theme = await selectedTheme()
  return (
    <html lang="en" style={themeStyle(theme)} className={`${theme.appearance === 'dark' ? 'dark' : ''} ks-scrollbar ${GeistSans.variable} ${GeistMono.variable}`}>
      <body>{children}</body>
    </html>
  )
}
