import type { Metadata, Viewport } from 'next'
import { GeistMono } from 'geist/font/mono'
import { GeistSans } from 'geist/font/sans'
import { cookies } from 'next/headers'
import { findTheme, themeCookie, themeStyle } from '@/lib/themes'
import './globals.css'

export const metadata: Metadata = { title: 'parade', description: 'People and agents on one muster board.' }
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
