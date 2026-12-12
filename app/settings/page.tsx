import { cookies } from 'next/headers'
import { ArrowLeft } from 'lucide-react'
import { findTheme, themeCookie } from '@/lib/themes'
import { Automations } from './automations'
import { Machines } from './machines'
import { Teams } from '@/components/Teams'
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
    <main className="h-dvh overflow-y-auto bg-background pt-[env(safe-area-inset-top)] pr-[env(safe-area-inset-right)] pl-[env(safe-area-inset-left)]">
      <div className="mx-auto max-w-5xl px-4 pt-4 pb-[max(3.5rem,env(safe-area-inset-bottom))] sm:px-10 sm:pt-6">
        <a href={query.size ? `/?${query}` : '/'} className="-ml-2 inline-flex min-h-(--ks-control-md) items-center gap-2 rounded-md px-2 text-sm text-muted-foreground hover:bg-hover hover:text-foreground focus-visible:outline-2"><ArrowLeft size={16} /> Back to Parade</a>
        <h1 className="mt-4 text-2xl font-semibold tracking-tight">Settings</h1>
        <Workspace />
        <Machines />
        <Teams />
        <Automations />
        <section className="rounded-xl border bg-panel p-4 sm:p-5">
          <header className="mb-5">
            <h2 className="text-lg font-semibold">Appearance</h2>
            <p className="mt-1 text-sm text-muted-foreground">Choose a theme for Parade on this browser.</p>
          </header>
          <ThemePicker initial={theme.id} />
        </section>
      </div>
    </main>
  )
}
