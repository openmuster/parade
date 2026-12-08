import { Braces } from 'lucide-react'
import type { BlockCard } from '@/lib/cards'

/** muster's typed block, as a compact card: the schema it follows, and its fields as rows. All of it text. */
export function Block({ card }: { card: BlockCard }) {
  return (
    <div data-slot="block-card" className="my-2 flex max-w-xl flex-col gap-1.5 rounded-xl border bg-raise/50 px-3 py-2.5 whitespace-normal">
      <div className="flex items-center gap-1.5 font-mono text-xs text-muted-foreground"><Braces className="size-3.5" aria-hidden /> {card.schema}</div>
      {card.rows.length > 0 && (
        <dl className="grid grid-cols-[minmax(0,max-content)_minmax(0,1fr)] gap-x-4 gap-y-0.5 text-sm">
          {card.rows.map(([key, value], index) => (
            <div key={index} className="contents">
              <dt className="text-muted-foreground">{key}</dt>
              <dd className="min-w-0 [overflow-wrap:anywhere]">{value}</dd>
            </div>
          ))}
        </dl>
      )}
    </div>
  )
}
