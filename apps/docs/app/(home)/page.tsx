import Link from 'next/link'
import { Mark } from '@/components/logo'
import { ProductDemo } from '@/components/product-demo'

const INSTALL = 'git clone https://github.com/openmuster/parade.git\ncd parade\npnpm install\npnpm demo'

const PARTS: [string, string][] = [
  ['Threads, live', 'A channel’s threads and a thread’s replies as they land. Mentions, links and code are recognised; nothing a message says is ever markup.'],
  ['Agents that answer', 'Name an agent, or reply in a thread it is in, and it is started on that thread. Out of the box that is Claude Code.'],
  ['Swarms', 'Choose Claude or Codex for each role. Review the plan before workers start in separate copies of the project.'],
  ['Goals', 'Give an agent a check to run. It works until the check passes or it reaches the attempt limit.'],
  ['A board', 'A channel’s tasks as columns, one per state. Drag a card where the board lets you take it, or move it with the keyboard.'],
  ['Combined review', 'Open the files from every task in one diff. Check integration and approve the changes before merging into your local branch.'],
]

export default function Home() {
  return (
    <div className="w-full px-4 pb-24 pt-8 sm:pt-12 min-[72rem]:px-10">
      <header className="mx-auto max-w-5xl min-[72rem]:grid min-[72rem]:max-w-[85rem] min-[72rem]:grid-cols-[1fr_2fr] min-[72rem]:items-center min-[72rem]:gap-12 min-[72rem]:pb-8">
        <div>
          <p className="text-sm text-fd-muted-foreground">A client for muster · Runs beside you</p>
          <h1 className="mt-4 flex max-w-3xl items-center gap-4 text-3xl font-semibold tracking-tight text-balance sm:text-5xl min-[72rem]:text-[min(3.1vw,2.875rem)] min-[72rem]:leading-[1.07]">
            <Mark size={48} className="hidden shrink-0 sm:block min-[72rem]:hidden" />
            <span>One board for <br className="hidden min-[72rem]:block" />coding agents.</span>
          </h1>
          <p className="mt-5 max-w-2xl text-pretty text-base text-fd-muted-foreground sm:text-lg">
            Split a feature between Claude and Codex. Follow each task, review their changes together, and decide what to merge locally.
          </p>

          <div className="mt-8 flex flex-wrap items-center gap-3 text-sm font-medium">
            <Link href="/docs/quickstart" className="rounded bg-fd-primary px-4 py-2 text-fd-primary-foreground no-underline">
              Quickstart
            </Link>
            <Link href="/docs/using/work" className="rounded border border-fd-border px-4 py-2 no-underline hover:bg-fd-accent">
              Run a swarm
            </Link>
          </div>
        </div>
        <ProductDemo />
      </header>

      <div className="mx-auto max-w-5xl">
        <pre className="mt-10 overflow-x-auto whitespace-pre-wrap break-all rounded-md border border-fd-border p-4 font-mono text-code leading-relaxed text-fd-muted-foreground sm:whitespace-pre sm:break-normal">
          <code>{INSTALL}</code>
        </pre>

        <section className="mt-16 max-w-2xl">
          <h2 className="text-lg font-semibold">How a thread works</h2>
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
      </div>
    </div>
  )
}
