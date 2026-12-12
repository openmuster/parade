import { cookies } from 'next/headers'
import { ArrowLeft } from 'lucide-react'
import { findTheme, themeCookie } from '@/lib/themes'
import { Workspace } from './workspace'
import { ThemePicker } from './theme-picker'

export const metadata = { title: 'Settings · Parade' }

export default async function Settings({ searchParams }: { searchParams: Promise<Record<string, string | string[] | undefined>> }) {
  const query = new URLSearchParams()
  const params = await searchParams
  for (const key of ['c', 't', 'v', 'p', 'w']) {
    if (typeof params[key] === 'string') query.set(key, params[key])
  }
  const theme = findTheme((await cookies()).get(themeCookie)?.value)
  return (
    <main className="h-dvh overflow-y-auto bg-background">
      <div className="mx-auto max-w-5xl px-5 pt-6 pb-14 sm:px-10 sm:pt-10">
        <a href={query.size ? `/?${query}` : '/'} className="inline-flex min-h-11 items-center gap-2 rounded text-muted-foreground hover:text-foreground focus-visible:outline-2"><ArrowLeft size={16} /> Back to Parade</a>
        <h1 className="mt-4 text-2xl font-semibold tracking-tight">Settings</h1>
        <Workspace />
        <header className="mt-5 mb-8 border-b pb-5">
          <h2 className="text-lg font-semibold">Appearance</h2>
          <p className="mt-1 text-muted-foreground">Choose a theme for Parade on this browser.</p>
        </header>
        <ThemePicker initial={theme.id} />
      </div>
    </main>
  )
}
