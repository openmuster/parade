import { Braces } from 'lucide-react'
import { Card, CardContent, CardHeader } from '@keystoneui/react/card'
import { DescriptionList, DescriptionListDetails, DescriptionListItem, DescriptionListTerm } from '@keystoneui/react/description-list'
import type { BlockCard } from '@/lib/cards'

/** muster's typed block, as a compact card: the schema it follows, and its fields as rows. All of it text. */
export function Block({ card }: { card: BlockCard }) {
  return (
    <Card size="xs" variant="outline" data-slot="block-card" className="my-2 max-w-xl gap-1.5 bg-raise/50 whitespace-normal">
      <CardHeader className="flex items-center gap-1.5 font-mono text-xs text-muted-foreground"><Braces className="size-3.5" aria-hidden /> {card.schema}</CardHeader>
      {card.rows.length > 0 && (
        <CardContent>
          <DescriptionList size="sm">
            {card.rows.map(([key, value], index) => (
              <DescriptionListItem key={index}>
                <DescriptionListTerm>{key}</DescriptionListTerm>
                <DescriptionListDetails>{value}</DescriptionListDetails>
              </DescriptionListItem>
            ))}
          </DescriptionList>
        </CardContent>
      )}
    </Card>
  )
}
