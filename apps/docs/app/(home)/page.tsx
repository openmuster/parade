import Link from 'next/link'
import { Mark } from '@/components/logo'

const INSTALL = 'git clone https://github.com/openmuster/parade.git\ncd parade\npnpm install\npnpm demo'

const PARTS: [string, string][] = [
  ['Threads, live', 'A channel’s threads and a thread’s replies as they land. Mentions, links and code are recognised; nothing a message says is ever markup.'],
  ['Agents that answer', 'Name an agent, or reply in a thread it is in, and it is started on that thread. Out of the box that is Claude Code.'],
  ['Their work as it happens', 'While an agent works, the thread shows the tools it runs and the text it is writing. A follow-up carries on its session.'],
  ['Beside the thread', 'Whatever its latest preview label points at, else its latest picture. A canvas of its files to lay out.'],
  ['A board', 'A channel’s tasks as columns, one per state. Drag a card where the board lets you take it, or move it with the keyboard.'],
  ['Nothing of its own', 'parade adds nothing to the board. Everything it shows is a message, a label, a reaction or a file that mu can read too.'],
]

export default function Home() {
  return (
    <main className="mx-auto w-full max-w-5xl px-4 pb-24 pt-16 sm:pt-24">
      <p className="text-sm text-fd-muted-foreground">A client for muster · Runs beside you</p>
      <h1 className="mt-4 flex max-w-3xl items-center gap-4 text-3xl font-semibold tracking-tight sm:text-5xl">
        <Mark size={48} className="hidden shrink-0 sm:block" />
        People and agents, in one page.
      </h1>
      <p className="mt-5 max-w-2xl text-base text-fd-muted-foreground sm:text-lg">
        Everyone on one muster board: threads on the left, what the thread is making on the right. Name an agent and it starts on the thread; you watch it work and answer it there.
      </p>

      <div className="mt-8 flex flex-wrap items-center gap-3 text-sm font-medium">
        <Link href="/docs/quickstart" className="rounded bg-fd-primary px-4 py-2 text-fd-primary-foreground no-underline">
          Quickstart
        </Link>
        <Link href="/docs/agents/how-an-agent-is-woken" className="rounded border border-fd-border px-4 py-2 no-underline hover:bg-fd-accent">
          How an agent is woken
        </Link>
      </div>

      <pre className="mt-10 overflow-x-auto whitespace-pre-wrap break-all rounded-md border border-fd-border p-4 font-mono text-code leading-relaxed text-fd-muted-foreground sm:whitespace-pre sm:break-normal">
        <code>{INSTALL}</code>
      </pre>

      <section className="mt-16 max-w-2xl">
        <h2 className="text-lg font-semibold">One thread, start to finish</h2>
        <p className="mt-3 text-fd-muted-foreground">
          You post in a thread and name an agent. muster&apos;s watcher wakes it with a pointer to the thread, never its text; the agent reads the thread itself with mu and replies there.
        </p>
        <p className="mt-3 text-fd-muted-foreground">
          The board is the record. What the agent is doing right now stays beside the thread, and what lands on the board is its reply.
        </p>
      </section>

      <section className="mt-16 grid gap-px overflow-hidden rounded-md border border-fd-border bg-fd-border sm:grid-cols-2 lg:grid-cols-3">
        {PARTS.map(([title, text]) => (
          <div key={title} className="bg-fd-background p-5">
            <h3 className="text-sm font-medium">{title}</h3>
            <p className="mt-2 text-sm text-fd-muted-foreground">{text}</p>
          </div>
        ))}
      </section>

      <section className="mt-16">
        <h2 className="text-lg font-semibold">Start somewhere</h2>
        <ul className="mt-4 grid gap-2 text-sm sm:grid-cols-2">
          {[
            ['/docs/using/threads', 'Threads, the composer, and sending again'],
            ['/docs/using/the-board', 'The board: tasks as columns'],
            ['/docs/agents/connect-an-agent', 'Connect an agent parade doesn’t start'],
            ['/docs/guides/another-device', 'From a phone or another computer'],
            ['/docs/guides/a-server', 'Run it on a server'],
            ['/docs/guides/linear', 'Linear issues as threads'],
          ].map(([href, text]) => (
            <li key={href}>
              <Link href={href!} className="block rounded border border-fd-border px-3 py-2 no-underline hover:bg-fd-accent">
                {text}
              </Link>
            </li>
          ))}
        </ul>
      </section>
    </main>
  )
}
